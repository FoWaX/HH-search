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

const CYR_LEFT = '(?<![a-zа-яё0-9_])';
const CYR_RIGHT = '(?![a-zа-яё0-9_])';

const GRADE_CLEAN_RE = new RegExp(
  `${CYR_LEFT}(?:junior\\+?|middle\\+?|senior\\+?|lead|team[\\s-]*lead|tech[\\s-]*lead|staff|principal|trainee|intern|джун[а-яё]*|мидд?л[а-яё]*|с[еи]нь[оё]р[а-яё]*|стаж[её]р[а-яё]*|младш(?:ий|ая|его|ему|им|их)|старш(?:ий|ая|его|ему|им|их)|ведущ(?:ий|ая|его|ему|им|их)|главн(?:ый|ая|ого|ому|ым|ых)|начинающ(?:ий|ая|его|ему|им|их))${CYR_RIGHT}`,
  'gi'
);

const RUSSIAN_CITIES_PATTERN = [
  'москв[аеуы]?',
  'мск',
  'санкт[\\s-]+петербург[а-яё]*',
  'спб',
  'питер[а-яё]*',
  'екатеринбург[а-яё]*',
  'екб',
  'новосибирск[а-яё]*',
  'нск',
  'казан[ьи]',
  'нижн(?:ий|ем|его)\\s+новгород[а-яё]*',
  'самар[аеу]',
  'краснодар[а-яё]*',
  'ростов[\\s-]+на[\\s-]+дону',
  'воронеж[а-яё]*',
  'уф[аеу]',
  'перм[ьи]',
  'челябинск[а-яё]*',
  'омск[а-яё]*',
  'красноярск[а-яё]*',
  'волгоград[а-яё]*',
  'саратов[а-яё]*',
  'тюмен[ьи]',
  'тольятти',
  'ижевск[а-яё]*',
  'барнаул[а-яё]*',
  'иркутск[а-яё]*',
  'хабаровск[а-яё]*',
  'владивосток[а-яё]*',
  'ярославл[ьяе]',
  'томск[а-яё]*',
  'калининград[а-яё]*',
  'сочи',
  'минск[а-яё]*',
  'алмат[аы]',
  'астан[аеу]',
  'ташкент[а-яё]*',
  'тбилиси',
  'ереван[а-яё]*',
  'росси[яию]',
  'рф',
  'беларус[ьи]',
  'казахстан[а-яё]*',
].join('|');

const NOISE_LOCATION_FORMAT_RE = new RegExp(
  `${CYR_LEFT}(?:(?:(?:в|по|г\\.?)\\s+)?(?:${RUSSIAN_CITIES_PATTERN})|(?:в\\s+)?офис[еа]?|удаленн[а-яё]*(?:\\s+работ[а-яё]*)?|удалённ[а-яё]*(?:\\s+работ[а-яё]*)?|удаленк[аеу]|удалёнк[аеу]|дистанционн[а-яё]*(?:\\s+работ[а-яё]*)?|remote|гибрид[а-яё]*|hybrid|on[\\s-]?site|разъездн[а-яё]*|вахт[а-яё]*)${CYR_RIGHT}`,
  'gi'
);

const GRADE_DETECTORS: Array<{ label: string; regex: RegExp }> = [
  {
    label: 'Junior',
    regex: new RegExp(
      `${CYR_LEFT}(?:junior\\+?|trainee|intern|джун[а-яё]*|стаж[её]р[а-яё]*|младш(?:ий|ая|его|ему|им|их)|начинающ(?:ий|ая|его|ему|им|их))${CYR_RIGHT}`,
      'i'
    ),
  },
  {
    label: 'Middle',
    regex: new RegExp(`${CYR_LEFT}(?:middle\\+?|мидд?л[а-яё]*)${CYR_RIGHT}`, 'i'),
  },
  {
    label: 'Senior',
    regex: new RegExp(
      `${CYR_LEFT}(?:senior\\+?|с[еи]нь[оё]р[а-яё]*|старш(?:ий|ая|его|ему|им|их)|ведущ(?:ий|ая|его|ему|им|их))${CYR_RIGHT}`,
      'i'
    ),
  },
  {
    label: 'Lead',
    regex: new RegExp(
      `${CYR_LEFT}(?:lead|team[\\s-]*lead|tech[\\s-]*lead|тим[\\s-]*лид[а-яё]*|руководител[а-яё]*|главн(?:ый|ая|ого|ому|ым|ых)|начальник[а-яё]*)${CYR_RIGHT}`,
      'i'
    ),
  },
];

function cleanTitleForGrouping(raw: string): string {
  let cleaned = raw
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(GRADE_CLEAN_RE, ' ')
    .replace(NOISE_LOCATION_FORMAT_RE, ' ')
    .replace(/[\/|,–—-]+/g, ' ')
    // Remove dangling city/office prepositions left after stripping location
    .replace(new RegExp(`${CYR_LEFT}(?:г\\.?|в|по|на)\\s*$`, 'gi'), '')
    .replace(new RegExp(`^\\s*(?:г\\.?|в)\\s+`, 'gi'), '')
    .replace(/\s+/g, ' ')
    .trim();

  // Capitalize leading lowercase Russian letter left after stripping a prefix grade (e.g. "Младший аналитик" -> "Аналитик")
  if (/^[а-яё]/.test(cleaned)) {
    cleaned = cleaned[0].toUpperCase() + cleaned.slice(1);
  }
  return cleaned;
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

    for (const detector of GRADE_DETECTORS) {
      if (detector.regex.test(rawTitle)) {
        gradeCounts[detector.label] += 1;
      }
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

// Language + CEFR level awareness so "Английский A1" never satisfies "Английский B2"
const LANGUAGE_PATTERNS: Array<{ code: string; regex: RegExp }> = [
  { code: 'en', regex: new RegExp(`${CYR_LEFT}(?:английск[а-яё]*|english)${CYR_RIGHT}`, 'gi') },
  { code: 'de', regex: new RegExp(`${CYR_LEFT}(?:немецк[а-яё]*|german)${CYR_RIGHT}`, 'gi') },
  { code: 'fr', regex: new RegExp(`${CYR_LEFT}(?:французск[а-яё]*|french)${CYR_RIGHT}`, 'gi') },
  { code: 'es', regex: new RegExp(`${CYR_LEFT}(?:испанск[а-яё]*|spanish)${CYR_RIGHT}`, 'gi') },
  { code: 'zh', regex: new RegExp(`${CYR_LEFT}(?:китайск[а-яё]*|chinese)${CYR_RIGHT}`, 'gi') },
];

const ANY_LANGUAGE_WORD_RE = new RegExp(
  `${CYR_LEFT}(?:русск[а-яё]*|russian|английск[а-яё]*|english|немецк[а-яё]*|german|французск[а-яё]*|french|испанск[а-яё]*|spanish|китайск[а-яё]*|chinese)${CYR_RIGHT}`,
  'i'
);

const CEFR_LEVEL_PATTERNS: Array<{ rank: number; regex: RegExp }> = [
  { rank: 6, regex: new RegExp(`${CYR_LEFT}(?:c2|с2)${CYR_RIGHT}`, 'i') },
  { rank: 5, regex: new RegExp(`${CYR_LEFT}(?:c1|с1)${CYR_RIGHT}`, 'i') },
  { rank: 4, regex: new RegExp(`${CYR_LEFT}(?:b2|в2)${CYR_RIGHT}`, 'i') },
  { rank: 3, regex: new RegExp(`${CYR_LEFT}(?:b1|в1)${CYR_RIGHT}`, 'i') },
  { rank: 2, regex: new RegExp(`${CYR_LEFT}(?:a2|а2)${CYR_RIGHT}`, 'i') },
  { rank: 1, regex: new RegExp(`${CYR_LEFT}(?:a1|а1)${CYR_RIGHT}`, 'i') },
];

const NAMED_LEVEL_PATTERNS: Array<{ rank: number; regex: RegExp }> = [
  { rank: 6, regex: new RegExp(`${CYR_LEFT}(?:proficiency|native|носител[а-яё]*|родн[а-яё]*)${CYR_RIGHT}`, 'i') },
  { rank: 5, regex: new RegExp(`${CYR_LEFT}(?:advanced|(?<!средне\\s+)продвинут[а-яё]*|свободн[а-яё]*|fluent)${CYR_RIGHT}`, 'i') },
  { rank: 4, regex: new RegExp(`${CYR_LEFT}(?:upper\\s+intermediate|выше\\s+средн[а-яё]*|средне\\s+продвинут[а-яё]*)${CYR_RIGHT}`, 'i') },
  { rank: 3, regex: new RegExp(`${CYR_LEFT}(?:(?<!pre\\s+)(?<!upper\\s+)intermediate|(?<!выше\\s+)(?<!ниже\\s+)средн(?:ий|его|ем|яя|юю))${CYR_RIGHT}`, 'i') },
  { rank: 2, regex: new RegExp(`${CYR_LEFT}(?:pre\\s+intermediate|ниже\\s+средн[а-яё]*|элементарн[а-яё]*|elementary)${CYR_RIGHT}`, 'i') },
  { rank: 1, regex: new RegExp(`${CYR_LEFT}(?:beginner|начальн[а-яё]*|базов[а-яё]*)${CYR_RIGHT}`, 'i') },
];

function detectLevelRanks(text: string): number[] {
  const cefrRanks: number[] = [];
  for (const lvl of CEFR_LEVEL_PATTERNS) {
    if (lvl.regex.test(text)) {
      cefrRanks.push(lvl.rank);
    }
  }
  if (cefrRanks.length > 0) return cefrRanks;

  const namedRanks: number[] = [];
  for (const lvl of NAMED_LEVEL_PATTERNS) {
    if (lvl.regex.test(text)) {
      namedRanks.push(lvl.rank);
    }
  }
  return namedRanks;
}

function detectHighestLevelRank(text: string): number {
  const ranks = detectLevelRanks(text);
  return ranks.length > 0 ? Math.max(...ranks) : 0;
}

function detectMinLevelRank(text: string): number {
  const ranks = detectLevelRanks(text);
  return ranks.length > 0 ? Math.min(...ranks) : 0;
}

function parseLanguageRequirement(term: string): { lang: string; minRank: number } | null {
  const clean = term
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[-–—/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const langSpec of LANGUAGE_PATTERNS) {
    langSpec.regex.lastIndex = 0;
    if (langSpec.regex.test(clean)) {
      const minRank = detectMinLevelRank(clean);
      return { lang: langSpec.code, minRank };
    }
  }
  return null;
}

function resumeSatisfiesLanguage(
  resumeClauses: string[],
  langCode: string,
  minRank: number
): boolean {
  const langSpec = LANGUAGE_PATTERNS.find((l) => l.code === langCode);
  if (!langSpec) return false;

  let mentionedLang = false;
  let highestResumeRank = 0;

  for (const clause of resumeClauses) {
    langSpec.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = langSpec.regex.exec(clause)) !== null) {
      mentionedLang = true;

      // Before language: only inspect since last comma/colon/pipe/slash to avoid bleeding from another language (e.g. "Русский — родной, Английский — A1")
      const rawBefore = clause.slice(Math.max(0, match.index - 28), match.index);
      const lastDelimIdx = Math.max(
        rawBefore.lastIndexOf(','),
        rawBefore.lastIndexOf(':'),
        rawBefore.lastIndexOf('|'),
        rawBefore.lastIndexOf('/')
      );
      const beforeText = lastDelimIdx >= 0 ? rawBefore.slice(lastDelimIdx + 1) : rawBefore;

      // After language: inspect up to 44 chars, stopping before any other language mention
      const rawAfter = clause.slice(match.index + match[0].length, match.index + match[0].length + 44);
      const nextLangMatch = ANY_LANGUAGE_WORD_RE.exec(rawAfter);
      const afterText = nextLangMatch ? rawAfter.slice(0, nextLangMatch.index) : rawAfter;

      const windowText = `${beforeText} ${match[0]} ${afterText}`;
      const rank = detectHighestLevelRank(windowText);
      if (rank > highestResumeRank) {
        highestResumeRank = rank;
      }
    }
  }

  if (!mentionedLang) return false;
  if (minRank === 0) return true;
  return highestResumeRank >= minRank;
}

function buildTokenPattern(word: string): string {
  // Russian words >= 5 chars tolerate grammatical case inflections (stem + up to 3 Cyrillic letters)
  if (/^[а-я]+$/.test(word) && word.length >= 5) {
    const trimCount = word.length >= 7 ? 2 : 1;
    const stem = word.slice(0, word.length - trimCount);
    return `${escapeRegExp(stem)}[а-я]{0,${trimCount + 2}}`;
  }
  return escapeRegExp(word);
}

function buildBoundaryTermRegex(cleanTerm: string): RegExp {
  const words = cleanTerm.split(' ').filter(Boolean);
  const firstChar = cleanTerm[0] ?? '';
  const lastChar = cleanTerm[cleanTerm.length - 1] ?? '';

  // Prevent partial-word matches ("Java" in "JavaScript", "Excel" in "Excellent", "REST" in "interests", "C" in "C++"/"C#")
  const leftGuard = /[a-zа-я0-9_]/.test(firstChar)
    ? '(?<![a-zа-я0-9_])'
    : '(?<![a-zа-я0-9_+.#])';
  const rightGuard =
    cleanTerm === 'c' || cleanTerm === 'f'
      ? '(?![a-zа-я0-9_+#])'
      : /[a-zа-я0-9_]/.test(lastChar)
      ? '(?![a-zа-я0-9_])'
      : '(?![a-zа-я0-9_+.#])';

  if (words.length === 1) {
    return new RegExp(`${leftGuard}${buildTokenPattern(words[0])}${rightGuard}`, 'i');
  }

  // Multi-word phrase: words must appear in order inside the same clause,
  // allowing at most one short Russian preposition/conjunction (1–3 chars like "и", "в", "с", "по", "для") between them.
  const connector = '(?:\\s+(?:(?:и|в|во|с|со|по|на|к|от|для|при)\\s+)?)';
  const body = words.map(buildTokenPattern).join(connector);
  return new RegExp(`${leftGuard}${body}${rightGuard}`, 'i');
}

function splitResumeIntoClauses(rawResume: string): string[] {
  return rawResume
    .toLowerCase()
    .replace(/ё/g, 'е')
    .split(/[\r\n.!?;•●▪]+/)
    .map((part) =>
      part
        .replace(/[-–—]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean);
}

function resumeContainsTerm(resumeClauses: string[], term: string): boolean {
  const clean = term
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return false;

  // Special handling for languages with CEFR / named levels
  const langReq = parseLanguageRequirement(clean);
  if (langReq) {
    return resumeSatisfiesLanguage(resumeClauses, langReq.lang, langReq.minRank);
  }

  const strictRegex = buildBoundaryTermRegex(clean);
  if (resumeClauses.some((clause) => strictRegex.test(clause))) {
    return true;
  }

  // Also check dot-less / space-less form for compound tech names (e.g., "next.js" <-> "nextjs")
  if (/^[a-z0-9.\s]+$/.test(clean) && /[.\s]/.test(clean)) {
    const compact = clean.replace(/[.\s]+/g, '');
    if (compact.length >= 4) {
      const compactRegex = new RegExp(`(?<![a-z0-9_])${escapeRegExp(compact)}(?![a-z0-9_])`, 'i');
      if (resumeClauses.some((clause) => compactRegex.test(clause))) {
        return true;
      }
    }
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

  const resumeClauses = splitResumeIntoClauses(resumeText);
  const hasResume = resumeClauses.length > 0;

  const matched: ResumeSkillCheckItem[] = [];
  const missing: ResumeSkillCheckItem[] = [];

  for (const [normalized, entry] of combined.entries()) {
    const count = entry.vacancyIds.size;
    if (count < minCount) continue;

    // If the canonical label itself has a language level requirement (e.g. "Английский B2"),
    // enforce the language level requirement rather than matching a generic levelless alias.
    const primaryLangReq = parseLanguageRequirement(entry.label);
    const isMatched = hasResume
      ? primaryLangReq && primaryLangReq.minRank > 0
        ? resumeSatisfiesLanguage(resumeClauses, primaryLangReq.lang, primaryLangReq.minRank)
        : Array.from(entry.candidateSpellings).some((spelling) =>
            resumeContainsTerm(resumeClauses, spelling)
          )
      : false;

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
