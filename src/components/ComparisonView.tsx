import type { SkillStat } from '../types';
import type { SkillComparisonResult } from '../utils/analytics';

interface ComparisonViewProps {
  comparison: SkillComparisonResult;
  onSelectTerm: (label: string, normalized: string, column: 'text' | 'tags', vacancyIds: string[]) => void;
}

export function ComparisonView({ comparison, onSelectTerm }: ComparisonViewProps) {
  return (
    <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs text-[#475569]">
        <span>
          Сопоставление показывает, какие требования встречаются и в тексте, и в тегах, а какие рекрутеры указывают только в описании.
        </span>
        <span className="font-mono tabular-nums font-medium text-[#0F172A]">
          Пересечение: {comparison.overlapRate}%
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0]">
        {/* Column A: Both text and hh.ru tags */}
        <div className="flex flex-col min-w-0">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-baseline justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[#0F172A]">
                И в тексте, и в тегах
              </h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                Обязательное ядро для резюме
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-[#16A34A] font-medium">
              {comparison.both.length}
            </span>
          </div>

          {comparison.both.length === 0 ? (
            <p className="px-4 py-8 text-xs text-[#64748B] text-center">
              Точных совпадений между колонками не найдено.
            </p>
          ) : (
            <ul className="divide-y divide-[#F1F5F9]">
              {comparison.both.map((row) => (
                <li key={row.normalized}>
                  <button
                    type="button"
                    onClick={() =>
                      onSelectTerm(row.label, row.normalized, 'text', row.vacancyIds)
                    }
                    className="w-full px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-[#F8FAFC] transition-colors text-left cursor-pointer"
                  >
                    <span className="text-[13px] font-medium text-[#0F172A] truncate">
                      {row.label}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#475569] shrink-0">
                      текст {row.textCount} · теги {row.tagCount}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Column B: Only in description text */}
        <SingleGapColumn
          title="Только в тексте описания"
          subtitle="Скрытые требования без тегов hh.ru"
          accentTextClass="text-[#D61F2C]"
          items={comparison.textOnly}
          column="text"
          onSelectTerm={onSelectTerm}
          emptyText="Все слова из текста продублированы в тегах."
        />

        {/* Column C: Only in hh.ru tags */}
        <SingleGapColumn
          title="Только в тегах hh.ru"
          subtitle="Вынесены в блок тегов, но реже в тексте"
          accentTextClass="text-[#1D4ED8]"
          items={comparison.tagsOnly}
          column="tags"
          onSelectTerm={onSelectTerm}
          emptyText="Все теги hh.ru подтверждены текстом описаний."
        />
      </div>
    </div>
  );
}

interface SingleGapColumnProps {
  title: string;
  subtitle: string;
  accentTextClass: string;
  items: SkillStat[];
  column: 'text' | 'tags';
  onSelectTerm: (label: string, normalized: string, column: 'text' | 'tags', vacancyIds: string[]) => void;
  emptyText: string;
}

function SingleGapColumn({
  title,
  subtitle,
  accentTextClass,
  items,
  column,
  onSelectTerm,
  emptyText,
}: SingleGapColumnProps) {
  return (
    <div className="flex flex-col min-w-0">
      <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-baseline justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-[#0F172A]">{title}</h3>
          <p className="text-xs text-[#64748B] mt-0.5">{subtitle}</p>
        </div>
        <span className={`font-mono text-xs tabular-nums font-medium ${accentTextClass}`}>
          {items.length}
        </span>
      </div>

      {items.length === 0 ? (
        <p className="px-4 py-8 text-xs text-[#64748B] text-center">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-[#F1F5F9]">
          {items.map((item) => (
            <li key={item.normalized}>
              <button
                type="button"
                onClick={() =>
                  onSelectTerm(item.label, item.normalized, column, item.vacancyIds)
                }
                className="w-full px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-[#F8FAFC] transition-colors text-left cursor-pointer"
              >
                <span className="text-[13px] font-medium text-[#0F172A] truncate">
                  {item.label}
                </span>
                <span className="font-mono text-xs tabular-nums text-[#475569] shrink-0">
                  {item.count} ({item.percent}%)
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
