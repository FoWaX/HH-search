import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const MODEL_NAME = 'gemini-4-hydrogen';

let cachedClient: GoogleGenAI | null = null;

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
Твоя задача: для каждой переданной вакансии извлечь из текста описания и требований список КОНКРЕТНЫХ профессиональных ключевых слов и словосочетаний для сводной таблицы востребованных навыков.

Строгие правила извлечения:
1. Каждый элемент массива — ровно одно слово или короткое словосочетание (1–3 слова), описывающее конкретный навык, технологию, инструмент, платформу, методику, доменную компетенцию, язык или измеримое профессиональное требование.
   Хорошие примеры: "SQL", "Python", "TypeScript", "React", "PostgreSQL", "Docker", "Git", "Figma", "Power BI", "Excel", "Сводные таблицы", "A/B-тестирование", "REST API", "Юнит-экономика", "Английский B2", "B2B-продажи", "1С:Предприятие", "Яндекс.Метрика", "Google Analytics", "Agile", "Управление командой", "Проведение интервью", "CRM-системы", "Финансовое моделирование".
2. Нормализуй написание в именительном падеже и едином каноническом регистре (например, "знание SQL и написание запросов" -> "SQL"; "опыт работы с гитом" -> "Git"; "владение Figma" -> "Figma"; "навыки ведения переговоров" -> "Ведение переговоров").
3. НЕ включай общую HR-воду, условия труда и бессодержательные штампы: "дружный коллектив", "оформление по ТК РФ", "ДМС", "гибкий график", "удалённая работа", "офис в центре", "конкурентная зарплата", "опыт работы", "ответственность", "внимательность", "стрессоустойчивость", "коммуникабельность", "желание развиваться", названия компаний и городов.
4. НЕ дублируй одинаковые навыки внутри одной вакансии. Возвращай от 6 до 22 наиболее значимых навыков на вакансию (в зависимости от полноты описания). Если текст описания почти пустой — верни столько реальных навыков, сколько есть в тексте.
5. Сохраняй точный vacancyId для каждой вакансии из входа.`;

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
            description: 'Deduplicated list of concise skills, tools, technologies, and concrete requirements.',
          },
        },
        required: ['vacancyId', 'keywords'],
      },
    },
  },
  required: ['results'],
};

interface ExtractInputItem {
  id: string;
  title: string;
  descriptionText: string;
}

interface BatchExtractionResponse {
  results?: Array<{
    vacancyId?: string;
    keywords?: string[];
  }>;
}

function normalizeKeywordDisplay(raw: string): string {
  const cleaned = raw
    .replace(/^[\s•\-–—*]+/, '')
    .replace(/[\s.,;:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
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

function mapGeminiErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') || message.includes('403')) {
    return 'Ошибка доступа к Gemini API (проверьте ключ в Settings → Secrets).';
  }
  if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
    return 'Превышен лимит запросов к Gemini API. Попробуйте уменьшить количество вакансий или повторите через минуту.';
  }
  return `Ошибка ИИ-анализа описаний: ${message}`;
}

async function runSingleBatch(
  ai: GoogleGenAI,
  batch: ExtractInputItem[],
  signal?: AbortSignal
): Promise<Map<string, string[]>> {
  const payload = batch.map((item) => ({
    vacancyId: item.id,
    title: item.title,
    description: item.descriptionText.slice(0, 2600),
  }));

  const prompt = `Проанализируй следующие вакансии и извлеки из их текстов ключевые навыки, инструменты и требования в JSON-формате.\n\n${JSON.stringify(payload)}`;

  let lastError: unknown;
  for (let attempt = 0; attempt <= 2; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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
          if (!normalized || normalized.length < 2 || normalized.length > 64) continue;
          const lower = normalized.toLowerCase();
          if (seenLower.has(lower)) continue;
          seenLower.add(lower);
          cleanedList.push(normalized);
        }
        resultMap.set(String(entry.vacancyId), cleanedList);
      }

      return resultMap;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('RESOURCE_EXHAUSTED');
      if (isRetryable && attempt < 2) {
        const delayMs = attempt === 0 ? 4000 : 10000;
        await sleep(delayMs, signal);
        continue;
      }
      break;
    }
  }

  throw new Error(mapGeminiErrorMessage(lastError));
}

export async function extractKeywordsForVacancies(
  vacancies: ExtractInputItem[],
  onBatchComplete?: (completedBatches: number, totalBatches: number) => void,
  signal?: AbortSignal
): Promise<Map<string, string[]>> {
  const ai = getGeminiClient();
  const combined = new Map<string, string[]>();
  // Pack up to 20 vacancies per call to stay comfortably inside Free Tier RPM limits
  const batchSize = 20;
  const batches: ExtractInputItem[][] = [];

  for (let i = 0; i < vacancies.length; i += batchSize) {
    batches.push(vacancies.slice(i, i + batchSize));
  }

  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (batchIndex > 0) {
      await sleep(3000, signal);
    }
    const batchResult = await runSingleBatch(ai, batches[batchIndex], signal);
    for (const [id, keywords] of batchResult.entries()) {
      combined.set(id, keywords);
    }
    onBatchComplete?.(batchIndex + 1, batches.length);
  }

  return combined;
}
