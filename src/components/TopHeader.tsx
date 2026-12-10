import { Download, Menu } from 'lucide-react';
import type { WorkspaceTab } from '../types';

interface TopHeaderProps {
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  canExport: boolean;
  onExportXlsx: () => void;
  onToggleSidebar: () => void;
  vacancyCount: number;
}

const TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: 'summary', label: 'Сводная таблица' },
  { id: 'vacancies', label: 'По вакансиям' },
  { id: 'comparison', label: 'Пересечения' },
  { id: 'resume', label: 'Резюме и заголовки' },
];

export function TopHeader({
  activeTab,
  onTabChange,
  canExport,
  onExportXlsx,
  onToggleSidebar,
  vacancyCount,
}: TopHeaderProps) {
  return (
    <header className="sticky top-0 z-30 h-14 bg-white border-b border-[#E2E8F0] px-4 lg:px-6 flex items-center justify-between gap-8">
      {/* Zone 1: Brand wordmark (single text element) */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Открыть панель параметров"
          className="lg:hidden p-2 -ml-2 text-[#475569] hover:text-[#0F172A] rounded-md transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onTabChange('summary');
          }}
          className="font-display text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
        >
          ВакансияСкан
        </a>
      </div>

      {/* Zone 2: Concise single-line navigation links */}
      <nav aria-label="Разделы анализа" className="hidden md:flex items-center gap-6 h-full">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`relative h-full inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isActive
                  ? 'text-[#0F172A]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <span>{tab.label}</span>
              {tab.id === 'vacancies' && vacancyCount > 0 && (
                <span className="font-mono text-xs tabular-nums text-[#64748B]">
                  {vacancyCount}
                </span>
              )}
              {isActive && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#D61F2C]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary CTA */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onExportXlsx}
          disabled={!canExport}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer bg-[#D61F2C] text-white hover:bg-[#B91C27] disabled:bg-[#E2E8F0] disabled:text-[#94A3B8] disabled:cursor-not-allowed"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Скачать Excel</span>
        </button>
      </div>
    </header>
  );
}
