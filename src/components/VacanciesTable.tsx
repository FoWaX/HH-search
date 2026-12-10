import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Trash2 } from 'lucide-react';
import type { VacancyRecord, VacancySource } from '../types';
import { normalizeSkillKey, sourceLabelRu } from '../utils/analytics';

interface VacanciesTableProps {
  vacancies: VacancyRecord[];
  searchQuery: string;
  onSelectTerm: (label: string, source: 'text' | 'tags') => void;
  onRemoveVacancy: (id: string) => void;
}

type VacancyFilter = 'all' | 'ai_issues' | VacancySource;

const SOURCE_FILTERS: Array<{ id: VacancyFilter; label: string }> = [
  { id: 'all', label: 'Все' },
  { id: 'search', label: 'Поиск' },
  { id: 'similar', label: 'Похожие' },
  { id: 'url', label: 'По ссылкам' },
  { id: 'manual', label: 'Вручную' },
  { id: 'ai_issues', label: 'Проблемы ИИ' },
];

function isSafeExternalUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function VacanciesTable({
  vacancies,
  searchQuery,
  onSelectTerm,
  onRemoveVacancy,
}: VacanciesTableProps) {
  const [sourceFilter, setSourceFilter] = useState<VacancyFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const sourceCounts = useMemo(() => {
    const counts: Record<string, number> = { all: vacancies.length, ai_issues: 0 };
    for (const v of vacancies) {
      counts[v.source] = (counts[v.source] ?? 0) + 1;
      if (v.aiStatus === 'failed' || v.aiStatus === 'empty') {
        counts.ai_issues += 1;
      }
    }
    return counts;
  }, [vacancies]);

  const effectiveFilter: VacancyFilter =
    sourceFilter !== 'all' && (sourceCounts[sourceFilter] ?? 0) === 0
      ? 'all'
      : sourceFilter;

  const filtered = useMemo(() => {
    const q = normalizeSkillKey(searchQuery);
    return vacancies.filter((v) => {
      if (effectiveFilter === 'ai_issues') {
        if (v.aiStatus !== 'failed' && v.aiStatus !== 'empty') return false;
      } else if (effectiveFilter !== 'all' && v.source !== effectiveFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = normalizeSkillKey(
        `${v.title} ${v.company} ${v.areaName} ${v.extractedKeywords.join(' ')} ${v.hhTags.join(' ')}`
      );
      return haystack.includes(q);
    });
  }, [vacancies, effectiveFilter, searchQuery]);

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-0.5 bg-[#E2E8F0]/70 rounded-md overflow-x-auto">
          {SOURCE_FILTERS.map((opt) => {
            const count = sourceCounts[opt.id] ?? 0;
            if (opt.id !== 'all' && count === 0) return null;
            const active = effectiveFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSourceFilter(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : opt.id === 'ai_issues'
                    ? 'text-[#B45309] hover:text-[#92400E]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {opt.label}{' '}
                <span className="font-mono tabular-nums text-[11px] text-[#64748B]">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
        <div className="text-xs text-[#64748B] font-mono tabular-nums">
          Показано {filtered.length} из {vacancies.length}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
              <th className="py-2.5 pl-4 pr-2 w-8" aria-label="Раскрыть" />
              <th className="py-2.5 px-3 min-w-[240px]">Вакансия и условия</th>
              <th className="py-2.5 px-3 min-w-[260px]">
                Столбец 1. Слова из текста
              </th>
              <th className="py-2.5 px-3 min-w-[220px]">
                Столбец 2. Теги hh.ru
              </th>
              <th className="py-2.5 pl-2 pr-4 w-20 text-right">Действия</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F1F5F9] text-sm align-top">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-sm text-[#64748B]">
                  Нет вакансий, соответствующих фильтру.
                </td>
              </tr>
            ) : (
              filtered.map((v) => {
                const isExpanded = expandedId === v.id;
                const safeLink = isSafeExternalUrl(v.url);

                return (
                  <Fragment key={v.id}>
                    <tr className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="py-3 pl-4 pr-1">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : v.id)}
                          aria-label={isExpanded ? 'Свернуть описание' : 'Показать описание'}
                          className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </button>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-[#0F172A] leading-snug">
                          {v.title}
                        </div>
                        <div className="mt-1 text-xs text-[#64748B] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span>{v.company}</span>
                          <span aria-hidden="true">·</span>
                          <span>{v.areaName}</span>
                          {v.salaryText && v.salaryText !== 'Не указана' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-[#0F172A]">
                                {v.salaryText}
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{sourceLabelRu(v.source)}</span>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {v.extractedKeywords.length === 0 ? (
                          v.aiStatus === 'failed' ? (
                            <div className="text-xs leading-snug">
                              <span className="font-medium text-[#DC2626]">
                                Ошибка ИИ
                              </span>
                              {v.aiError && (
                                <p className="text-[11px] text-[#64748B] mt-0.5 line-clamp-2" title={v.aiError}>
                                  {v.aiError}
                                </p>
                              )}
                            </div>
                          ) : v.aiStatus === 'empty' ? (
                            <div className="text-xs leading-snug">
                              <span className="font-medium text-[#B45309]">
                                ИИ не вернул слова
                              </span>
                              <p className="text-[11px] text-[#64748B] mt-0.5">
                                Описание пропущено или без явных навыков
                              </p>
                            </div>
                          ) : (
                            <span className="text-xs text-[#94A3B8]">Не выделены</span>
                          )
                        ) : (
                          <div className="text-xs leading-relaxed text-[#334155]">
                            {v.extractedKeywords.map((kw, i) => (
                              <span key={`${kw}-${i}`}>
                                <button
                                  type="button"
                                  onClick={() => onSelectTerm(kw, 'text')}
                                  className="hover:text-[#D61F2C] hover:underline cursor-pointer text-left"
                                >
                                  {kw}
                                </button>
                                {i < v.extractedKeywords.length - 1 && (
                                  <span className="text-[#CBD5E1] mx-1.5" aria-hidden="true">
                                    ·
                                  </span>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        {v.hhTags.length === 0 ? (
                          <span className="text-xs text-[#94A3B8]">Теги не указаны</span>
                        ) : (
                          <div className="text-xs leading-relaxed text-[#334155]">
                            {v.hhTags.map((tag, i) => (
                              <span key={`${tag}-${i}`}>
                                <button
                                  type="button"
                                  onClick={() => onSelectTerm(tag, 'tags')}
                                  className="hover:text-[#1D4ED8] hover:underline cursor-pointer text-left"
                                >
                                  {tag}
                                </button>
                                {i < v.hhTags.length - 1 && (
                                  <span className="text-[#CBD5E1] mx-1.5" aria-hidden="true">
                                    ·
                                  </span>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pl-2 pr-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {safeLink && (
                            <a
                              href={v.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Открыть на hh.ru"
                              className="p-1.5 text-[#64748B] hover:text-[#0F172A] transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveVacancy(v.id)}
                            title="Убрать вакансию из выборки"
                            aria-label={`Убрать вакансию ${v.title}`}
                            className="p-1.5 text-[#94A3B8] hover:text-[#DC2626] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-[#F8FAFC]">
                        <td />
                        <td colSpan={4} className="py-4 px-3 pr-6">
                          <div className="text-xs text-[#64748B] mb-2">
                            Опыт: {v.experience}
                            {v.schedule ? ` · График: ${v.schedule}` : ''}
                            {v.id ? ` · ID: ${v.id}` : ''}
                          </div>
                          <div className="text-xs text-[#334155] leading-relaxed whitespace-pre-line max-w-4xl max-h-72 overflow-y-auto pr-2">
                            {v.descriptionText || 'Текст описания отсутствует.'}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
