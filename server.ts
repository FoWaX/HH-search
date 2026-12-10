import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  CollectRequest,
  CollectStreamEvent,
  ManualVacancyInput,
  VacancyRecord,
} from './src/types.ts';
import {
  HhApiError,
  fetchSimilarVacancyIds,
  fetchVacancyDetail,
  getHhAreas,
  getHhTitleSuggestions,
  mapWithConcurrency,
  parseHhVacancyIds,
  searchVacancyIds,
  stripHtmlToText,
} from './server/hhClient.ts';
import { extractKeywordsForVacancies } from './server/geminiExtractor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/hh/areas', async (_req, res) => {
    try {
      const areas = await getHhAreas();
      res.json({ areas });
    } catch {
      res.status(500).json({ error: 'Не удалось загрузить справочник регионов hh.ru.' });
    }
  });

  app.get('/api/hh/suggests', async (req, res) => {
    const text = typeof req.query.text === 'string' ? req.query.text.trim() : '';
    if (text.length < 2 || text.length > 100) {
      res.json({ items: [] });
      return;
    }
    try {
      const items = await getHhTitleSuggestions(text);
      res.json({ items });
    } catch {
      res.json({ items: [] });
    }
  });

  app.post('/api/hh/collect-stream', async (req, res) => {
    const body = (req.body ?? {}) as Partial<CollectRequest>;
    const mode = body.mode === 'urls' ? 'urls' : 'search';
    const limit = Math.min(Math.max(1, Number(body.limit) || 15), 50);
    const includeSimilar = Boolean(body.includeSimilar);
    const similarPerVacancy = Math.min(Math.max(1, Number(body.similarPerVacancy) || 3), 10);

    if (mode === 'search' && (!body.query || !body.query.trim())) {
      res.status(400).json({ error: 'Введите поисковый запрос (например, название должности).' });
      return;
    }

    let seedIds: string[] = [];
    if (mode === 'urls') {
      seedIds = parseHhVacancyIds(body.urlsText || '').slice(0, 50);
      if (seedIds.length === 0) {
        res.status(400).json({
          error: 'Не найдено ни одной корректной ссылки hh.ru/vacancy/... или числового ID вакансии.',
        });
        return;
      }
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const abortController = new AbortController();
    let closed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        closed = true;
        abortController.abort();
      }
    });

    const sendEvent = (event: CollectStreamEvent) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    const warnings: string[] = [];
    let skippedCount = 0;

    try {
      // Phase 1: Discover initial vacancy IDs
      if (mode === 'search') {
        sendEvent({
          type: 'progress',
          stage: 'search',
          message: `Поиск вакансий на hh.ru по запросу «${body.query!.trim()}»…`,
          current: 0,
          total: limit,
        });

        const normalizedAreaIds = Array.isArray(body.areaIds)
          ? body.areaIds.filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id))
          : [];

        const searchResult = await searchVacancyIds(
          {
            query: body.query!.trim(),
            areaIds: normalizedAreaIds,
            experience: body.experience,
            remoteOnly: Boolean(body.remoteOnly),
            limit,
          },
          abortController.signal
        );

        seedIds = searchResult.ids;
        if (seedIds.length === 0) {
          sendEvent({
            type: 'error',
            code: 'EMPTY_RESULTS',
            message: 'По заданным фильтрам на hh.ru вакансии не найдены. Попробуйте расширить регион или упростить запрос.',
          });
          res.end();
          return;
        }
      }

      // Phase 2: Fetch full descriptions and key_skills for initial vacancies
      const collectedMap = new Map<string, { record: VacancyRecord; roleIds: string[]; areaId?: string }>();
      let fetchedCount = 0;

      sendEvent({
        type: 'progress',
        stage: 'details',
        message: `Загрузка описаний и тегов навыков (0 из ${seedIds.length})…`,
        current: 0,
        total: seedIds.length,
      });

      await mapWithConcurrency(
        seedIds,
        3,
        140,
        async (id) => {
          try {
            const detail = await fetchVacancyDetail(
              id,
              mode === 'urls' ? 'url' : 'search',
              undefined,
              abortController.signal
            );
            collectedMap.set(id, detail);
          } catch (err) {
            if ((err as Error)?.name === 'AbortError') throw err;
            if (err instanceof HhApiError && err.status === 403) {
              throw err;
            }
            skippedCount += 1;
          } finally {
            fetchedCount += 1;
            sendEvent({
              type: 'progress',
              stage: 'details',
              message: `Загрузка описаний и тегов навыков (${fetchedCount} из ${seedIds.length})…`,
              current: fetchedCount,
              total: seedIds.length,
            });
          }
        },
        abortController.signal
      );

      const primaryEntries = Array.from(collectedMap.values());
      if (primaryEntries.length === 0) {
        sendEvent({
          type: 'error',
          code: 'NO_DETAILS',
          message: 'Не удалось загрузить ни одной вакансии (возможно, ссылки устарели или перемещены в архив).',
        });
        res.end();
        return;
      }

      // Phase 3: Optional similar vacancies discovery & fetching
      let similarAddedCount = 0;
      if (includeSimilar) {
        const parentsToExpand = primaryEntries.slice(0, Math.min(primaryEntries.length, 6));
        const maxSimilarTotal = Math.max(0, 60 - primaryEntries.length);
        const similarQueue: Array<{ id: string; parentId: string }> = [];
        const seenIds = new Set<string>(collectedMap.keys());
        let usedSearchFallback = false;

        sendEvent({
          type: 'progress',
          stage: 'similar',
          message: `Поиск похожих вакансий для ${parentsToExpand.length} базовых позиций…`,
          current: 0,
          total: parentsToExpand.length,
        });

        for (let i = 0; i < parentsToExpand.length; i++) {
          if (similarQueue.length >= maxSimilarTotal) break;
          const parent = parentsToExpand[i];
          const remainingBudget = Math.min(similarPerVacancy, maxSimilarTotal - similarQueue.length);

          const simRes = await fetchSimilarVacancyIds(
            parent.record,
            parent.roleIds,
            parent.areaId,
            remainingBudget,
            seenIds,
            abortController.signal
          );

          if (simRes.usedFallback) {
            usedSearchFallback = true;
          }

          for (const simId of simRes.ids) {
            if (!seenIds.has(simId) && similarQueue.length < maxSimilarTotal) {
              seenIds.add(simId);
              similarQueue.push({ id: simId, parentId: parent.record.id });
            }
          }

          sendEvent({
            type: 'progress',
            stage: 'similar',
            message: `Поиск похожих вакансий (${i + 1} из ${parentsToExpand.length}) — найдено ${similarQueue.length}…`,
            current: i + 1,
            total: parentsToExpand.length,
          });
        }

        if (usedSearchFallback && similarQueue.length > 0) {
          const msg =
            'Часть похожих вакансий подобрана через дополнительный поиск по роли и названию.';
          warnings.push(msg);
          sendEvent({ type: 'warning', message: msg });
        }

        if (similarQueue.length > 0) {
          let simFetched = 0;
          sendEvent({
            type: 'progress',
            stage: 'similar',
            message: `Загрузка похожих вакансий (0 из ${similarQueue.length})…`,
            current: 0,
            total: similarQueue.length,
          });

          await mapWithConcurrency(
            similarQueue,
            3,
            140,
            async (item) => {
              try {
                const detail = await fetchVacancyDetail(
                  item.id,
                  'similar',
                  item.parentId,
                  abortController.signal
                );
                collectedMap.set(item.id, detail);
                similarAddedCount += 1;
              } catch (err) {
                if ((err as Error)?.name === 'AbortError') throw err;
                skippedCount += 1;
              } finally {
                simFetched += 1;
                sendEvent({
                  type: 'progress',
                  stage: 'similar',
                  message: `Загрузка похожих вакансий (${simFetched} из ${similarQueue.length})…`,
                  current: simFetched,
                  total: similarQueue.length,
                });
              }
            },
            abortController.signal
          );
        }
      }

      const allVacancies = Array.from(collectedMap.values()).map((entry) => entry.record);

      // Phase 4: AI keyword extraction via Gemini
      const totalBatches = Math.ceil(allVacancies.length / 20);
      sendEvent({
        type: 'progress',
        stage: 'ai',
        message: `ИИ-извлечение ключевых навыков из текстов (пакет 0 из ${totalBatches})…`,
        current: 0,
        total: totalBatches,
      });

      const extractedMap = await extractKeywordsForVacancies(
        allVacancies.map((v) => ({
          id: v.id,
          title: v.title,
          descriptionText: v.descriptionText,
        })),
        (completed, total) => {
          sendEvent({
            type: 'progress',
            stage: 'ai',
            message: `ИИ-извлечение ключевых навыков из текстов (пакет ${completed} из ${total})…`,
            current: completed,
            total,
          });
        },
        abortController.signal
      );

      const enrichedVacancies = allVacancies.map((v) => ({
        ...v,
        extractedKeywords: extractedMap.get(v.id) ?? [],
      }));

      if (skippedCount > 0) {
        warnings.push(`Пропущено недоступных или архивных вакансий: ${skippedCount}.`);
      }

      sendEvent({
        type: 'complete',
        vacancies: enrichedVacancies,
        warnings,
        meta: {
          searchedCount: primaryEntries.length,
          similarCount: similarAddedCount,
          skippedCount,
        },
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || closed) {
        res.end();
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Произошла непредвиденная ошибка при сборе вакансий.';
      const code = err instanceof HhApiError ? err.code : 'INTERNAL_ERROR';
      sendEvent({ type: 'error', message, code });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.post('/api/analyze/manual', async (req, res) => {
    const rawItems = (req.body as { vacancies?: ManualVacancyInput[] })?.vacancies;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'Передайте хотя бы одну вакансию для анализа.' });
      return;
    }

    if (rawItems.length > 25) {
      res.status(400).json({ error: 'За один раз можно обработать до 25 вакансий.' });
      return;
    }

    const sanitized: VacancyRecord[] = [];
    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      const desc = stripHtmlToText(String(item.descriptionText || '')).trim();
      if (!desc) continue;

      let safeUrl = '';
      if (item.url && typeof item.url === 'string') {
        try {
          const parsed = new URL(item.url.trim());
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            safeUrl = parsed.toString();
          }
        } catch {
          safeUrl = '';
        }
      }

      const tags = Array.from(
        new Set(
          (Array.isArray(item.hhTags) ? item.hhTags : [])
            .map((t) => String(t).trim())
            .filter(Boolean)
        )
      );

      sanitized.push({
        id: `manual-${Date.now()}-${i + 1}`,
        title: String(item.title || '').trim() || `Вакансия #${i + 1}`,
        company: String(item.company || '').trim() || 'Добавлено вручную',
        areaName: 'Ручной ввод',
        salaryText: 'Не указана',
        experience: 'Не указан',
        schedule: '',
        publishedAt: new Date().toISOString(),
        url: safeUrl,
        source: 'manual',
        descriptionText: desc,
        hhTags: tags,
        extractedKeywords: [],
      });
    }

    if (sanitized.length === 0) {
      res.status(400).json({ error: 'Текст описания вакансии не может быть пустым.' });
      return;
    }

    try {
      const extractedMap = await extractKeywordsForVacancies(
        sanitized.map((v) => ({
          id: v.id,
          title: v.title,
          descriptionText: v.descriptionText,
        }))
      );

      const enriched = sanitized.map((v) => ({
        ...v,
        extractedKeywords: extractedMap.get(v.id) ?? [],
      }));

      res.json({ vacancies: enriched });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка ИИ-анализа.';
      res.status(502).json({ error: message });
    }
  });

  if (!isProduction) {
    // Vite 8 injects /@vite/client even when hmr/ws are disabled in middlewareMode,
    // which triggers WebSocket connection errors behind Cloud Run. Serve a minimal
    // WebSocket-free shim providing CSS style injection and no-op HMR hooks.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VakansiyaScan server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
