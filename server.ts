import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  CollectRequest,
  CollectStreamEvent,
  ExtractedSkillItem,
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
import {
  buildDynamicBatches,
  extractKeywordsForVacancies,
} from './server/geminiExtractor.ts';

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
    let unrecognizedCount = 0;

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
      let captchaHit = false;
      let captchaErrorMessage = '';

      const emitPartialSnapshot = (
        skillsById?: Map<string, ExtractedSkillItem[]>,
        failedIds?: Map<string, string>
      ) => {
        if (collectedMap.size === 0) return;
        const snapshot: VacancyRecord[] = Array.from(collectedMap.values()).map(({ record }) => {
          if (!skillsById && !failedIds) return record;
          const failMsg = failedIds?.get(record.id);
          if (failMsg) {
            return {
              ...record,
              extractedKeywords: [],
              extractedSkillItems: [],
              aiStatus: 'failed',
              aiError: failMsg,
            };
          }
          const skills = skillsById?.get(record.id);
          if (skills && skills.length > 0) {
            return {
              ...record,
              extractedKeywords: skills.map((s) => s.term),
              extractedSkillItems: skills,
              aiStatus: 'ok',
              aiError: undefined,
            };
          }
          return record;
        });
        sendEvent({
          type: 'partial',
          vacancies: snapshot,
          warnings: [...warnings],
        });
      };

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
          if (captchaHit) return;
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
            if (
              err instanceof HhApiError &&
              (err.status === 403 || err.code === 'CAPTCHA_REQUIRED')
            ) {
              if (!captchaHit) {
                captchaHit = true;
                captchaErrorMessage = err.message;
              }
              return;
            }
            if (err instanceof HhApiError && err.code === 'UNRECOGNIZED_PAGE') {
              unrecognizedCount += 1;
            } else {
              skippedCount += 1;
            }
          } finally {
            if (!captchaHit) {
              fetchedCount += 1;
              sendEvent({
                type: 'progress',
                stage: 'details',
                message: `Загрузка описаний и тегов навыков (${fetchedCount} из ${seedIds.length})…`,
                current: fetchedCount,
                total: seedIds.length,
              });
              if (collectedMap.size > 0 && collectedMap.size % 5 === 0) {
                emitPartialSnapshot();
              }
            }
          }
        },
        abortController.signal
      );

      const primaryEntries = Array.from(collectedMap.values());
      if (primaryEntries.length === 0) {
        const reason = captchaHit
          ? captchaErrorMessage
          : unrecognizedCount > 0
          ? `Страницы hh.ru (${unrecognizedCount} шт.) не удалось распознать — возможно, формат страницы изменился или сработала защита сайта.`
          : 'Не удалось загрузить ни одной вакансии (возможно, ссылки устарели или перемещены в архив).';
        sendEvent({
          type: 'error',
          code: captchaHit
            ? 'CAPTCHA_REQUIRED'
            : unrecognizedCount > 0
            ? 'UNRECOGNIZED_PAGE'
            : 'NO_DETAILS',
          message: reason,
        });
        res.end();
        return;
      }

      if (captchaHit) {
        const msg = `Сайт hh.ru запросил капчу после загрузки ${primaryEntries.length} вакансий — дальнейшая загрузка остановлена, разбираем уже скачанные.`;
        warnings.push(msg);
        sendEvent({ type: 'warning', message: msg });
      }

      emitPartialSnapshot();

      // Phase 3: Optional similar vacancies discovery across ALL primary vacancies (skipped if captcha already triggered)
      let similarAddedCount = 0;
      if (includeSimilar && !captchaHit) {
        const parentsToExpand = primaryEntries;
        const maxSimilarTotal = Math.max(0, 100 - primaryEntries.length);
        const similarQueue: Array<{ id: string; parentId: string }> = [];
        const seenIds = new Set<string>(collectedMap.keys());
        let usedSearchFallback = false;
        let checkedParents = 0;

        sendEvent({
          type: 'progress',
          stage: 'similar',
          message: `Поиск похожих вакансий на hh.ru для ${parentsToExpand.length} вакансий…`,
          current: 0,
          total: parentsToExpand.length,
        });

        await mapWithConcurrency(
          parentsToExpand,
          3,
          100,
          async (parent) => {
            if (captchaHit || similarQueue.length >= maxSimilarTotal) {
              checkedParents += 1;
              return;
            }
            const remainingBudget = Math.min(
              similarPerVacancy,
              maxSimilarTotal - similarQueue.length
            );
            if (remainingBudget <= 0) {
              checkedParents += 1;
              return;
            }

            try {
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
            } catch (err) {
              if ((err as Error)?.name === 'AbortError') throw err;
              if (
                err instanceof HhApiError &&
                (err.status === 403 || err.code === 'CAPTCHA_REQUIRED')
              ) {
                captchaHit = true;
                captchaErrorMessage = err.message;
                return;
              }
            }

            checkedParents += 1;
            sendEvent({
              type: 'progress',
              stage: 'similar',
              message: `Поиск похожих вакансий (${checkedParents} из ${parentsToExpand.length}) — найдено ${similarQueue.length}…`,
              current: checkedParents,
              total: parentsToExpand.length,
            });
          },
          abortController.signal
        );

        if (usedSearchFallback && similarQueue.length > 0) {
          const msg =
            'Для части вакансий похожие подобраны через дополнительный поиск по роли и названию.';
          warnings.push(msg);
          sendEvent({ type: 'warning', message: msg });
        }

        if (similarQueue.length > 0 && !captchaHit) {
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
              if (captchaHit) return;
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
                if (
                  err instanceof HhApiError &&
                  (err.status === 403 || err.code === 'CAPTCHA_REQUIRED')
                ) {
                  if (!captchaHit) {
                    captchaHit = true;
                    captchaErrorMessage = err.message;
                  }
                  return;
                }
                if (err instanceof HhApiError && err.code === 'UNRECOGNIZED_PAGE') {
                  unrecognizedCount += 1;
                } else {
                  skippedCount += 1;
                }
              } finally {
                if (!captchaHit) {
                  simFetched += 1;
                  sendEvent({
                    type: 'progress',
                    stage: 'similar',
                    message: `Загрузка похожих вакансий (${simFetched} из ${similarQueue.length})…`,
                    current: simFetched,
                    total: similarQueue.length,
                  });
                  if (simFetched % 5 === 0) {
                    emitPartialSnapshot();
                  }
                }
              }
            },
            abortController.signal
          );

          if (captchaHit) {
            const msg = `Сайт hh.ru запросил капчу при загрузке похожих вакансий — загрузка остановлена, разбираем уже собранные (${collectedMap.size} вак.).`;
            warnings.push(msg);
            sendEvent({ type: 'warning', message: msg });
          }
        }
      }

      emitPartialSnapshot();

      const allVacancies = Array.from(collectedMap.values()).map((entry) => entry.record);

      // Phase 4: Resilient full-text AI keyword extraction via Gemini (with cache, pacing, fallback & fatal-error bailout)
      const aiInputs = allVacancies.map((v) => ({
        id: v.id,
        title: v.title,
        descriptionText: v.descriptionText,
      }));
      const totalBatches = Math.max(
        1,
        buildDynamicBatches(aiInputs.filter((x) => x.descriptionText.trim().length > 0)).length
      );

      sendEvent({
        type: 'progress',
        stage: 'ai',
        message: `Подготовка ИИ-извлечения навыков (${aiInputs.length} вак.)…`,
        current: 0,
        total: totalBatches,
      });

      const aiOutcome = await extractKeywordsForVacancies(
        aiInputs,
        (info) => {
          sendEvent({
            type: 'progress',
            stage: 'ai',
            message: info.message,
            current: info.current,
            total: info.total,
          });
        },
        abortController.signal,
        (skillsSoFar, failedSoFar) => {
          emitPartialSnapshot(skillsSoFar, failedSoFar);
        }
      );

      let aiFailedCount = 0;
      let aiEmptyCount = 0;
      let firstAiError = '';
      const emptyTitles: string[] = [];

      const enrichedVacancies: VacancyRecord[] = allVacancies.map((v) => {
        const failedMsg = aiOutcome.failedIds.get(v.id);
        if (failedMsg) {
          aiFailedCount += 1;
          if (!firstAiError) firstAiError = failedMsg;
          return {
            ...v,
            extractedKeywords: [],
            extractedSkillItems: [],
            aiStatus: 'failed',
            aiError: failedMsg,
          };
        }

        const skillItems = aiOutcome.skillsById.get(v.id) ?? [];
        const extracted = aiOutcome.keywordsById.get(v.id) ?? [];
        if (aiOutcome.emptyIds.has(v.id) || extracted.length === 0) {
          aiEmptyCount += 1;
          if (emptyTitles.length < 3) emptyTitles.push(v.title);
          return {
            ...v,
            extractedKeywords: [],
            extractedSkillItems: [],
            aiStatus: 'empty',
          };
        }

        return {
          ...v,
          extractedKeywords: extracted,
          extractedSkillItems: skillItems,
          aiStatus: 'ok',
        };
      });

      if (unrecognizedCount > 0) {
        warnings.push(
          `Не удалось распознать страниц hh.ru: ${unrecognizedCount} (исключены, чтобы не добавлять пустые вакансии).`
        );
      }
      if (skippedCount > 0) {
        warnings.push(`Пропущено недоступных или архивных вакансий: ${skippedCount}.`);
      }
      if (aiOutcome.usedFallbackModel && aiFailedCount < enrichedVacancies.length) {
        warnings.push(
          'Часть или все описания разобраны лёгкой моделью Gemini Flash Lite (из-за лимита основной модели).'
        );
      }
      if (aiFailedCount > 0) {
        warnings.push(
          `ИИ не обработал ${aiFailedCount} из ${enrichedVacancies.length} вакансий: ${firstAiError}`
        );
      }
      if (aiEmptyCount > 0) {
        const sample = emptyTitles.length > 0 ? ` (${emptyTitles.join(', ')}${aiEmptyCount > 3 ? '…' : ''})` : '';
        warnings.push(
          `ИИ не вернул ключевых слов для ${aiEmptyCount} вакансий${sample} — можно повторить разбор или проверить описания во вкладке «По вакансиям».`
        );
      }

      sendEvent({
        type: 'complete',
        vacancies: enrichedVacancies,
        warnings,
        meta: {
          searchedCount: primaryEntries.length,
          similarCount: similarAddedCount,
          skippedCount,
          unrecognizedCount,
          aiFailedCount,
          aiEmptyCount,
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

  app.post('/api/analyze/extract', async (req, res) => {
    const rawItems = (
      req.body as {
        vacancies?: Array<{ id?: string; title?: string; descriptionText?: string }>;
      }
    )?.vacancies;

    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'Передайте список вакансий для повторного ИИ-разбора.' });
      return;
    }

    if (rawItems.length > 100) {
      res.status(400).json({ error: 'За один раз можно переанализировать до 100 вакансий.' });
      return;
    }

    const inputs = rawItems
      .map((item) => ({
        id: String(item.id || '').trim(),
        title: String(item.title || '').trim() || 'Вакансия',
        descriptionText: String(item.descriptionText || ''),
      }))
      .filter((item) => item.id.length > 0);

    try {
      const outcome = await extractKeywordsForVacancies(inputs);
      res.json({
        keywordsById: Object.fromEntries(outcome.keywordsById.entries()),
        skillsById: Object.fromEntries(outcome.skillsById.entries()),
        failedIds: Object.fromEntries(outcome.failedIds.entries()),
        emptyIds: Array.from(outcome.emptyIds),
        cachedCount: outcome.cachedCount,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка ИИ-анализа.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/analyze/extract-stream', async (req, res) => {
    const rawItems = (
      req.body as {
        vacancies?: Array<{ id?: string; title?: string; descriptionText?: string }>;
      }
    )?.vacancies;

    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'Передайте список вакансий для повторного ИИ-разбора.' });
      return;
    }

    if (rawItems.length > 100) {
      res.status(400).json({ error: 'За один раз можно переанализировать до 100 вакансий.' });
      return;
    }

    const inputs = rawItems
      .map((item) => ({
        id: String(item.id || '').trim(),
        title: String(item.title || '').trim() || 'Вакансия',
        descriptionText: String(item.descriptionText || ''),
      }))
      .filter((item) => item.id.length > 0);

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

    const writeEvent = (payload: Record<string, unknown>) => {
      if (closed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const outcome = await extractKeywordsForVacancies(
        inputs,
        (info) => {
          writeEvent({
            type: 'progress',
            message: info.message,
            current: info.current,
            total: info.total,
          });
        },
        abortController.signal,
        (skillsSoFar, failedSoFar) => {
          const kwObj: Record<string, string[]> = {};
          for (const [id, list] of skillsSoFar.entries()) {
            kwObj[id] = list.map((s) => s.term);
          }
          writeEvent({
            type: 'partial',
            keywordsById: kwObj,
            skillsById: Object.fromEntries(skillsSoFar.entries()),
            failedIds: Object.fromEntries(failedSoFar.entries()),
          });
        }
      );

      writeEvent({
        type: 'complete',
        keywordsById: Object.fromEntries(outcome.keywordsById.entries()),
        skillsById: Object.fromEntries(outcome.skillsById.entries()),
        failedIds: Object.fromEntries(outcome.failedIds.entries()),
        emptyIds: Array.from(outcome.emptyIds),
        cachedCount: outcome.cachedCount,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || closed) {
        res.end();
        return;
      }
      const message = err instanceof Error ? err.message : 'Ошибка повторного ИИ-разбора.';
      writeEvent({ type: 'error', message });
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
        extractedSkillItems: [],
      });
    }

    if (sanitized.length === 0) {
      res.status(400).json({ error: 'Текст описания вакансии не может быть пустым.' });
      return;
    }

    try {
      const outcome = await extractKeywordsForVacancies(
        sanitized.map((v) => ({
          id: v.id,
          title: v.title,
          descriptionText: v.descriptionText,
        }))
      );

      const enriched: VacancyRecord[] = sanitized.map((v) => {
        const failedMsg = outcome.failedIds.get(v.id);
        if (failedMsg) {
          return {
            ...v,
            extractedKeywords: [],
            extractedSkillItems: [],
            aiStatus: 'failed',
            aiError: failedMsg,
          };
        }
        const skillItems = outcome.skillsById.get(v.id) ?? [];
        const extracted = outcome.keywordsById.get(v.id) ?? [];
        return {
          ...v,
          extractedKeywords: extracted,
          extractedSkillItems: skillItems,
          aiStatus: extracted.length > 0 ? 'ok' : 'empty',
        };
      });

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
