import type { AnalysisSession, SynonymRule } from '../types';

const SESSIONS_KEY = 'vakansiyascan_sessions_v1';
const STOPWORDS_KEY = 'vakansiyascan_stopwords_v1';
const SYNONYMS_KEY = 'vakansiyascan_synonyms_v1';
const RESUME_KEY = 'vakansiyascan_resume_draft_v1';
const MAX_SESSIONS = 10;

export function loadSessions(): AnalysisSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AnalysisSession[]) : [];
  } catch {
    return [];
  }
}

export function saveSessions(sessions: AnalysisSession[]): void {
  const trimmed = sessions.slice(0, MAX_SESSIONS);
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(trimmed));
  } catch {
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(trimmed.slice(0, 3)));
    } catch {
      // Ignore storage quota failure
    }
  }
}

export function loadStopWords(): string[] {
  try {
    const raw = localStorage.getItem(STOPWORDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveStopWords(words: string[]): void {
  try {
    localStorage.setItem(STOPWORDS_KEY, JSON.stringify(Array.from(new Set(words))));
  } catch {
    // Ignore storage error
  }
}

export function loadSynonymRules(): SynonymRule[] {
  try {
    const raw = localStorage.getItem(SYNONYMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is SynonymRule =>
        Boolean(r) &&
        typeof r.id === 'string' &&
        typeof r.canonical === 'string' &&
        Array.isArray(r.aliases)
    );
  } catch {
    return [];
  }
}

export function saveSynonymRules(rules: SynonymRule[]): void {
  try {
    localStorage.setItem(SYNONYMS_KEY, JSON.stringify(rules));
  } catch {
    // Ignore storage error
  }
}

export function loadResumeDraft(): string {
  try {
    return localStorage.getItem(RESUME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveResumeDraft(text: string): void {
  try {
    localStorage.setItem(RESUME_KEY, text.slice(0, 40_000));
  } catch {
    // Ignore storage error
  }
}
