import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ExtractedSkillItem,
  SkillCategory,
  SkillPriority,
} from '../src/types.ts';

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
const MAX_BATCH_CHARS = 55_000;
const MAX_BATCH_ITEMS = 12;

// Retries for per-minute rate limits or transient 5xx errors per model
const MAX_RETRIES_PER_MODEL = 3;

// Persistent local cache by vacancy ID + content hash (v2 stores structured skills with category & priority)
const CACHE_FILE_PATH = path.join(os.tmpdir(), 'vakansiyascan-ai-cache-v2.json');
const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const MAX_CACHE_ENTRIES = 2_000;

interface CacheEntry {
  hash: string;
  skills: ExtractedSkillItem[];
  cachedAt: number;
}

const keywordCache = new Map<string, CacheEntry>();
let cacheLoaded = false;
const lastCallStartedAtByModel = new Map<string, number>();
// Remember when a model hit its daily quota so subsequent batches skip straight to the fallback
const modelBlockedUntil = new Map<string, number>();
let cachedClient: GoogleGenAI | null = null;

function isValidCategory(val: unknown): val is SkillCategory {
  return val === 'tech' || val === 'tasks' || val === 'domain' || val === 'soft';
}

function isValidPriority(val: unknown): val is SkillPriority {
  return val === 'required' || val === 'plus';
}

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
        Array.isArray(entry.skills) &&
        entry.skills.length > 0 &&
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
Твоя задача: для каждой переданной вакансии полностью прочитать ВЕСЬ текст описания (обязанности, требования, стек, «будет плюсом», личные качества) и извлечь ВСЕ конкретные ключевые слова и словосочетания, классифицировав каждое по группе (category) и важности (priority).

Строгие правила извлечения:
1. Извлекай ВСЕ упомянутые навыки, технологии, рабочие задачи, предметные области и личные качества из текста вакансии. НЕ ограничивай количество искусственным лимитом — если в вакансии 35 реальных пунктов, верни все 35.
2. Каждый термин (term) — одно слово или короткое словосочетание (1–4 слова) в именительном падеже и каноническом написании. Разбивай перечисления на отдельные элементы ("опыт с Docker, Kubernetes и GitLab CI" -> 3 отдельных элемента).
3. Каждому элементу обязательно присвой одну из 4 групп (category):
   - "tech": языки программирования, фреймворки, библиотеки, БД, программы, сервисы, облака, конкретные инструменты (например: "Python", "SQL", "PostgreSQL", "Docker", "React", "Figma", "Excel", "1С:Предприятие", "Git", "Power BI").
   - "tasks": конкретные рабочие задачи, функции и инженерные/деловые процессы (например: "Проектирование API", "Оптимизация SQL-запросов", "Код-ревью", "A/B-тестирование", "Финансовое моделирование", "Ведение переговоров", "Написание юнит-тестов", "Сбор требований").
   - "domain": предметная область, индустрия, архитектурные подходы, стандарты, методологии, иностранные языки (например: "Финтех", "E-commerce", "Микросервисная архитектура", "Высоконагруженные системы", "Юнит-экономика", "Agile", "B2B", "Английский B2", "РСБУ").
   - "soft": личные и коммуникативные качества, прямо указанные в требованиях к кандидату (например: "Системное мышление", "Самостоятельность", "Работа в команде", "Ответственность", "Наставничество", "Коммуникабельность", "Внимательность к деталям", "Аналитический склад ума").
4. Каждому элементу обязательно присвой важность (priority):
   - "required": обязательное требование, основной стек или основная обязанность (из разделов «Требования», «Ожидаем», «Обязанности», «Чем предстоит заниматься», «Стек»).
   - "plus": желательный навык (из разделов «Будет плюсом», «Желательно», «Преимуществом будет», «Как плюс», «Будет преимуществом»).
5. НЕ включай условия работы и корпоративные бонусы: "дружный коллектив", "оформление по ТК РФ", "ДМС", "гибкий график", "удалённая работа", "офис в центре", "конкурентная зарплата", "белая зарплата", "карьерный рост", "печеньки", названия компаний и городов.
6. НЕ дублируй одинаковые термины внутри одной вакансии (если термин встретился и в требованиях, и в плюсах, оставь "required") и обязательно верни объект результата для КАЖДОГО vacancyId из входа.`;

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
          skills: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                term: {
                  type: Type.STRING,
                  description: 'Normalized concise skill/task/domain/quality term (1-4 words).',
                },
                category: {
                  type: Type.STRING,
                  enum: ['tech', 'tasks', 'domain', 'soft'],
                  description: 'tech | tasks | domain | soft',
                },
                priority: {
                  type: Type.STRING,
                  enum: ['required', 'plus'],
                  description: 'required for mandatory/core requirements, plus for nice-to-have.',
                },
              },
              required: ['term', 'category', 'priority'],
            },
            description:
              'Complete deduplicated list of all extracted skills, tasks, domains, and soft qualities.',
          },
        },
        required: ['vacancyId', 'skills'],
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
  skillsById: Map<string, ExtractedSkillItem[]>;
  failedIds: Map<string, string>;
  emptyIds: Set<string>;
  cachedCount: number;
  usedFallbackModel: boolean;
  abortedEarlyReason?: string;
}

export interface ExtractionProgressInfo {
  message: string;
  current: number;
  total: number;
}

interface BatchExtractionResponse {
  results?: Array<{
    vacancyId?: string;
    skills?: Array<{
      term?: string;
      category?: string;
      priority?: string;
    }>;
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

function isGeoOrRegionError(errorMessage: string): boolean {
  return (
    /user\s+location\s+is\s+not\s+supported/i.test(errorMessage) ||
    /location\s+is\s+not\s+supported/i.test(errorMessage) ||
    /region.*not\s+supported/i.test(errorMessage) ||
    /country.*not\s+supported/i.test(errorMessage) ||
    (errorMessage.includes('FAILED_PRECONDITION') && /location|region|country/i.test(errorMessage))
  );
}

function isKeyOrAuthError(errorMessage: string): boolean {
  return (
    errorMessage.includes('API_KEY_INVALID') ||
    /api\s+key\s+not\s+valid/i.test(errorMessage) ||
    errorMessage.includes('PERMISSION_DENIED') ||
    errorMessage.includes('UNAUTHENTICATED') ||
    errorMessage.includes('401') ||
    errorMessage.includes('403') ||
    errorMessage.includes('GEMINI_API_KEY не настроен')
  );
}

/**
 * Fatal account/environment errors that will fail identically on every subsequent batch
 * (invalid API key, geo/region restriction, or all models' daily quotas exhausted).
 */
export function isFatalRunStoppingError(errorMessage: string): boolean {
  return (
    isGeoOrRegionError(errorMessage) ||
    isKeyOrAuthError(errorMessage) ||
    errorMessage.includes('Ошибка региона Gemini API') ||
    errorMessage.includes('Ошибка доступа к Gemini API') ||
    errorMessage.includes('суточная квота обеих моделей')
  );
}

function mapGeminiErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (isGeoOrRegionError(message)) {
    return 'Ошибка региона Gemini API: доступ из текущего региона ограничен Google. Разбор сразу остановлен — все вакансии и теги hh.ru сохранены.';
  }
  if (isKeyOrAuthError(message)) {
    return 'Ошибка доступа к Gemini API: неверный или ограниченный ключ (Settings → Secrets). Разбор сразу остановлен — все вакансии и теги hh.ru сохранены.';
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
): Promise<Map<string, ExtractedSkillItem[]>> {
  let lastError: unknown;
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
      const resultMap = new Map<string, ExtractedSkillItem[]>();

      for (const entry of parsed.results ?? []) {
        if (!entry.vacancyId) continue;
        const dedupByLower = new Map<string, ExtractedSkillItem>();

        for (const rawSkill of entry.skills ?? []) {
          const term = normalizeKeywordDisplay(String(rawSkill?.term ?? ''));
          if (!term || term.length < 2 || term.length > 72) continue;
          const lower = term.toLowerCase();
          const category: SkillCategory = isValidCategory(rawSkill?.category)
            ? rawSkill.category
            : 'tech';
          const priority: SkillPriority = isValidPriority(rawSkill?.priority)
            ? rawSkill.priority
            : 'required';

          const existing = dedupByLower.get(lower);
          if (!existing) {
            dedupByLower.set(lower, { term, category, priority });
          } else if (existing.priority === 'plus' && priority === 'required') {
            dedupByLower.set(lower, { ...existing, priority: 'required' });
          }
        }

        resultMap.set(String(entry.vacancyId), Array.from(dedupByLower.values()));
      }

      return resultMap;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);

      // Fatal key or region errors: stop immediately, do NOT retry or try other models
      if (isGeoOrRegionError(msg) || isKeyOrAuthError(msg)) {
        throw err;
      }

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
): Promise<{ resultMap: Map<string, ExtractedSkillItem[]>; usedFallback: boolean }> {
  const payload = batch.map((item) => ({
    vacancyId: item.id,
    title: item.title,
    description: item.descriptionText.slice(0, MAX_DESC_CHARS),
  }));

  const prompt = `Прочитай полный текст каждой вакансии от начала до конца и извлеки ВСЕ конкретные навыки, технологии, рабочие задачи, предметную область и личные качества с указанием category (tech/tasks/domain/soft) и priority (required/plus) в JSON-формате.\n\n${JSON.stringify(payload)}`;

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
      const resultMap = await runBatchWithModel(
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

      // Auth or region errors apply to every model — abort immediately without wasting calls
      if (isGeoOrRegionError(msg) || isKeyOrAuthError(msg)) {
        break;
      }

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
  signal?: AbortSignal,
  onIncrementalUpdate?: (
    skillsById: Map<string, ExtractedSkillItem[]>,
    failedIds: Map<string, string>
  ) => void
): Promise<ExtractionBatchOutcome> {
  ensureCacheLoaded();

  const keywordsById = new Map<string, string[]>();
  const skillsById = new Map<string, ExtractedSkillItem[]>();
  const failedIds = new Map<string, string>();
  const emptyIds = new Set<string>();
  let cachedCount = 0;
  let usedFallbackModel = false;
  let abortedEarlyReason: string | undefined;

  if (vacancies.length === 0) {
    return {
      keywordsById,
      skillsById,
      failedIds,
      emptyIds,
      cachedCount: 0,
      usedFallbackModel: false,
    };
  }

  // Step 1: Resolve empty descriptions & cache hits before touching Gemini
  const toAnalyze: ExtractInputItem[] = [];
  const itemHashes = new Map<string, string>();
  const now = Date.now();

  for (const v of vacancies) {
    if (!v.descriptionText.trim()) {
      emptyIds.add(v.id);
      keywordsById.set(v.id, []);
      skillsById.set(v.id, []);
      continue;
    }

    const hash = computeContentHash(v);
    itemHashes.set(v.id, hash);

    const cached = keywordCache.get(v.id);
    if (
      cached &&
      cached.hash === hash &&
      cached.skills.length > 0 &&
      now - cached.cachedAt < CACHE_TTL_MS
    ) {
      skillsById.set(v.id, cached.skills);
      keywordsById.set(
        v.id,
        cached.skills.map((s) => s.term)
      );
      cachedCount += 1;
    } else {
      toAnalyze.push(v);
    }
  }

  if (cachedCount > 0) {
    onIncrementalUpdate?.(skillsById, failedIds);
  }

  if (toAnalyze.length === 0) {
    onProgress?.({
      message: `Все ${cachedCount} вакансий уже есть в кэше — запрос к Gemini не потребовался.`,
      current: 1,
      total: 1,
    });
    return {
      keywordsById,
      skillsById,
      failedIds,
      emptyIds,
      cachedCount,
      usedFallbackModel: false,
    };
  }

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch (err) {
    const msg = mapGeminiErrorMessage(err);
    for (const v of toAnalyze) {
      failedIds.set(v.id, msg);
    }
    return {
      keywordsById,
      skillsById,
      failedIds,
      emptyIds,
      cachedCount,
      usedFallbackModel: false,
      abortedEarlyReason: msg,
    };
  }

  const recordBatchResults = (
    items: ExtractInputItem[],
    resultMap: Map<string, ExtractedSkillItem[]>,
    missedBucket: ExtractInputItem[]
  ): boolean => {
    let wroteAny = false;
    for (const item of items) {
      const list = resultMap.get(item.id);
      if (list && list.length > 0) {
        skillsById.set(item.id, list);
        keywordsById.set(
          item.id,
          list.map((s) => s.term)
        );
        const hash = itemHashes.get(item.id);
        if (hash) {
          keywordCache.set(item.id, { hash, skills: list, cachedAt: Date.now() });
          wroteAny = true;
        }
      } else {
        missedBucket.push(item);
      }
    }
    if (wroteAny) {
      // Persist cache IMMEDIATELY after every batch so clicking "Stop" never loses AI work
      persistCacheToDisk();
    }
    return wroteAny;
  };

  const batches = buildDynamicBatches(toAnalyze);
  const totalBatches = batches.length;
  const missedForRetry: ExtractInputItem[] = [];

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

      if (usedFallback) usedFallbackModel = true;
      recordBatchResults(batch, resultMap, missedForRetry);
      onIncrementalUpdate?.(skillsById, failedIds);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      const errMsg = err instanceof Error ? err.message : mapGeminiErrorMessage(err);

      // Immediately stop ALL remaining batches on fatal key/region/all-daily-quota error
      if (isFatalRunStoppingError(errMsg)) {
        abortedEarlyReason = errMsg;
        for (let restIdx = batchIndex; restIdx < totalBatches; restIdx++) {
          for (const item of batches[restIdx]) {
            failedIds.set(item.id, errMsg);
          }
        }
        onIncrementalUpdate?.(skillsById, failedIds);
        break;
      }

      // If a batch failed with a non-fatal error (e.g. JSON truncation / TPM spike), split in half once
      if (batch.length > 4) {
        const mid = Math.ceil(batch.length / 2);
        const subBatches = [batch.slice(0, mid), batch.slice(mid)];
        let hitFatalInSub = false;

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
            recordBatchResults(sub, resultMap, missedForRetry);
            onIncrementalUpdate?.(skillsById, failedIds);
          } catch (subErr) {
            if ((subErr as Error)?.name === 'AbortError') throw subErr;
            const subMsg =
              subErr instanceof Error ? subErr.message : mapGeminiErrorMessage(subErr);
            if (isFatalRunStoppingError(subMsg)) {
              abortedEarlyReason = subMsg;
              hitFatalInSub = true;
              for (const item of sub) failedIds.set(item.id, subMsg);
              for (let remSub = sIdx + 1; remSub < subBatches.length; remSub++) {
                for (const item of subBatches[remSub]) failedIds.set(item.id, subMsg);
              }
              for (let restIdx = batchIndex + 1; restIdx < totalBatches; restIdx++) {
                for (const item of batches[restIdx]) failedIds.set(item.id, subMsg);
              }
              onIncrementalUpdate?.(skillsById, failedIds);
              break;
            }
            for (const item of sub) {
              failedIds.set(item.id, subMsg);
            }
          }
        }
        if (hitFatalInSub) break;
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

  // Targeted single retry for vacancies omitted or returned empty (skipped if fatal error occurred)
  if (missedForRetry.length > 0 && failedIds.size === 0 && !abortedEarlyReason) {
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

        if (usedFallback) usedFallbackModel = true;
        const stillMissed: ExtractInputItem[] = [];
        recordBatchResults(rBatch, resultMap, stillMissed);
        for (const item of stillMissed) {
          keywordsById.set(item.id, []);
          skillsById.set(item.id, []);
          emptyIds.add(item.id);
        }
        onIncrementalUpdate?.(skillsById, failedIds);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        const errMsg = err instanceof Error ? err.message : mapGeminiErrorMessage(err);
        for (const item of rBatch) {
          failedIds.set(item.id, errMsg);
        }
        if (isFatalRunStoppingError(errMsg)) {
          abortedEarlyReason = errMsg;
          for (let rem = rIdx + 1; rem < retryBatches.length; rem++) {
            for (const item of retryBatches[rem]) failedIds.set(item.id, errMsg);
          }
          break;
        }
      }
    }
  } else {
    for (const item of missedForRetry) {
      keywordsById.set(item.id, []);
      skillsById.set(item.id, []);
      emptyIds.add(item.id);
    }
  }

  return {
    keywordsById,
    skillsById,
    failedIds,
    emptyIds,
    cachedCount,
    usedFallbackModel,
    abortedEarlyReason,
  };
}
