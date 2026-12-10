import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  History,
  Link2,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AnalysisSession,
  AreaOption,
  CollectRequest,
  ManualVacancyInput,
  SuggestItem,
} from '../types';
import { fetchTitleSuggestions } from '../utils/api';

export type SidebarInputMode = 'search' | 'urls' | 'manual';

interface CollectorSidebarProps {
  areas: AreaOption[];
  isRunning: boolean;
  inputMode: SidebarInputMode;
  onInputModeChange: (mode: SidebarInputMode) => void;
  searchQuery: string;
  onSearchQueryChange: (val: string) => void;
  areaIds: string[];
  onAreaIdsChange: (val: string[]) => void;
  experience: string;
  onExperienceChange: (val: string) => void;
  remoteOnly: boolean;
  onRemoteOnlyChange: (val: boolean) => void;
  limit: number;
  onLimitChange: (val: number) => void;
  includeSimilar: boolean;
  onIncludeSimilarChange: (val: boolean) => void;
  similarPerVacancy: number;
  onSimilarPerVacancyChange: (val: number) => void;
  urlsText: string;
  onUrlsTextChange: (val: string) => void;
  onStartCollect: (req: CollectRequest) => void;
  onCancelCollect: () => void;
  onSubmitManual: (item: ManualVacancyInput, appendToCurrent: boolean) => Promise<void>;
  hasCurrentSession: boolean;
  sessions: AnalysisSession[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const EXPERIENCE_OPTIONS = [
  { value: '', label: 'Любой опыт' },
  { value: 'noExperience', label: 'Нет опыта' },
  { value: 'between1And3', label: 'От 1 до 3 лет' },
  { value: 'between3And6', label: 'От 3 до 6 лет' },
  { value: 'moreThan6', label: 'Более 6 лет' },
];

function countRecognizedHhIds(raw: string): number {
  const tokens = raw
    .split(/[\n,;\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const found = new Set<string>();
  for (const token of tokens) {
    if (/^\d{5,12}$/.test(token)) {
      found.add(token);
      continue;
    }
    const m = token.match(/hh\.(?:ru|kz|by|uz)\/vacancy\/(\d{5,12})/i);
    if (m?.[1]) found.add(m[1]);
  }
  return found.size;
}

export function CollectorSidebar({
  areas,
  isRunning,
  inputMode,
  onInputModeChange,
  searchQuery,
  onSearchQueryChange,
  areaIds,
  onAreaIdsChange,
  experience,
  onExperienceChange,
  remoteOnly,
  onRemoteOnlyChange,
  limit,
  onLimitChange,
  includeSimilar,
  onIncludeSimilarChange,
  similarPerVacancy,
  onSimilarPerVacancyChange,
  urlsText,
  onUrlsTextChange,
  onStartCollect,
  onCancelCollect,
  onSubmitManual,
  hasCurrentSession,
  sessions,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  mobileOpen,
  onCloseMobile,
}: CollectorSidebarProps) {
  const [areaFilter, setAreaFilter] = useState('');
  const [manualTitle, setManualTitle] = useState('');
  const [manualCompany, setManualCompany] = useState('');
  const [manualUrl, setManualUrl] = useState('');
  const [manualDescription, setManualDescription] = useState('');
  const [manualTagsRaw, setManualTagsRaw] = useState('');
  const [manualAppend, setManualAppend] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Live hh.ru title suggestions dropdown
  const [suggestions, setSuggestions] = useState<SuggestItem[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const suppressNextFetchRef = useRef(false);

  useEffect(() => {
    if (inputMode !== 'search') return;
    if (suppressNextFetchRef.current) {
      suppressNextFetchRef.current = false;
      return;
    }
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setLoadingSuggestions(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoadingSuggestions(true);
      try {
        const items = await fetchTitleSuggestions(q, controller.signal);
        if (!controller.signal.aborted) {
          setSuggestions(items);
          setActiveSuggestionIdx(-1);
        }
      } catch {
        // Ignore aborted or failed suggestion requests
      } finally {
        if (!controller.signal.aborted) {
          setLoadingSuggestions(false);
        }
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, inputMode]);

  const selectedAreaSet = useMemo(() => new Set(areaIds), [areaIds]);

  const visibleAreas = useMemo(() => {
    const q = areaFilter.trim().toLowerCase();
    if (q) {
      return areas
        .filter(
          (a) =>
            a.name.toLowerCase().includes(q) ||
            (a.parentName && a.parentName.toLowerCase().includes(q))
        )
        .slice(0, 80);
    }

    // Float currently selected regions/cities to the top when not searching
    const selectedItems = areas.filter((a) => selectedAreaSet.has(a.id));
    const rest = areas.filter((a) => !selectedAreaSet.has(a.id)).slice(0, 75);
    return [...selectedItems, ...rest];
  }, [areas, areaFilter, selectedAreaSet]);

  const toggleArea = (id: string) => {
    if (selectedAreaSet.has(id)) {
      onAreaIdsChange(areaIds.filter((item) => item !== id));
    } else {
      // If user checks a specific city/region while "Россия (вся)" (113) was checked,
      // remove "113" automatically so the specific selection actually narrows the search.
      if (id !== '113' && selectedAreaSet.has('113')) {
        onAreaIdsChange([...areaIds.filter((item) => item !== '113'), id]);
      } else if (id === '113') {
        onAreaIdsChange(['113']);
      } else {
        onAreaIdsChange([...areaIds, id]);
      }
    }
  };

  const selectSuggestion = (text: string) => {
    suppressNextFetchRef.current = true;
    onSearchQueryChange(text);
    setSuggestionsOpen(false);
    setActiveSuggestionIdx(-1);
  };

  const handleQueryKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!suggestionsOpen || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) =>
        prev <= 0 ? suggestions.length - 1 : prev - 1
      );
    } else if (e.key === 'Enter' && activeSuggestionIdx >= 0) {
      e.preventDefault();
      selectSuggestion(suggestions[activeSuggestionIdx].text);
    } else if (e.key === 'Escape') {
      setSuggestionsOpen(false);
    }
  };

  const recognizedUrlCount = useMemo(() => countRecognizedHhIds(urlsText), [urlsText]);

  const estimatedTotalWithSimilar = useMemo(() => {
    const base = inputMode === 'urls' ? Math.max(recognizedUrlCount, 1) : limit;
    if (!includeSimilar) return base;
    const expandedParents = Math.min(base, 6);
    return Math.min(60, base + expandedParents * similarPerVacancy);
  }, [inputMode, recognizedUrlCount, limit, includeSimilar, similarPerVacancy]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    setSuggestionsOpen(false);

    if (isRunning) {
      onCancelCollect();
      return;
    }

    if (inputMode === 'search') {
      if (!searchQuery.trim()) {
        setValidationError('Введите название должности или ключевой запрос.');
        return;
      }
      onStartCollect({
        mode: 'search',
        query: searchQuery.trim(),
        areaIds: areaIds.length > 0 ? areaIds : ['113'],
        experience,
        remoteOnly,
        limit,
        includeSimilar,
        similarPerVacancy,
      });
      onCloseMobile();
      return;
    }

    if (inputMode === 'urls') {
      if (recognizedUrlCount === 0) {
        setValidationError('Вставьте хотя бы одну ссылку hh.ru/vacancy/... или ID вакансии.');
        return;
      }
      onStartCollect({
        mode: 'urls',
        urlsText,
        limit: Math.max(recognizedUrlCount, 1),
        includeSimilar,
        similarPerVacancy,
      });
      onCloseMobile();
      return;
    }

    // Manual mode
    if (!manualDescription.trim()) {
      setValidationError('Вставьте текст описания и требований вакансии.');
      return;
    }

    const hhTags = manualTagsRaw
      .split(/[,;\n]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    await onSubmitManual(
      {
        title: manualTitle.trim() || 'Вакансия (ручной ввод)',
        company: manualCompany.trim(),
        url: manualUrl.trim(),
        descriptionText: manualDescription.trim(),
        hhTags,
      },
      manualAppend && hasCurrentSession
    );

    setManualTitle('');
    setManualCompany('');
    setManualUrl('');
    setManualDescription('');
    setManualTagsRaw('');
    onCloseMobile();
  };

  const sidebarBody = (
    <aside className="w-[320px] shrink-0 bg-white border-r border-[#E2E8F0] flex flex-col h-[calc(100vh-3.5rem)] overflow-y-auto">
      <div className="p-4 border-b border-[#E2E8F0]">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-sm font-bold text-[#0F172A]">
            Параметры сбора
          </h2>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Закрыть панель"
            className="lg:hidden p-1 text-[#64748B] hover:text-[#0F172A]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Mode Control */}
        <div className="grid grid-cols-3 gap-1 p-1 bg-[#F1F5F9] rounded-md">
          <button
            type="button"
            onClick={() => {
              onInputModeChange('search');
              setValidationError(null);
            }}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
              inputMode === 'search'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span>Поиск</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onInputModeChange('urls');
              setValidationError(null);
            }}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
              inputMode === 'urls'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Link2 className="w-3.5 h-3.5 shrink-0" />
            <span>Ссылки</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onInputModeChange('manual');
              setValidationError(null);
            }}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-2 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
              inputMode === 'manual'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span>Вручную</span>
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-4 space-y-4 border-b border-[#E2E8F0]">
        {inputMode === 'search' && (
          <>
            {/* Job title input with live hh.ru suggestions dropdown */}
            <div className="relative">
              <label
                htmlFor="hh-query"
                className="block text-xs font-medium text-[#334155] mb-1.5"
              >
                Должность или запрос на hh.ru
              </label>
              <input
                id="hh-query"
                type="text"
                autoComplete="off"
                value={searchQuery}
                onChange={(e) => {
                  onSearchQueryChange(e.target.value);
                  setSuggestionsOpen(true);
                }}
                onFocus={() => {
                  if (searchQuery.trim().length >= 2) {
                    setSuggestionsOpen(true);
                  }
                }}
                onBlur={() => {
                  window.setTimeout(() => setSuggestionsOpen(false), 150);
                }}
                onKeyDown={handleQueryKeyDown}
                placeholder="Начните вводить, напр.: Аналитик"
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F172A]"
              />

              {suggestionsOpen &&
                searchQuery.trim().length >= 2 &&
                (suggestions.length > 0 || loadingSuggestions) && (
                  <div
                    role="listbox"
                    aria-label="Подсказки названий вакансий hh.ru"
                    className="absolute left-0 right-0 top-full mt-1 z-30 bg-white border border-[#CBD5E1] rounded-md shadow-lg max-h-60 overflow-y-auto"
                  >
                    <div className="px-2.5 py-1.5 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] text-[#64748B] flex items-center justify-between">
                      <span>Популярные названия на hh.ru</span>
                      {loadingSuggestions && <span>Поиск…</span>}
                    </div>
                    {suggestions.map((item, idx) => {
                      const active = idx === activeSuggestionIdx;
                      return (
                        <button
                          key={`${item.kind}-${item.text}`}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            selectSuggestion(item.text);
                          }}
                          className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#F1F5F9] text-[#0F172A]'
                              : 'text-[#0F172A] hover:bg-[#F8FAFC]'
                          }`}
                        >
                          <span className="font-medium truncate">{item.text}</span>
                          <span className="text-[10px] text-[#94A3B8] whitespace-nowrap shrink-0">
                            {item.kind === 'position' ? 'Должность' : 'Запрос'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
            </div>

            {/* Multi-select checkbox list for cities and oblasts */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="hh-area-filter"
                  className="text-xs font-medium text-[#334155]"
                >
                  Города и области
                </label>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                    {areaIds.length === 0 ? 'Вся Россия' : `Выбрано: ${areaIds.length}`}
                  </span>
                  {areaIds.length > 0 && !(areaIds.length === 1 && areaIds[0] === '113') && (
                    <button
                      type="button"
                      onClick={() => onAreaIdsChange(['113'])}
                      className="text-[11px] text-[#D61F2C] hover:underline cursor-pointer"
                    >
                      Сбросить
                    </button>
                  )}
                </div>
              </div>

              <input
                id="hh-area-filter"
                type="text"
                value={areaFilter}
                onChange={(e) => setAreaFilter(e.target.value)}
                placeholder="Найти город или область…"
                className="w-full px-2.5 py-1.5 mb-1.5 text-xs bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F172A]"
              />

              <div className="border border-[#CBD5E1] rounded-md bg-white max-h-40 overflow-y-auto divide-y divide-[#F1F5F9]">
                {visibleAreas.length === 0 ? (
                  <div className="px-3 py-3 text-xs text-[#94A3B8] text-center">
                    Регион не найден
                  </div>
                ) : (
                  visibleAreas.map((area) => {
                    const checked = selectedAreaSet.has(area.id);
                    return (
                      <label
                        key={area.id}
                        className={`flex items-start gap-2 px-2.5 py-1.5 text-xs cursor-pointer select-none transition-colors ${
                          checked ? 'bg-[#F8FAFC] text-[#0F172A]' : 'text-[#334155] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleArea(area.id)}
                          className="mt-0.5 w-3.5 h-3.5 rounded border-[#CBD5E1] accent-[#D61F2C] shrink-0"
                        />
                        <span className="min-w-0 leading-snug">
                          <span className={checked ? 'font-medium' : ''}>{area.name}</span>
                          {area.parentName && (
                            <span className="text-[11px] text-[#94A3B8]">
                              {' '}
                              · {area.parentName}
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
              <p className="mt-1 text-[11px] text-[#64748B]">
                Можно отметить сразу несколько городов и областей.
              </p>
            </div>

            {/* Experience */}
            <div>
              <label
                htmlFor="hh-experience"
                className="block text-xs font-medium text-[#334155] mb-1.5"
              >
                Опыт работы
              </label>
              <select
                id="hh-experience"
                value={experience}
                onChange={(e) => onExperienceChange(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
              >
                {EXPERIENCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Explicit Work Format selector */}
            <div>
              <label
                htmlFor="hh-work-format"
                className="block text-xs font-medium text-[#334155] mb-1.5"
              >
                Формат работы
              </label>
              <select
                id="hh-work-format"
                value={remoteOnly ? 'remote' : 'all'}
                onChange={(e) => onRemoteOnlyChange(e.target.value === 'remote')}
                className="w-full px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
              >
                <option value="all">Все форматы (очная, гибрид, удалёнка)</option>
                <option value="remote">Только удалённая работа</option>
              </select>
            </div>

            {/* Main search count */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="hh-limit" className="text-xs font-medium text-[#334155]">
                  Вакансий из поиска
                </label>
                <span className="font-mono text-xs font-medium tabular-nums text-[#0F172A]">
                  {limit}
                </span>
              </div>
              <input
                id="hh-limit"
                type="range"
                min={5}
                max={40}
                step={5}
                value={limit}
                onChange={(e) => onLimitChange(Number(e.target.value))}
                className="w-full accent-[#D61F2C] cursor-pointer"
              />
              <div className="flex justify-between font-mono text-[11px] tabular-nums text-[#94A3B8]">
                <span>5</span>
                <span>20</span>
                <span>40</span>
              </div>
            </div>
          </>
        )}

        {inputMode === 'urls' && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="hh-urls" className="text-xs font-medium text-[#334155]">
                Ссылки или ID вакансий hh.ru
              </label>
              <span className="font-mono text-[11px] tabular-nums text-[#475569]">
                Найдено: {recognizedUrlCount}
              </span>
            </div>
            <textarea
              id="hh-urls"
              rows={6}
              value={urlsText}
              onChange={(e) => onUrlsTextChange(e.target.value)}
              placeholder={'https://hh.ru/vacancy/12345678\nhttps://hh.ru/vacancy/87654321\nили просто ID по одному в строке'}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F172A]"
            />
          </div>
        )}

        {(inputMode === 'search' || inputMode === 'urls') && (
          <div className="pt-2.5 border-t border-[#F1F5F9] space-y-2.5">
            <label className="flex items-start gap-2.5 text-xs text-[#334155] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSimilar}
                onChange={(e) => onIncludeSimilarChange(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded border-[#CBD5E1] accent-[#D61F2C] shrink-0"
              />
              <span>
                <span className="font-medium text-[#0F172A]">
                  Добирать похожие вакансии
                </span>
                <span className="block text-[11px] text-[#64748B] mt-0.5 leading-snug">
                  К первым найденным вакансиям добавятся похожие предложения с той же ролью и навыками.
                </span>
              </span>
            </label>

            {includeSimilar && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="hh-similar-depth" className="text-xs text-[#475569]">
                    Сколько похожих добавить к каждой
                  </label>
                  <span className="font-mono text-xs font-medium tabular-nums text-[#0F172A]">
                    до {similarPerVacancy}
                  </span>
                </div>
                <input
                  id="hh-similar-depth"
                  type="range"
                  min={2}
                  max={8}
                  step={1}
                  value={similarPerVacancy}
                  onChange={(e) => onSimilarPerVacancyChange(Number(e.target.value))}
                  className="w-full accent-[#D61F2C] cursor-pointer"
                />
                <div className="text-[11px] text-[#64748B] mt-1 font-mono tabular-nums">
                  Итого в выборке: примерно до {estimatedTotalWithSimilar} вак.
                </div>
              </div>
            )}
          </div>
        )}

        {inputMode === 'manual' && (
          <div className="space-y-3">
            <p className="text-xs text-[#475569] leading-relaxed">
              Вставьте текст и теги со страницы hh.ru вручную — ИИ разберёт навыки и добавит их в общую таблицу.
            </p>
            <div>
              <label htmlFor="manual-title" className="block text-xs font-medium text-[#334155] mb-1">
                Название вакансии
              </label>
              <input
                id="manual-title"
                type="text"
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="Frontend-разработчик (React)"
                className="w-full px-3 py-1.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="manual-company" className="block text-xs font-medium text-[#334155] mb-1">
                  Компания
                </label>
                <input
                  id="manual-company"
                  type="text"
                  value={manualCompany}
                  onChange={(e) => setManualCompany(e.target.value)}
                  placeholder="Опционально"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
                />
              </div>
              <div>
                <label htmlFor="manual-url" className="block text-xs font-medium text-[#334155] mb-1">
                  Ссылка hh.ru
                </label>
                <input
                  id="manual-url"
                  type="url"
                  value={manualUrl}
                  onChange={(e) => setManualUrl(e.target.value)}
                  placeholder="https://hh.ru/..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
                />
              </div>
            </div>
            <div>
              <label htmlFor="manual-desc" className="block text-xs font-medium text-[#334155] mb-1">
                Описание и требования (для Столбца 1)
              </label>
              <textarea
                id="manual-desc"
                rows={5}
                value={manualDescription}
                onChange={(e) => setManualDescription(e.target.value)}
                placeholder="Вставьте полный текст вакансии: обязанности, требования, стек…"
                className="w-full px-3 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
              />
            </div>
            <div>
              <label htmlFor="manual-tags" className="block text-xs font-medium text-[#334155] mb-1">
                Теги ключевых навыков hh.ru (для Столбца 2)
              </label>
              <textarea
                id="manual-tags"
                rows={2}
                value={manualTagsRaw}
                onChange={(e) => setManualTagsRaw(e.target.value)}
                placeholder="TypeScript, React, REST API, Git (через запятую или с новой строки)"
                className="w-full px-3 py-1.5 text-xs bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
              />
            </div>
            {hasCurrentSession && (
              <label className="flex items-center gap-2 text-xs text-[#334155] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={manualAppend}
                  onChange={(e) => setManualAppend(e.target.checked)}
                  className="w-4 h-4 rounded border-[#CBD5E1] accent-[#D61F2C]"
                />
                <span>Добавить в текущую таблицу</span>
              </label>
            )}
          </div>
        )}

        {validationError && (
          <p role="alert" className="text-xs text-[#DC2626] leading-snug">
            {validationError}
          </p>
        )}

        <button
          type="submit"
          className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
            isRunning
              ? 'bg-[#0F172A] text-white hover:bg-[#1E293B]'
              : 'bg-[#D61F2C] text-white hover:bg-[#B91C27]'
          }`}
        >
          {isRunning ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Остановить сбор</span>
            </>
          ) : inputMode === 'manual' ? (
            <>
              <Plus className="w-4 h-4" />
              <span>Проанализировать текст</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Собрать и проанализировать</span>
            </>
          )}
        </button>
      </form>

      {/* Saved Local History */}
      <div className="p-4 flex-1">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[#475569] mb-2.5">
          <History className="w-3.5 h-3.5" />
          <span>История анализов</span>
        </div>
        {sessions.length === 0 ? (
          <p className="text-xs text-[#94A3B8] leading-relaxed">
            Выполненные разборы сохраняются локально в браузере, чтобы можно было вернуться к таблицам.
          </p>
        ) : (
          <ul className="divide-y divide-[#F1F5F9]">
            {sessions.map((session) => {
              const isSelected = session.id === activeSessionId;
              const dateText = new Date(session.createdAt).toLocaleDateString('ru-RU', {
                day: '2-digit',
                month: 'short',
              });
              return (
                <li
                  key={session.id}
                  className={`group flex items-center justify-between gap-2 py-2 px-2 -mx-2 rounded-md transition-colors ${
                    isSelected ? 'bg-[#F1F5F9]' : 'hover:bg-[#F8FAFC]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSession(session.id);
                      onCloseMobile();
                    }}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="text-xs font-medium text-[#0F172A] truncate">
                      {session.label}
                    </div>
                    <div className="text-[11px] text-[#64748B] font-mono tabular-nums mt-0.5">
                      {session.vacancies.length} вак. · {dateText}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSession(session.id)}
                    aria-label={`Удалить ${session.label}`}
                    className="p-1 text-[#94A3B8] hover:text-[#DC2626] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block">{sidebarBody}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full bg-white shadow-xl">{sidebarBody}</div>
        </div>
      )}
    </>
  );
}
