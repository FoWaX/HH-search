import { useState } from 'react';
import { Columns2, EyeOff, Merge, Table2, X } from 'lucide-react';
import type { SkillStat } from '../types';
import { categoryLabelRu } from '../utils/analytics';

interface SummaryTwoColumnTableProps {
  textStats: SkillStat[];
  tagStats: SkillStat[];
  totalVacancies: number;
  selectedSkillKey: string | null;
  onSelectSkill: (stat: SkillStat, column: 'text' | 'tags') => void;
  onHideStopWord: (normalized: string) => void;
  onMergeSynonyms: (canonicalLabel: string, aliases: string[]) => void;
}

export function SummaryTwoColumnTable({
  textStats,
  tagStats,
  totalVacancies,
  selectedSkillKey,
  onSelectSkill,
  onHideStopWord,
  onMergeSynonyms,
}: SummaryTwoColumnTableProps) {
  const [layoutMode, setLayoutMode] = useState<'split' | 'unified'>('split');
  const [mergeMode, setMergeMode] = useState(false);
  const [selectedForMerge, setSelectedForMerge] = useState<
    Array<{ normalized: string; label: string }>
  >([]);
  const [canonicalInput, setCanonicalInput] = useState('');

  const maxRows = Math.max(textStats.length, tagStats.length);

  const toggleMergeSelection = (stat: SkillStat) => {
    setSelectedForMerge((prev) => {
      const exists = prev.some((p) => p.normalized === stat.normalized);
      const next = exists
        ? prev.filter((p) => p.normalized !== stat.normalized)
        : [...prev, { normalized: stat.normalized, label: stat.label }];
      if (next.length > 0 && (!canonicalInput.trim() || exists)) {
        setCanonicalInput(next[0].label);
      } else if (next.length === 0) {
        setCanonicalInput('');
      }
      return next;
    });
  };

  const handleConfirmMerge = () => {
    if (selectedForMerge.length < 2) return;
    const canonical = canonicalInput.trim() || selectedForMerge[0].label;
    const aliases = selectedForMerge.map((s) => s.label);
    onMergeSynonyms(canonical, aliases);
    setSelectedForMerge([]);
    setCanonicalInput('');
    setMergeMode(false);
  };

  const selectedMergeSet = new Set(selectedForMerge.map((s) => s.normalized));

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
      {/* Sub-header with layout toggle & synonym merge trigger */}
      <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[#475569]">
          Нажмите на строку для просмотра вакансий · выборка{' '}
          <span className="font-mono tabular-nums font-medium text-[#0F172A]">
            {totalVacancies}
          </span>{' '}
          вак.
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setMergeMode((prev) => !prev);
              setSelectedForMerge([]);
              setCanonicalInput('');
              if (layoutMode === 'unified') setLayoutMode('split');
            }}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap transition-colors cursor-pointer ${
              mergeMode
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-[#475569] border-[#E2E8F0] hover:text-[#0F172A]'
            }`}
          >
            <Merge className="w-3.5 h-3.5" />
            <span>{mergeMode ? 'Отменить склейку' : 'Склеить синонимы'}</span>
          </button>

          <div className="flex items-center gap-1 p-0.5 bg-[#E2E8F0]/70 rounded-md">
            <button
              type="button"
              onClick={() => setLayoutMode('split')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
                layoutMode === 'split'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              <span>Две таблицы</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setLayoutMode('unified');
                setMergeMode(false);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
                layoutMode === 'unified'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>Единая (2 ст.)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline Synonym Merge Bar */}
      {mergeMode && (
        <div className="px-4 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#334155]">
            {selectedForMerge.length < 2 ? (
              <span>
                Отметьте галочками 2 или больше синонимов в таблицах ниже (выбрано:{' '}
                <strong className="font-mono tabular-nums">{selectedForMerge.length}</strong>).
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-[#0F172A]">
                  Объединить ({selectedForMerge.map((s) => s.label).join(' + ')}) в:
                </span>
                <input
                  type="text"
                  value={canonicalInput}
                  onChange={(e) => setCanonicalInput(e.target.value)}
                  placeholder="Главное название"
                  className="px-2.5 py-1 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
                />
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {selectedForMerge.length >= 2 && (
              <button
                type="button"
                onClick={handleConfirmMerge}
                className="px-3 py-1.5 text-xs font-medium text-white bg-[#D61F2C] hover:bg-[#B91C27] rounded-md whitespace-nowrap cursor-pointer"
              >
                Объединить в один навык
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMergeMode(false);
                setSelectedForMerge([]);
                setCanonicalInput('');
              }}
              aria-label="Закрыть режим склейки"
              className="p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {layoutMode === 'split' ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-[#E2E8F0]">
          {/* Column 1: AI-extracted description keywords */}
          <SkillColumnTable
            title="Столбец 1. Слова из текста вакансий"
            subtitle="Технологии, задачи, предметная область и личные качества (обязательно / плюс)"
            stats={textStats}
            barColorClass="bg-[#D61F2C]"
            column="text"
            selectedSkillKey={selectedSkillKey}
            mergeMode={mergeMode}
            selectedMergeSet={selectedMergeSet}
            onToggleMerge={toggleMergeSelection}
            onSelectSkill={onSelectSkill}
            onHideStopWord={onHideStopWord}
            emptyMessage="По текущему фильтру ключевых слов из текста не найдено."
          />

          {/* Column 2: Official hh.ru key_skills tags */}
          <SkillColumnTable
            title="Столбец 2. Теги ключевых навыков hh.ru"
            subtitle="Все официальные теги из блока «Ключевые навыки»"
            stats={tagStats}
            barColorClass="bg-[#1D4ED8]"
            column="tags"
            selectedSkillKey={selectedSkillKey}
            mergeMode={mergeMode}
            selectedMergeSet={selectedMergeSet}
            onToggleMerge={toggleMergeSelection}
            onSelectSkill={onSelectSkill}
            onHideStopWord={onHideStopWord}
            emptyMessage="В собранных вакансиях не указаны официальные теги hh.ru или они скрыты фильтром."
          />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-medium text-[#475569]">
                <th className="py-2.5 pl-4 pr-2 w-10 font-mono text-right">#</th>
                <th className="py-2.5 px-3 border-r border-[#E2E8F0]">
                  Столбец 1. Ключевые слова из текста
                </th>
                <th className="py-2.5 px-3 w-32 text-right border-r border-[#E2E8F0]">
                  Частота
                </th>
                <th className="py-2.5 px-3">Столбец 2. Теги навыков hh.ru</th>
                <th className="py-2.5 pl-3 pr-4 w-28 text-right">Частота</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-sm">
              {maxRows === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-[#64748B]">
                    Нет строк, соответствующих текущим фильтрам.
                  </td>
                </tr>
              ) : (
                Array.from({ length: maxRows }).map((_, idx) => {
                  const kw = textStats[idx];
                  const tag = tagStats[idx];
                  return (
                    <tr key={idx} className="hover:bg-[#F8FAFC] transition-colors h-10">
                      <td className="py-2 pl-4 pr-2 font-mono text-xs tabular-nums text-[#94A3B8] text-right">
                        {idx + 1}
                      </td>
                      <td className="py-2 px-3 border-r border-[#F1F5F9]">
                        {kw ? (
                          <button
                            type="button"
                            onClick={() => onSelectSkill(kw, 'text')}
                            className="text-left text-[#0F172A] hover:text-[#D61F2C] font-medium transition-colors cursor-pointer"
                          >
                            {kw.label}
                          </button>
                        ) : (
                          <span className="text-[#CBD5E1]">—</span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-xs tabular-nums text-[#475569] border-r border-[#E2E8F0]">
                        {kw ? `${kw.count} (${kw.percent}%)` : ''}
                      </td>
                      <td className="py-2 px-3">
                        {tag ? (
                          <button
                            type="button"
                            onClick={() => onSelectSkill(tag, 'tags')}
                            className="text-left text-[#0F172A] hover:text-[#1D4ED8] font-medium transition-colors cursor-pointer"
                          >
                            {tag.label}
                          </button>
                        ) : (
                          <span className="text-[#CBD5E1]">—</span>
                        )}
                      </td>
                      <td className="py-2 pl-3 pr-4 text-right font-mono text-xs tabular-nums text-[#475569]">
                        {tag ? `${tag.count} (${tag.percent}%)` : ''}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

interface SkillColumnTableProps {
  title: string;
  subtitle: string;
  stats: SkillStat[];
  barColorClass: string;
  column: 'text' | 'tags';
  selectedSkillKey: string | null;
  mergeMode: boolean;
  selectedMergeSet: Set<string>;
  onToggleMerge: (stat: SkillStat) => void;
  onSelectSkill: (stat: SkillStat, column: 'text' | 'tags') => void;
  onHideStopWord: (normalized: string) => void;
  emptyMessage: string;
}

function SkillColumnTable({
  title,
  subtitle,
  stats,
  barColorClass,
  column,
  selectedSkillKey,
  mergeMode,
  selectedMergeSet,
  onToggleMerge,
  onSelectSkill,
  onHideStopWord,
  emptyMessage,
}: SkillColumnTableProps) {
  return (
    <div className="flex flex-col min-w-0">
      <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-display text-sm font-bold text-[#0F172A] truncate">
            {title}
          </h3>
          <p className="text-xs text-[#64748B] mt-0.5 truncate">{subtitle}</p>
        </div>
        <span className="font-mono text-xs tabular-nums text-[#475569] shrink-0">
          {stats.length} шт.
        </span>
      </div>

      {stats.length === 0 ? (
        <div className="px-4 py-10 text-center text-xs text-[#64748B]">
          {emptyMessage}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-medium text-[#64748B]">
                <th className="py-2 pl-4 pr-2 w-9 text-right font-mono">
                  {mergeMode ? '' : '#'}
                </th>
                <th className="py-2 px-2">Навык / ключевое слово</th>
                <th className="py-2 px-2 w-20 hidden sm:table-cell">Доля</th>
                <th className="py-2 px-2 w-12 text-right">Вак.</th>
                <th className="py-2 px-2 w-12 text-right">%</th>
                <th className="py-2 pr-3 pl-1 w-8" aria-label="Действие" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {stats.map((item, idx) => {
                const isSelected = selectedSkillKey === `${column}:${item.normalized}`;
                const isMergeChecked = selectedMergeSet.has(item.normalized);
                const catLabel = column === 'text' ? categoryLabelRu(item.primaryCategory) : '';
                const hasPriorityMeta =
                  column === 'text' && (item.plusCount > 0 || Boolean(catLabel));

                const sublineParts: string[] = [];
                if (catLabel) sublineParts.push(catLabel);
                if (hasPriorityMeta) {
                  if (item.requiredCount > 0 && item.plusCount > 0) {
                    sublineParts.push(`обяз. ${item.requiredCount} · плюс ${item.plusCount}`);
                  } else if (item.plusCount > 0 && item.requiredCount === 0) {
                    sublineParts.push(`только плюс (${item.plusCount})`);
                  }
                }
                if (item.mergedAliases && item.mergedAliases.length > 0) {
                  sublineParts.push(`+${item.mergedAliases.length} синон.`);
                }

                return (
                  <tr
                    key={item.normalized}
                    className={`group transition-colors ${
                      isMergeChecked
                        ? 'bg-[#FEF2F2]'
                        : isSelected
                        ? 'bg-[#F1F5F9]'
                        : 'hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <td className="py-2 pl-4 pr-2 font-mono text-[11px] tabular-nums text-[#94A3B8] text-right align-top">
                      {mergeMode ? (
                        <input
                          type="checkbox"
                          checked={isMergeChecked}
                          onChange={() => onToggleMerge(item)}
                          aria-label={`Выбрать ${item.label} для склейки`}
                          className="mt-0.5 w-3.5 h-3.5 rounded border-[#CBD5E1] accent-[#D61F2C] cursor-pointer"
                        />
                      ) : (
                        idx + 1
                      )}
                    </td>
                    <td className="py-2 px-2 max-w-[240px]">
                      <button
                        type="button"
                        onClick={() =>
                          mergeMode ? onToggleMerge(item) : onSelectSkill(item, column)
                        }
                        className="w-full text-left text-[13px] font-medium text-[#0F172A] hover:text-[#D61F2C] truncate block transition-colors cursor-pointer"
                        title={
                          item.mergedAliases?.length
                            ? `${item.label} (синонимы: ${item.mergedAliases.join(', ')})`
                            : item.label
                        }
                      >
                        {item.label}
                      </button>
                      {sublineParts.length > 0 && (
                        <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                          {sublineParts.join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-2 hidden sm:table-cell align-middle">
                      <div className="h-1.5 w-full bg-[#F1F5F9] rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${barColorClass}`}
                          style={{ width: `${Math.max(item.percent, 4)}%` }}
                        />
                      </div>
                    </td>
                    <td className="py-2 px-2 font-mono text-xs tabular-nums text-[#0F172A] text-right font-medium align-middle">
                      {item.count}
                    </td>
                    <td className="py-2 px-2 font-mono text-xs tabular-nums text-[#64748B] text-right align-middle">
                      {item.percent}%
                    </td>
                    <td className="py-2 pr-3 pl-1 text-right align-middle">
                      <button
                        type="button"
                        onClick={() => onHideStopWord(item.normalized)}
                        title="Скрыть в стоп-слова"
                        aria-label={`Скрыть ${item.label}`}
                        className="p-1 text-[#94A3B8] hover:text-[#0F172A] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
