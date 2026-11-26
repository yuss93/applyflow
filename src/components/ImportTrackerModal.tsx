import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Columns3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  ClassifiedImportRow,
  ImportedJobDraft,
  JOB_STATUSES,
  JobApplication,
  JobStatus,
} from '../types';
import {
  classifyBulkImportDuplicates,
  formatShortDate,
  generateId,
  getSafeHttpUrl,
  getStatusBadgeClasses,
  normalizeImportedStatusWithMeta,
  parseFlexibleDateToIso,
  sanitizeCustomFields,
} from '../utils/storage';
import {
  CORE_FIELD_DEFS,
  CoreColumnMapping,
  EMPTY_MAPPING,
  ParsedSheetData,
  appendOriginalStatusToNotes,
  cellToString,
  fuzzyAutoMapHeaders,
  getUnmappedColumns,
  mapSpreadsheetRowsToDrafts,
} from '../utils/spreadsheetMapper';
import { postJsonApi } from '../utils/api';

interface ImportTrackerModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingJobs: JobApplication[];
  onImportJobs: (jobsToAdd: JobApplication[], skippedDuplicatesCount: number) => void;
}

type ImportTab = 'spreadsheet' | 'notes';

const MAX_SPREADSHEET_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_IMPORT_ROWS = 2000;

function extractSheetTable(sheet: XLSX.WorkSheet, sheetName: string): ParsedSheetData {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (matrix.length === 0) {
    return { sheetName, headers: [], rows: [] };
  }

  // Pick the first row with >= 2 non-empty cells as the header row (fallback to row 0)
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(matrix.length, 10); i += 1) {
    const nonEmptyCount = (matrix[i] || []).filter((c) => cellToString(c).length > 0).length;
    if (nonEmptyCount >= 2) {
      headerRowIdx = i;
      break;
    }
  }

  const rawHeaderRow = matrix[headerRowIdx] || [];
  const maxCols = Math.max(
    rawHeaderRow.length,
    ...matrix
      .slice(headerRowIdx + 1, headerRowIdx + 50)
      .map((r) => (Array.isArray(r) ? r.length : 0))
  );

  // Deduplicate identical header names cleanly (e.g. "Notes", "Notes (2)")
  const seenHeaderCounts = new Map<string, number>();
  const headers: string[] = [];
  for (let c = 0; c < maxCols; c += 1) {
    const baseLabel = cellToString(rawHeaderRow[c]) || `Column ${c + 1}`;
    const lower = baseLabel.toLowerCase();
    const prevCount = seenHeaderCounts.get(lower) || 0;
    seenHeaderCounts.set(lower, prevCount + 1);
    headers.push(prevCount === 0 ? baseLabel : `${baseLabel} (${prevCount + 1})`);
  }

  const dataRows = matrix
    .slice(headerRowIdx + 1, headerRowIdx + 1 + MAX_IMPORT_ROWS)
    .filter((row) => Array.isArray(row) && row.some((cell) => cellToString(cell).length > 0));

  return { sheetName, headers, rows: dataRows };
}

export function ImportTrackerModal({
  isOpen,
  onClose,
  existingJobs,
  onImportJobs,
}: ImportTrackerModalProps) {
  const [activeTab, setActiveTab] = useState<ImportTab>('spreadsheet');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Spreadsheet state
  const [uploadedFilename, setUploadedFilename] = useState<string | null>(null);
  const [workbookSheets, setWorkbookSheets] = useState<ParsedSheetData[]>([]);
  const [selectedSheetIndex, setSelectedSheetIndex] = useState(0);
  const [columnMapping, setColumnMapping] = useState<CoreColumnMapping>({ ...EMPTY_MAPPING });
  const [isDragging, setIsDragging] = useState(false);

  // Notes state
  const [rawNotes, setRawNotes] = useState('');
  const [parsingNotes, setParsingNotes] = useState(false);
  const [notesDrafts, setNotesDrafts] = useState<ImportedJobDraft[] | null>(null);

  // Preview selection & per-row status overrides
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [manualSelection, setManualSelection] = useState<Record<string, boolean>>({});
  const [statusOverrides, setStatusOverrides] = useState<Record<string, JobStatus>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const resetAll = () => {
    setActiveTab('spreadsheet');
    setErrorMessage(null);
    setUploadedFilename(null);
    setWorkbookSheets([]);
    setSelectedSheetIndex(0);
    setColumnMapping({ ...EMPTY_MAPPING });
    setIsDragging(false);
    setRawNotes('');
    setParsingNotes(false);
    setNotesDrafts(null);
    setSkipDuplicates(true);
    setManualSelection({});
    setStatusOverrides({});
  };

  const handleClose = () => {
    resetAll();
    onClose();
  };

  const currentSheet = workbookSheets[selectedSheetIndex] ?? null;

  // All columns NOT assigned to one of the 5 core fields are preserved dynamically as customFields
  const unmappedColumns = useMemo(
    () => (currentSheet ? getUnmappedColumns(currentSheet.headers, columnMapping) : []),
    [currentSheet, columnMapping]
  );

  const getSampleValueForColumn = (colIdx: number): string => {
    if (!currentSheet || colIdx < 0) return '';
    for (const row of currentSheet.rows.slice(0, 25)) {
      const val = cellToString(row[colIdx]);
      if (val) return val;
    }
    return '';
  };

  const spreadsheetDrafts: ImportedJobDraft[] = useMemo(() => {
    if (!currentSheet) return [];
    return mapSpreadsheetRowsToDrafts({
      headers: currentSheet.headers,
      rows: currentSheet.rows,
      columnMapping,
      sheetIndex: selectedSheetIndex,
      statusOverrides,
    });
  }, [currentSheet, columnMapping, selectedSheetIndex, statusOverrides]);

  const activeDrafts: ImportedJobDraft[] = useMemo(() => {
    if (activeTab === 'spreadsheet') {
      return spreadsheetDrafts;
    }
    if (!notesDrafts) return [];
    return notesDrafts.map((d) => ({
      ...d,
      status: statusOverrides[d.tempId] ?? d.status,
    }));
  }, [activeTab, spreadsheetDrafts, notesDrafts, statusOverrides]);

  const classifiedRows: ClassifiedImportRow[] = useMemo(
    () => classifyBulkImportDuplicates(activeDrafts, existingJobs),
    [activeDrafts, existingJobs]
  );

  const isRowSelected = (row: ClassifiedImportRow): boolean => {
    const manual = manualSelection[row.draft.tempId];
    if (typeof manual === 'boolean') return manual;
    if (row.duplicate && skipDuplicates) return false;
    return true;
  };

  const summary = useMemo(() => {
    let newCount = 0;
    let duplicateCount = 0;
    let selectedCount = 0;
    let selectedDuplicates = 0;
    let unknownStatusCount = 0;

    for (const row of classifiedRows) {
      const selected = isRowSelected(row);
      if (row.draft.originalStatusLabel) unknownStatusCount += 1;
      if (row.duplicate) {
        duplicateCount += 1;
        if (selected) selectedDuplicates += 1;
      } else {
        newCount += 1;
      }
      if (selected) selectedCount += 1;
    }

    return {
      total: classifiedRows.length,
      newCount,
      duplicateCount,
      selectedCount,
      skippedDuplicates: duplicateCount - selectedDuplicates,
      unknownStatusCount,
    };
  }, [classifiedRows, skipDuplicates, manualSelection]);

  const processSpreadsheetFile = async (file: File) => {
    setErrorMessage(null);
    if (file.size > MAX_SPREADSHEET_BYTES) {
      setErrorMessage('File is too large. Please upload a spreadsheet under 10 MB.');
      return;
    }

    const ext = file.name.toLowerCase().split('.').pop() || '';
    if (!['xlsx', 'xls', 'csv', 'ods'].includes(ext)) {
      setErrorMessage('Unsupported file type. Please upload an .xlsx, .xls, or .csv file.');
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, {
        type: 'array',
        cellDates: true,
        cellFormula: false,
        cellHTML: false,
        cellNF: false,
        cellStyles: false,
        sheetRows: MAX_IMPORT_ROWS + 15,
      });
      const parsedSheets = workbook.SheetNames.map((name) =>
        extractSheetTable(workbook.Sheets[name], name)
      ).filter((s) => s.headers.length > 0 && s.rows.length > 0);

      if (parsedSheets.length === 0) {
        setErrorMessage(
          'No job rows were found in that spreadsheet. Make sure it has a header row and data rows.'
        );
        return;
      }

      setUploadedFilename(file.name);
      setWorkbookSheets(parsedSheets);
      setSelectedSheetIndex(0);
      setColumnMapping(fuzzyAutoMapHeaders(parsedSheets[0].headers, parsedSheets[0].rows));
      setManualSelection({});
      setStatusOverrides({});
    } catch {
      setErrorMessage(
        'Could not parse that spreadsheet. Verify the file is a valid .xlsx or .csv file.'
      );
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processSpreadsheetFile(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processSpreadsheetFile(file);
  };

  const handleSheetChange = (nextIdx: number) => {
    const sheet = workbookSheets[nextIdx];
    if (!sheet) return;
    setSelectedSheetIndex(nextIdx);
    setColumnMapping(fuzzyAutoMapHeaders(sheet.headers, sheet.rows));
    setManualSelection({});
    setStatusOverrides({});
  };

  const handleParseNotes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rawNotes.trim().length < 5) {
      setErrorMessage('Paste your notes or job list first.');
      return;
    }

    setErrorMessage(null);
    setParsingNotes(true);
    setManualSelection({});
    setStatusOverrides({});

    try {
      const data = await postJsonApi<{
        jobs: Array<{
          company: string;
          role: string;
          jobUrl: string;
          status: string;
          dateApplied: string;
          location: string;
          salaryRange: string;
          notes: string;
        }>;
      }>(
        '/api/jobs/parse-notes',
        { rawNotes: rawNotes.trim() },
        'Could not extract job entries from your notes. Please try again.'
      );

      const drafts: ImportedJobDraft[] = (data.jobs || []).map((item, idx) => {
        const statusMeta = normalizeImportedStatusWithMeta(item.status);
        const notes = statusMeta.wasUnknown
          ? appendOriginalStatusToNotes(item.notes || '', statusMeta.originalLabel)
          : item.notes || '';
        return {
          tempId: `notes-${idx}-${Date.now()}`,
          company: item.company || 'Not listed',
          role: item.role || 'Not listed',
          jobUrl: getSafeHttpUrl(item.jobUrl) ?? '',
          status: statusMeta.status,
          dateApplied: parseFlexibleDateToIso(item.dateApplied),
          location: item.location || 'Not listed',
          salaryRange: item.salaryRange || 'Not listed',
          notes,
          originalStatusLabel: statusMeta.wasUnknown ? statusMeta.originalLabel : undefined,
        };
      });

      if (drafts.length === 0) {
        setErrorMessage(
          'No job applications were detected in those notes. Try adding company names, roles, or links.'
        );
        setNotesDrafts(null);
      } else {
        setNotesDrafts(drafts);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to parse notes. Please try again.'
      );
    } finally {
      setParsingNotes(false);
    }
  };

  const handleToggleSkipDuplicates = (nextSkip: boolean) => {
    setSkipDuplicates(nextSkip);
    setManualSelection((prev) => {
      const updated = { ...prev };
      for (const row of classifiedRows) {
        if (row.duplicate) {
          delete updated[row.draft.tempId];
        }
      }
      return updated;
    });
  };

  const handleConfirmImport = () => {
    const nowIso = new Date().toISOString();
    const selectedRows = classifiedRows.filter((row) => isRowSelected(row));
    if (selectedRows.length === 0) return;

    const newJobApplications: JobApplication[] = selectedRows.map(({ draft }) => {
      const isNoSalary =
        !draft.salaryRange || draft.salaryRange.trim().toLowerCase() === 'not listed';
      const dateApplied = draft.dateApplied || (draft.status !== 'Saved' ? nowIso : null);
      const dateAdded = draft.dateApplied || nowIso;

      return {
        id: generateId(),
        company: draft.company || 'Not listed',
        role: draft.role || 'Not listed',
        location: draft.location || 'Not listed',
        salaryRange: draft.salaryRange || 'Not listed',
        applicationDeadline: 'Not listed',
        requiredSkills: [],
        jobUrl: draft.jobUrl || 'Not listed',
        matchScore: 0,
        matchedSkills: [],
        missingSkills: [],
        tailoredBullets: [],
        redFlags: {
          noSalary: isNoSalary,
          staffingAgency: false,
          staffingReason: '',
          scamSignals: false,
          scamReasons: [],
        },
        profileWasEmpty: true,
        status: draft.status,
        rawDescription: '',
        dateAdded,
        dateApplied,
        lastStatusChange: dateApplied || nowIso,
        notes: draft.notes,
        customFields: sanitizeCustomFields(draft.customFields),
      };
    });

    onImportJobs(newJobApplications, summary.skippedDuplicates);
    handleClose();
  };

  if (!isOpen) return null;

  const hasPreview =
    (activeTab === 'spreadsheet' && currentSheet !== null) ||
    (activeTab === 'notes' && notesDrafts !== null);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-tracker-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div>
            <h2
              id="import-tracker-title"
              className="text-base font-semibold text-slate-900 dark:text-white"
            >
              Import Existing Tracker
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Map any custom Excel/CSV spreadsheet or paste raw notes — extra columns are preserved automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close import tracker modal"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Two-Tab Switcher */}
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => {
                setActiveTab('spreadsheet');
                setErrorMessage(null);
              }}
              className={`flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                activeTab === 'spreadsheet'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <FileSpreadsheet className="h-4 w-4" />
              <span>Upload Spreadsheet</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('notes');
                setErrorMessage(null);
              }}
              className={`flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                activeTab === 'notes'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <FileText className="h-4 w-4" />
              <span>Paste Notes</span>
            </button>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
            >
              <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* TAB 1: UPLOAD SPREADSHEET */}
          {activeTab === 'spreadsheet' && (
            <div className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                onChange={handleFileInputChange}
                className="hidden"
              />

              {!currentSheet ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors ${
                    isDragging
                      ? 'border-blue-500 bg-blue-50/60 dark:border-blue-400 dark:bg-blue-500/10'
                      : 'border-slate-300 bg-slate-50/70 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-slate-600 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white border border-slate-200 text-slate-700 shadow-xs dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200">
                    <Upload className="h-5 w-5" />
                  </span>
                  <h3 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-white">
                    Drop any .xlsx or .csv tracker here, or click to browse
                  </h3>
                  <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                    Parsed privately in your browser. Core columns are auto-matched via fuzzy header matching, and any extra columns (Referral, Salary, Recruiter, Notes) are preserved as custom fields.
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4 dark:border-slate-800 dark:bg-slate-950/60">
                  {/* File Header & Sheet Picker */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800 pb-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {uploadedFilename}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {currentSheet.headers.length} columns · {currentSheet.rows.length} rows
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {workbookSheets.length > 1 && (
                        <select
                          aria-label="Select spreadsheet tab"
                          value={selectedSheetIndex}
                          onChange={(e) => handleSheetChange(Number(e.target.value))}
                          className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {workbookSheets.map((s, i) => (
                            <option key={s.sheetName} value={i}>
                              Sheet: {s.sheetName}
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                      >
                        Choose Different File
                      </button>
                    </div>
                  </div>

                  {/* Step 1: Interactive Core Column Mapping UI */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                        <Columns3 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Column Mapping</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setColumnMapping(
                            fuzzyAutoMapHeaders(currentSheet.headers, currentSheet.rows)
                          );
                          setManualSelection({});
                        }}
                        className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        Reset to auto-matched
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                      {CORE_FIELD_DEFS.map((field) => {
                        const mappedIdx = columnMapping[field.key];
                        const sample = getSampleValueForColumn(mappedIdx);
                        return (
                          <div
                            key={field.key}
                            className="rounded-lg border border-slate-200/90 bg-white p-2.5 space-y-1.5 dark:border-slate-800 dark:bg-slate-900"
                          >
                            <label
                              htmlFor={`col-map-${field.key}`}
                              className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
                            >
                              {field.label}
                            </label>
                            <select
                              id={`col-map-${field.key}`}
                              value={mappedIdx}
                              onChange={(e) => {
                                const nextCol = Number(e.target.value);
                                setColumnMapping((prev) => ({ ...prev, [field.key]: nextCol }));
                                setManualSelection({});
                              }}
                              className="h-8 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            >
                              <option value={-1}>None</option>
                              {currentSheet.headers.map((header, idx) => (
                                <option key={`${header}-${idx}`} value={idx}>
                                  {header}
                                </option>
                              ))}
                            </select>
                            <div
                              className="truncate text-[11px] text-slate-500 dark:text-slate-400"
                              title={sample || field.hint}
                            >
                              {mappedIdx >= 0
                                ? sample
                                  ? `e.g. ${sample}`
                                  : 'Empty column'
                                : field.hint}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Unmapped Columns Preserved Dynamically */}
                  {unmappedColumns.length > 0 && (
                    <div className="flex items-start gap-2 rounded-lg border border-slate-200/90 bg-white px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900">
                      <Layers className="h-3.5 w-3.5 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          Preserving {unmappedColumns.length} extra{' '}
                          {unmappedColumns.length === 1 ? 'column' : 'columns'} as Custom Fields:
                        </span>{' '}
                        <span className="text-slate-600 dark:text-slate-400">
                          {unmappedColumns.map((c) => c.header).join(' · ')}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: PASTE NOTES */}
          {activeTab === 'notes' && (
            <form onSubmit={handleParseNotes} className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="import-notes-textarea"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    Paste Application Notes, Lists, or Table Text
                  </label>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {rawNotes.length.toLocaleString()} chars
                  </span>
                </div>
                <textarea
                  id="import-notes-textarea"
                  rows={6}
                  value={rawNotes}
                  onChange={(e) => setRawNotes(e.target.value)}
                  placeholder={`Example:\n- Stripe | Software Engineer Intern | Applied 10/12 | https://stripe.com/jobs/12345 | Waiting on OA\n- Datadog Backend Intern (NYC) - Interview scheduled 10/20, referred by Alex\n- Figma Product Engineer Intern - Saved https://boards.greenhouse.io/figma/jobs/999`}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Gemini extracts structured companies, roles, URLs, statuses, and dates — then checks every entry against your tracker for duplicates.
                </p>
                <button
                  type="submit"
                  disabled={parsingNotes || rawNotes.trim().length < 5}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {parsingNotes ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Extracting Jobs...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{notesDrafts ? 'Re-extract Notes' : 'Extract Jobs from Notes'}</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* UNIFIED PREVIEW & DUPLICATE GUARD */}
          {hasPreview && (
            <section className="space-y-3">
              {/* Summary & Skip Duplicates Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/90 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/70">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    {summary.total} {summary.total === 1 ? 'row' : 'rows'} parsed
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono tabular-nums font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {summary.newCount} new
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 font-mono tabular-nums font-medium ${
                      summary.duplicateCount > 0
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {summary.duplicateCount}{' '}
                    {summary.duplicateCount === 1 ? 'duplicate' : 'duplicates'}
                  </span>
                  {summary.unknownStatusCount > 0 && (
                    <>
                      <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-slate-600 dark:text-slate-400">
                        {summary.unknownStatusCount} custom{' '}
                        {summary.unknownStatusCount === 1 ? 'status' : 'statuses'} saved to notes
                      </span>
                    </>
                  )}
                </div>

                {summary.duplicateCount > 0 && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 select-none">
                    <input
                      type="checkbox"
                      checked={skipDuplicates}
                      onChange={(e) => handleToggleSkipDuplicates(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800"
                    />
                    <span>Skip duplicate rows</span>
                  </label>
                )}
              </div>

              {classifiedRows.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  No importable rows matched your current column mapping. Map at least Company, Role / Title, or Job URL above.
                </div>
              ) : (
                <div className="max-h-80 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                      <tr>
                        <th className="w-10 px-3 py-2.5 text-center font-medium">Add</th>
                        <th className="px-3 py-2.5 font-medium">Guard</th>
                        <th className="px-3 py-2.5 font-medium">Company &amp; Role</th>
                        <th className="px-3 py-2.5 font-medium">Status</th>
                        <th className="px-3 py-2.5 font-medium">Date</th>
                        <th className="px-3 py-2.5 font-medium">Custom Fields / Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800/80 dark:bg-slate-900">
                      {classifiedRows.map((row) => {
                        const checked = isRowSelected(row);
                        const isDup = Boolean(row.duplicate);
                        const safeUrl = getSafeHttpUrl(row.draft.jobUrl);
                        const customEntries = row.draft.customFields
                          ? Object.entries(row.draft.customFields)
                          : [];

                        return (
                          <tr
                            key={row.draft.tempId}
                            className={`transition-colors ${
                              isDup && !checked
                                ? 'bg-amber-50/40 text-slate-500 dark:bg-amber-500/5 dark:text-slate-400'
                                : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="px-3 py-2.5 text-center">
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                aria-label={`Select ${row.draft.company} ${row.draft.role}`}
                                onClick={() =>
                                  setManualSelection((prev) => ({
                                    ...prev,
                                    [row.draft.tempId]: !checked,
                                  }))
                                }
                                className={`inline-flex h-4 w-4 items-center justify-center rounded border transition-colors ${
                                  checked
                                    ? 'border-blue-600 bg-blue-600 text-white'
                                    : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800'
                                }`}
                              >
                                {checked && <Check className="h-3 w-3 stroke-[3]" />}
                              </button>
                            </td>

                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {!row.duplicate ? (
                                <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                                  New
                                </span>
                              ) : (
                                <div className="space-y-0.5">
                                  <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300">
                                    Duplicate
                                  </span>
                                  <div className="text-[11px] text-amber-800/90 dark:text-amber-300/80">
                                    {row.duplicate.source === 'tracker'
                                      ? `${row.duplicate.reason === 'url' ? 'Same URL' : 'Same company & role'} · ${row.duplicate.existingJob.status}`
                                      : `Duplicate of row #${row.duplicate.firstRowIndex + 1}`}
                                  </div>
                                </div>
                              )}
                            </td>

                            <td className="px-3 py-2.5 max-w-[240px]">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-semibold text-slate-900 dark:text-slate-100">
                                  {row.draft.company}
                                </span>
                                {safeUrl && (
                                  <a
                                    href={safeUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={safeUrl}
                                    className="text-blue-600 hover:text-blue-700 dark:text-blue-400 shrink-0"
                                  >
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                              </div>
                              <div className="truncate text-slate-600 dark:text-slate-400">
                                {row.draft.role}
                              </div>
                            </td>

                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <div className="space-y-0.5">
                                <select
                                  aria-label={`Status for ${row.draft.company}`}
                                  value={row.draft.status}
                                  onChange={(e) =>
                                    setStatusOverrides((prev) => ({
                                      ...prev,
                                      [row.draft.tempId]: e.target.value as JobStatus,
                                    }))
                                  }
                                  className={`h-7 rounded border px-2 text-[11px] font-semibold focus:outline-none ${getStatusBadgeClasses(
                                    row.draft.status
                                  )}`}
                                >
                                  {JOB_STATUSES.map((status) => (
                                    <option
                                      key={status}
                                      value={status}
                                      className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                                    >
                                      {status}
                                    </option>
                                  ))}
                                </select>
                                {row.draft.originalStatusLabel && (
                                  <div
                                    className="max-w-[130px] truncate text-[10px] text-slate-500 dark:text-slate-400"
                                    title={`Original status "${row.draft.originalStatusLabel}" preserved in notes`}
                                  >
                                    was &ldquo;{row.draft.originalStatusLabel}&rdquo;
                                  </div>
                                )}
                              </div>
                            </td>

                            <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {row.draft.dateApplied ? formatShortDate(row.draft.dateApplied) : '—'}
                            </td>

                            <td className="px-3 py-2.5 max-w-[220px]">
                              {customEntries.length > 0 ? (
                                <div
                                  className="truncate text-slate-600 dark:text-slate-400"
                                  title={customEntries.map(([k, v]) => `${k}: ${v}`).join(' | ')}
                                >
                                  {customEntries
                                    .slice(0, 2)
                                    .map(([k, v]) => `${k}: ${v}`)
                                    .join(' · ')}
                                  {customEntries.length > 2
                                    ? ` (+${customEntries.length - 2} more)`
                                    : ''}
                                </div>
                              ) : row.draft.notes ? (
                                <div
                                  className="truncate text-slate-600 dark:text-slate-400"
                                  title={row.draft.notes}
                                >
                                  {row.draft.notes}
                                </div>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-6 py-4 rounded-b-xl">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {hasPreview ? (
              <span>
                Ready to import{' '}
                <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                  {summary.selectedCount}
                </strong>{' '}
                {summary.selectedCount === 1 ? 'job' : 'jobs'}
                {summary.skippedDuplicates > 0
                  ? ` (${summary.skippedDuplicates} ${
                      summary.skippedDuplicates === 1 ? 'duplicate' : 'duplicates'
                    } skipped)`
                  : ''}
                .
              </span>
            ) : (
              <span>Duplicates are checked by normalized URL and company + title.</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmImport}
              disabled={!hasPreview || summary.selectedCount === 0}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                Import {summary.selectedCount}{' '}
                {summary.selectedCount === 1 ? 'Job' : 'Jobs'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
