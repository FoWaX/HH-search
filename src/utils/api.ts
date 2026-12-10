import type {
  AreaOption,
  CollectRequest,
  CollectStreamEvent,
  ManualVacancyInput,
  SuggestItem,
  VacancyRecord,
} from '../types';

export async function fetchAreas(): Promise<AreaOption[]> {
  const res = await fetch('/api/hh/areas');
  if (!res.ok) {
    throw new Error('Не удалось загрузить список регионов hh.ru.');
  }
  const data = (await res.json()) as { areas?: AreaOption[] };
  return data.areas ?? [];
}

export async function fetchTitleSuggestions(
  text: string,
  signal?: AbortSignal
): Promise<SuggestItem[]> {
  const trimmed = text.trim();
  if (trimmed.length < 2) return [];
  const res = await fetch(`/api/hh/suggests?text=${encodeURIComponent(trimmed)}`, {
    signal,
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { items?: SuggestItem[] };
  return data.items ?? [];
}

export async function streamCollectVacancies(
  payload: CollectRequest,
  onEvent: (event: CollectStreamEvent) => void,
  signal: AbortSignal
): Promise<void> {
  const res = await fetch('/api/hh/collect-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errData.error || `Ошибка сервера (${res.status}).`);
  }

  if (!res.body) {
    throw new Error('Сервер не вернул поток данных.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const part of parts) {
      const lines = part.split('\n');
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const jsonStr = line.slice(6).trim();
        if (!jsonStr) continue;
        try {
          const event = JSON.parse(jsonStr) as CollectStreamEvent;
          onEvent(event);
        } catch {
          // Ignore malformed SSE fragment
        }
      }
    }
  }
}

export async function analyzeManualVacancies(
  vacancies: ManualVacancyInput[]
): Promise<VacancyRecord[]> {
  const res = await fetch('/api/analyze/manual', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vacancies }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    vacancies?: VacancyRecord[];
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || `Ошибка анализа (${res.status}).`);
  }

  return data.vacancies ?? [];
}
