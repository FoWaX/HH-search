import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface ModelSpec {
  id: string;
  label: string;
  thinkingLevel: ThinkingLevel;
  minGapMs: number;
}

const MODEL_CHAIN: readonly ModelSpec[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini Flash',
    thinkingLevel: ThinkingLevel.LOW,
    minGapMs: 14_000,
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini Flash Lite',
    thinkingLevel: ThinkingLevel.MINIMAL,
    minGapMs: 8_000,
  },
];

// Full vacancy text budget (practically never cuts off requirements at the bottom)
const MAX_DESC_CHARS = 18_000;
// Balanced batch size: avoids Flash Lite JSON output truncation and single-request TPM spikes
const MAX_BATCH_CHARS = 60_000;
const MAX_BATCH_ITEMS = 15;

// Retries for per-minute rate limits or transient 5xx errors per model
const MAX_RETRIES_PER_MODEL = 3;

// Persistent local cache by vacancy ID + content hash
const CACHE_FILE_PATH = path.join(os.tmpdir(), 'vakansiyascan-ai-cache-v1.json');
const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MAX_CACHE_ENTRIES = 2_000;

interface CacheEntry {
  hash: string;
  keywords: string[];
  cachedAt: number;
}

const keywordCache = new Map<string, CacheEntry>();
let cacheLoaded = false;
const lastCallStartedAtByModel = new Map<string, number>();
// Remember when a model hit its daily quota so subsequent batches skip straight to the fallback
const modelBlockedUntil = new Map<string, number>();
let cachedClient: GoogleGenAI | null = null;

function ensureCacheLoaded(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (!fs.existsSync(CACHE_FILE_PATH)) return;
    const raw = fs.readFileSync(CACHE_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, CacheEntry>;
    const now = Date.now();
    for (const [id, entry] of Object.entries(parsed)) {
      if (
        entry &&
        typeof entry.hash === 'string' &&
        Array.isArray(entry.keywords) &&
        entry.keywords.length > 0 &&
        typeof entry.cachedAt === 'number' &&
        now - entry.cachedAt < CACHE_TTL_MS
      ) {
        keywordCache.set(id, entry);
      }
    }
  } catch {
    // Ignore corrupted or inaccessible temp cache file
  }
}

function persistCacheToDisk(): void {
  try {
    if (keywordCache.size > MAX_CACHE_ENTRIES) {
      const sorted = Array.from(keywordCache.entries()).sort(
        (a, b) => b[1].cachedAt - a[1].cachedAt
      );
      keywordCache.clear();
      for (const [k, v] of sorted.slice(0, MAX_CACHE_ENTRIES)) {
        keywordCache.set(k, v);
      }
    }
    const obj = Object.fromEntries(keywordCache.entries());
    fs.writeFileSync(CACHE_FILE_PATH, JSON.stringify(obj), 'utf8');
  } catch {
    // Non-fatal if disk cache cannot be written
  }
}

function computeContentHash(item: ExtractInputItem): string {
  return createHash('sha1')
    .update(`${item.title}\n${item.descriptionText.slice(0, MAX_DESC_CHARS)}`)
    .digest('hex')
    .slice(0, 16);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'Ключ GEMINI_API_KEY не настроен на сервере. Проверьте настройки секретов в панели Settings → Secrets.'
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

const SYSTEM_INSTRUCTION = `Ты — аналитик рынка труда и HR-редактор, специализирующийся на вакансиях hh.ru.
Твоя задача: для каждой переданной вакансии полностью прочитать ВЕСЬ текст описания (обязанности, требования, стек, «будет плюсом») и извлечь ВСЕ конкретные профессиональные ключевые слова и словосочетания для таблицы востребованных навыков.

Строгие правила извлечения:
1. Извлекай ВСЕ упомянутые профессиональные навыки, технологии, языки программирования, библиотеки, фреймворки, базы данных, инструменты, сервисы, методики, стандарты, сертификации, доменные компетенции, иностранные языки и конкретные рабочие требования. НЕ ограничивай количество искусственным лимитом — если в вакансии 35 реальных навыков и инструментов, верни все 35.
2. Каждый элемент массива — ровно одно слово или короткое словосочетание (1–4 слова), в именительном падеже и каноническом написании (например: "SQL", "Python", "TypeScript", "React", "PostgreSQL", "Docker", "Git", "Figma", "Power BI", "Excel", "Сводные таблицы", "A/B-тестирование", "REST API", "Юнит-экономика", "Английский B2", "B2B-продажи", "1С:Предприятие", "Яндекс.Метрика", "Google Analytics", "Agile", "Управление командой", "Финансовое моделирование").
3. Разбивай перечисления на отдельные элементы (например, "опыт работы с Docker, Kubernetes и GitLab CI" -> ["Docker", "Kubernetes", "GitLab CI"]).
4. НЕ включай общую HR-воду, условия труда и штампы: "дружный коллектив", "оформление по ТК РФ", "ДМС", "гибкий график", "удалённая работа", "офис в центре", "конкурентная зарплата", "опыт работы", "ответственность", "внимательность", "стрессоустойчивость", "коммуникабельность", "желание развиваться", названия компаний и городов.
5. НЕ дублируй одинаковые навыки внутри одной вакансии и обязательно верни объект результата для КАЖДОГО vacancyId из входа.`;

const BATCH_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    results: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          vacancyId: {
            type: Type.STRING,
            description: 'Exact vacancy ID from the input payload.',
          },
          keywords: {
            type: Type.ARRAY,
            items: {
              type: Type.STRING,
            },
            description:
              'Complete deduplicated list of all concrete skills, tools, technologies, and job requirements found in the description.',
          },
        },
        required: ['vacancyId', 'keywords'],
      },
    },
  },
  required: ['results'],
};

export interface ExtractInputItem {
  id: string;
  title: string;
  descriptionText: string;
}

export interface ExtractionBatchOutcome {
  keywordsById: Map<string, string[]>;
  failedIds: Map<string, string>;
  emptyIds: Set<string>;
  cachedCount: number;
  usedFallbackModel: boolean;
}

export interface ExtractionProgressInfo {
  message: string;
  current: number;
  total: number;
}

interface BatchExtractionResponse {
  results?: Array<{
    vacancyId?: string;
    keywords?: string[];
  }>;
}

function normalizeKeywordDisplay(raw: string): string {
  return raw
    .replace(/^[\s•\-–—*]+/, '')
    .replace(/[\s.,;:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function waitWithCountdown(
  totalMs: number,
  buildMessage: (remainingSec: number) => string,
  current: number,
  total: number,
  onProgress?: (info: ExtractionProgressInfo) => void,
  signal?: AbortSignal
): Promise<void> {
  if (totalMs <= 0) return;
  const deadline = Date.now() + totalMs;

  while (true) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;

    const remainingSec = Math.max(1, Math.ceil(remainingMs / 1000));
    onProgress?.({
      message: buildMessage(remainingSec),
      current,
      total,
    });

    await sleep(Math.min(1000, remainingMs), signal);
  }
}

function parseRetryDelayMs(errorMessage: string): number | null {
  const secMatch =
    errorMessage.match(/retry\s+in\s+(\d+(?:\.\d+)?)\s*s/i) ??
    errorMessage.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (secMatch?.[1]) {
    const parsedSec = Math.ceil(Number(secMatch[1])) + 2;
    if (Number.isFinite(parsedSec) && parsedSec > 0) {
      return Math.min(Math.max(parsedSec, 15), 95) * 1000;
    }
  }
  return null;
}

function isDailyQuotaError(errorMessage: string): boolean {
  return /perday|per_day|requests_per_day|daily\s+limit|daily\s+quota/i.test(errorMessage);
}

function isRateLimitError(errorMessage: string): boolean {
  return errorMessage.includes('429') || errorMessage.includes('RESOURCE_EXHAUSTED');
}

function isModelUnavailableError(errorMessage: string): boolean {
  return (
    errorMessage.includes('404') ||
    errorMessage.includes('NOT_FOUND') ||
    /model.*not\s+found/i.test(errorMessage)
  );
}

function mapGeminiErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (
    message.includes('API_KEY_INVALID') ||
    message.includes('PERMISSION_DENIED') ||
    message.includes('403')
  ) {
    return 'Ошибка доступа к Gemini API (проверьте ключ в Settings → Secrets).';
  }
  if (isDailyQuotaError(message)) {
    return 'Исчерпана суточная квота обеих моделей Gemini API (429). Повторите ИИ-разбор после обновления дневного лимита.';
  }
  if (isRateLimitError(message)) {
    return 'Превышен лимит запросов к Gemini API (429) на всех доступных моделях. Попробуйте повторить ИИ-разбор позже.';
  }
  return `Ошибка ИИ-анализа описаний: ${message}`;
}

export function buildDynamicBatches(items: ExtractInputItem[]): ExtractInputItem[][] {
  const batches: ExtractInputItem[][] = [];
  let current: ExtractInputItem[] = [];
  let currentChars = 0;

  for (const item of items) {
    const descLen = Math.min(item.descriptionText.length, MAX_DESC_CHARS);
    const wouldOverflowChars =
      current.length > 0 && currentChars + descLen > MAX_BATCH_CHARS;
    const wouldOverflowCount = current.length >= MAX_BATCH_ITEMS;

    if (wouldOverflowChars || wouldOverflowCount) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }

    current.push(item);
    currentChars += descLen;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

function getCandidateModels(): ModelSpec[] {
  const now = Date.now();
  const active = MODEL_CHAIN.filter((m) => (modelBlockedUntil.get(m.id) ?? 0) <= now);
  // If every model was marked blocked earlier, still attempt the lightweight fallback last-resort
  return active.length > 0 ? active : [MODEL_CHAIN[MODEL_CHAIN.length - 1]];
}

async function runBatchWithModel(
  ai: GoogleGenAI,
  model: ModelSpec,
  prompt: string,
  batchSize: number,
  batchNumber: number,
  totalBatches: number,
  completedSoFar: number,
  hasFallbackNext: boolean,
  onProgress?: (info: ExtractionProgressInfo) => void,
  signal?: AbortSignal
): Promise<{ resultMap: Map<string, string[]>; switchedDueToQuota?: false }> {
  let lastError: unknown;
  // When a lighter fallback model is waiting next, don't stall on 429 retries for the primary model — switch quickly!
  const maxRetries = hasFallbackNext ? 1 : MAX_RETRIES_PER_MODEL;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const lastStarted = lastCallStartedAtByModel.get(model.id) ?? 0;
    const elapsed = Date.now() - lastStarted;
    if (lastStarted > 0 && elapsed < model.minGapMs) {
      const waitMs = model.minGapMs - elapsed;
      await waitWithCountdown(
        waitMs,
        (sec) =>
          `Пауза для соблюдения минутного лимита ${model.label} (пакет ${batchNumber} из ${totalBatches}, старт через ${sec} с)…`,
        completedSoFar,
        totalBatches,
        onProgress,
        signal
      );
    }

    onProgress?.({
      message: `ИИ-разбор (${model.label}): пакет ${batchNumber} из ${totalBatches} (${batchSize} вак.)…`,
      current: completedSoFar,
      total: totalBatches,
    });

    lastCallStartedAtByModel.set(model.id, Date.now());

    try {
      const response = await ai.models.generateContent({
        model: model.id,
        contents: prompt,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          thinkingConfig: { thinkingLevel: model.thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: BATCH_RESPONSE_SCHEMA,
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as BatchExtractionResponse;
      const resultMap = new Map<string, string[]>();

      for (const entry of parsed.results ?? []) {
        if (!entry.vacancyId) continue;
        const seenLower = new Set<string>();
        const cleanedList: string[] = [];
        for (const kw of entry.keywords ?? []) {
          const normalized = normalizeKeywordDisplay(String(kw));
          if (!normalized || normalized.length < 2 || normalized.length > 72) continue;
          const lower = normalized.toLowerCase();
          if (seenLower.has(lower)) continue;
          seenLower.add(lower);
          cleanedList.push(normalized);
        }
        resultMap.set(String(entry.vacancyId), cleanedList);
      }

      return { resultMap };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);

      // Daily quota or missing model -> block this model and let caller fall back immediately
      if (isDailyQuotaError(msg)) {
        modelBlockedUntil.set(model.id, Date.now() + 30 * 60 * 1000);
        throw err;
      }
      if (isModelUnavailableError(msg)) {
        modelBlockedUntil.set(model.id, Date.now() + 60 * 60 * 1000);
        throw err;
      }

      const isRateLimit = isRateLimitError(msg);
      const isTransient = msg.includes('503') || msg.includes('500') || msg.includes('UNAVAILABLE');

      // If primary model hits 429 and a fallback model is available, switch immediately instead of waiting 60s
      if (isRateLimit && hasFallbackNext) {
        modelBlockedUntil.set(model.id, Date.now() + 2 * 60 * 1000);
        throw err;
      }

      if ((isRateLimit || isTransient) && attempt < maxRetries) {
        const rateLimitFallbacks = [20_000, 45_000, 65_000];
        const transientFallbacks = [6_000, 15_000, 30_000];
        const delayMs = isRateLimit
          ? parseRetryDelayMs(msg) ?? rateLimitFallbacks[attempt] ?? 65_000
          : transientFallbacks[attempt] ?? 30_000;

        await waitWithCountdown(
          delayMs,
          (sec) =>
            isRateLimit
              ? `Лимит ${model.label} (429) — ждём обновления квоты: ${sec} с (пакет ${batchNumber} из ${totalBatches}, попытка ${attempt + 1} из ${maxRetries})…`
              : `Временный сбой ${model.label} — повтор пакета ${batchNumber} из ${totalBatches} через ${sec} с…`,
          completedSoFar,
          totalBatches,
          onProgress,
          signal
        );
        continue;
      }

      throw err;
    }
  }

  throw lastError;
}

async function runSingleBatchWithFallback(
  ai: GoogleGenAI,
  batch: ExtractInputItem[],
  batchNumber: number,
  totalBatches: number,
  completedSoFar: number,
  onProgress?: (info: ExtractionProgressInfo) => void,
  signal?: AbortSignal
): Promise<{ resultMap: Map<string, string[]>; usedFallback: boolean }> {
  const payload = batch.map((item) => ({
    vacancyId: item.id,
    title: item.title,
    description: item.descriptionText.slice(0, MAX_DESC_CHARS),
  }));

  const prompt = `Прочитай полный текст каждой вакансии от начала до конца и извлеки ВСЕ конкретные ключевые навыки, инструменты, технологии и требования в JSON-формате.\n\n${JSON.stringify(payload)}`;

  const candidates = getCandidateModels();
  let lastError: unknown;

  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const hasFallbackNext = i < candidates.length - 1;
    const isFallbackModel = model.id !== MODEL_CHAIN[0].id;

    if (i > 0) {
      onProgress?.({
        message: `Квота основной модели исчерпана — переключаемся на лёгкую модель (${model.label}) для пакета ${batchNumber} из ${totalBatches}…`,
        current: completedSoFar,
        total: totalBatches,
      });
    }

    try {
      const { resultMap } = await runBatchWithModel(
        ai,
        model,
        prompt,
        batch.length,
        batchNumber,
        totalBatches,
        completedSoFar,
        hasFallbackNext,
        onProgress,
        signal
      );
      return { resultMap, usedFallback: isFallbackModel };
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);

      // Auth errors apply to all models equally — stop right away
      if (
        msg.includes('API_KEY_INVALID') ||
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('403')
      ) {
        break;
      }

      // Otherwise if there's another model in the chain (Flash Lite), try it next
      if (hasFallbackNext) {
        continue;
      }
    }
  }

  throw new Error(mapGeminiErrorMessage(lastError));
}

export async function extractKeywordsForVacancies(
  vacancies: ExtractInputItem[],
  onProgress?: (info: ExtractionProgressInfo) => void,
  signal?: AbortSignal
): Promise<ExtractionBatchOutcome> {
  ensureCacheLoaded();

  const keywordsById = new Map<string, string[]>();
  const failedIds = new Map<string, string>();
  const emptyIds = new Set<string>();
  let cachedCount = 0;
  let usedFallbackModel = false;

  if (vacancies.length === 0) {
    return { keywordsById, failedIds, emptyIds, cachedCount: 0, usedFallbackModel: false };
  }

  // Step 1: Resolve empty descriptions & cache hits before touching Gemini
  const toAnalyze: ExtractInputItem[] = [];
  const itemHashes = new Map<string, string>();
  const now = Date.now();

  for (const v of vacancies) {
    if (!v.descriptionText.trim()) {
      emptyIds.add(v.id);
      keywordsById.set(v.id, []);
      continue;
    }

    const hash = computeContentHash(v);
    itemHashes.set(v.id, hash);

    const cached = keywordCache.get(v.id);
    if (
      cached &&
      cached.hash === hash &&
      cached.keywords.length > 0 &&
      now - cached.cachedAt < CACHE_TTL_MS
    ) {
      keywordsById.set(v.id, cached.keywords);
      cachedCount += 1;
    } else {
      toAnalyze.push(v);
    }
  }

  if (toAnalyze.length === 0) {
    onProgress?.({
      message: `Все ${cachedCount} вакансий уже есть в кэше — запрос к Gemini не потребовался.`,
      current: 1,
      total: 1,
    });
    return { keywordsById, failedIds, emptyIds, cachedCount, usedFallbackModel: false };
  }

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch (err) {
    const msg = mapGeminiErrorMessage(err);
    for (const v of toAnalyze) {
      failedIds.set(v.id, msg);
    }
    return { keywordsById, failedIds, emptyIds, cachedCount, usedFallbackModel: false };
  }

  const batches = buildDynamicBatches(toAnalyze);
  const totalBatches = batches.length;
  const missedForRetry: ExtractInputItem[] = [];
  let cacheDirty = false;

  onProgress?.({
    message:
      cachedCount > 0
        ? `Из кэша взято ${cachedCount} вак., отправляем в ИИ ${toAnalyze.length} вак. (пакетов: ${totalBatches})…`
        : `Подготовка ИИ-разбора ${toAnalyze.length} вак. (пакетов: ${totalBatches})…`,
    current: 0,
    total: totalBatches,
  });

  for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const batch = batches[batchIndex];
    try {
      const { resultMap, usedFallback } = await runSingleBatchWithFallback(
        ai,
        batch,
        batchIndex + 1,
        totalBatches,
        batchIndex,
        onProgress,
        signal
      );

      if (usedFallback) {
        usedFallbackModel = true;
      }

      for (const item of batch) {
        const list = resultMap.get(item.id);
        if (list && list.length > 0) {
          keywordsById.set(item.id, list);
          const hash = itemHashes.get(item.id);
          if (hash) {
            keywordCache.set(item.id, { hash, keywords: list, cachedAt: Date.now() });
            cacheDirty = true;
          }
        } else {
          missedForRetry.push(item);
        }
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      const errMsg = err instanceof Error ? err.message : mapGeminiErrorMessage(err);
      const isHardQuotaOrAuth =
        errMsg.includes('суточная квота') ||
        errMsg.includes('Ошибка доступа') ||
        errMsg.includes('GEMINI_API_KEY');

      // If a large batch failed (e.g. truncated JSON output or oversized TPM payload), split in half and retry
      if (!isHardQuotaOrAuth && batch.length > 4) {
        const mid = Math.ceil(batch.length / 2);
        const subBatches = [batch.slice(0, mid), batch.slice(mid)];
        for (let sIdx = 0; sIdx < subBatches.length; sIdx++) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          const sub = subBatches[sIdx];
          try {
            const { resultMap, usedFallback } = await runSingleBatchWithFallback(
              ai,
              sub,
              batchIndex + 1,
              totalBatches,
              batchIndex,
              (info) =>
                onProgress?.({
                  message: `Дробление пакета ${batchIndex + 1} (часть ${sIdx + 1}/2): ${info.message}`,
                  current: batchIndex,
                  total: totalBatches,
                }),
              signal
            );
            if (usedFallback) usedFallbackModel = true;
            for (const item of sub) {
              const list = resultMap.get(item.id);
              if (list && list.length > 0) {
                keywordsById.set(item.id, list);
                const hash = itemHashes.get(item.id);
                if (hash) {
                  keywordCache.set(item.id, { hash, keywords: list, cachedAt: Date.now() });
                  cacheDirty = true;
                }
              } else {
                missedForRetry.push(item);
              }
            }
          } catch (subErr) {
            if ((subErr as Error)?.name === 'AbortError') throw subErr;
            const subMsg =
              subErr instanceof Error ? subErr.message : mapGeminiErrorMessage(subErr);
            for (const item of sub) {
              failedIds.set(item.id, subMsg);
            }
          }
        }
      } else {
        for (const item of batch) {
          failedIds.set(item.id, errMsg);
        }
      }
    }

    onProgress?.({
      message: `Готово пакетов ИИ: ${batchIndex + 1} из ${totalBatches}…`,
      current: batchIndex + 1,
      total: totalBatches,
    });
  }

  // Targeted single retry for vacancies omitted or returned empty by Gemini
  if (missedForRetry.length > 0 && failedIds.size === 0) {
    const retryBatches = buildDynamicBatches(missedForRetry);
    for (let rIdx = 0; rIdx < retryBatches.length; rIdx++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const rBatch = retryBatches[rIdx];
      try {
        const { resultMap, usedFallback } = await runSingleBatchWithFallback(
          ai,
          rBatch,
          rIdx + 1,
          retryBatches.length,
          totalBatches,
          (info) =>
            onProgress?.({
              message: `Доразбор пропущенных вакансий: ${info.message}`,
              current: totalBatches,
              total: totalBatches,
            }),
          signal
        );

        if (usedFallback) {
          usedFallbackModel = true;
        }

        for (const item of rBatch) {
          const list = resultMap.get(item.id);
          if (list && list.length > 0) {
            keywordsById.set(item.id, list);
            const hash = itemHashes.get(item.id);
            if (hash) {
              keywordCache.set(item.id, { hash, keywords: list, cachedAt: Date.now() });
              cacheDirty = true;
            }
          } else {
            keywordsById.set(item.id, []);
            emptyIds.add(item.id);
          }
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        const errMsg = err instanceof Error ? err.message : mapGeminiErrorMessage(err);
        for (const item of rBatch) {
          failedIds.set(item.id, errMsg);
        }
      }
    }
  } else {
    for (const item of missedForRetry) {
      keywordsById.set(item.id, []);
      emptyIds.add(item.id);
    }
  }

  if (cacheDirty) {
    persistCacheToDisk();
  }

  return { keywordsById, failedIds, emptyIds, cachedCount, usedFallbackModel };
}
