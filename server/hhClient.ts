import type { AreaOption, VacancyRecord, VacancySource } from '../src/types.ts';

const HH_API_BASE = 'https://api.hh.ru';
const HH_WEB_BASE = 'https://hh.ru';

const POPULAR_AREAS: AreaOption[] = [
  { id: '113', name: 'Россия (вся)' },
  { id: '1', name: 'Москва' },
  { id: '2', name: 'Санкт-Петербург' },
  { id: '3', name: 'Екатеринбург' },
  { id: '4', name: 'Новосибирск' },
  { id: '88', name: 'Казань' },
  { id: '66', name: 'Нижний Новгород' },
  { id: '78', name: 'Самара' },
  { id: '53', name: 'Краснодар' },
  { id: '76', name: 'Ростов-на-Дону' },
  { id: '99', name: 'Уфа' },
  { id: '54', name: 'Красноярск' },
  { id: '26', name: 'Воронеж' },
  { id: '16', name: 'Беларусь' },
  { id: '40', name: 'Казахстан' },
];

const EXPERIENCE_LABELS_RU: Record<string, string> = {
  noExperience: 'Нет опыта',
  between1And3: 'От 1 года до 3 лет',
  between3And6: 'От 3 до 6 лет',
  moreThan6: 'Более 6 лет',
};

const WORK_FORMAT_LABELS_RU: Record<string, string> = {
  REMOTE: 'Удалённо',
  HYBRID: 'Гибрид',
  ON_SITE: 'На месте работодателя',
  FIELD_WORK: 'Разъездной',
};

export class HhApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'HhApiError';
    this.status = status;
    this.code = code;
  }
}

interface HhSalary {
  from?: number | null;
  to?: number | null;
  currency?: string | null;
  currencyCode?: string | null;
  gross?: boolean | null;
  noCompensation?: boolean;
}

interface HhAreaNode {
  id: string;
  name: string;
  areas?: HhAreaNode[];
}

interface HhWebVacancy {
  vacancyId?: number | string;
  id?: number | string;
  name?: string;
  description?: string;
  company?: { name?: string; visibleName?: string };
  area?: { id?: number | string; name?: string };
  compensation?: HhSalary | null;
  workExperience?: string;
  workFormats?: Array<{ workFormatsElement?: string[] }>;
  publicationTimeIso?: string;
  keySkills?: Array<string | { name?: string }>;
  professionalRoleIds?: Array<number | string>;
}

interface HhLuxState {
  vacancySearchResult?: {
    vacancies?: HhWebVacancy[];
    totalResults?: number;
  };
  vacancyView?: {
    vacancyFull?: {
      vacancy?: HhWebVacancy;
    };
  };
}

function getWebHeaders(): Record<string, string> {
  return {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
    'Cache-Control': 'no-cache',
  };
}

function getApiHeaders(): Record<string, string> {
  const userAgent =
    process.env.HH_USER_AGENT?.trim() ||
    'VakansiyaScan/1.0 (analytics@vakansiyascan.local)';
  const headers: Record<string, string> = {
    'HH-User-Agent': userAgent,
    'User-Agent': userAgent,
    Accept: 'application/json',
  };
  const token = process.env.HH_ACCESS_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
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

function decodeHtmlTemplateEntities(raw: string): string {
  return raw
    .replace(/&#34;/g, '"')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function extractLuxInitialState(html: string): HhLuxState | null {
  const match = html.match(
    /<template[^>]*id=["']HH-Lux-InitialState["'][^>]*>([\s\S]*?)<\/template>/i
  );
  if (!match?.[1]) return null;
  try {
    return JSON.parse(decodeHtmlTemplateEntities(match[1])) as HhLuxState;
  } catch {
    return null;
  }
}

async function fetchHhWebHtml(
  pathWithQuery: string,
  signal?: AbortSignal,
  retries = 2
): Promise<string> {
  if (!pathWithQuery.startsWith('/')) {
    throw new Error('Invalid hh.ru web path');
  }
  const url = `${HH_WEB_BASE}${pathWithQuery}`;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: getWebHeaders(),
        redirect: 'follow',
        signal,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') throw err;
      if (attempt < retries) {
        await sleep(600 * (attempt + 1), signal);
        continue;
      }
      throw new HhApiError(
        'Не удалось подключиться к hh.ru. Проверьте соединение или воспользуйтесь вкладкой «Вручную».',
        503,
        'NETWORK_ERROR'
      );
    }

    if (response.ok) {
      const html = await response.text();
      if (
        html.includes('hhcaptcha') &&
        !html.includes('HH-Lux-InitialState') &&
        !html.includes('vacancy-description')
      ) {
        throw new HhApiError(
          'Сайт hh.ru временно запросил проверку капчи. Попробуйте уменьшить количество вакансий, повторить чуть позже или добавить текст во вкладке «Вручную».',
          403,
          'CAPTCHA_REQUIRED'
        );
      }
      return html;
    }

    if (response.status === 404) {
      throw new HhApiError(
        'Вакансия не найдена или удалена с hh.ru.',
        404,
        'NOT_FOUND'
      );
    }

    if ((response.status === 429 || response.status >= 500) && attempt < retries) {
      await sleep(900 * (attempt + 1), signal);
      continue;
    }

    if (response.status === 403) {
      throw new HhApiError(
        'Сайт hh.ru временно ограничил доступ к странице (403). Попробуйте повторить чуть позже или добавить вакансии во вкладке «Вручную».',
        403,
        'FORBIDDEN'
      );
    }

    throw new HhApiError(
      `Ошибка загрузки страницы hh.ru (код ${response.status}).`,
      response.status,
      'HH_HTTP_ERROR'
    );
  }

  throw new HhApiError('Превышено число попыток загрузки hh.ru.', 503, 'RETRY_EXHAUSTED');
}

/**
 * Strictly extracts numeric hh.ru vacancy IDs from URLs or plain ID strings.
 * Prevents arbitrary URL fetching by accepting only validated numeric IDs.
 */
export function parseHhVacancyIds(rawInput: string): string[] {
  const lines = rawInput
    .split(/[\n,;\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  const ids = new Set<string>();

  for (const token of lines) {
    if (/^\d{5,12}$/.test(token)) {
      ids.add(token);
      continue;
    }

    try {
      const normalized =
        token.startsWith('http://') || token.startsWith('https://')
          ? token
          : `https://${token}`;
      const parsedUrl = new URL(normalized);
      const hostname = parsedUrl.hostname.toLowerCase();
      const isHhHost =
        hostname === 'hh.ru' ||
        hostname.endsWith('.hh.ru') ||
        hostname === 'hh.kz' ||
        hostname.endsWith('.hh.kz') ||
        hostname === 'hh.by' ||
        hostname.endsWith('.hh.by') ||
        hostname === 'hh.uz' ||
        hostname.endsWith('.hh.uz') ||
        hostname === 'headhunter.kg' ||
        hostname.endsWith('.headhunter.kg');

      if (!isHhHost) {
        continue;
      }

      const match = parsedUrl.pathname.match(/\/vacancy\/(\d{5,12})(?:\/|$)/);
      if (match?.[1]) {
        ids.add(match[1]);
      }
    } catch {
      // Ignore invalid non-URL tokens
    }
  }

  return Array.from(ids);
}

const HTML_ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&laquo;': '«',
  '&raquo;': '»',
  '&mdash;': '—',
  '&ndash;': '–',
  '&bull;': '•',
  '&hellip;': '…',
};

export function stripHtmlToText(html: string): string {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/(p|div|h[1-6]|ul|ol)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(
      /&(nbsp|amp|lt|gt|quot|apos|laquo|raquo|mdash|ndash|bull|hellip|#39);/gi,
      (m) => HTML_ENTITIES[m.toLowerCase()] ?? ' '
    )
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ' ';
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  RUR: '₽',
  RUB: '₽',
  USD: '$',
  EUR: '€',
  KZT: '₸',
  BYR: 'Br',
  BYN: 'Br',
  UZS: 'сум',
};

function formatNumberRu(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function formatSalary(salary?: HhSalary | null): string {
  if (!salary || salary.noCompensation || (salary.from == null && salary.to == null)) {
    return 'Не указана';
  }
  const code = salary.currencyCode || salary.currency || '';
  const currency = CURRENCY_SYMBOLS[code] || code || '₽';
  const grossNote =
    salary.gross === false ? ' на руки' : salary.gross === true ? ' до вычета' : '';

  if (salary.from != null && salary.to != null) {
    return `${formatNumberRu(salary.from)} – ${formatNumberRu(salary.to)} ${currency}${grossNote}`;
  }
  if (salary.from != null) {
    return `от ${formatNumberRu(salary.from)} ${currency}${grossNote}`;
  }
  return `до ${formatNumberRu(salary.to!)} ${currency}${grossNote}`;
}

let cachedAreas: { fetchedAt: number; areas: AreaOption[] } | null = null;

export async function getHhAreas(): Promise<AreaOption[]> {
  if (cachedAreas && Date.now() - cachedAreas.fetchedAt < 3600_000) {
    return cachedAreas.areas;
  }

  try {
    const res = await fetch(`${HH_API_BASE}/areas`, {
      method: 'GET',
      headers: getApiHeaders(),
    });
    if (!res.ok) return POPULAR_AREAS;
    const tree = (await res.json()) as HhAreaNode[];
    const seen = new Set<string>(POPULAR_AREAS.map((a) => a.id));
    const regions: AreaOption[] = [];
    const cities: AreaOption[] = [];

    const priorityCountries = tree.filter((c) => ['113', '16', '40'].includes(c.id));
    const roots = priorityCountries.length > 0 ? priorityCountries : tree.slice(0, 3);

    for (const country of roots) {
      if (!seen.has(country.id)) {
        seen.add(country.id);
        regions.push({ id: country.id, name: country.name });
      }
      for (const region of country.areas ?? []) {
        if (!seen.has(region.id)) {
          seen.add(region.id);
          regions.push({
            id: region.id,
            name: region.name,
            parentName: country.id === '113' ? undefined : country.name,
          });
        }
        for (const city of region.areas ?? []) {
          if (!seen.has(city.id)) {
            seen.add(city.id);
            cities.push({
              id: city.id,
              name: city.name,
              parentName: region.name,
            });
          }
        }
      }
    }

    regions.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    cities.sort((a, b) => a.name.localeCompare(b.name, 'ru'));

    const combined = [...POPULAR_AREAS, ...regions, ...cities];
    cachedAreas = { fetchedAt: Date.now(), areas: combined };
    return combined;
  } catch {
    return POPULAR_AREAS;
  }
}

export async function getHhTitleSuggestions(
  text: string
): Promise<Array<{ text: string; kind: 'position' | 'keyword' }>> {
  const cleaned = text.trim();
  if (cleaned.length < 2) return [];

  const encoded = encodeURIComponent(cleaned);
  const headers = getApiHeaders();

  const [posRes, kwRes] = await Promise.allSettled([
    fetch(`${HH_API_BASE}/suggests/positions?text=${encoded}`, { headers }),
    fetch(`${HH_API_BASE}/suggests/vacancy_search_keyword?text=${encoded}`, { headers }),
  ]);

  const seen = new Set<string>();
  const results: Array<{ text: string; kind: 'position' | 'keyword' }> = [];

  const addItems = (
    items: Array<{ text?: string }> | undefined,
    kind: 'position' | 'keyword'
  ) => {
    for (const item of items ?? []) {
      const label = item.text?.trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ text: label, kind });
    }
  };

  if (posRes.status === 'fulfilled' && posRes.value.ok) {
    const data = (await posRes.value.json().catch(() => ({}))) as {
      items?: Array<{ text?: string }>;
    };
    addItems(data.items, 'position');
  }

  if (kwRes.status === 'fulfilled' && kwRes.value.ok) {
    const data = (await kwRes.value.json().catch(() => ({}))) as {
      items?: Array<{ text?: string }>;
    };
    addItems(data.items, 'keyword');
  }

  return results.slice(0, 12);
}

function extractSearchIdsFromHtml(html: string): { ids: string[]; totalFound: number } {
  const state = extractLuxInitialState(html);
  const items = state?.vacancySearchResult?.vacancies;
  if (Array.isArray(items) && items.length > 0) {
    const ids = Array.from(
      new Set(
        items
          .map((v) => String(v.vacancyId ?? v.id ?? '').trim())
          .filter((id) => /^\d{5,12}$/.test(id))
      )
    );
    return {
      ids,
      totalFound: state?.vacancySearchResult?.totalResults ?? ids.length,
    };
  }

  // Fallback: extract vacancy links directly from HTML markup
  const ids = Array.from(
    new Set(
      [...html.matchAll(/\/vacancy\/(\d{5,12})/g)]
        .map((m) => m[1])
        .filter(Boolean)
    )
  );
  return { ids, totalFound: ids.length };
}

export async function searchVacancyIds(
  params: {
    query: string;
    areaIds?: string[];
    experience?: string;
    remoteOnly?: boolean;
    limit: number;
  },
  signal?: AbortSignal
): Promise<{ ids: string[]; totalFound: number }> {
  const safeLimit = Math.min(Math.max(1, params.limit), 50);
  const validAreaIds = (params.areaIds ?? []).filter((id) => /^\d+$/.test(id));

  const buildQuery = (page: number) => {
    const queryParams = new URLSearchParams();
    queryParams.set('text', params.query.trim());
    queryParams.set('items_on_page', String(Math.max(20, safeLimit)));
    if (page > 0) {
      queryParams.set('page', String(page));
    }

    for (const id of validAreaIds) {
      queryParams.append('area', id);
    }

    if (
      params.experience &&
      ['noExperience', 'between1And3', 'between3And6', 'moreThan6'].includes(
        params.experience
      )
    ) {
      queryParams.set('experience', params.experience);
    }
    if (params.remoteOnly) {
      queryParams.set('schedule', 'remote');
    }
    return queryParams.toString();
  };

  const collected = new Set<string>();
  let totalFound = 0;

  for (let page = 0; page < 2 && collected.size < safeLimit; page++) {
    const html = await fetchHhWebHtml(`/search/vacancy?${buildQuery(page)}`, signal);
    const parsed = extractSearchIdsFromHtml(html);
    if (page === 0) {
      totalFound = parsed.totalFound;
    }
    if (parsed.ids.length === 0) break;
    for (const id of parsed.ids) {
      collected.add(id);
      if (collected.size >= safeLimit) break;
    }
    if (collected.size >= totalFound) break;
  }

  return {
    ids: Array.from(collected).slice(0, safeLimit),
    totalFound,
  };
}

function parseVacancyFallbackFromHtml(
  id: string,
  html: string,
  source: VacancySource,
  sourceParentId?: string
): VacancyRecord {
  let title = '';
  let company = 'Компания не указана';
  let areaName = 'Регион не указан';
  let descriptionHtml = '';

  // Try schema.org JobPosting JSON-LD
  const ldMatches = [
    ...html.matchAll(
      /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
    ),
  ];
  for (const m of ldMatches) {
    try {
      const parsed = JSON.parse(m[1]) as {
        '@type'?: string;
        title?: string;
        description?: string;
        hiringOrganization?: { name?: string };
        jobLocation?: { address?: { addressLocality?: string } };
      };
      if (parsed['@type'] === 'JobPosting') {
        if (parsed.title) title = parsed.title.trim();
        if (parsed.description) descriptionHtml = parsed.description;
        if (parsed.hiringOrganization?.name) company = parsed.hiringOrganization.name.trim();
        if (parsed.jobLocation?.address?.addressLocality) {
          areaName = parsed.jobLocation.address.addressLocality.trim();
        }
        break;
      }
    } catch {
      // Ignore malformed JSON-LD block
    }
  }

  if (!title) {
    const titleMatch = html.match(/data-qa=["']vacancy-title["'][^>]*>([\s\S]*?)<\/h1>/i);
    if (titleMatch?.[1]) {
      title = stripHtmlToText(titleMatch[1]).trim();
    }
  }

  if (!descriptionHtml) {
    const descMatch = html.match(
      /data-qa=["']vacancy-description["'][^>]*>([\s\S]*?)<\/div>/i
    );
    if (descMatch?.[1]) descriptionHtml = descMatch[1];
  }

  const skillTags = Array.from(
    new Set(
      [...html.matchAll(/data-qa=["']skills-element["'][^>]*>([\s\S]*?)<\/li>/gi)]
        .map((m) => stripHtmlToText(m[1]).trim())
        .filter((s) => s.length > 0 && s.length < 80)
    )
  );

  const descriptionText = stripHtmlToText(descriptionHtml);

  // Never silently emit an empty placeholder vacancy when the page was not recognized
  if (!descriptionText && skillTags.length === 0) {
    throw new HhApiError(
      `Страница вакансии #${id} на hh.ru не распознана (нет описания и тегов).`,
      422,
      'UNRECOGNIZED_PAGE'
    );
  }

  return {
    id,
    title: title || `Вакансия #${id}`,
    company,
    areaName,
    salaryText: 'Не указана',
    experience: 'Не указан',
    schedule: '',
    publishedAt: '',
    url: `${HH_WEB_BASE}/vacancy/${id}`,
    source,
    sourceParentId,
    descriptionText,
    hhTags: skillTags,
    extractedKeywords: [],
  };
}

export async function fetchVacancyDetail(
  id: string,
  source: VacancySource,
  sourceParentId?: string,
  signal?: AbortSignal
): Promise<{ record: VacancyRecord; roleIds: string[]; areaId?: string }> {
  if (!/^\d{5,12}$/.test(id)) {
    throw new HhApiError(`Некорректный ID вакансии: ${id}`, 400, 'INVALID_ID');
  }

  const html = await fetchHhWebHtml(`/vacancy/${id}`, signal);
  const state = extractLuxInitialState(html);
  const v = state?.vacancyView?.vacancyFull?.vacancy;

  if (!v) {
    return {
      record: parseVacancyFallbackFromHtml(id, html, source, sourceParentId),
      roleIds: [],
      areaId: undefined,
    };
  }

  const hhTags = Array.from(
    new Set(
      (v.keySkills ?? [])
        .map((item) => (typeof item === 'string' ? item : item?.name || '').trim())
        .filter(Boolean)
    )
  );

  const descriptionText = stripHtmlToText(v.description || '');
  if (!v.name && !descriptionText && hhTags.length === 0) {
    throw new HhApiError(
      `Страница вакансии #${id} на hh.ru вернула пустую структуру.`,
      422,
      'UNRECOGNIZED_PAGE'
    );
  }

  const roleIds = (v.professionalRoleIds ?? [])
    .map((r) => String(r).trim())
    .filter((r) => /^\d+$/.test(r));

  const formatLabels = Array.from(
    new Set(
      (v.workFormats ?? [])
        .flatMap((wf) => wf.workFormatsElement ?? [])
        .map((code) => WORK_FORMAT_LABELS_RU[code] || '')
        .filter(Boolean)
    )
  );

  const record: VacancyRecord = {
    id: String(v.vacancyId ?? v.id ?? id),
    title: v.name?.trim() || `Вакансия #${id}`,
    company:
      v.company?.visibleName?.trim() || v.company?.name?.trim() || 'Компания не указана',
    areaName: v.area?.name?.trim() || 'Регион не указан',
    salaryText: formatSalary(v.compensation),
    experience: EXPERIENCE_LABELS_RU[v.workExperience ?? ''] || 'Не указан',
    schedule: formatLabels.join(', '),
    publishedAt: v.publicationTimeIso || '',
    url: `${HH_WEB_BASE}/vacancy/${id}`,
    source,
    sourceParentId,
    descriptionText,
    hhTags,
    extractedKeywords: [],
  };

  return {
    record,
    roleIds,
    areaId: v.area?.id != null ? String(v.area.id) : undefined,
  };
}

interface HhRelatedShardResponse {
  resultsFound?: number;
  totalPages?: number;
  vacancies?: Array<{ vacancyId?: number | string; id?: number | string }>;
}

async function fetchNativeRelatedIds(
  vacancyId: string,
  maxCount: number,
  excludeIds: Set<string>,
  signal?: AbortSignal
): Promise<string[]> {
  const collected: string[] = [];
  const maxPages = maxCount > 6 ? 2 : 1;

  for (let page = 0; page < maxPages && collected.length < maxCount; page++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const url = `${HH_WEB_BASE}/shards/vacancy/related_vacancies?vacancyId=${vacancyId}&page=${page}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        ...getWebHeaders(),
        Accept: 'application/json',
      },
      signal,
    });
    if (!res.ok) break;
    const data = (await res.json().catch(() => null)) as HhRelatedShardResponse | null;
    const list = data?.vacancies ?? [];
    if (list.length === 0) break;

    for (const item of list) {
      const id = String(item.vacancyId ?? item.id ?? '').trim();
      if (/^\d{5,12}$/.test(id) && !excludeIds.has(id) && !collected.includes(id)) {
        collected.push(id);
        if (collected.length >= maxCount) break;
      }
    }
  }

  return collected;
}

export async function fetchSimilarVacancyIds(
  parent: VacancyRecord,
  roleIds: string[],
  areaId: string | undefined,
  maxCount: number,
  excludeIds: Set<string>,
  signal?: AbortSignal
): Promise<{ ids: string[]; usedFallback: boolean }> {
  const safeCount = Math.min(Math.max(1, maxCount), 10);

  // 1. Primary: hh.ru native "Похожие вакансии" JSON shard endpoint
  try {
    const nativeIds = await fetchNativeRelatedIds(
      parent.id,
      safeCount,
      excludeIds,
      signal
    );
    if (nativeIds.length > 0) {
      return { ids: nativeIds, usedFallback: false };
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
  }

  // 2. Fallback: search by professional_role + title + top official hh tag
  const titleWords = parent.title
    .replace(/[()[\]{}"«»/\\|–—,-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .slice(0, 4);

  const topSkill = parent.hhTags.find(
    (tag) =>
      tag.length <= 24 &&
      !titleWords.some((w) => w.toLowerCase() === tag.toLowerCase())
  );

  const searchTerms = topSkill
    ? [...titleWords.slice(0, 3), topSkill].join(' ')
    : titleWords.join(' ');

  if (!searchTerms && !roleIds[0]) {
    return { ids: [], usedFallback: true };
  }

  try {
    const queryParams = new URLSearchParams();
    if (searchTerms) queryParams.set('text', searchTerms);
    if (roleIds[0]) queryParams.set('professional_role', roleIds[0]);
    if (areaId && /^\d+$/.test(areaId)) queryParams.set('area', areaId);
    queryParams.set('items_on_page', String(Math.max(20, safeCount + 10)));

    const html = await fetchHhWebHtml(
      `/search/vacancy?${queryParams.toString()}`,
      signal,
      1
    );
    const parsed = extractSearchIdsFromHtml(html);
    const foundIds = parsed.ids
      .filter((id) => !excludeIds.has(id))
      .slice(0, safeCount);

    return { ids: foundIds, usedFallback: true };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    return { ids: [], usedFallback: true };
  }
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  delayMs: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const currentIndex = nextIndex++;
      results[currentIndex] = await worker(items[currentIndex], currentIndex);
      if (delayMs > 0 && nextIndex < items.length) {
        await sleep(delayMs, signal);
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => runWorker()
  );
  await Promise.all(workers);
  return results;
}
