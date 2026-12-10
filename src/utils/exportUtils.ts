import writeXlsxFile, { type Row } from 'write-excel-file/browser';
import type { SkillStat, VacancyRecord } from '../types';
import { aggregateJobTitles, categoryLabelRu, sourceLabelRu } from './analytics';

function sanitizeFileSlug(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  const datePart = new Date().toISOString().slice(0, 10);
  return `${slug || 'hh_skills'}_${datePart}`;
}

function headerRow(titles: string[]): Row {
  return titles.map((title) => ({
    value: title,
    fontWeight: 'bold' as const,
    backgroundColor: '#F1F5F9',
    color: '#0F172A',
  }));
}

export async function exportToXlsx(
  sessionLabel: string,
  textStats: SkillStat[],
  tagStats: SkillStat[],
  vacancies: VacancyRecord[]
): Promise<void> {
  const maxRows = Math.max(textStats.length, tagStats.length);

  // Sheet 1: Full 2-column summary with categories, required/plus split & frequencies
  const summaryData: Row[] = [
    headerRow([
      '№',
      'Ключевые слова из текста (Столбец 1)',
      'Группа',
      'Упоминаний (текст)',
      'Обязательно',
      'Будет плюсом',
      '% вакансий (текст)',
      'Теги навыков hh.ru (Столбец 2)',
      'Упоминаний (теги)',
      '% вакансий (теги)',
    ]),
  ];

  for (let i = 0; i < maxRows; i++) {
    const kw = textStats[i];
    const tag = tagStats[i];
    summaryData.push([
      { type: Number, value: i + 1 },
      { type: String, value: kw ? kw.label : '' },
      { type: String, value: kw ? categoryLabelRu(kw.primaryCategory) : '' },
      kw ? { type: Number, value: kw.count } : { type: String, value: '' },
      kw ? { type: Number, value: kw.requiredCount } : { type: String, value: '' },
      kw ? { type: Number, value: kw.plusCount } : { type: String, value: '' },
      { type: String, value: kw ? `${kw.percent}%` : '' },
      { type: String, value: tag ? tag.label : '' },
      tag ? { type: Number, value: tag.count } : { type: String, value: '' },
      { type: String, value: tag ? `${tag.percent}%` : '' },
    ]);
  }

  // Sheet 2: Pure 2-column list (one keyword/tag per cell)
  const twoColData: Row[] = [
    headerRow(['Ключевые слова из текста', 'Теги ключевых навыков hh.ru']),
  ];
  for (let i = 0; i < maxRows; i++) {
    twoColData.push([
      { type: String, value: textStats[i]?.label ?? '' },
      { type: String, value: tagStats[i]?.label ?? '' },
    ]);
  }

  // Sheet 3: Per-vacancy breakdown
  const vacancyData: Row[] = [
    headerRow([
      '№',
      'ID',
      'Вакансия',
      'Компания',
      'Регион',
      'Зарплата',
      'Опыт',
      'Источник',
      'Ключевые слова из текста',
      'Теги hh.ru',
      'Ссылка',
    ]),
  ];
  vacancies.forEach((v, idx) => {
    vacancyData.push([
      { type: Number, value: idx + 1 },
      { type: String, value: v.id },
      { type: String, value: v.title },
      { type: String, value: v.company },
      { type: String, value: v.areaName },
      { type: String, value: v.salaryText },
      { type: String, value: v.experience },
      { type: String, value: sourceLabelRu(v.source) },
      { type: String, value: v.extractedKeywords.join('; ') },
      { type: String, value: v.hhTags.join('; ') },
      { type: String, value: v.url },
    ]);
  });

  // Sheet 4: Job Titles for Resume Header selection
  const titlesAnalysis = aggregateJobTitles(vacancies);
  const titlesData: Row[] = [
    headerRow([
      '№',
      'Основное название должности',
      'Вакансий',
      '% выборки',
      'Точные варианты с hh.ru',
    ]),
  ];
  titlesAnalysis.cleanedTitles.forEach((item, idx) => {
    titlesData.push([
      { type: Number, value: idx + 1 },
      { type: String, value: item.title },
      { type: Number, value: item.count },
      { type: String, value: `${item.percent}%` },
      { type: String, value: item.variants.join(' | ') },
    ]);
  });

  await writeXlsxFile([
    {
      sheet: 'Сводка с частотой',
      data: summaryData,
      stickyRowsCount: 1,
      columns: [
        { width: 6 },
        { width: 36 },
        { width: 20 },
        { width: 16 },
        { width: 14 },
        { width: 14 },
        { width: 16 },
        { width: 36 },
        { width: 16 },
        { width: 16 },
      ],
    },
    {
      sheet: 'Два столбца',
      data: twoColData,
      stickyRowsCount: 1,
      columns: [{ width: 42 }, { width: 42 }],
    },
    {
      sheet: 'По вакансиям',
      data: vacancyData,
      stickyRowsCount: 1,
      columns: [
        { width: 6 },
        { width: 14 },
        { width: 38 },
        { width: 26 },
        { width: 18 },
        { width: 22 },
        { width: 18 },
        { width: 14 },
        { width: 56 },
        { width: 48 },
        { width: 38 },
      ],
    },
    {
      sheet: 'Названия должностей',
      data: titlesData,
      stickyRowsCount: 1,
      columns: [
        { width: 6 },
        { width: 38 },
        { width: 12 },
        { width: 12 },
        { width: 64 },
      ],
    },
  ]).toFile(`${sanitizeFileSlug(sessionLabel)}.xlsx`);
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportToCsv(
  sessionLabel: string,
  textStats: SkillStat[],
  tagStats: SkillStat[]
): void {
  const maxRows = Math.max(textStats.length, tagStats.length);
  const header = [
    'Ключевые слова из текста',
    'Группа',
    'Упоминаний (текст)',
    'Обязательно',
    'Будет плюсом',
    '% вакансий (текст)',
    'Теги навыков hh.ru',
    'Упоминаний (теги)',
    '% вакансий (теги)',
  ];

  const lines: string[] = [header.map(escapeCsvCell).join(',')];
  for (let i = 0; i < maxRows; i++) {
    const kw = textStats[i];
    const tag = tagStats[i];
    lines.push(
      [
        kw ? kw.label : '',
        kw ? categoryLabelRu(kw.primaryCategory) : '',
        kw ? kw.count : '',
        kw ? kw.requiredCount : '',
        kw ? kw.plusCount : '',
        kw ? `${kw.percent}%` : '',
        tag ? tag.label : '',
        tag ? tag.count : '',
        tag ? `${tag.percent}%` : '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${sanitizeFileSlug(sessionLabel)}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function buildClipboardTsv(
  textStats: SkillStat[],
  tagStats: SkillStat[],
  includeCounts = true
): string {
  const maxRows = Math.max(textStats.length, tagStats.length);
  const lines: string[] = [];

  if (includeCounts) {
    lines.push(
      [
        'Ключевые слова из текста',
        'Группа',
        'Упоминаний (текст)',
        'Обязательно',
        'Плюс',
        '% (текст)',
        'Теги навыков hh.ru',
        'Упоминаний (теги)',
        '% (теги)',
      ].join('\t')
    );
    for (let i = 0; i < maxRows; i++) {
      const kw = textStats[i];
      const tag = tagStats[i];
      lines.push(
        [
          kw ? kw.label : '',
          kw ? categoryLabelRu(kw.primaryCategory) : '',
          kw ? String(kw.count) : '',
          kw ? String(kw.requiredCount) : '',
          kw ? String(kw.plusCount) : '',
          kw ? `${kw.percent}%` : '',
          tag ? tag.label : '',
          tag ? String(tag.count) : '',
          tag ? `${tag.percent}%` : '',
        ].join('\t')
      );
    }
  } else {
    lines.push(['Ключевые слова из текста', 'Теги навыков hh.ru'].join('\t'));
    for (let i = 0; i < maxRows; i++) {
      lines.push([textStats[i]?.label ?? '', tagStats[i]?.label ?? ''].join('\t'));
    }
  }

  return lines.join('\n');
}
