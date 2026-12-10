import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  EyeOff,
  FileSpreadsheet,
  Info,
  Merge,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type {
  AnalysisSession,
  AreaOption,
  CollectRequest,
  ExtractedSkillItem,
  ManualVacancyInput,
  SkillCategory,
  SkillPriority,
  SkillStat,
  SynonymRule,
  VacancyRecord,
  WorkspaceTab,
} from './types';
import {
  aggregateSkills,
  buildCustomAliasLookup,
  computeSkillComparison,
  normalizeSkillKey,
} from './utils/analytics';
import {
  analyzeManualVacancies,
  fetchAreas,
  streamCollectVacancies,
  streamRetryAiExtraction,
} from './utils/api';
import { buildClipboardTsv, exportToCsv, exportToXlsx } from './utils/exportUtils';
import {
  loadResumeDraft,
  loadSessions,
  loadStopWords,
  loadSynonymRules,
  saveResumeDraft,
  saveSessions,
  saveStopWords,
  saveSynonymRules,
} from './utils/storage';
import { TopHeader } from './components/TopHeader';
import {
  CollectorSidebar,
  type SidebarInputMode,
} from './components/CollectorSidebar';
import { SummaryTwoColumnTable } from './components/SummaryTwoColumnTable';
import { VacanciesTable } from './components/VacanciesTable';
import { ComparisonView } from './components/ComparisonView';
import { ResumeAnalysisView } from './components/ResumeAnalysisView';
import {
  SkillContextDrawer,
  type SelectedSkillContext,
} from './components/SkillContextDrawer';

const FALLBACK_AREAS: AreaOption[] = [
  { id: '113', name: 'Россия (вся)' },
  { id: '1', name: 'Москва' },
  { id: '2', name: 'Санкт-Петербург' },
  { id: '3', name: 'Екатеринбург' },
  { id: '4', name: 'Новосибирск' },
  { id: '88', name: 'Казань' },
];

const QUICK_EXAMPLES = [
  { query: 'Продуктовый аналитик', areaIds: ['1'], label: 'Продуктовый аналитик · Москва' },
  { query: 'Frontend разработчик React', areaIds: ['113'], label: 'Frontend React · Россия' },
  { query: 'Менеджер проектов IT', areaIds: ['1', '2'], label: 'Менеджер проектов · Москва и СПб' },
];

const CATEGORY_FILTER_OPTIONS: Array<{ id: 'all' | SkillCategory; label: string }> = [
  { id: 'all', label: 'Все группы' },
  { id: 'tech', label: 'Технологии' },
  { id: 'tasks', label: 'Рабочие задачи' },
  { id: 'domain', label: 'Предметная область' },
  { id: 'soft', label: 'Личные качества' },
];

const PRIORITY_FILTER_OPTIONS: Array<{ id: 'all' | SkillPriority; label: string }> = [
  { id: 'all', label: 'Любая важность' },
  { id: 'required', label: 'Обязательно' },
  { id: 'plus', label: 'Будет плюсом' },
];

interface ProgressState {
  stage: 'search' | 'details' | 'similar' | 'ai';
  message: string;
  current: number;
  total: number;
}

interface PendingPartialSession {
  label: string;
  mode: 'search' | 'urls';
  vacancies: VacancyRecord[];
  warnings: string[];
}

interface PendingRetryPartial {
  sessionId: string;
  keywordsById: Record<string, string[]>;
  skillsById: Record<string, ExtractedSkillItem[]>;
  failedIds: Record<string, string>;
}

export default function App() {
  const [areas, setAreas] = useState<AreaOption[]>(FALLBACK_AREAS);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('summary');
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);

  // Sidebar collector form state
  const [inputMode, setInputMode] = useState<SidebarInputMode>('search');
  const [searchQuery, setSearchQuery] = useState('');
  const [areaIds, setAreaIds] = useState<string[]>(['113']);
  const [experience, setExperience] = useState('');
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [limit, setLimit] = useState(15);
  const [includeSimilar, setIncludeSimilar] = useState(true);
  const [similarPerVacancy, setSimilarPerVacancy] = useState(3);
  const [urlsText, setUrlsText] = useState('');

  // Sessions, persisted stop-words, custom synonyms & resume draft
  const [sessions, setSessions] = useState<AnalysisSession[]>(() => loadSessions());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    const existing = loadSessions();
    return existing[0]?.id ?? null;
  });
  const [stopWordsList, setStopWordsList] = useState<string[]>(() => loadStopWords());
  const [showStopWordsPanel, setShowStopWordsPanel] = useState(false);
  const [synonymRules, setSynonymRules] = useState<SynonymRule[]>(() => loadSynonymRules());
  const [showSynonymsPanel, setShowSynonymsPanel] = useState(false);
  const [resumeText, setResumeText] = useState<string>(() => loadResumeDraft());

  // Workspace filtering & export scope (exports default to all collected data)
  const [tableSearch, setTableSearch] = useState('');
  const [minCount, setMinCount] = useState<number>(1);
  const [categoryFilter, setCategoryFilter] = useState<'all' | SkillCategory>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | SkillPriority>('all');
  const [exportScope, setExportScope] = useState<'all' | 'filtered'>('all');
  const [selectedSkill, setSelectedSkill] = useState<SelectedSkillContext | null>(null);

  // Streaming & feedback state
  const [isRunning, setIsRunning] = useState(false);
  const [isRetryingAi, setIsRetryingAi] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const latestPartialRef = useRef<PendingPartialSession | null>(null);
  const latestRetryPartialRef = useRef<PendingRetryPartial | null>(null);

  useEffect(() => {
    let active = true;
    fetchAreas()
      .then((loaded) => {
        if (active && loaded.length > 0) {
          setAreas(loaded);
        }
      })
      .catch(() => {
        // Fallback list is already populated
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    saveSessions(sessions);
  }, [sessions]);

  useEffect(() => {
    saveStopWords(stopWordsList);
  }, [stopWordsList]);

  useEffect(() => {
    saveSynonymRules(synonymRules);
  }, [synonymRules]);

  useEffect(() => {
    saveResumeDraft(resumeText);
  }, [resumeText]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  );

  const vacancies = activeSession?.vacancies ?? [];

  const stopWordsSet = useMemo(() => new Set(stopWordsList), [stopWordsList]);
  const emptyStopWords = useMemo(() => new Set<string>(), []);
  const customAliasLookup = useMemo(
    () => buildCustomAliasLookup(synonymRules),
    [synonymRules]
  );

  // Unfiltered full dataset stats (used for exports by default so screen filters never truncate output)
  const allTextStats = useMemo(
    () =>
      aggregateSkills(vacancies, 'extractedKeywords', emptyStopWords, 1, '', {
        synonymRules,
      }),
    [vacancies, emptyStopWords, synonymRules]
  );

  const allTagStats = useMemo(
    () =>
      aggregateSkills(vacancies, 'hhTags', emptyStopWords, 1, '', {
        synonymRules,
      }),
    [vacancies, emptyStopWords, synonymRules]
  );

  const textStats = useMemo(
    () =>
      aggregateSkills(vacancies, 'extractedKeywords', stopWordsSet, minCount, tableSearch, {
        categoryFilter,
        priorityFilter,
        synonymRules,
      }),
    [vacancies, stopWordsSet, minCount, tableSearch, categoryFilter, priorityFilter, synonymRules]
  );

  const tagStats = useMemo(
    () =>
      aggregateSkills(vacancies, 'hhTags', stopWordsSet, minCount, tableSearch, {
        synonymRules,
      }),
    [vacancies, stopWordsSet, minCount, tableSearch, synonymRules]
  );

  const hasActiveFilters =
    tableSearch.trim() !== '' ||
    minCount > 1 ||
    stopWordsList.length > 0 ||
    categoryFilter !== 'all' ||
    priorityFilter !== 'all';

  const exportTextStats =
    exportScope === 'filtered' && hasActiveFilters ? textStats : allTextStats;
  const exportTagStats =
    exportScope === 'filtered' && hasActiveFilters ? tagStats : allTagStats;
  const exportScopeLabel =
    exportScope === 'filtered' && hasActiveFilters ? 'по фильтру' : 'все данные';

  const comparison = useMemo(
    () => computeSkillComparison(textStats, tagStats),
    [textStats, tagStats]
  );

  const aiIssueStats = useMemo(() => {
    const failed: VacancyRecord[] = [];
    const empty: VacancyRecord[] = [];
    for (const v of vacancies) {
      if (v.aiStatus === 'failed') failed.push(v);
      else if (v.aiStatus === 'empty') empty.push(v);
    }
    return {
      failed,
      empty,
      total: failed.length + empty.length,
      all: [...failed, ...empty],
    };
  }, [vacancies]);

  const sourceBreakdown = useMemo(() => {
    let primary = 0;
    let similar = 0;
    let manual = 0;
    for (const v of vacancies) {
      if (v.source === 'similar') similar += 1;
      else if (v.source === 'manual') manual += 1;
      else primary += 1;
    }
    return { primary, similar, manual };
  }, [vacancies]);

  const commitPartialSessionIfAny = (reasonText: string): boolean => {
    const partial = latestPartialRef.current;
    if (!partial || partial.vacancies.length === 0) return false;

    const finalizedVacancies: VacancyRecord[] = partial.vacancies.map((v) => {
      if (v.aiStatus) return v;
      if (v.extractedKeywords.length > 0) {
        return { ...v, aiStatus: 'ok' };
      }
      return {
        ...v,
        aiStatus: 'failed',
        aiError: 'Остановлено до завершения ИИ-разбора',
      };
    });

    const analyzedCount = finalizedVacancies.filter((v) => v.aiStatus === 'ok').length;
    const warnings = [
      ...partial.warnings,
      `${reasonText} Сохранено ${finalizedVacancies.length} скачанных вакансий (ИИ успел разобрать ${analyzedCount}). Остальные можно доразбирать кнопкой «Повторить ИИ-разбор».`,
    ];

    const newSession: AnalysisSession = {
      id: `sess-${Date.now()}`,
      createdAt: new Date().toISOString(),
      label: `${partial.label} (частично)`,
      mode: partial.mode,
      vacancies: finalizedVacancies,
      warnings,
    };

    latestPartialRef.current = null;
    setSessions((prev) => [newSession, ...prev].slice(0, 10));
    setActiveSessionId(newSession.id);
    setActiveTab('summary');
    setMinCount(1);
    setTableSearch('');
    setCategoryFilter('all');
    setPriorityFilter('all');
    return true;
  };

  const commitPartialRetryIfAny = (): number => {
    const partial = latestRetryPartialRef.current;
    if (!partial) return 0;

    const resolvedIds = Object.keys(partial.keywordsById).filter(
      (id) => (partial.keywordsById[id]?.length ?? 0) > 0
    );
    if (resolvedIds.length === 0) return 0;

    let applied = 0;
    setSessions((prev) =>
      prev.map((s) => {
        if (s.id !== partial.sessionId) return s;
        const updated = s.vacancies.map((v) => {
          const kw = partial.keywordsById[v.id];
          const skills = partial.skillsById[v.id];
          if (kw && kw.length > 0) {
            applied += 1;
            return {
              ...v,
              extractedKeywords: kw,
              extractedSkillItems: skills,
              aiStatus: 'ok' as const,
              aiError: undefined,
            };
          }
          return v;
        });
        return { ...s, vacancies: updated };
      })
    );

    latestRetryPartialRef.current = null;
    return applied;
  };

  const handleStartCollect = async (req: CollectRequest) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    latestPartialRef.current = null;
    latestRetryPartialRef.current = null;

    setIsRunning(true);
    setErrorBanner(null);
    setSelectedSkill(null);
    setProgress({
      stage: 'search',
      message: 'Подключение к hh.ru…',
      current: 0,
      total: req.limit,
    });

    const selectedAreaNames = (req.areaIds ?? [])
      .map((id) => areas.find((a) => a.id === id)?.name)
      .filter((name): name is string => Boolean(name));
    const areaSummary =
      selectedAreaNames.length === 0
        ? ''
        : selectedAreaNames.length <= 2
        ? selectedAreaNames.join(', ')
        : `${selectedAreaNames[0]} и ещё ${selectedAreaNames.length - 1}`;
    const sessionLabel =
      req.mode === 'search'
        ? `${req.query}${areaSummary ? ` · ${areaSummary}` : ''}`
        : `Ссылки hh.ru (${req.limit})`;

    const liveWarnings: string[] = [];

    try {
      await streamCollectVacancies(
        req,
        (event) => {
          if (event.type === 'progress') {
            setProgress({
              stage: event.stage,
              message: event.message,
              current: event.current,
              total: event.total,
            });
          } else if (event.type === 'warning') {
            liveWarnings.push(event.message);
          } else if (event.type === 'partial') {
            latestPartialRef.current = {
              label: sessionLabel,
              mode: req.mode,
              vacancies: event.vacancies,
              warnings: event.warnings.length > 0 ? event.warnings : [...liveWarnings],
            };
          } else if (event.type === 'error') {
            setErrorBanner(event.message);
          } else if (event.type === 'complete') {
            latestPartialRef.current = null;
            const newSession: AnalysisSession = {
              id: `sess-${Date.now()}`,
              createdAt: new Date().toISOString(),
              label: sessionLabel,
              mode: req.mode,
              vacancies: event.vacancies,
              warnings: event.warnings.length > 0 ? event.warnings : liveWarnings,
            };
            setSessions((prev) => [newSession, ...prev].slice(0, 10));
            setActiveSessionId(newSession.id);
            setActiveTab('summary');
            setMinCount(1);
            setTableSearch('');
            setCategoryFilter('all');
            setPriorityFilter('all');
            showToast(`Собрано и проанализировано вакансий: ${event.vacancies.length}`);
          }
        },
        controller.signal
      );
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        const savedPartial = commitPartialSessionIfAny('Связь с сервером прервалась.');
        if (savedPartial) {
          showToast('Связь прервалась — уже собранные вакансии сохранены');
        } else {
          setErrorBanner(
            err instanceof Error ? err.message : 'Не удалось завершить сбор данных.'
          );
        }
      }
    } finally {
      setIsRunning(false);
      setProgress(null);
      abortRef.current = null;
    }
  };

  const handleCancelCollect = () => {
    const savedPartial = commitPartialSessionIfAny('Сбор остановлен вручную.');
    const savedRetryCount = savedPartial ? 0 : commitPartialRetryIfAny();

    abortRef.current?.abort();
    setIsRunning(false);
    setIsRetryingAi(false);
    setProgress(null);

    if (savedPartial) {
      showToast('Сбор остановлен — уже скачанные вакансии и готовые пакеты ИИ сохранены');
    } else if (savedRetryCount > 0) {
      showToast(`Разбор остановлен — сохранены результаты для ${savedRetryCount} вак.`);
    } else {
      showToast('Сбор остановлен');
    }
  };

  const handleSubmitManual = async (
    item: ManualVacancyInput,
    appendToCurrent: boolean
  ) => {
    setIsRunning(true);
    setErrorBanner(null);
    setProgress({
      stage: 'ai',
      message: 'ИИ-извлечение ключевых навыков из вставленного текста…',
      current: 0,
      total: 1,
    });

    try {
      const processed = await analyzeManualVacancies([item]);
      if (processed.length === 0) {
        setErrorBanner('Не удалось обработать текст вакансии.');
        return;
      }

      if (appendToCurrent && activeSession) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? { ...s, vacancies: [...s.vacancies, ...processed] }
              : s
          )
        );
        showToast('Вакансия добавлена в текущую таблицу');
      } else {
        const newSession: AnalysisSession = {
          id: `sess-${Date.now()}`,
          createdAt: new Date().toISOString(),
          label: item.title || 'Ручной разбор вакансий',
          mode: 'manual',
          vacancies: processed,
          warnings: [],
        };
        setSessions((prev) => [newSession, ...prev].slice(0, 10));
        setActiveSessionId(newSession.id);
        setActiveTab('summary');
        showToast('Вакансия проанализирована');
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Ошибка ИИ-анализа текста.'
      );
    } finally {
      setIsRunning(false);
      setProgress(null);
    }
  };

  const handleRemoveVacancy = (vacancyId: string) => {
    if (!activeSession) return;
    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? { ...s, vacancies: s.vacancies.filter((v) => v.id !== vacancyId) }
          : s
      )
    );
    showToast('Вакансия исключена из выборки');
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (activeSessionId === id) {
        setActiveSessionId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleHideStopWord = (normalized: string) => {
    setStopWordsList((prev) => (prev.includes(normalized) ? prev : [...prev, normalized]));
    showToast(`Скрыто в стоп-слова: ${normalized}`);
  };

  const handleRestoreStopWord = (normalized: string) => {
    setStopWordsList((prev) => prev.filter((w) => w !== normalized));
  };

  const handleMergeSynonyms = (canonicalLabel: string, aliases: string[]) => {
    const cleanCanonical = canonicalLabel.trim();
    if (!cleanCanonical || aliases.length < 2) return;
    const uniqueAliases = Array.from(
      new Set([...aliases.map((a) => a.trim()).filter(Boolean), cleanCanonical])
    );

    setSynonymRules((prev) => {
      const canonicalNorm = normalizeSkillKey(cleanCanonical);
      // Merge into an existing rule if any alias overlaps
      const overlapping: SynonymRule[] = [];
      const untouched: SynonymRule[] = [];
      const newAliasKeys = new Set(uniqueAliases.map((a) => normalizeSkillKey(a)));

      for (const rule of prev) {
        const ruleKeys = [
          normalizeSkillKey(rule.canonical),
          ...rule.aliases.map((a) => normalizeSkillKey(a)),
        ];
        if (
          ruleKeys.includes(canonicalNorm) ||
          ruleKeys.some((k) => newAliasKeys.has(k))
        ) {
          overlapping.push(rule);
        } else {
          untouched.push(rule);
        }
      }

      const mergedAliases = Array.from(
        new Set([
          ...uniqueAliases,
          ...overlapping.flatMap((r) => [r.canonical, ...r.aliases]),
        ])
      );

      const newRule: SynonymRule = {
        id: `syn-${Date.now()}`,
        canonical: cleanCanonical,
        aliases: mergedAliases,
      };
      return [newRule, ...untouched];
    });

    showToast(`Синонимы объединены в «${cleanCanonical}»`);
  };

  const handleRemoveSynonymRule = (id: string) => {
    setSynonymRules((prev) => prev.filter((r) => r.id !== id));
    showToast('Объединение синонимов отменено');
  };

  const handleRetryAiExtraction = async () => {
    if (!activeSession || aiIssueStats.total === 0 || isRetryingAi || isRunning) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    latestPartialRef.current = null;
    latestRetryPartialRef.current = {
      sessionId: activeSession.id,
      keywordsById: {},
      skillsById: {},
      failedIds: {},
    };

    const targetSessionId = activeSession.id;

    setIsRetryingAi(true);
    setIsRunning(true);
    setErrorBanner(null);
    setProgress({
      stage: 'ai',
      message: `Запуск повторного ИИ-разбора для ${aiIssueStats.total} вак.…`,
      current: 0,
      total: 1,
    });

    try {
      const result = await streamRetryAiExtraction(
        aiIssueStats.all.map((v) => ({
          id: v.id,
          title: v.title,
          descriptionText: v.descriptionText,
        })),
        (info) => {
          setProgress({
            stage: 'ai',
            message: info.message,
            current: info.current,
            total: info.total,
          });
        },
        controller.signal,
        (partial) => {
          latestRetryPartialRef.current = {
            sessionId: targetSessionId,
            keywordsById: partial.keywordsById,
            skillsById: partial.skillsById,
            failedIds: partial.failedIds,
          };
        }
      );

      latestRetryPartialRef.current = null;
      let resolvedCount = 0;

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== targetSessionId) return s;

          const updatedVacancies = s.vacancies.map((v) => {
            if (v.aiStatus !== 'failed' && v.aiStatus !== 'empty') return v;
            const keywords = result.keywordsById[v.id] ?? [];
            const skillItems = result.skillsById[v.id] ?? [];
            const failMsg = result.failedIds[v.id];

            if (keywords.length > 0) {
              resolvedCount += 1;
              return {
                ...v,
                extractedKeywords: keywords,
                extractedSkillItems: skillItems,
                aiStatus: 'ok' as const,
                aiError: undefined,
              };
            }
            if (failMsg) {
              return {
                ...v,
                extractedKeywords: [],
                extractedSkillItems: [],
                aiStatus: 'failed' as const,
                aiError: failMsg,
              };
            }
            return {
              ...v,
              extractedKeywords: [],
              extractedSkillItems: [],
              aiStatus: 'empty' as const,
              aiError: undefined,
            };
          });

          const remainingFailedItems = updatedVacancies.filter((v) => v.aiStatus === 'failed');
          const remainingFailed = remainingFailedItems.length;
          const firstRemainingError = remainingFailedItems.find((v) => v.aiError)?.aiError;
          const remainingEmpty = updatedVacancies.filter((v) => v.aiStatus === 'empty').length;
          const cleanedWarnings = s.warnings.filter(
            (w) =>
              !w.startsWith('Ошибка Gemini') &&
              !w.startsWith('ИИ не обработал') &&
              !w.startsWith('ИИ не вернул')
          );

          if (remainingFailed > 0) {
            cleanedWarnings.push(
              `ИИ не обработал ${remainingFailed} из ${updatedVacancies.length} вакансий при повторном разборе${
                firstRemainingError ? `: ${firstRemainingError}` : '.'
              }`
            );
          }
          if (remainingEmpty > 0) {
            cleanedWarnings.push(
              `ИИ не вернул ключевых слов для ${remainingEmpty} вакансий.`
            );
          }

          return {
            ...s,
            vacancies: updatedVacancies,
            warnings: cleanedWarnings,
          };
        })
      );

      if (resolvedCount > 0) {
        showToast(`ИИ-разбор дополнен: обработано вакансий ${resolvedCount}`);
      } else {
        showToast('Повторный разбор завершён, но новые навыки не получены');
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        const savedCount = commitPartialRetryIfAny();
        if (savedCount > 0) {
          showToast(`Связь прервалась — сохранены готовые результаты (${savedCount} вак.)`);
        } else {
          setErrorBanner(
            err instanceof Error ? err.message : 'Не удалось повторить ИИ-разбор.'
          );
        }
      }
    } finally {
      setIsRetryingAi(false);
      setIsRunning(false);
      setProgress(null);
      abortRef.current = null;
      latestRetryPartialRef.current = null;
    }
  };

  const handleExportXlsx = async () => {
    if (!activeSession || vacancies.length === 0) return;
    try {
      await exportToXlsx(activeSession.label, exportTextStats, exportTagStats, vacancies);
      showToast(`Файл Excel (.xlsx) скачан (${exportScopeLabel})`);
    } catch {
      setErrorBanner('Не удалось сформировать файл Excel. Попробуйте выгрузку в CSV.');
    }
  };

  const handleExportCsv = () => {
    if (!activeSession || vacancies.length === 0) return;
    exportToCsv(activeSession.label, exportTextStats, exportTagStats);
    showToast(`Файл CSV (UTF-8) скачан (${exportScopeLabel})`);
  };

  const handleCopyTsv = async (includeCounts: boolean) => {
    if (vacancies.length === 0) return;
    const tsv = buildClipboardTsv(exportTextStats, exportTagStats, includeCounts);
    try {
      await navigator.clipboard.writeText(tsv);
      showToast(
        includeCounts
          ? `Таблица с частотами скопирована (${exportScopeLabel})`
          : `Два столбца скопированы (${exportScopeLabel})`
      );
    } catch {
      setErrorBanner('Браузер запретил доступ к буферу обмена. Используйте экспорт в Excel или CSV.');
    }
  };

  const handleSelectSkillFromTable = (stat: SkillStat, column: 'text' | 'tags') => {
    setSelectedSkill({
      label: stat.label,
      normalized: stat.normalized,
      column,
    });
  };

  const handleSelectTermSimple = (label: string, column: 'text' | 'tags') => {
    setSelectedSkill({
      label,
      normalized: normalizeSkillKey(label, customAliasLookup),
      column,
    });
  };

  const runQuickExample = (example: { query: string; areaIds: string[] }) => {
    setInputMode('search');
    setSearchQuery(example.query);
    setAreaIds(example.areaIds);
    handleStartCollect({
      mode: 'search',
      query: example.query,
      areaIds: example.areaIds,
      experience: '',
      remoteOnly: false,
      limit: 12,
      includeSimilar: true,
      similarPerVacancy: 2,
    });
  };

  const progressRatio =
    progress && progress.total > 0
      ? Math.min(1, Math.max(0.05, progress.current / progress.total))
      : 0.15;

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <TopHeader
        activeTab={activeTab}
        onTabChange={setActiveTab}
        canExport={vacancies.length > 0 && !isRunning}
        onExportXlsx={handleExportXlsx}
        onToggleSidebar={() => setSidebarMobileOpen(true)}
        vacancyCount={vacancies.length}
      />

      {/* Mobile tab strip */}
      <div className="md:hidden bg-white border-b border-[#E2E8F0] px-4 py-2 flex items-center gap-2 overflow-x-auto">
        {(['summary', 'vacancies', 'comparison', 'resume'] as WorkspaceTab[]).map((tab) => {
          const labels: Record<WorkspaceTab, string> = {
            summary: 'Сводная таблица',
            vacancies: `По вакансиям (${vacancies.length})`,
            comparison: 'Пересечения',
            resume: 'Резюме и заголовки',
          };
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                activeTab === tab
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#475569] bg-[#F1F5F9]'
              }`}
            >
              {labels[tab]}
            </button>
          );
        })}
      </div>

      <div className="flex-1 flex min-h-0">
        <CollectorSidebar
          areas={areas}
          isRunning={isRunning}
          inputMode={inputMode}
          onInputModeChange={setInputMode}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          areaIds={areaIds}
          onAreaIdsChange={setAreaIds}
          experience={experience}
          onExperienceChange={setExperience}
          remoteOnly={remoteOnly}
          onRemoteOnlyChange={setRemoteOnly}
          limit={limit}
          onLimitChange={setLimit}
          includeSimilar={includeSimilar}
          onIncludeSimilarChange={setIncludeSimilar}
          similarPerVacancy={similarPerVacancy}
          onSimilarPerVacancyChange={setSimilarPerVacancy}
          urlsText={urlsText}
          onUrlsTextChange={setUrlsText}
          onStartCollect={handleStartCollect}
          onCancelCollect={handleCancelCollect}
          onSubmitManual={handleSubmitManual}
          hasCurrentSession={Boolean(activeSession)}
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelectSession={(id) => {
            setActiveSessionId(id);
            setSelectedSkill(null);
            setErrorBanner(null);
          }}
          onDeleteSession={handleDeleteSession}
          mobileOpen={sidebarMobileOpen}
          onCloseMobile={() => setSidebarMobileOpen(false)}
        />

        <main className="flex-1 min-w-0 p-4 lg:p-6 overflow-y-auto">
          <div className="max-w-[1280px] mx-auto space-y-5">
            {/* Live Collection Progress Bar */}
            {isRunning && progress && (
              <section
                aria-live="polite"
                className="bg-white border border-[#E2E8F0] rounded-lg p-4"
              >
                <div className="flex items-center justify-between gap-4 mb-2.5">
                  <div className="text-sm font-medium text-[#0F172A]">
                    {progress.message}
                  </div>
                  <div className="font-mono text-xs tabular-nums text-[#475569] shrink-0">
                    {progress.current} / {progress.total}
                  </div>
                </div>
                <div className="h-1.5 w-full bg-[#F1F5F9] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#D61F2C] origin-left transition-transform duration-200 ease-out"
                    style={{ transform: `scaleX(${progressRatio})` }}
                  />
                </div>
              </section>
            )}

            {/* Error Banner */}
            {errorBanner && (
              <div
                role="alert"
                className="bg-white border border-[#FECACA] rounded-lg p-4 flex items-start justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  <AlertCircle className="w-4 h-4 text-[#DC2626] mt-0.5 shrink-0" />
                  <div className="text-sm text-[#0F172A] leading-relaxed">
                    <div className="font-medium text-[#DC2626]">Ошибка сбора данных</div>
                    <p className="text-xs text-[#475569] mt-1">{errorBanner}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setInputMode('manual');
                        setSidebarMobileOpen(true);
                      }}
                      className="mt-2 text-xs font-medium text-[#0F172A] underline hover:text-[#D61F2C] cursor-pointer"
                    >
                      Перейти к добавлению текста вакансий вручную
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  aria-label="Скрыть ошибку"
                  className="p-1 text-[#94A3B8] hover:text-[#0F172A] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Actionable AI Issue Banner (preserves collected hh.ru tags & allows targeted retry) */}
            {activeSession && aiIssueStats.total > 0 && !isRunning && (
              <div
                role="status"
                className={`bg-white border rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
                  aiIssueStats.failed.length > 0 ? 'border-[#FECACA]' : 'border-[#FDE68A]'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      aiIssueStats.failed.length > 0 ? 'text-[#DC2626]' : 'text-[#D97706]'
                    }`}
                  />
                  <div className="text-xs leading-relaxed">
                    <div className="font-medium text-[#0F172A]">
                      {aiIssueStats.failed.length > 0
                        ? `Неполный ИИ-разбор: ошибка для ${aiIssueStats.failed.length} вак.${
                            aiIssueStats.empty.length > 0
                              ? `, без слов — ${aiIssueStats.empty.length} вак.`
                              : ''
                          }`
                        : `ИИ не вернул ключевые слова для ${aiIssueStats.empty.length} вак.`}
                    </div>
                    <p className="text-[#475569] mt-0.5">
                      Все скачанные вакансии и официальные теги hh.ru (Столбец 2) сохранены. Можно повторить ИИ-анализ только для проблемных позиций без повторного запроса к hh.ru.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveTab('vacancies')}
                    className="px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md whitespace-nowrap transition-colors cursor-pointer"
                  >
                    Смотреть список
                  </button>
                  <button
                    type="button"
                    disabled={isRetryingAi}
                    onClick={handleRetryAiExtraction}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-60 rounded-md whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isRetryingAi ? 'animate-spin' : ''}`}
                    />
                    <span>
                      {isRetryingAi
                        ? 'Повторный разбор…'
                        : `Повторить ИИ-разбор (${aiIssueStats.total})`}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {/* Warnings from collection run */}
            {activeSession && activeSession.warnings.length > 0 && !isRunning && (
              <div className="bg-white border border-[#E2E8F0] rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-[#475569]">
                <Info className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  {activeSession.warnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              </div>
            )}

            {/* Loading Skeleton when first run has no active data yet */}
            {isRunning && vacancies.length === 0 ? (
              <LoadingTableSkeleton />
            ) : vacancies.length === 0 ? (
              /* Empty Zero-State */
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-8 lg:p-10">
                <div className="max-w-2xl">
                  <h1 className="font-display text-2xl lg:text-3xl font-bold tracking-tight text-[#0F172A] [text-wrap:balance]">
                    Разбор ключевых навыков, тегов и требований hh.ru
                  </h1>
                  <p className="mt-3 text-sm text-[#475569] leading-relaxed">
                    Задайте поисковый запрос или вставьте ссылки на вакансии в левой панели. Приложение соберёт сами позиции и похожие предложения, разложит слова по группам и важности («обязательно» / «плюс»), соберёт теги hh.ru, подберёт заголовки резюме и сравнит выборку с вашим резюме.
                  </p>
                </div>

                <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6 pt-6 border-t border-[#E2E8F0]">
                  <div>
                    <div className="font-mono text-xs text-[#64748B]">01</div>
                    <h2 className="font-display text-sm font-bold text-[#0F172A] mt-1">
                      Сбор с hh.ru + похожие
                    </h2>
                    <p className="mt-1.5 text-xs text-[#475569] leading-relaxed">
                      Поиск по названию, городам и опыту либо загрузка по ссылкам с добором похожих вакансий. При остановке или капче всё уже собранное сохраняется.
                    </p>
                  </div>
                  <div>
                    <div className="font-mono text-xs text-[#64748B]">02</div>
                    <h2 className="font-display text-sm font-bold text-[#0F172A] mt-1">
                      Группы, важность и синонимы
                    </h2>
                    <p className="mt-1.5 text-xs text-[#475569] leading-relaxed">
                      Технологии, рабочие задачи, предметная область и личные качества с разделением на «обязательно» и «будет плюсом», плюс склейка синонимов.
                    </p>
                  </div>
                  <div>
                    <div className="font-mono text-xs text-[#64748B]">03</div>
                    <h2 className="font-display text-sm font-bold text-[#0F172A] mt-1">
                      Проверка резюме и Excel
                    </h2>
                    <p className="mt-1.5 text-xs text-[#475569] leading-relaxed">
                      Подбор лучшего заголовка должности, поиск недостающих навыков в тексте резюме и выгрузка полной таблицы в Excel или CSV.
                    </p>
                  </div>
                </div>

                <div className="mt-8 pt-6 border-t border-[#E2E8F0]">
                  <div className="text-xs font-medium text-[#475569] mb-3">
                    Быстрый старт на примере запроса:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {QUICK_EXAMPLES.map((ex) => (
                      <button
                        key={ex.label}
                        type="button"
                        onClick={() => runQuickExample(ex)}
                        className="px-3.5 py-2 text-xs font-medium text-[#0F172A] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#E2E8F0] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {ex.label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>
            ) : (
              /* Populated Analytical Workspace */
              <>
                {/* Session Header & 4-Column Flat KPI Strip */}
                <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <h1 className="font-display text-lg font-bold text-[#0F172A] truncate">
                        {activeSession?.label}
                      </h1>
                      <div className="text-xs text-[#64748B] mt-0.5">
                        Базовых: {sourceBreakdown.primary}
                        {sourceBreakdown.similar > 0
                          ? ` · Похожих: ${sourceBreakdown.similar}`
                          : ''}
                        {sourceBreakdown.manual > 0
                          ? ` · Вручную: ${sourceBreakdown.manual}`
                          : ''}
                      </div>
                    </div>
                    <div className="text-xs text-[#64748B] font-mono tabular-nums">
                      {activeSession
                        ? new Date(activeSession.createdAt).toLocaleString('ru-RU', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : ''}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[#E2E8F0]">
                    <div className="px-5 py-3.5">
                      <div className="text-xs text-[#64748B]">Обработано вакансий</div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#0F172A]">
                        {vacancies.length}
                      </div>
                    </div>
                    <div className="px-5 py-3.5">
                      <div className="text-xs text-[#64748B]">
                        Слов из текста (Столбец 1)
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#D61F2C]">
                        {textStats.length}
                        {hasActiveFilters && textStats.length !== allTextStats.length && (
                          <span className="text-xs font-normal text-[#94A3B8] ml-1.5">
                            из {allTextStats.length}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="px-5 py-3.5">
                      <div className="text-xs text-[#64748B]">
                        Тегов hh.ru (Столбец 2)
                      </div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#1D4ED8]">
                        {tagStats.length}
                        {hasActiveFilters && tagStats.length !== allTagStats.length && (
                          <span className="text-xs font-normal text-[#94A3B8] ml-1.5">
                            из {allTagStats.length}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="px-5 py-3.5">
                      <div className="text-xs text-[#64748B]">Совпадение столбцов</div>
                      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#0F172A]">
                        {comparison.overlapRate}%
                      </div>
                    </div>
                  </div>
                </section>

                {/* Filter & Secondary Export Toolbar (hidden on Resume tab which has its own controls) */}
                {activeTab !== 'resume' && (
                  <section className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                        <div className="relative flex-1 min-w-[180px] max-w-xs">
                          <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={tableSearch}
                            onChange={(e) => setTableSearch(e.target.value)}
                            placeholder="Поиск по навыкам и вакансиям…"
                            className="w-full pl-8 pr-8 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F172A]"
                          />
                          {tableSearch && (
                            <button
                              type="button"
                              onClick={() => setTableSearch('')}
                              aria-label="Очистить поиск"
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#0F172A] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        {activeTab !== 'vacancies' && (
                          <>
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
                                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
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
                              aria-label="Группа навыков"
                              value={categoryFilter}
                              onChange={(e) =>
                                setCategoryFilter(e.target.value as 'all' | SkillCategory)
                              }
                              className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
                            >
                              {CATEGORY_FILTER_OPTIONS.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>

                            <select
                              aria-label="Важность требования"
                              value={priorityFilter}
                              onChange={(e) =>
                                setPriorityFilter(e.target.value as 'all' | SkillPriority)
                              }
                              className="px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md text-[#0F172A] focus:outline-none focus:border-[#0F172A]"
                            >
                              {PRIORITY_FILTER_OPTIONS.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </>
                        )}

                        {synonymRules.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowSynonymsPanel((v) => !v)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-md whitespace-nowrap cursor-pointer"
                          >
                            <Merge className="w-3.5 h-3.5" />
                            <span>Синонимы ({synonymRules.length})</span>
                          </button>
                        )}

                        {stopWordsList.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowStopWordsPanel((v) => !v)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#E2E8F0] hover:border-[#CBD5E1] rounded-md whitespace-nowrap cursor-pointer"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>Скрыто ({stopWordsList.length})</span>
                          </button>
                        )}
                      </div>

                      {/* Secondary Export Controls */}
                      <div className="flex flex-wrap items-center gap-2">
                        {hasActiveFilters && (
                          <div
                            className="flex items-center gap-1 p-0.5 bg-[#E2E8F0]/70 rounded-md"
                            title="Фильтры экрана по умолчанию не урезают выгрузку"
                          >
                            <button
                              type="button"
                              onClick={() => setExportScope('all')}
                              className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
                                exportScope === 'all'
                                  ? 'bg-white text-[#0F172A] shadow-xs'
                                  : 'text-[#475569] hover:text-[#0F172A]'
                              }`}
                            >
                              Выгрузка: все
                            </button>
                            <button
                              type="button"
                              onClick={() => setExportScope('filtered')}
                              className={`px-2 py-1 text-[11px] font-medium rounded whitespace-nowrap transition-colors cursor-pointer ${
                                exportScope === 'filtered'
                                  ? 'bg-white text-[#0F172A] shadow-xs'
                                  : 'text-[#475569] hover:text-[#0F172A]'
                              }`}
                            >
                              По фильтру
                            </button>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyTsv(false)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F1F5F9] rounded-md whitespace-nowrap transition-colors cursor-pointer"
                          title={`Скопировать два столбца (${exportScopeLabel}) для вставки в Excel / Google Таблицы`}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Копировать 2 столбца</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopyTsv(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F1F5F9] rounded-md whitespace-nowrap transition-colors cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>С частотами</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleExportCsv}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#E2E8F0] hover:bg-[#F1F5F9] rounded-md whitespace-nowrap transition-colors cursor-pointer"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                          <span>CSV (UTF-8)</span>
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                {/* User-merged Synonyms Management Panel */}
                {showSynonymsPanel && synonymRules.length > 0 && (
                  <section className="bg-white border border-[#E2E8F0] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-medium text-[#475569]">
                        Склеенные синонимы:
                      </span>
                      {synonymRules.map((rule) => (
                        <button
                          key={rule.id}
                          type="button"
                          onClick={() => handleRemoveSynonymRule(rule.id)}
                          title="Нажмите, чтобы разъединить синонимы"
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] rounded text-xs cursor-pointer"
                        >
                          <span className="font-medium text-[#0F172A]">{rule.canonical}</span>
                          <span className="text-[#64748B]">
                            ({rule.aliases.filter((a) => a !== rule.canonical).join(', ')})
                          </span>
                          <X className="w-3 h-3 text-[#64748B]" />
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSynonymRules([]);
                        setShowSynonymsPanel(false);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Сбросить все</span>
                    </button>
                  </section>
                )}

                {/* Stop-words management drawer (collapsible inline bar) */}
                {showStopWordsPanel && stopWordsList.length > 0 && (
                  <section className="bg-white border border-[#E2E8F0] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-medium text-[#475569]">
                        Скрытые стоп-слова:
                      </span>
                      {stopWordsList.map((word) => (
                        <button
                          key={word}
                          type="button"
                          onClick={() => handleRestoreStopWord(word)}
                          title="Нажмите, чтобы вернуть слово в таблицу"
                          className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#334155] rounded text-xs cursor-pointer"
                        >
                          <span>{word}</span>
                          <X className="w-3 h-3 text-[#64748B]" />
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStopWordsList([]);
                        setShowStopWordsPanel(false);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Вернуть все</span>
                    </button>
                  </section>
                )}

                {/* Active Workspace View */}
                {activeTab === 'summary' && (
                  <SummaryTwoColumnTable
                    textStats={textStats}
                    tagStats={tagStats}
                    totalVacancies={vacancies.length}
                    selectedSkillKey={
                      selectedSkill
                        ? `${selectedSkill.column}:${selectedSkill.normalized}`
                        : null
                    }
                    onSelectSkill={handleSelectSkillFromTable}
                    onHideStopWord={handleHideStopWord}
                    onMergeSynonyms={handleMergeSynonyms}
                  />
                )}

                {activeTab === 'vacancies' && (
                  <VacanciesTable
                    vacancies={vacancies}
                    searchQuery={tableSearch}
                    onSelectTerm={handleSelectTermSimple}
                    onRemoveVacancy={handleRemoveVacancy}
                  />
                )}

                {activeTab === 'comparison' && (
                  <ComparisonView
                    comparison={comparison}
                    onSelectTerm={(label, normalized, column) =>
                      setSelectedSkill({ label, normalized, column })
                    }
                  />
                )}

                {activeTab === 'resume' && (
                  <ResumeAnalysisView
                    vacancies={vacancies}
                    allTextStats={allTextStats}
                    allTagStats={allTagStats}
                    synonymRules={synonymRules}
                    resumeText={resumeText}
                    onResumeTextChange={setResumeText}
                    onSelectTerm={(label, normalized, column) =>
                      setSelectedSkill({ label, normalized, column })
                    }
                    onNotify={showToast}
                  />
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Skill Context Drawer */}
      <SkillContextDrawer
        selected={selectedSkill}
        vacancies={vacancies}
        synonymRules={synonymRules}
        onClose={() => setSelectedSkill(null)}
        onHideStopWord={handleHideStopWord}
      />

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 bg-[#0F172A] text-white px-4 py-2.5 rounded-md shadow-lg text-xs font-medium flex items-center gap-2"
        >
          <Check className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}

function LoadingTableSkeleton() {
  return (
    <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
      <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-[#E2E8F0]">
        {[0, 1].map((col) => (
          <div key={col} className="p-4 space-y-3">
            <div className="h-4 w-56 bg-[#E2E8F0] rounded animate-pulse" />
            <div className="space-y-2.5 pt-2">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div key={idx} className="flex items-center justify-between gap-4 h-7">
                  <div className="h-3.5 bg-[#F1F5F9] rounded w-44 animate-pulse" />
                  <div className="h-2 bg-[#F1F5F9] rounded flex-1 max-w-[100px] animate-pulse" />
                  <div className="h-3.5 bg-[#F1F5F9] rounded w-12 animate-pulse" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
