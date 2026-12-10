import type { SkillStat, VacancyRecord, VacancySource } from '../types';

const SKILL_ALIASES: Record<string, string> = {
  'django framework': 'django',
  'apache kafka': 'kafka',
  'apache airflow': 'airflow',
  'apache spark': 'spark',
  'ms excel': 'excel',
  'microsoft excel': 'excel',
  'ms sql': 'ms sql server',
  'ms powerpoint': 'powerpoint',
  'microsoft powerpoint': 'powerpoint',
  'ms word': 'word',
  'microsoft word': 'word',
  'ms power bi': 'power bi',
  postgres: 'postgresql',
  js: 'javascript',
  ts: 'typescript',
  'react.js': 'react',
  reactjs: 'react',
  'vue.js': 'vue',
  vuejs: 'vue',
  'node.js': 'nodejs',
  'next.js': 'nextjs',
  k8s: 'kubernetes',
  ml: 'machine learning',
  'машинное обучение': 'machine learning',
  'a/b тесты': 'a/b тестирование',
  'a/b-тесты': 'a/b тестирование',
  'ab тестирование': 'a/b тестирование',
  'ab-тестирование': 'a/b тестирование',
  'ab тесты': 'a/b тестирование',
  'а/б тестирование': 'a/b тестирование',
  'а/б-тестирование': 'a/b тестирование',
  'ci/cd': 'ci/cd',
  cicd: 'ci/cd',
  'restful api': 'rest api',
  'rest': 'rest api',
  'английский язык': 'английский',
};

export function normalizeSkillKey(raw: string): string {
  const base = raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return SKILL_ALIASES[base] ?? base;
}

export function aggregateSkills(
  vacancies: VacancyRecord[],
  field: 'extractedKeywords' | 'hhTags',
  stopWords: Set<string>,
  minCount = 1,
  searchQuery = ''
): SkillStat[] {
  const totalVacancies = vacancies.length;
  if (totalVacancies === 0) return [];

  const buckets = new Map<
    string,
    {
      labelVotes: Map<string, number>;
      vacancyIds: Set<string>;
    }
  >();

  for (const vacancy of vacancies) {
    const rawList = vacancy[field] ?? [];
    for (const rawItem of rawList) {
      const cleaned = rawItem.trim();
      if (!cleaned) continue;
      const key = normalizeSkillKey(cleaned);
      if (!key || stopWords.has(key)) continue;

      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { labelVotes: new Map(), vacancyIds: new Set() };
        buckets.set(key, bucket);
      }
      bucket.vacancyIds.add(vacancy.id);
      bucket.labelVotes.set(cleaned, (bucket.labelVotes.get(cleaned) ?? 0) + 1);
    }
  }

  const normalizedQuery = normalizeSkillKey(searchQuery);
  const stats: SkillStat[] = [];

  for (const [normalized, bucket] of buckets.entries()) {
    const count = bucket.vacancyIds.size;
    if (count < minCount) continue;

    let bestLabel = normalized;
    let bestVotes = -1;
    for (const [candidate, votes] of bucket.labelVotes.entries()) {
      if (votes > bestVotes) {
        bestVotes = votes;
        bestLabel = candidate;
      }
    }

    if (normalizedQuery && !normalized.includes(normalizedQuery)) {
      continue;
    }

    stats.push({
      normalized,
      label: bestLabel,
      count,
      percent: Math.round((count / totalVacancies) * 100),
      vacancyIds: Array.from(bucket.vacancyIds),
    });
  }

  stats.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.label.localeCompare(b.label, 'ru');
  });

  return stats;
}

export interface ComparisonOverlapRow {
  normalized: string;
  label: string;
  textCount: number;
  textPercent: number;
  tagCount: number;
  tagPercent: number;
  vacancyIds: string[];
}

export interface SkillComparisonResult {
  both: ComparisonOverlapRow[];
  textOnly: SkillStat[];
  tagsOnly: SkillStat[];
  overlapRate: number;
}

export function computeSkillComparison(
  textStats: SkillStat[],
  tagStats: SkillStat[]
): SkillComparisonResult {
  const tagMap = new Map<string, SkillStat>();
  for (const tag of tagStats) {
    tagMap.set(tag.normalized, tag);
  }

  const textMap = new Map<string, SkillStat>();
  for (const kw of textStats) {
    textMap.set(kw.normalized, kw);
  }

  const both: ComparisonOverlapRow[] = [];
  const textOnly: SkillStat[] = [];
  const tagsOnly: SkillStat[] = [];

  for (const kw of textStats) {
    const matchedTag = tagMap.get(kw.normalized);
    if (matchedTag) {
      const mergedIds = Array.from(new Set([...kw.vacancyIds, ...matchedTag.vacancyIds]));
      both.push({
        normalized: kw.normalized,
        label: matchedTag.count >= kw.count ? matchedTag.label : kw.label,
        textCount: kw.count,
        textPercent: kw.percent,
        tagCount: matchedTag.count,
        tagPercent: matchedTag.percent,
        vacancyIds: mergedIds,
      });
    } else {
      textOnly.push(kw);
    }
  }

  for (const tag of tagStats) {
    if (!textMap.has(tag.normalized)) {
      tagsOnly.push(tag);
    }
  }

  both.sort((a, b) => {
    const totalA = a.textCount + a.tagCount;
    const totalB = b.textCount + b.tagCount;
    if (totalB !== totalA) return totalB - totalA;
    return a.label.localeCompare(b.label, 'ru');
  });

  const unionSize = both.length + textOnly.length + tagsOnly.length;
  const overlapRate = unionSize > 0 ? Math.round((both.length / unionSize) * 100) : 0;

  return {
    both,
    textOnly,
    tagsOnly,
    overlapRate,
  };
}

export function sourceLabelRu(source: VacancySource): string {
  switch (source) {
    case 'search':
      return 'Поиск';
    case 'url':
      return 'Ссылка';
    case 'similar':
      return 'Похожая';
    case 'manual':
      return 'Вручную';
  }
}
