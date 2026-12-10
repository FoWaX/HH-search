import { useMemo, useState } from 'react';
import { Check, Copy, FileText, Trash2 } from 'lucide-react';
import type { SkillCategory, SkillStat, SynonymRule, VacancyRecord } from '../types';
import {
  aggregateJobTitles,
  categoryLabelRu,
  compareResumeWithMarket,
} from '../utils/analytics';

interface ResumeAnalysisViewProps {
  vacancies: VacancyRecord[];
  allTextStats: SkillStat[];
  allTagStats: SkillStat[];
  synonymRules: SynonymRule[];
  resumeText: string;
  onResumeTextChange: (text: string) => void;
  onSelectTerm: (label: string, normalized: string, column: 'text' | 'tags') => void;
  onNotify: (msg: string) => void;
}

const CATEGORY_OPTIONS: Array<{ id: 'all' | SkillCategory; label: string }> = [
  { id: 'all', label: 'Все группы' },
  { id: 'tech', label: 'Технологии' },
  { id: 'tasks', label: 'Рабочие задачи' },
  { id: 'domain', label: 'Предметная область' },
  { id: 'soft', label: 'Личные качества' },
];

export function ResumeAnalysisView({
  vacancies,
  allTextStats,
  allTagStats,
  synonymRules,
  resumeText,
  onResumeTextChange,
  onSelectTerm,
  onNotify,
}: ResumeAnalysisViewProps) {
  const [titleMode, setTitleMode] = useState<'cleaned' | 'exact'>('cleaned');
  const [copiedTitle, setCopiedTitle] = useState<string | null>(null);
  const [minCount, setMinCount] = useState<number>(vacancies.length >= 6 ? 2 : 1);
  const [categoryFilter, setCategoryFilter] = useState<'all' | SkillCategory>('all');
  const [onlyRequired, setOnlyRequired] = useState(false);

  const titlesAnalysis = useMemo(() => aggregateJobTitles(vacancies), [vacancies]);

  const comparison = useMemo(
    () =>
      compareResumeWithMarket(
        resumeText,
        allTextStats,
        allTagStats,
        vacancies.length,
        synonymRules,
        minCount
      ),
    [resumeText, allTextStats, allTagStats, vacancies.length, synonymRules, minCount]
  );

  const visibleMissing = useMemo(() => {
    return comparison.missing.filter((item) => {
      if (categoryFilter !== 'all' && item.primaryCategory !== categoryFilter) return false;
      if (onlyRequired && item.requiredCount === 0) return false;
      return true;
    });
  }, [comparison.missing, categoryFilter, onlyRequired]);

  const visibleMatched = useMemo(() => {
    return comparison.matched.filter((item) => {
      if (categoryFilter !== 'all' && item.primaryCategory !== categoryFilter) return false;
      if (onlyRequired && item.requiredCount === 0) return false;
      return true;
    });
  }, [comparison.matched, categoryFilter, onlyRequired]);

  const titlesToShow =
    titleMode === 'cleaned'
      ? titlesAnalysis.cleanedTitles.slice(0, 15)
      : titlesAnalysis.exactTitles.slice(0, 15);

  const handleCopyTitle = async (title: string) => {
    try {
      await navigator.clipboard.writeText(title);
      setCopiedTitle(title);
      onNotify(`Заголовок скопирован: ${title}`);
      window.setTimeout(() => {
        setCopiedTitle((prev) => (prev === title ? null : prev));
      }, 1800);
    } catch {
      onNotify('Не удалось скопировать в буфер обмена');
    }
  };

  const handleCopyMissing = async () => {
    if (visibleMissing.length === 0) return;
    const text = visibleMissing
      .map(
        (item) =>
          `${item.label}\t${item.count} вак. (${item.percent}%)${
            item.requiredCount > 0 ? `\tобяз. ${item.requiredCount}` : ''
          }`
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`Скопировано недостающих навыков: ${visibleMissing.length}`);
    } catch {
      onNotify('Не удалось скопировать в буфер обмена');
    }
  };

  const hasResume = resumeText.trim().length > 0;

  return (
    <div className="space-y-5">
      {/* Block 1: Job Titles for choosing the best resume headline */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A]">
              Популярные названия должностей (для заголовка резюме)
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              На основе {vacancies.length} собранных вакансий
              {titlesAnalysis.grades.length > 0 && (
                <>
                  {' · Грейды: '}
                  {titlesAnalysis.grades
                    .map((g) => `${g.label} ${g.count}`)
                    .join(' · ')}
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1 p-0.5 bg-[#E2E8F0]/70 rounded-md">
            <button
              type="button"
              onClick={() => setTitleMode('cleaned')}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
                titleMode === 'cleaned'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Сгруппированные
            </button>
            <button
              type="button"
              onClick={() => setTitleMode('exact')}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
                titleMode === 'exact'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Точные с hh.ru
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                <th className="py-2 pl-4 pr-2 w-9 text-right font-mono">#</th>
                <th className="py-2 px-3">Название должности</th>
                <th className="py-2 px-3 hidden md:table-cell">Варианты на hh.ru</th>
                <th className="py-2 px-2 w-16 text-right">Вак.</th>
                <th className="py-2 px-2 w-14 text-right">%</th>
                <th className="py-2 pr-4 pl-2 w-10" aria-label="Копировать" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {titlesToShow.map((item, idx) => (
                <tr key={item.normalized} className="hover:bg-[#F8FAFC] transition-colors">
                  <td className="py-2 pl-4 pr-2 font-mono text-[11px] tabular-nums text-[#94A3B8] text-right">
                    {idx + 1}
                  </td>
                  <td className="py-2 px-3 text-[13px] font-medium text-[#0F172A]">
                    {item.title}
                  </td>
                  <td className="py-2 px-3 text-xs text-[#64748B] hidden md:table-cell max-w-md truncate">
                    {item.variants.length > 1
                      ? item.variants.slice(0, 3).join(' · ')
                      : '—'}
                  </td>
                  <td className="py-2 px-2 font-mono text-xs tabular-nums text-[#0F172A] text-right font-medium">
                    {item.count}
                  </td>
                  <td className="py-2 px-2 font-mono text-xs tabular-nums text-[#64748B] text-right">
                    {item.percent}%
                  </td>
                  <td className="py-2 pr-4 pl-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleCopyTitle(item.title)}
                      title="Скопировать заголовок для резюме"
                      className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      {copiedTitle === item.title ? (
                        <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Block 2: Resume vs Market Gap Checker */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#D61F2C] shrink-0" />
            <div>
              <h2 className="font-display text-sm font-bold text-[#0F172A]">
                Сравнение резюме с требованиями рынка
              </h2>
              <p className="text-xs text-[#64748B]">
                Вставьте текст резюме — приложение мгновенно покажет, каких частых слов и тегов в нём не хватает (без расхода лимита ИИ).
              </p>
            </div>
          </div>
          {hasResume && (
            <button
              type="button"
              onClick={() => onResumeTextChange('')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#64748B] hover:text-[#DC2626] bg-white border border-[#E2E8F0] rounded-md cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Очистить текст</span>
            </button>
          )}
        </div>

        <div className="p-4 border-b border-[#E2E8F0]">
          <textarea
            rows={6}
            value={resumeText}
            onChange={(e) => onResumeTextChange(e.target.value)}
            placeholder="Вставьте сюда полный текст резюме (заголовок, опыт работы, блок «О себе» и ключевые навыки)…"
            className="w-full px-3 py-2.5 text-xs leading-relaxed bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:bg-white focus:border-[#0F172A]"
          />
        </div>

        {/* Coverage KPI strip */}
        {hasResume && (
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0] border-b border-[#E2E8F0]">
            <div className="px-4 py-3">
              <div className="text-xs text-[#64748B]">Покрытие обязательных навыков</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-xl font-semibold tabular-nums text-[#0F172A]">
                  {comparison.requiredCoverage}%
                </span>
                <span className="font-mono text-xs tabular-nums text-[#64748B]">
                  {comparison.requiredMatched} из {comparison.requiredTotal}
                </span>
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-xs text-[#64748B]">Покрытие тегов hh.ru</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-xl font-semibold tabular-nums text-[#1D4ED8]">
                  {comparison.tagsCoverage}%
                </span>
                <span className="font-mono text-xs tabular-nums text-[#64748B]">
                  {comparison.tagsMatched} из {comparison.tagsTotal}
                </span>
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-xs text-[#64748B]">Не хватает по текущему фильтру</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-xl font-semibold tabular-nums text-[#D61F2C]">
                  {visibleMissing.length}
                </span>
                <span className="text-xs text-[#64748B]">навыков для добавления</span>
              </div>
            </div>
          </div>
        )}

        {/* Filter bar for Gap Comparison */}
        <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-0.5 bg-[#E2E8F0]/70 rounded-md">
              {[
                { val: 1, label: 'Все' },
                { val: 2, label: 'От 2 вак.' },
                { val: 3, label: 'От 3+' },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setMinCount(opt.val)}
                  className={`px-2 py-1 text-xs font-medium rounded whitespace-nowrap cursor-pointer ${
                    minCount === opt.val
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Фильтр по группе навыков"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | SkillCategory)}
              className="px-2.5 py-1 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-[#334155] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyRequired}
                onChange={(e) => setOnlyRequired(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-[#CBD5E1] accent-[#D61F2C]"
              />
              <span>Только обязательные</span>
            </label>
          </div>

          {hasResume && visibleMissing.length > 0 && (
            <button
              type="button"
              onClick={handleCopyMissing}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F1F5F9] rounded-md whitespace-nowrap cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Скопировать недостающие ({visibleMissing.length})</span>
            </button>
          )}
        </div>

        {!hasResume ? (
          <div className="px-6 py-10 text-center text-xs text-[#64748B]">
            Вставьте текст резюме выше, чтобы увидеть точный список недостающих ключевых слов и тегов hh.ru.
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-[#E2E8F0]">
            {/* Missing skills */}
            <div className="min-w-0">
              <div className="px-4 py-2.5 border-b border-[#E2E8F0] flex items-baseline justify-between">
                <h3 className="font-display text-xs font-bold text-[#D61F2C]">
                  Чего не хватает в резюме
                </h3>
                <span className="font-mono text-xs tabular-nums text-[#64748B]">
                  {visibleMissing.length} шт.
                </span>
              </div>
              {visibleMissing.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[#64748B]">
                  Отлично — все навыки по текущему фильтру уже упомянуты в резюме.
                </div>
              ) : (
                <div className="max-h-[480px] overflow-y-auto divide-y divide-[#F1F5F9]">
                  {visibleMissing.map((item) => {
                    const metaParts: string[] = [];
                    const catLabel = categoryLabelRu(item.primaryCategory);
                    if (catLabel) metaParts.push(catLabel);
                    if (item.requiredCount > 0) metaParts.push(`обяз. ${item.requiredCount}`);
                    if (item.plusCount > 0) metaParts.push(`плюс ${item.plusCount}`);
                    if (item.inTags) metaParts.push('тег hh.ru');

                    return (
                      <button
                        key={item.normalized}
                        type="button"
                        onClick={() =>
                          onSelectTerm(
                            item.label,
                            item.normalized,
                            item.inText ? 'text' : 'tags'
                          )
                        }
                        className="w-full px-4 py-2.5 text-left hover:bg-[#F8FAFC] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[#0F172A] truncate">
                            {item.label}
                          </div>
                          {metaParts.length > 0 && (
                            <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                              {metaParts.join(' · ')}
                            </div>
                          )}
                        </div>
                        <div className="font-mono text-xs tabular-nums shrink-0 text-right">
                          <span className="font-medium text-[#0F172A]">{item.count}</span>
                          <span className="text-[#64748B] ml-1.5">{item.percent}%</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Matched skills */}
            <div className="min-w-0">
              <div className="px-4 py-2.5 border-b border-[#E2E8F0] flex items-baseline justify-between">
                <h3 className="font-display text-xs font-bold text-[#15803D]">
                  Уже есть в резюме
                </h3>
                <span className="font-mono text-xs tabular-nums text-[#64748B]">
                  {visibleMatched.length} шт.
                </span>
              </div>
              {visibleMatched.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[#64748B]">
                  Пока совпадений по текущему фильтру не найдено.
                </div>
              ) : (
                <div className="max-h-[480px] overflow-y-auto divide-y divide-[#F1F5F9]">
                  {visibleMatched.map((item) => {
                    const metaParts: string[] = [];
                    const catLabel = categoryLabelRu(item.primaryCategory);
                    if (catLabel) metaParts.push(catLabel);
                    if (item.requiredCount > 0) metaParts.push(`обяз. ${item.requiredCount}`);
                    if (item.inTags) metaParts.push('тег hh.ru');

                    return (
                      <button
                        key={item.normalized}
                        type="button"
                        onClick={() =>
                          onSelectTerm(
                            item.label,
                            item.normalized,
                            item.inText ? 'text' : 'tags'
                          )
                        }
                        className="w-full px-4 py-2.5 text-left hover:bg-[#F8FAFC] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-[#0F172A] truncate">
                            {item.label}
                          </div>
                          {metaParts.length > 0 && (
                            <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                              {metaParts.join(' · ')}
                            </div>
                          )}
                        </div>
                        <div className="font-mono text-xs tabular-nums shrink-0 text-right">
                          <span className="font-medium text-[#15803D]">{item.count}</span>
                          <span className="text-[#64748B] ml-1.5">{item.percent}%</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
