export type VacancySource = 'search' | 'url' | 'similar' | 'manual';

export type VacancyAiStatus = 'ok' | 'empty' | 'failed';

export type SkillCategory = 'tech' | 'tasks' | 'domain' | 'soft';

export type SkillPriority = 'required' | 'plus';

export interface ExtractedSkillItem {
  term: string;
  category: SkillCategory;
  priority: SkillPriority;
}

export interface VacancyRecord {
  id: string;
  title: string;
  company: string;
  areaName: string;
  salaryText: string;
  experience: string;
  schedule: string;
  publishedAt: string;
  url: string;
  source: VacancySource;
  sourceParentId?: string;
  descriptionText: string;
  hhTags: string[];
  extractedKeywords: string[];
  extractedSkillItems?: ExtractedSkillItem[];
  aiStatus?: VacancyAiStatus;
  aiError?: string;
}

export interface AreaOption {
  id: string;
  name: string;
  parentName?: string;
}

export interface SuggestItem {
  text: string;
  kind: 'position' | 'keyword';
}

export interface CollectRequest {
  mode: 'search' | 'urls';
  query?: string;
  areaIds?: string[];
  experience?: string;
  remoteOnly?: boolean;
  limit: number;
  includeSimilar: boolean;
  similarPerVacancy: number;
  urlsText?: string;
}

export interface ManualVacancyInput {
  title: string;
  company?: string;
  url?: string;
  descriptionText: string;
  hhTags: string[];
}

export type CollectStreamEvent =
  | {
      type: 'progress';
      stage: 'search' | 'details' | 'similar' | 'ai';
      message: string;
      current: number;
      total: number;
    }
  | {
      type: 'warning';
      message: string;
    }
  | {
      type: 'partial';
      vacancies: VacancyRecord[];
      warnings: string[];
    }
  | {
      type: 'complete';
      vacancies: VacancyRecord[];
      warnings: string[];
      meta: {
        searchedCount: number;
        similarCount: number;
        skippedCount: number;
        unrecognizedCount: number;
        aiFailedCount: number;
        aiEmptyCount: number;
      };
    }
  | {
      type: 'error';
      message: string;
      code?: string;
    };

export interface SkillStat {
  normalized: string;
  label: string;
  count: number;
  percent: number;
  vacancyIds: string[];
  requiredCount: number;
  plusCount: number;
  primaryCategory?: SkillCategory;
  mergedAliases?: string[];
}

export interface SynonymRule {
  id: string;
  canonical: string;
  aliases: string[];
}

export interface AnalysisSession {
  id: string;
  createdAt: string;
  label: string;
  mode: 'search' | 'urls' | 'manual';
  vacancies: VacancyRecord[];
  warnings: string[];
}

export type WorkspaceTab = 'summary' | 'vacancies' | 'comparison' | 'resume';
