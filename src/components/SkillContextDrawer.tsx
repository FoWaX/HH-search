import { ExternalLink, EyeOff, X } from 'lucide-react';
import type { SynonymRule, VacancyRecord } from '../types';
import {
  buildCustomAliasLookup,
  normalizeSkillKey,
  sourceLabelRu,
} from '../utils/analytics';

export interface SelectedSkillContext {
  label: string;
  normalized: string;
  column: 'text' | 'tags';
}

interface SkillContextDrawerProps {
  selected: SelectedSkillContext | null;
  vacancies: VacancyRecord[];
  synonymRules: SynonymRule[];
  onClose: () => void;
  onHideStopWord: (normalized: string) => void;
}

function extractSnippet(text: string, term: string): string {
  if (!text) return '';
  const lowerText = text.toLowerCase();
  const lowerTerm = term.toLowerCase();
  const idx = lowerText.indexOf(lowerTerm);
  if (idx === -1) {
    return text.slice(0, 210) + (text.length > 210 ? '…' : '');
  }
  const start = Math.max(0, idx - 85);
  const end = Math.min(text.length, idx + term.length + 120);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`;
}

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function SkillContextDrawer({
  selected,
  vacancies,
  synonymRules,
  onClose,
  onHideStopWord,
}: SkillContextDrawerProps) {
  if (!selected) return null;

  const lookup = buildCustomAliasLookup(synonymRules);

  const matching = vacancies.filter((v) => {
    const inText = v.extractedKeywords.some(
      (k) => normalizeSkillKey(k, lookup) === selected.normalized
    );
    const inTags = v.hhTags.some(
      (t) => normalizeSkillKey(t, lookup) === selected.normalized
    );
    return inText || inTags;
  });

  const textMatches = matching.filter((v) =>
    v.extractedKeywords.some((k) => normalizeSkillKey(k, lookup) === selected.normalized)
  ).length;

  const tagMatches = matching.filter((v) =>
    v.hhTags.some((t) => normalizeSkillKey(t, lookup) === selected.normalized)
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-[#0F172A]/30"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        aria-label="Вакансии с выбранным навыком"
        className="relative z-10 w-full max-w-lg bg-white h-full border-l border-[#E2E8F0] shadow-xl flex flex-col"
      >
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-[#64748B]">Контекст навыка</div>
            <h3 className="font-display text-lg font-bold text-[#0F172A] mt-0.5 break-words">
              {selected.label}
            </h3>
            <div className="mt-1.5 text-xs text-[#475569] font-mono tabular-nums">
              В тексте: {textMatches} · В тегах hh.ru: {tagMatches} · Всего вакансий: {matching.length}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель контекста"
            className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded-md cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-2">
          <span className="text-xs text-[#475569]">
            Доля в выборке:{' '}
            <strong className="font-mono tabular-nums text-[#0F172A]">
              {vacancies.length > 0
                ? Math.round((matching.length / vacancies.length) * 100)
                : 0}
              %
            </strong>
          </span>
          <button
            type="button"
            onClick={() => {
              onHideStopWord(selected.normalized);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] bg-white border border-[#E2E8F0] rounded-md transition-colors cursor-pointer"
          >
            <EyeOff className="w-3.5 h-3.5" />
            <span>Скрыть в стоп-слова</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#F1F5F9]">
          {matching.length === 0 ? (
            <p className="p-5 text-sm text-[#64748B]">
              Подходящие вакансии не найдены.
            </p>
          ) : (
            matching.map((v) => {
              const inText = v.extractedKeywords.some(
                (k) => normalizeSkillKey(k, lookup) === selected.normalized
              );
              const inTags = v.hhTags.some(
                (t) => normalizeSkillKey(t, lookup) === selected.normalized
              );
              const whereLabel =
                inText && inTags
                  ? 'Текст и тег hh.ru'
                  : inText
                  ? 'Только текст'
                  : 'Только тег hh.ru';

              return (
                <div key={v.id} className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#0F172A] leading-snug">
                        {v.title}
                      </div>
                      <div className="mt-1 text-xs text-[#64748B]">
                        {v.company} · {v.areaName} · {sourceLabelRu(v.source)} · {whereLabel}
                      </div>
                    </div>
                    {isSafeUrl(v.url) && (
                      <a
                        href={v.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 text-[#64748B] hover:text-[#D61F2C] shrink-0"
                        title="Открыть на hh.ru"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    )}
                  </div>
                  {v.descriptionText && (
                    <p className="mt-2.5 text-xs text-[#475569] leading-relaxed">
                      {extractSnippet(v.descriptionText, selected.label)}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
