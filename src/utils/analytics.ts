import type {
  SkillCategory,
  SkillPriority,
  SkillStat,
  SynonymRule,
  VacancyRecord,
  VacancySource,
} from '../types';

const BUILTIN_SKILL_ALIASES: Record<string, string> = {
  'django framework': 'django',
  'apache kafka': 'kafka',
  'apache airflow': 'airflow',
  'apache spark': 'spark',
  'ms excel': 'excel',
  'microsoft excel': 'excel',
  'ms sql': 'ms sql server',
  mssql: 'ms sql server',
  'ms powerpoint': 'powerpoint',
  'microsoft powerpoint': 'powerpoint',
  'ms word': 'word',
  'microsoft word': 'word',
  'ms power bi': 'power bi',
  powerbi: 'power bi',
  postgres: 'postgresql',
  postgre: 'postgresql',
  pg: 'postgresql',
  js: 'javascript',
  ts: 'typescript',
  py: 'python',
  golang: 'go',
  'go lang': 'go',
  'react.js': 'react',
  reactjs: 'react',
  'vue.js': 'vue',
  vuejs: 'vue',
  'node.js': 'nodejs',
  'node js': 'nodejs',
  'next.js': 'nextjs',
  'next js': 'nextjs',
  'nuxt.js': 'nuxt',
  nuxtjs: 'nuxt',
  'nest.js': 'nestjs',
  nestjs: 'nestjs',
  k8s: 'kubernetes',
  kuber: 'kubernetes',
  'docker compose': 'docker compose',
  'rabbit mq': 'rabbitmq',
  'click house': 'clickhouse',
  'gitlab ci/cd': 'gitlab ci',
  'git lab': 'gitlab',
  'git hub': 'github',
  ml: 'machine learning',
  'машинное обучение': 'machine learning',
  'a/b тесты': 'a/b тестирование',
  'a/b тестирование': 'a/b тестирование',
  'ab тестирование': 'a/b тестирование',
  'ab тесты': 'a/b тестирование',
  'а/б тестирование': 'a/b тестирование',
  'а/б тесты': 'a/b тестирование',
  'ci/cd': 'ci/cd',
  cicd: 'ci/cd',
  'ci cd': 'ci/cd',
  'restful api': 'rest api',
  restful: 'rest api',
  rest: 'rest api',
  'английский язык': 'английский',
  english: 'английский',
  'управление проектами': 'управление проектами',
  'project management': 'управление проектами',
  'работа в команде': 'работа в команде',
  'командная работа': 'работа в команде',
  'код ревью': 'код ревью',
  'code review': 'код ревью',
  'юнит тестирование': 'юнит тестирование',
  'unit testing': 'юнит тестирование',
  'unit тесты': 'юнит тестирование',
  'юнит тесты': 'юнит тестирование',
  'модульное тестирование': 'юнит тестирование',
  'микросервисы': 'микросервисная архитектура',
  microservices: 'микросервисная архитектура',
  'микросервисная архитектура': 'микросервисная архитектура',
  'высоконагруженные системы': 'highload',
  highload: 'highload',
  '1с предприятие': '1с:предприятие',
  'яндекс метрика': 'яндекс.метрика',
  'google analytics 4': 'google analytics',
  ga4: 'google analytics',
};

function baseNormalize(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return BUILTIN_SKILL_ALIASES[cleaned] ?? cleaned;
}

export interface CustomAliasLookup {
  keyToCanonicalKey: Map<string, string>;
  canonicalKeyToLabel: Map<string, string>;
  canonicalKeyToAliases: Map<string, string[]>;
}

export function buildCustomAliasLookup(rules: SynonymRule[] = []): CustomAliasLookup {
  const keyToCanonicalKey = new Map<string, string>();
  const canonicalKeyToLabel = new Map<string, string>();
  const canonicalKeyToAliases = new Map<string, string[]>();

  for (const rule of rules) {
    const canonicalLabel = rule.canonical.trim();
    if (!canonicalLabel) continue;
    const canonicalKey = baseNormalize(canonicalLabel);
    if (!canonicalKey) continue;

    canonicalKeyToLabel.set(canonicalKey, canonicalLabel);
    keyToCanonicalKey.set(canonicalKey, canonicalKey);
    const aliasList = canonicalKeyToAliases.get(canonicalKey) ?? [canonicalLabel];

    for (const alias of rule.aliases) {
      const aTrim = alias.trim();
      if (!aTrim) continue;
      const aKey = baseNormalize(aTrim);
      if (aKey) {
        keyToCanonicalKey.set(aKey, canonicalKey);
        if (!aliasList.includes(aTrim)) aliasList.push(aTrim);
      }
    }
    canonicalKeyToAliases.set(canonicalKey, aliasList);
  }

  return { keyToCanonicalKey, canonicalKeyToLabel, canonicalKeyToAliases };
}

export function normalizeSkillKey(raw: string, lookup?: CustomAliasLookup): string {
  const key = baseNormalize(raw);
  if (!key) return '';
  if (lookup) {
    return lookup.keyToCanonicalKey.get(key) ?? key;
  }
  return key;
}

export function categoryLabelRu(category?: SkillCategory): string {
  switch (category) {
    case 'tech':
      return 'Технологии';
    case 'tasks':
      return 'Рабочие задачи';
    case 'domain':
      return 'Предметная область';
    case 'soft':
      return 'Личные качества';
    default:
      return '';
  }
}

export interface AggregateSkillsOptions {
  categoryFilter?: 'all' | SkillCategory;
  priorityFilter?: 'all' | SkillPriority;
  synonymRules?: SynonymRule[];
}

export function aggregateSkills(
  vacancies: VacancyRecord[],
  field: 'extractedKeywords' | 'hhTags',
  stopWords: Set<string>,
  minCount = 1,
  searchQuery = '',
  options: AggregateSkillsOptions = {}
): SkillStat[] {
  const totalVacancies = vacancies.length;
  if (totalVacancies === 0) return [];

  const {
    categoryFilter = 'all',
    priorityFilter = 'all',
    synonymRules = [],
  } = options;
  const lookup = buildCustomAliasLookup(synonymRules);

  const buckets = new Map<
    string,
    {
      labelVotes: Map<string, number>;
      rawVariants: Set<string>;
      vacancyIds: Set<string>;
      requiredVacancyIds: Set<string>;
      plusVacancyIds: Set<string>;
      categoryVotes: Map<SkillCategory, number>;
    }
  >();

  for (const vacancy of vacancies) {
    if (
      field === 'extractedKeywords' &&
      Array.isArray(vacancy.extractedSkillItems) &&
      vacancy.extractedSkillItems.length > 0
    ) {
      for (const item of vacancy.extractedSkillItems) {
        if (categoryFilter !== 'all' && item.category !== categoryFilter) continue;
        if (priorityFilter !== 'all' && item.priority !== priorityFilter) continue;

        const cleaned = item.term.trim();
        if (!cleaned) continue;
        const key = normalizeSkillKey(cleaned, lookup);
        if (!key || stopWords.has(key)) continue;

        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = {
            labelVotes: new Map(),
            rawVariants: new Set(),
            vacancyIds: new Set(),
            requiredVacancyIds: new Set(),
            plusVacancyIds: new Set(),
            categoryVotes: new Map(),
          };
          buckets.set(key, bucket);
        }

        bucket.vacancyIds.add(vacancy.id);
        bucket.rawVariants.add(cleaned);
        bucket.labelVotes.set(cleaned, (bucket.labelVotes.get(cleaned) ?? 0) + 1);
        bucket.categoryVotes.set(
          item.category,
          (bucket.categoryVotes.get(item.category) ?? 0) + 1
        );

        if (item.priority === 'required') {
          bucket.requiredVacancyIds.add(vacancy.id);
          bucket.plusVacancyIds.delete(vacancy.id);
        } else if (!bucket.requiredVacancyIds.has(vacancy.id)) {
          bucket.plusVacancyIds.add(vacancy.id);
        }
      }
      continue;
    }

    // Legacy text keywords (without structured category/priority) or official hhTags
    if (field === 'extractedKeywords' && (categoryFilter !== 'all' || priorityFilter === 'plus')) {
      // Old cached sessions lack category/plus tags — skip only when specifically filtering for them
      continue;
    }

    const rawList = vacancy[field] ?? [];
    for (const rawItem of rawList) {
      const cleaned = rawItem.trim();
      if (!cleaned) continue;
      const key = normalizeSkillKey(cleaned, lookup);
      if (!key || stopWords.has(key)) continue;

      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          labelVotes: new Map(),
          rawVariants: new Set(),
          vacancyIds: new Set(),
          requiredVacancyIds: new Set(),
          plusVacancyIds: new Set(),
          categoryVotes: new Map(),
        };
        buckets.set(key, bucket);
      }

      bucket.vacancyIds.add(vacancy.id);
      bucket.rawVariants.add(cleaned);
      bucket.labelVotes.set(cleaned, (bucket.labelVotes.get(cleaned) ?? 0) + 1);
      bucket.requiredVacancyIds.add(vacancy.id);
    }
  }

  const normalizedQuery = normalizeSkillKey(searchQuery, lookup);
  const stats: SkillStat[] = [];

  for (const [normalized, bucket] of buckets.entries()) {
    const count = bucket.vacancyIds.size;
    if (count < minCount) continue;

    let bestLabel = lookup.canonicalKeyToLabel.get(normalized) ?? '';
    if (!bestLabel) {
      let bestVotes = -1;
      for (const [candidate, votes] of bucket.labelVotes.entries()) {
        if (votes > bestVotes) {
          bestVotes = votes;
          bestLabel = candidate;
        }
      }
      if (!bestLabel) bestLabel = normalized;
    }

    let primaryCategory: SkillCategory | undefined;
    let maxCatVotes = 0;
    for (const [cat, votes] of bucket.categoryVotes.entries()) {
      if (votes > maxCatVotes) {
        maxCatVotes = votes;
        primaryCategory = cat;
      }
    }

    const variants = Array.from(bucket.rawVariants).filter(
      (v) => v.toLowerCase() !== bestLabel.toLowerCase()
    );

    if (
      normalizedQuery &&
      !normalized.includes(normalizedQuery) &&
      !bestLabel.toLowerCase().includes(searchQuery.trim().toLowerCase()) &&
      !variants.some((v) => v.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    ) {
      continue;
    }

    stats.push({
      normalized,
      label: bestLabel,
      count,
      percent: Math.round((count / totalVacancies) * 100),
      vacancyIds: Array.from(bucket.vacancyIds),
      requiredCount: bucket.requiredVacancyIds.size,
      plusCount: bucket.plusVacancyIds.size,
      primaryCategory,
      mergedAliases: variants.length > 0 ? variants : undefined,
    });
  }

  stats.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (b.requiredCount !== a.requiredCount) return b.requiredCount - a.requiredCount;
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

export interface JobTitleStat {
  title: string;
  normalized: string;
  count: number;
  percent: number;
  variants: string[];
}

export interface JobTitlesAnalysis {
  cleanedTitles: JobTitleStat[];
  exactTitles: JobTitleStat[];
  grades: Array<{ label: string; count: number; percent: number }>;
}

function cleanTitleForGrouping(raw: string): string {
  return raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(junior|middle|senior|lead|staff|principal|trainee|intern)\b/gi, ' ')
    .replace(/\b(удаленно|удалённо|remote|гибрид|офис|москва|спб)\b/gi, ' ')
    .replace(/[\/|,–—-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function aggregateJobTitles(vacancies: VacancyRecord[]): JobTitlesAnalysis {
  const total = vacancies.length;
  if (total === 0) {
    return { cleanedTitles: [], exactTitles: [], grades: [] };
  }

  const exactMap = new Map<string, { label: string; count: number }>();
  const cleanedMap = new Map<
    string,
    { labelVotes: Map<string, number>; variants: Set<string>; count: number }
  >();
  const gradeCounts: Record<string, number> = {
    Junior: 0,
    Middle: 0,
    Senior: 0,
    Lead: 0,
  };

  for (const v of vacancies) {
    const rawTitle = v.title.trim();
    if (!rawTitle) continue;

    // Detect grades mentioned in title
    if (/\b(junior|джун|стажер|стажёр|младший)\b/i.test(rawTitle)) gradeCounts.Junior += 1;
    if (/\b(middle|мидл|миддл)\b/i.test(rawTitle)) gradeCounts.Middle += 1;
    if (/\b(senior|сеньор|синьор|старший|ведущий)\b/i.test(rawTitle)) gradeCounts.Senior += 1;
    if (/\b(lead|тимлид|team\s*lead|руководитель|главный)\b/i.test(rawTitle)) {
      gradeCounts.Lead += 1;
    }

    const exactKey = rawTitle.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
    const exactExisting = exactMap.get(exactKey);
    if (exactExisting) {
      exactExisting.count += 1;
    } else {
      exactMap.set(exactKey, { label: rawTitle, count: 1 });
    }

    const core = cleanTitleForGrouping(rawTitle) || rawTitle;
    const coreKey = core.toLowerCase().replace(/ё/g, 'е');
    let bucket = cleanedMap.get(coreKey);
    if (!bucket) {
      bucket = { labelVotes: new Map(), variants: new Set(), count: 0 };
      cleanedMap.set(coreKey, bucket);
    }
    bucket.count += 1;
    bucket.variants.add(rawTitle);
    bucket.labelVotes.set(core, (bucket.labelVotes.get(core) ?? 0) + 1);
  }

  const exactTitles: JobTitleStat[] = Array.from(exactMap.entries())
    .map(([normalized, data]) => ({
      title: data.label,
      normalized,
      count: data.count,
      percent: Math.round((data.count / total) * 100),
      variants: [data.label],
    }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'ru'));

  const cleanedTitles: JobTitleStat[] = Array.from(cleanedMap.entries())
    .map(([normalized, bucket]) => {
      let bestLabel = normalized;
      let bestVotes = -1;
      for (const [lbl, votes] of bucket.labelVotes.entries()) {
        if (votes > bestVotes) {
          bestVotes = votes;
          bestLabel = lbl;
        }
      }
      return {
        title: bestLabel,
        normalized,
        count: bucket.count,
        percent: Math.round((bucket.count / total) * 100),
        variants: Array.from(bucket.variants).slice(0, 6),
      };
    })
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'ru'));

  const grades = Object.entries(gradeCounts)
    .filter(([, count]) => count > 0)
    .map(([label, count]) => ({
      label,
      count,
      percent: Math.round((count / total) * 100),
    }))
    .sort((a, b) => b.count - a.count);

  return { cleanedTitles, exactTitles, grades };
}

export interface ResumeSkillCheckItem {
  normalized: string;
  label: string;
  count: number;
  percent: number;
  requiredCount: number;
  plusCount: number;
  primaryCategory?: SkillCategory;
  inText: boolean;
  inTags: boolean;
  matchedInResume: boolean;
}

export interface ResumeComparisonResult {
  matched: ResumeSkillCheckItem[];
  missing: ResumeSkillCheckItem[];
  totalMarketSkills: number;
  overallCoverage: number;
  requiredTotal: number;
  requiredMatched: number;
  requiredCoverage: number;
  tagsTotal: number;
  tagsMatched: number;
  tagsCoverage: number;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resumeContainsTerm(normalizedResume: string, term: string): boolean {
  const clean = term
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return false;

  // Short terms (<= 3 chars like Go, R, C, BI, QA, SQL, Git) require strict token boundaries
  if (clean.length <= 3) {
    const pattern = new RegExp(
      `(^|[^a-zа-яё0-9_+.#])${escapeRegExp(clean)}(?=$|[^a-zа-яё0-9_+.#])`,
      'i'
    );
    return pattern.test(normalizedResume);
  }

  // Exact normalized phrase check
  if (normalizedResume.includes(clean)) return true;

  // Check also without spaces/punctuation for compound tech terms (e.g., "next js" vs "nextjs")
  const compact = clean.replace(/[\s.]+/g, '');
  if (compact.length >= 4 && normalizedResume.replace(/[\s.]+/g, '').includes(compact)) {
    return true;
  }

  // For multi-word Russian phrases, match stem prefixes (>= 5 chars) of each word
  const words = clean.split(' ').filter((w) => w.length >= 3);
  if (words.length >= 2) {
    return words.every((w) => {
      const stem = w.length >= 6 ? w.slice(0, w.length - 2) : w;
      return normalizedResume.includes(stem);
    });
  }

  // Single Russian word inflection tolerance (trim last 1–2 chars if word >= 6 chars)
  if (/[а-я]/.test(clean) && clean.length >= 6) {
    const stem = clean.slice(0, clean.length - 2);
    const stemPattern = new RegExp(`(^|[^а-яё])${escapeRegExp(stem)}`, 'i');
    return stemPattern.test(normalizedResume);
  }

  return false;
}

export function compareResumeWithMarket(
  resumeText: string,
  textStats: SkillStat[],
  tagStats: SkillStat[],
  totalVacancies: number,
  synonymRules: SynonymRule[] = [],
  minCount = 1
): ResumeComparisonResult {
  const lookup = buildCustomAliasLookup(synonymRules);

  // Build reverse map from canonical key -> all known built-in & custom alias strings
  const extraAliasesByCanonical = new Map<string, Set<string>>();
  for (const [alias, target] of Object.entries(BUILTIN_SKILL_ALIASES)) {
    const canonical = lookup.keyToCanonicalKey.get(target) ?? target;
    let set = extraAliasesByCanonical.get(canonical);
    if (!set) {
      set = new Set();
      extraAliasesByCanonical.set(canonical, set);
    }
    set.add(alias);
    set.add(target);
  }
  for (const [canonical, aliases] of lookup.canonicalKeyToAliases.entries()) {
    let set = extraAliasesByCanonical.get(canonical);
    if (!set) {
      set = new Set();
      extraAliasesByCanonical.set(canonical, set);
    }
    for (const a of aliases) set.add(a);
  }

  // Merge Column 1 (text) and Column 2 (tags) into unified market items
  const combined = new Map<
    string,
    {
      label: string;
      vacancyIds: Set<string>;
      requiredCount: number;
      plusCount: number;
      primaryCategory?: SkillCategory;
      inText: boolean;
      inTags: boolean;
      candidateSpellings: Set<string>;
    }
  >();

  const ingest = (list: SkillStat[], source: 'text' | 'tags') => {
    for (const stat of list) {
      let entry = combined.get(stat.normalized);
      if (!entry) {
        entry = {
          label: stat.label,
          vacancyIds: new Set(),
          requiredCount: 0,
          plusCount: 0,
          primaryCategory: stat.primaryCategory,
          inText: false,
          inTags: false,
          candidateSpellings: new Set([stat.label, stat.normalized]),
        };
        combined.set(stat.normalized, entry);
      }
      for (const vid of stat.vacancyIds) entry.vacancyIds.add(vid);
      entry.candidateSpellings.add(stat.label);
      for (const a of stat.mergedAliases ?? []) entry.candidateSpellings.add(a);
      for (const a of extraAliasesByCanonical.get(stat.normalized) ?? []) {
        entry.candidateSpellings.add(a);
      }

      if (source === 'text') {
        entry.inText = true;
        entry.requiredCount = Math.max(entry.requiredCount, stat.requiredCount);
        entry.plusCount = Math.max(entry.plusCount, stat.plusCount);
        if (stat.primaryCategory) entry.primaryCategory = stat.primaryCategory;
      } else {
        entry.inTags = true;
        if (!entry.inText) {
          entry.requiredCount = Math.max(entry.requiredCount, stat.count);
        }
      }
    }
  };

  ingest(textStats, 'text');
  ingest(tagStats, 'tags');

  const normalizedResume = resumeText
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[-–—]+/g, ' ')
    .replace(/\s+/g, ' ');

  const matched: ResumeSkillCheckItem[] = [];
  const missing: ResumeSkillCheckItem[] = [];

  for (const [normalized, entry] of combined.entries()) {
    const count = entry.vacancyIds.size;
    if (count < minCount) continue;

    const isMatched =
      normalizedResume.trim().length > 0 &&
      Array.from(entry.candidateSpellings).some((spelling) =>
        resumeContainsTerm(normalizedResume, spelling)
      );

    const item: ResumeSkillCheckItem = {
      normalized,
      label: entry.label,
      count,
      percent: totalVacancies > 0 ? Math.round((count / totalVacancies) * 100) : 0,
      requiredCount: entry.requiredCount,
      plusCount: entry.plusCount,
      primaryCategory: entry.primaryCategory,
      inText: entry.inText,
      inTags: entry.inTags,
      matchedInResume: isMatched,
    };

    if (isMatched) {
      matched.push(item);
    } else {
      missing.push(item);
    }
  }

  const sortByImportance = (a: ResumeSkillCheckItem, b: ResumeSkillCheckItem) => {
    // Required skills with high vacancy frequency surface first
    if (b.requiredCount !== a.requiredCount) return b.requiredCount - a.requiredCount;
    if (b.count !== a.count) return b.count - a.count;
    return a.label.localeCompare(b.label, 'ru');
  };

  matched.sort(sortByImportance);
  missing.sort(sortByImportance);

  const allItems = [...matched, ...missing];
  const requiredItems = allItems.filter((i) => i.requiredCount > 0);
  const requiredMatched = requiredItems.filter((i) => i.matchedInResume).length;
  const tagItems = allItems.filter((i) => i.inTags);
  const tagsMatched = tagItems.filter((i) => i.matchedInResume).length;

  return {
    matched,
    missing,
    totalMarketSkills: allItems.length,
    overallCoverage:
      allItems.length > 0 ? Math.round((matched.length / allItems.length) * 100) : 0,
    requiredTotal: requiredItems.length,
    requiredMatched,
    requiredCoverage:
      requiredItems.length > 0
        ? Math.round((requiredMatched / requiredItems.length) * 100)
        : 0,
    tagsTotal: tagItems.length,
    tagsMatched,
    tagsCoverage:
      tagItems.length > 0 ? Math.round((tagsMatched / tagItems.length) * 100) : 0,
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
