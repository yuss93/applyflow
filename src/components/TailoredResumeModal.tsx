import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Columns2,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  JobApplication,
  TailoredAdditionalSection,
  TailoredResumeResult,
} from '../types';
import { buildTailoredResumeFilename, downloadTailoredResumePdf } from '../utils/resumePdf';
import {
  calculateDynamicMatchProjection,
  normalizeSkillKey,
} from '../utils/skillsAndMatch';
import {
  extractDiffHighlightTerms,
  splitTextWithHighlights,
} from '../utils/dashboardAnalytics';
import { CopyButton } from './CopyButton';

export interface MatchScoreUpdatePayload {
  matchScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  requiredSkills: string[];
}

interface TailoredResumeModalProps {
  isOpen: boolean;
  onClose: () => void;
  job: JobApplication;
  profileSkills: string[];
  originalResumeText?: string;
  syncedSessionSkills: string[];
  loading: boolean;
  error: string | null;
  result: TailoredResumeResult | null;
  selectedMissingSkills: string[];
  hasRetailored: boolean;
  onChangeSelectedMissingSkills: (skills: string[]) => void;
  onRegenerate: (skillsToInclude: string[]) => void;
  onUpdateJobMatchScore: (update: MatchScoreUpdatePayload) => void;
}


function resolveEducationGpaAndDetails(
  rawGpa?: string,
  rawDetails?: string
): { gpa: string; remainingDetails: string } {
  const gpaRegex = /\b(C?GPA)\s*[:\-]?\s*(\d(?:\.\d{1,2})?(?:\s*\/\s*\d(?:\.\d{1,2})?)?)/i;
  let gpa = (rawGpa || '').trim();
  let remainingDetails = (rawDetails || '').trim();

  if (gpa) {
    const m = gpa.match(gpaRegex);
    if (m) {
      gpa = `${m[1].toUpperCase()}: ${m[2].replace(/\s+/g, '')}`;
    } else if (/^\d(?:\.\d{1,2})?(?:\/\d(?:\.\d{1,2})?)?$/.test(gpa)) {
      gpa = `GPA: ${gpa}`;
    }
  }

  const detailMatch = remainingDetails.match(gpaRegex);
  if (detailMatch) {
    if (!gpa) {
      gpa = `${detailMatch[1].toUpperCase()}: ${detailMatch[2].replace(/\s+/g, '')}`;
    }
    remainingDetails = remainingDetails
      .replace(gpaRegex, '')
      .replace(/^\s*[|,;•·\-–—]+\s*|\s*[|,;•·\-–—]+\s*$/g, '')
      .replace(/\s*[|•·]\s*[|•·]\s*/g, ' | ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  return { gpa, remainingDetails };
}

export function TailoredResumeModal({
  isOpen,
  onClose,
  job,
  profileSkills,
  originalResumeText = '',
  syncedSessionSkills,
  loading,
  error,
  result,
  selectedMissingSkills,
  hasRetailored,
  onChangeSelectedMissingSkills,
  onRegenerate,
  onUpdateJobMatchScore,
}: TailoredResumeModalProps) {
  const [customSkillInput, setCustomSkillInput] = useState('');
  const [customSkillPool, setCustomSkillPool] = useState<string[]>([]);
  const [pdfSavedName, setPdfSavedName] = useState<string | null>(null);
  const [scoreUpdatedTo, setScoreUpdatedTo] = useState<number | null>(null);
  const [showDiff, setShowDiff] = useState(false);

  useEffect(() => {
    setCustomSkillInput('');
    setCustomSkillPool([]);
    setPdfSavedName(null);
    setScoreUpdatedTo(null);
    setShowDiff(false);
  }, [job.id]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const profileSkillLowerSet = useMemo(
    () => new Set(profileSkills.map((s) => s.trim().toLowerCase()).filter(Boolean)),
    [profileSkills]
  );

  const profileSkillKeySet = useMemo(
    () => new Set(profileSkills.map(normalizeSkillKey).filter(Boolean)),
    [profileSkills]
  );

  const isInProfileSkills = (skill: string): boolean => {
    const trimmed = skill.trim();
    if (!trimmed) return false;
    return (
      profileSkillLowerSet.has(trimmed.toLowerCase()) ||
      profileSkillKeySet.has(normalizeSkillKey(trimmed))
    );
  };

  // Job missing skills that already exist in Applicant Profile (auto-integrated without prompting)
  const alreadyOwnedMissingSkills = useMemo(
    () => job.missingSkills.filter((skill) => isInProfileSkills(skill)),
    [job.missingSkills, profileSkillLowerSet, profileSkillKeySet]
  );

  // Only prompt for truly missing skills that are NOT already in profile.skills (case-insensitive)
  const allCandidateMissingSkills = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const sources = [
      ...job.missingSkills,
      ...(result?.changesMade.unfilledGaps ?? []),
      ...selectedMissingSkills,
      ...customSkillPool,
    ];
    for (const raw of sources) {
      const cleaned = raw.trim();
      if (!cleaned) continue;
      if (isInProfileSkills(cleaned)) continue;
      const key = normalizeSkillKey(cleaned);
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push(cleaned);
      }
    }
    return list;
  }, [
    job.missingSkills,
    result?.changesMade.unfilledGaps,
    selectedMissingSkills,
    customSkillPool,
    profileSkillLowerSet,
    profileSkillKeySet,
  ]);

  const activeSelectedSkills = useMemo(
    () => selectedMissingSkills.filter((s) => !isInProfileSkills(s)),
    [selectedMissingSkills, profileSkillLowerSet, profileSkillKeySet]
  );

  const selectedKeySet = useMemo(
    () => new Set(activeSelectedSkills.map(normalizeSkillKey)),
    [activeSelectedSkills]
  );

  // Live dynamic projected match score calculation (includes both toggled skills & profile skills already covering older job gaps)
  const scoreProjection = useMemo(
    () =>
      calculateDynamicMatchProjection({
        job,
        alreadyOwnedMissingSkills,
        syncedSessionSkills,
        activeSelectedSkills,
      }),
    [job, alreadyOwnedMissingSkills, syncedSessionSkills, activeSelectedSkills]
  );

  const diffHighlightTerms = useMemo(() => {
    if (!result) return [];
    return extractDiffHighlightTerms(originalResumeText, result);
  }, [originalResumeText, result]);

  const renderMaybeHighlighted = (text: string) => {
    if (!showDiff || diffHighlightTerms.length === 0) return text;
    const segments = splitTextWithHighlights(text, diffHighlightTerms);
    return segments.map((seg, idx) =>
      seg.highlighted ? (
        <mark
          key={idx}
          className="rounded bg-emerald-100 px-1 py-0.5 font-medium text-emerald-950"
        >
          {seg.text}
        </mark>
      ) : (
        <span key={idx}>{seg.text}</span>
      )
    );
  };

  if (!isOpen) return null;

  const expectedPdfFilename = buildTailoredResumeFilename(job);

  const toggleSkill = (skill: string) => {
    setScoreUpdatedTo(null);
    const key = normalizeSkillKey(skill);
    if (selectedKeySet.has(key)) {
      onChangeSelectedMissingSkills(
        activeSelectedSkills.filter((s) => normalizeSkillKey(s) !== key)
      );
    } else {
      onChangeSelectedMissingSkills([...activeSelectedSkills, skill]);
    }
  };

  const handleAddCustomSkill = () => {
    const parts = customSkillInput
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !isInProfileSkills(s));
    if (parts.length === 0) {
      setCustomSkillInput('');
      return;
    }

    setScoreUpdatedTo(null);

    const existingPoolKeys = new Set(allCandidateMissingSkills.map(normalizeSkillKey));
    const newPoolItems = parts.filter((p) => !existingPoolKeys.has(normalizeSkillKey(p)));
    if (newPoolItems.length > 0) {
      setCustomSkillPool((prev) => [...prev, ...newPoolItems]);
    }

    const nextSelected = [...activeSelectedSkills];
    const nextSelectedKeys = new Set(nextSelected.map(normalizeSkillKey));
    for (const part of parts) {
      const partKey = normalizeSkillKey(part);
      if (partKey && !nextSelectedKeys.has(partKey)) {
        nextSelected.push(part);
        nextSelectedKeys.add(partKey);
      }
    }
    onChangeSelectedMissingSkills(nextSelected);
    setCustomSkillInput('');
  };

  const handleDownloadPdf = () => {
    if (!result) return;
    const filename = downloadTailoredResumePdf(result, job);
    setPdfSavedName(filename);
    window.setTimeout(() => setPdfSavedName(null), 3200);
  };

  const handleApplyScoreUpdate = () => {
    if (scoreProjection.delta <= 0) return;
    const appliedScore = scoreProjection.projectedScore;
    onUpdateJobMatchScore({
      matchScore: appliedScore,
      matchedSkills: scoreProjection.nextMatchedSkills,
      missingSkills: scoreProjection.remainingMissingNames,
      requiredSkills: scoreProjection.nextRequiredSkills,
    });
    onChangeSelectedMissingSkills([]);
    setCustomSkillPool([]);
    setScoreUpdatedTo(appliedScore);
  };

  // Resolve additional sections and ordered section keys for the preview sheet
  const additionalSectionMap = new Map<string, TailoredAdditionalSection>();
  for (const sec of result?.additionalSections ?? []) {
    if (sec.id && sec.title && sec.entries.length > 0) {
      additionalSectionMap.set(sec.id, sec);
    }
  }

  const defaultSections = [
    'summary',
    'education',
    'skills',
    'experience',
    'projects',
    ...(result?.additionalSections ?? []).map((s) => s.id),
  ];

  const previewSectionOrder: string[] = [];
  for (const key of [
    ...(result?.sectionOrder && result.sectionOrder.length > 0
      ? result.sectionOrder
      : defaultSections),
    ...defaultSections,
  ]) {
    if (!previewSectionOrder.includes(key)) previewSectionOrder.push(key);
  }

  const headerContactLine =
    result?.contactItems && result.contactItems.length > 0
      ? result.contactItems.join(' | ')
      : (result?.contactLine || '').replace(/\s*[•·]\s*/g, ' | ');

  const skillCategories = (result?.skillCategories ?? []).filter(
    (c) => c.category && c.items.length > 0
  );

  const canUpdateTrackerScore =
    !loading &&
    scoreProjection.delta > 0 &&
    (hasRetailored || alreadyOwnedMissingSkills.length > 0);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 dark:bg-slate-950/80 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tailored-resume-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`flex max-h-[92vh] w-full flex-col rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shadow-2xl transition-all duration-150 ${
          showDiff ? 'max-w-6xl' : 'max-w-4xl'
        }`}
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-4 rounded-t-lg">
          <div className="min-w-0">
            <h2
              id="tailored-resume-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Tailored Resume
            </h2>
            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
              {job.role} · {job.company}
              <span className="hidden sm:inline font-mono text-slate-400 dark:text-slate-500">
                {' '}
                · {expectedPdfFilename}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {result && !loading && (
              <>
                <button
                  type="button"
                  aria-pressed={showDiff}
                  onClick={() => setShowDiff((prev) => !prev)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                    showDiff
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <Columns2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Show Diff</span>
                </button>
                <CopyButton value={result.plainTextResume} label="Copy Text" />
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 dark:bg-blue-600 px-3.5 text-xs font-medium text-white hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap"
                >
                  {pdfSavedName ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-200" />
                      <span>Downloaded PDF</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5" />
                      <span>Download PDF</span>
                    </>
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close tailored resume modal"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Live Dynamic Match Score Bar (Top of Modal) */}
        <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Live Match Projection
              </span>
              <div className="flex items-center gap-1.5 font-mono text-sm font-semibold tabular-nums">
                <span className="text-slate-700 dark:text-slate-200">
                  {scoreProjection.baseScore}%
                </span>
                {scoreProjection.delta > 0 && (
                  <>
                    <ArrowRight
                      className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500"
                      aria-hidden="true"
                    />
                    <span className="text-emerald-700 dark:text-emerald-400">
                      {scoreProjection.projectedScore}%
                    </span>
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      (+{scoreProjection.delta}%)
                    </span>
                  </>
                )}
              </div>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {scoreProjection.totalRequiredCount > 0
                  ? `${scoreProjection.projectedMatchedCount} of ${scoreProjection.totalRequiredCount} skills matched`
                  : 'Select skills below to project match gain'}
                {activeSelectedSkills.length > 0
                  ? ` · ${activeSelectedSkills.length} selected`
                  : ''}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {scoreUpdatedTo !== null && scoreProjection.delta === 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Tracker updated to {scoreUpdatedTo}%</span>
                </span>
              )}

              {canUpdateTrackerScore && (
                <button
                  type="button"
                  onClick={handleApplyScoreUpdate}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 dark:hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  <span>
                    Update Job Match Score ({scoreProjection.projectedScore}%)
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Dual-Layer Animated Progress Bar (Base + Live Projected Gain) */}
          <div
            className="relative mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
            role="progressbar"
            aria-label="Projected resume match score"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={scoreProjection.projectedScore}
          >
            {/* Projected total layer (smooth GPU-composited scaleX) */}
            <div
              className="absolute inset-0 origin-left rounded-full bg-emerald-500 dark:bg-emerald-400 transition-transform duration-300 ease-out"
              style={{
                transform: `scaleX(${Math.min(100, Math.max(0, scoreProjection.projectedScore)) / 100})`,
              }}
            />
            {/* Base score layer */}
            <div
              className={`absolute inset-0 origin-left rounded-full transition-transform duration-300 ease-out ${
                scoreProjection.baseScore >= 75
                  ? 'bg-emerald-700 dark:bg-emerald-600'
                  : scoreProjection.baseScore >= 50
                    ? 'bg-blue-600 dark:bg-blue-500'
                    : 'bg-amber-500'
              }`}
              style={{
                transform: `scaleX(${Math.min(100, Math.max(0, scoreProjection.baseScore)) / 100})`,
              }}
            />
          </div>
        </div>

        {/* Scrollable Modal Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {pdfSavedName && (
            <div className="flex items-center gap-2 rounded-md border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/35 px-4 py-2.5 text-xs text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                Saved <strong className="font-mono">{pdfSavedName}</strong> to your downloads.
              </span>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-16 text-center">
              <Loader2 className="h-7 w-7 animate-spin text-blue-600 dark:text-blue-400" />
              <h3 className="mt-4 text-sm font-semibold text-slate-900 dark:text-slate-100">
                Tailoring your resume for {job.company}
              </h3>
              <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {activeSelectedSkills.length > 0
                  ? `Weaving ${activeSelectedSkills.length} selected ${
                      activeSelectedSkills.length === 1 ? 'skill' : 'skills'
                    } into your categorized skills, experience, and projects while saving them to your Applicant Profile.`
                  : 'Preserving your full resume structure, categorized technical skills, and high-impact sections while tailoring wording to the job posting.'}
              </p>
            </div>
          ) : error ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 dark:border-rose-500/30 bg-white dark:bg-slate-900 p-6 space-y-4"
            >
              <div className="flex items-start gap-3">
                <ShieldAlert className="h-5 w-5 text-red-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Could not generate tailored resume
                  </h3>
                  <p className="text-sm text-red-700 dark:text-rose-300">{error}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onRegenerate(activeSelectedSkills)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 dark:bg-blue-600 px-3.5 text-xs font-medium text-white hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Try Again</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          ) : result ? (
            <>
              {/* Integrate Missing Skills Control Panel */}
              <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Integrate Missing Skills
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Toggle missing skills (or add a custom skill) to watch your match score project upward in real time, then re-tailor your resume.
                    </p>
                  </div>
                  {allCandidateMissingSkills.length > 0 && (
                    <div className="flex items-center gap-3 text-xs shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setScoreUpdatedTo(null);
                          onChangeSelectedMissingSkills([...allCandidateMissingSkills]);
                        }}
                        className="font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                      >
                        Select all
                      </button>
                      {activeSelectedSkills.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setScoreUpdatedTo(null);
                            onChangeSelectedMissingSkills([]);
                          }}
                          className="font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:underline whitespace-nowrap"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {alreadyOwnedMissingSkills.length > 0 && (
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    Already saved in your Applicant Profile (auto-integrated):{' '}
                    <span className="font-medium">{alreadyOwnedMissingSkills.join(' · ')}</span>
                  </p>
                )}

                {/* Selectable Missing Skill Checkboxes (filtered against profile.skills) */}
                {allCandidateMissingSkills.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {allCandidateMissingSkills.map((skill) => {
                      const checked = selectedKeySet.has(normalizeSkillKey(skill));
                      return (
                        <button
                          key={skill}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleSkill(skill)}
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                            checked
                              ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-500/20 dark:text-blue-200'
                              : 'border-slate-200 bg-slate-50/80 text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span
                            className={`flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border ${
                              checked
                                ? 'border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-500'
                                : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900'
                            }`}
                          >
                            {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                          </span>
                          <span>{skill}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    All detected job skills are already in your Applicant Profile. You can still type a custom skill below to emphasize and save it.
                  </p>
                )}

                {/* Optional Custom Skill Input + Re-tailor Action */}
                <div className="flex flex-col gap-3 border-t border-slate-100 dark:border-slate-800 pt-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-1 items-center gap-2 max-w-md">
                    <input
                      type="text"
                      value={customSkillInput}
                      onChange={(e) => setCustomSkillInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomSkill();
                        }
                      }}
                      placeholder="Type another skill to add (e.g., GraphQL, Docker)"
                      className="h-9 w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 dark:focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomSkill}
                      disabled={!customSkillInput.trim()}
                      className="inline-flex h-9 items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onRegenerate(activeSelectedSkills)}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-4 text-xs font-medium text-white hover:bg-blue-700 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>
                      {activeSelectedSkills.length > 0
                        ? `Re-tailor with Selected Skills (${activeSelectedSkills.length})`
                        : 'Re-tailor Resume'}
                    </span>
                  </button>
                </div>

                {activeSelectedSkills.length > 0 && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Selected skills are automatically saved to your Applicant Profile when you re-tailor.
                  </p>
                )}
              </section>

              {/* Changes Made Summary */}
              <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Changes Made
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Summary of mirrored keywords, edits applied, and remaining gaps not in your profile.
                  </p>
                </div>

                <div className="grid gap-5 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>
                        Keywords Integrated ({result.changesMade.keywordsAdded.length})
                      </span>
                    </div>
                    {result.changesMade.keywordsAdded.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No additional keywords mirrored beyond existing wording.
                      </p>
                    ) : (
                      <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                        {result.changesMade.keywordsAdded.join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 dark:text-amber-300">
                      <AlertCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>
                        Remaining Gaps ({result.changesMade.unfilledGaps.length})
                      </span>
                    </div>
                    {result.changesMade.unfilledGaps.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        All key requirements addressed.
                      </p>
                    ) : (
                      <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                        {result.changesMade.unfilledGaps.join(' · ')}
                      </p>
                    )}
                  </div>
                </div>

                {result.changesMade.adjustments.length > 0 && (
                  <div className="border-t border-slate-100 dark:border-slate-800 pt-3.5 space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Key Edits
                    </div>
                    <ul className="list-disc pl-4 space-y-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {result.changesMade.adjustments.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* Side-by-Side Diff Banner when Show Diff is enabled */}
              {showDiff && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/80 px-4 py-2.5 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
                  <div className="flex items-center gap-2">
                    <Columns2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>
                      Side-by-side comparison active — newly tailored &amp; added keywords are highlighted in{' '}
                      <mark className="rounded bg-emerald-100 px-1 py-0.5 font-medium text-emerald-950">
                        green
                      </mark>{' '}
                      so you can verify accuracy before downloading.
                    </span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-emerald-800 dark:text-emerald-300">
                    {diffHighlightTerms.length}{' '}
                    {diffHighlightTerms.length === 1 ? 'keyword' : 'keywords'} tracked
                  </span>
                </div>
              )}

              {/* Preview Container: Single-page sheet OR Side-by-Side Original vs Tailored Diff */}
              <div className={showDiff ? 'grid gap-4 lg:grid-cols-2 items-start' : ''}>
                {showDiff && (
                  <section
                    aria-label="Original Resume"
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-sm overflow-hidden"
                  >
                    <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-800/70 px-5 py-2.5 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Original Resume
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Baseline from Applicant Profile
                      </span>
                    </div>
                    <div className="px-5 py-5 max-h-[75vh] overflow-y-auto">
                      {originalResumeText.trim() ? (
                        <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                          {originalResumeText.trim()}
                        </pre>
                      ) : (
                        <p className="text-xs italic text-slate-500 dark:text-slate-400">
                          No raw resume text saved in your Applicant Profile yet. Upload or paste your resume in the Applicant Profile tab to compare side-by-side.
                        </p>
                      )}
                    </div>
                  </section>
                )}

                {/* 1-Page Tailored Resume Preview Sheet (kept crisp white paper to match PDF export) */}
                <article
                  aria-label="Tailored Resume Preview"
                  className={`rounded-lg border border-slate-200 dark:border-slate-700 bg-white shadow-sm text-slate-900 space-y-5 ${
                    showDiff ? 'px-5 py-5 sm:px-6 sm:py-6' : 'px-7 py-7 sm:px-10 sm:py-8'
                  }`}
                >
                  {showDiff && (
                    <div className="-mx-5 -mt-5 sm:-mx-6 sm:-mt-6 mb-4 border-b border-emerald-200 bg-emerald-50/70 px-5 py-2.5 flex items-center justify-between gap-2 rounded-t-lg">
                      <span className="text-xs font-semibold text-emerald-900">
                        Tailored Resume
                      </span>
                      <span className="text-[11px] text-emerald-700">
                        Added keywords highlighted in green
                      </span>
                    </div>
                  )}

                  <header className="border-b-2 border-slate-900 pb-3 text-center">
                    <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                      {result.fullName}
                    </h1>
                    {headerContactLine && (
                      <p className="mt-1 text-xs text-slate-600 break-words">
                        {headerContactLine}
                      </p>
                    )}
                  </header>

                  {previewSectionOrder.map((section) => {
                    if (section === 'summary' && result.summary) {
                      return (
                        <section key="summary" className="space-y-1.5">
                          <h2 className="text-xs font-bold tracking-wider text-slate-900 uppercase border-b border-slate-300 pb-1">
                            Summary
                          </h2>
                          <p className="text-sm leading-relaxed text-slate-800">
                            {renderMaybeHighlighted(result.summary)}
                          </p>
                        </section>
                      );
                    }

                    if (
                      section === 'skills' &&
                      (skillCategories.length > 0 || result.skills.length > 0)
                    ) {
                      return (
                        <section key="skills" className="space-y-1.5">
                          <h2 className="text-xs font-bold tracking-wider text-slate-900 uppercase border-b border-slate-300 pb-1">
                            {result.skillsSectionTitle || 'Technical Skills'}
                          </h2>
                          {skillCategories.length > 0 ? (
                            <div className="space-y-1 text-sm leading-snug text-slate-800">
                              {skillCategories.map((cat, idx) => (
                                <p key={`${cat.category}-${idx}`}>
                                  <span className="font-semibold text-slate-900">
                                    {cat.category}:
                                  </span>{' '}
                                  <span>{renderMaybeHighlighted(cat.items.join(', '))}</span>
                                </p>
                              ))}
                            </div>
                          ) : (
                            <p className="text-sm leading-relaxed text-slate-800">
                              {renderMaybeHighlighted(result.skills.join(', '))}
                            </p>
                          )}
                        </section>
                      );
                    }

                    if (section === 'experience' && result.experience.length > 0) {
                      return (
                        <section key="experience" className="space-y-3.5">
                          <h2 className="text-xs font-bold tracking-wider text-slate-900 uppercase border-b border-slate-300 pb-1">
                            Experience
                          </h2>
                          <div className="space-y-3.5">
                            {result.experience.map((exp, idx) => {
                              const companyWithLoc = [exp.company, exp.location]
                                .filter(Boolean)
                                .join(', ');
                              return (
                                <div key={`${exp.company}-${idx}`} className="space-y-1">
                                  <div className="flex items-baseline justify-between gap-4">
                                    <div className="text-sm font-semibold text-slate-900 min-w-0">
                                      {exp.role}
                                      {companyWithLoc ? (
                                        <span className="font-normal text-slate-700">
                                          {' '}
                                          — {companyWithLoc}
                                        </span>
                                      ) : null}
                                    </div>
                                    {exp.duration && (
                                      <span className="font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap shrink-0">
                                        {exp.duration}
                                      </span>
                                    )}
                                  </div>
                                  {exp.bullets.length > 0 && (
                                    <ul className="list-disc pl-5 space-y-1 text-sm leading-snug text-slate-800">
                                      {exp.bullets.map((bullet, bIdx) => (
                                        <li key={bIdx}>{renderMaybeHighlighted(bullet)}</li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      );
                    }

                    if (section === 'projects' && result.projects.length > 0) {
                      return (
                        <section key="projects" className="space-y-3.5">
                          <h2 className="text-xs font-bold tracking-wider text-slate-900 uppercase border-b border-slate-300 pb-1">
                            Projects
                          </h2>
                          <div className="space-y-3">
                            {result.projects.map((proj, idx) => (
                              <div key={`${proj.name}-${idx}`} className="space-y-1">
                                <div className="flex items-baseline justify-between gap-4">
                                  <div className="min-w-0">
                                    <span className="text-sm font-semibold text-slate-900">
                                      {proj.name}
                                    </span>
                                    {proj.technologies.length > 0 && (
                                      <span className="text-xs italic text-slate-600">
                                        {' '}
                                        | {renderMaybeHighlighted(proj.technologies.join(', '))}
                                      </span>
                                    )}
                                  </div>
                                  {proj.date && (
                                    <span className="font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap shrink-0">
                                      {proj.date}
                                    </span>
                                  )}
                                </div>
                                {proj.bullets.length > 0 && (
                                  <ul className="list-disc pl-5 space-y-1 text-sm leading-snug text-slate-800">
                                    {proj.bullets.map((bullet, bIdx) => (
                                      <li key={bIdx}>{renderMaybeHighlighted(bullet)}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            ))}
                          </div>
                        </section>
                      );
                    }

                    if (section === 'education' && result.education.length > 0) {
                      return (
                        <section key="education" className="space-y-2.5">
                          <h2 className="text-xs font-bold tracking-wider text-slate-900 uppercase border-b border-slate-300 pb-1">
                            Education
                          </h2>
                          <div className="space-y-2">
                            {result.education.map((edu, idx) => {
                              const degreeLabel = [edu.degree, edu.field]
                                .filter(Boolean)
                                .join(' in ');
                              const { gpa, remainingDetails } = resolveEducationGpaAndDetails(
                                edu.gpa,
                                edu.details
                              );
                              const rightMeta = [gpa, edu.graduationDate]
                                .filter(Boolean)
                                .join(' | ');
                              return (
                                <div key={`${edu.school}-${idx}`}>
                                  <div className="flex items-baseline justify-between gap-4">
                                    <div className="text-sm font-semibold text-slate-900 min-w-0">
                                      {edu.school}
                                      {degreeLabel ? (
                                        <span className="font-normal text-slate-700">
                                          {' '}
                                          — {degreeLabel}
                                        </span>
                                      ) : null}
                                    </div>
                                    {rightMeta && (
                                      <span className="font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap shrink-0">
                                        {rightMeta}
                                      </span>
                                    )}
                                  </div>
                                  {remainingDetails && (
                                    <p className="mt-0.5 text-xs text-slate-600">
                                      {renderMaybeHighlighted(remainingDetails)}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      );
                    }

                    const extraSection = additionalSectionMap.get(section);
                    if (extraSection && extraSection.entries.length > 0) {
                      const isCompact =
                        extraSection.style === 'compact' ||
                        /honor|award|certif/i.test(extraSection.title);

                      return (
                        <section key={extraSection.id} className="space-y-2">
                          <h2 className="text-xs font-bold tracking-wider text-slate-900 uppercase border-b border-slate-300 pb-1">
                            {extraSection.title}
                          </h2>
                          {isCompact ? (
                            <div className="space-y-1 text-sm leading-snug text-slate-800">
                              {extraSection.entries.slice(0, 2).map((entry, idx) => {
                                const label = entry.title.replace(/:\s*$/, '').trim();
                                const itemsText = entry.subtitle.trim();
                                return (
                                  <p key={`${label}-${idx}`}>
                                    {label && itemsText ? (
                                      <>
                                        <span className="font-semibold text-slate-900">
                                          {label}:
                                        </span>{' '}
                                        <span>{renderMaybeHighlighted(itemsText)}</span>
                                      </>
                                    ) : (
                                      <span>{renderMaybeHighlighted(label || itemsText)}</span>
                                    )}
                                  </p>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {extraSection.entries.map((entry, idx) => (
                                <div key={`${entry.title}-${idx}`} className="space-y-1">
                                  <div className="flex items-baseline justify-between gap-4">
                                    <div className="text-sm font-semibold text-slate-900 min-w-0">
                                      {entry.title}
                                      {entry.subtitle ? (
                                        <span className="font-normal text-slate-700">
                                          {' '}
                                          — {entry.subtitle}
                                        </span>
                                      ) : null}
                                    </div>
                                    {entry.date && (
                                      <span className="font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap shrink-0">
                                        {entry.date}
                                      </span>
                                    )}
                                  </div>
                                  {entry.bullets.length > 0 && (
                                    <ul className="list-disc pl-5 space-y-1 text-sm leading-snug text-slate-800">
                                      {entry.bullets.map((bullet, bIdx) => (
                                        <li key={bIdx}>{renderMaybeHighlighted(bullet)}</li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      );
                    }

                    return null;
                  })}
                </article>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
