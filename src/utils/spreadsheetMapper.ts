import { ImportedJobDraft, JobStatus } from '../types';
import {
  getSafeHttpUrl,
  normalizeImportedStatus,
  normalizeImportedStatusWithMeta,
  parseFlexibleDateToIso,
  sanitizeCustomFields,
} from './storage';

export { normalizeImportedStatus, normalizeImportedStatusWithMeta };

export type CoreFieldKey = 'company' | 'role' | 'jobUrl' | 'status' | 'dateApplied';

export type CoreColumnMapping = Record<CoreFieldKey, number>;

export interface ParsedSheetData {
  sheetName: string;
  headers: string[];
  rows: unknown[][];
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const CORE_FIELD_DEFS: Array<{
  key: CoreFieldKey;
  label: string;
  hint: string;
  aliases: string[];
}> = [
  {
    key: 'company',
    label: 'Company',
    hint: 'Employer or organization name',
    aliases: [
      'company',
      'company name',
      'employer',
      'organization',
      'org',
      'firm',
      'business',
      'startup',
      'account',
    ],
  },
  {
    key: 'role',
    label: 'Role / Title',
    hint: 'Job title or internship position',
    aliases: [
      'role',
      'title',
      'job title',
      'position',
      'position title',
      'role title',
      'job role',
      'job',
      'internship',
      'opening',
      'posting',
    ],
  },
  {
    key: 'jobUrl',
    label: 'Job URL',
    hint: 'Direct link to the job posting',
    aliases: [
      'url',
      'job url',
      'link',
      'job link',
      'posting url',
      'posting link',
      'application link',
      'apply link',
      'website',
      'hyperlink',
      'portal',
    ],
  },
  {
    key: 'status',
    label: 'Status',
    hint: 'Current stage (auto-normalized)',
    aliases: [
      'status',
      'application status',
      'stage',
      'state',
      'progress',
      'outcome',
      'result',
      'current stage',
      'pipeline',
    ],
  },
  {
    key: 'dateApplied',
    label: 'Date Applied',
    hint: 'Submission or tracking date',
    aliases: [
      'date applied',
      'applied date',
      'date',
      'applied on',
      'applied',
      'date submitted',
      'submitted',
      'submission date',
      'date added',
      'timestamp',
    ],
  },
];

export const EMPTY_MAPPING: CoreColumnMapping = {
  company: -1,
  role: -1,
  jobUrl: -1,
  status: -1,
  dateApplied: -1,
};

export function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? '' : val.toISOString().slice(0, 10);
  }
  return String(val).trim();
}

export function normalizeHeaderToken(text: string): string {
  return text
    .toLowerCase()
    .replace(/[_\-/]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Bigram Dice coefficient (0..1) for fuzzy header matching.
 */
export function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) || 0;
    if (count > 0) {
      bigramsA.set(bg, count - 1);
      matches += 1;
    }
  }
  return (2 * matches) / (a.length - 1 + (b.length - 1));
}

export function scoreHeaderForField(
  header: string,
  field: (typeof CORE_FIELD_DEFS)[number],
  sampleCells: unknown[]
): number {
  const normHeader = normalizeHeaderToken(header);
  if (!normHeader) return 0;

  let bestScore = 0;
  const headerWords = new Set(normHeader.split(' '));

  for (const alias of field.aliases) {
    if (normHeader === alias) {
      bestScore = Math.max(bestScore, 100);
      continue;
    }
    if (normHeader.includes(alias)) {
      bestScore = Math.max(bestScore, 84 - Math.min(12, normHeader.length - alias.length));
    } else if (alias.includes(normHeader) && normHeader.length >= 3) {
      bestScore = Math.max(bestScore, 72);
    }

    const aliasWords = alias.split(' ');
    const sharedWords = aliasWords.filter((w) => headerWords.has(w)).length;
    if (sharedWords > 0) {
      bestScore = Math.max(bestScore, 55 + Math.round((sharedWords / aliasWords.length) * 28));
    }

    const sim = diceSimilarity(normHeader, alias);
    if (sim >= 0.55) {
      bestScore = Math.max(bestScore, Math.round(sim * 80));
    }
  }

  // Content-aware boost from sample values in the column
  const nonEmptySamples = sampleCells.filter((v) => cellToString(v).length > 0).slice(0, 12);
  if (nonEmptySamples.length > 0) {
    if (field.key === 'jobUrl') {
      const urlHits = nonEmptySamples.filter((v) =>
        /^(https?:\/\/|www\.)/i.test(cellToString(v))
      ).length;
      if (urlHits / nonEmptySamples.length >= 0.5) {
        bestScore += 28;
      }
    } else if (field.key === 'dateApplied') {
      const dateHits = nonEmptySamples.filter((v) => parseFlexibleDateToIso(v) !== null).length;
      if (dateHits / nonEmptySamples.length >= 0.6) {
        bestScore += 20;
      }
    } else if (field.key === 'status') {
      const knownHits = nonEmptySamples.filter(
        (v) => !normalizeImportedStatusWithMeta(cellToString(v)).wasUnknown
      ).length;
      if (knownHits / nonEmptySamples.length >= 0.6 && bestScore >= 40) {
        bestScore += 15;
      }
    }
  }

  return bestScore;
}

/**
 * Globally optimal greedy fuzzy assignment of core fields to spreadsheet columns.
 */
export function fuzzyAutoMapHeaders(headers: string[], rows: unknown[][]): CoreColumnMapping {
  const sampleRows = rows.slice(0, 20);
  const candidates: Array<{ fieldKey: CoreFieldKey; colIdx: number; score: number }> = [];

  for (const field of CORE_FIELD_DEFS) {
    headers.forEach((header, colIdx) => {
      const sampleCells = sampleRows.map((r) => (Array.isArray(r) ? r[colIdx] : ''));
      const score = scoreHeaderForField(header, field, sampleCells);
      if (score >= 48) {
        candidates.push({ fieldKey: field.key, colIdx, score });
      }
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  const mapping: CoreColumnMapping = { ...EMPTY_MAPPING };
  const assignedFields = new Set<CoreFieldKey>();
  const assignedCols = new Set<number>();

  for (const cand of candidates) {
    if (assignedFields.has(cand.fieldKey) || assignedCols.has(cand.colIdx)) continue;
    mapping[cand.fieldKey] = cand.colIdx;
    assignedFields.add(cand.fieldKey);
    assignedCols.add(cand.colIdx);
  }

  return mapping;
}

export function appendOriginalStatusToNotes(
  existingNotes: string,
  originalLabel: string
): string {
  const tag = `Original status: "${originalLabel}"`;
  if (!existingNotes.trim()) return tag;
  if (existingNotes.toLowerCase().includes(tag.toLowerCase())) return existingNotes;
  return `${existingNotes.trim()} | ${tag}`;
}

export function getUnmappedColumns(
  headers: string[],
  columnMapping: CoreColumnMapping
): Array<{ header: string; idx: number }> {
  const mappedIndices = new Set<number>();
  Object.values(columnMapping).forEach((idx) => {
    if (idx >= 0) mappedIndices.add(idx);
  });
  return headers
    .map((header, idx) => ({ header, idx }))
    .filter(({ idx }) => !mappedIndices.has(idx));
}

/**
 * Maps raw spreadsheet rows into ImportedJobDraft entries using the user's column mapping,
 * preserving every unmapped column dynamically in customFields and keeping unknown status
 * labels in notes.
 */
export function mapSpreadsheetRowsToDrafts(params: {
  headers: string[];
  rows: unknown[][];
  columnMapping: CoreColumnMapping;
  sheetIndex?: number;
  statusOverrides?: Record<string, JobStatus>;
}): ImportedJobDraft[] {
  const {
    headers,
    rows,
    columnMapping,
    sheetIndex = 0,
    statusOverrides = {},
  } = params;

  const unmappedColumns = getUnmappedColumns(headers, columnMapping);
  const results: ImportedJobDraft[] = [];

  rows.forEach((row, idx) => {
    const companyRaw = columnMapping.company >= 0 ? cellToString(row[columnMapping.company]) : '';
    const roleRaw = columnMapping.role >= 0 ? cellToString(row[columnMapping.role]) : '';
    const urlRaw = columnMapping.jobUrl >= 0 ? cellToString(row[columnMapping.jobUrl]) : '';
    const safeUrl = getSafeHttpUrl(urlRaw) ?? '';

    if (!companyRaw && !roleRaw && !safeUrl) return;

    const statusRaw = columnMapping.status >= 0 ? cellToString(row[columnMapping.status]) : '';
    const statusMeta = normalizeImportedStatusWithMeta(statusRaw);
    const dateRaw = columnMapping.dateApplied >= 0 ? row[columnMapping.dateApplied] : null;

    const customFieldsObj: Record<string, string> = {};
    let inferredLocation = '';
    let inferredSalary = '';
    let inferredNotes = '';

    for (const { header, idx: colIdx } of unmappedColumns) {
      const val = cellToString(row[colIdx]);
      if (!val) continue;
      const cleanKey = header.trim().slice(0, 80);
      if (cleanKey && !UNSAFE_KEYS.has(cleanKey.toLowerCase())) {
        customFieldsObj[cleanKey] = val.slice(0, 1000);
      }

      const normH = normalizeHeaderToken(header);
      if (!inferredLocation && /\b(location|city|office|remote)\b/.test(normH)) {
        inferredLocation = val;
      } else if (!inferredSalary && /\b(salary|comp|compensation|pay|stipend|rate)\b/.test(normH)) {
        inferredSalary = val;
      } else if (!inferredNotes && /\b(note|notes|comment|comments)\b/.test(normH)) {
        inferredNotes = val;
      }
    }

    const finalNotes = statusMeta.wasUnknown
      ? appendOriginalStatusToNotes(inferredNotes, statusMeta.originalLabel)
      : inferredNotes;

    const tempId = `sheet-${sheetIndex}-${idx}`;
    const sanitizedCustom = sanitizeCustomFields(customFieldsObj);

    results.push({
      tempId,
      company: companyRaw || 'Not listed',
      role: roleRaw || 'Not listed',
      jobUrl: safeUrl,
      status: statusOverrides[tempId] ?? statusMeta.status,
      dateApplied: parseFlexibleDateToIso(dateRaw),
      location: inferredLocation || 'Not listed',
      salaryRange: inferredSalary || 'Not listed',
      notes: finalNotes,
      customFields: sanitizedCustom,
      originalStatusLabel: statusMeta.wasUnknown ? statusMeta.originalLabel : undefined,
    });
  });

  return results;
}
