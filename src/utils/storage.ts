import type { AnalysisSession } from '../types';

const SESSIONS_KEY = 'vakansiyascan_sessions_v1';
const STOPWORDS_KEY = 'vakansiyascan_stopwords_v1';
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
    // If quota exceeded, keep fewer recent sessions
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
