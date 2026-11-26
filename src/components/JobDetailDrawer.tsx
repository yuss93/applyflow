import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  ApplicantProfile,
  JOB_STATUSES,
  JobApplication,
  JobStatus,
  RedFlagSettings,
  TailoredResumeResult,
} from '../types';
import {
  evaluateJobRedFlags,
  formatDaysLabel,
  formatShortDate,
  getDaysSince,
  getSafeHttpUrl,
  getStatusBadgeClasses,
  hasProfileContent,
} from '../utils/storage';
import {
  DescriptionScanResult,
  scanJobDescriptionRedFlags,
} from '../utils/redFlagScanner';
import { postJsonApi } from '../utils/api';
import { CopyButton } from './CopyButton';
import { MatchScoreUpdatePayload, TailoredResumeModal } from './TailoredResumeModal';

interface JobDetailDrawerProps {
  job: JobApplication | null;
  onClose: () => void;
  applicantProfile: ApplicantProfile;
  redFlagSettings: RedFlagSettings;
  onUpdateJob: (updated: JobApplication) => void;
  onDeleteJob: (jobId: string) => void;
  onGoToProfile: () => void;
  onAddSkillsToProfile: (skills: string[]) => void;
}

function normalizeSkillKey(skill: string): string {
  return skill
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9+#./]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function isSkillInProfile(skill: string, profileSkills: string[]): boolean {
  const lower = skill.trim().toLowerCase();
  const norm = normalizeSkillKey(skill);
  if (!lower) return false;
  return profileSkills.some((ps) => {
    const pLower = ps.trim().toLowerCase();
    if (!pLower) return false;
    return pLower === lower || (norm.length > 0 && normalizeSkillKey(ps) === norm);
  });
}

function mergeSkillsCaseInsensitive(existing: string[], incoming: string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const raw of [...existing, ...incoming]) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(trimmed);
  }
  return merged;
}

export function JobDetailDrawer({
  job,
  onClose,
  applicantProfile,
  redFlagSettings,
  onUpdateJob,
  onDeleteJob,
  onGoToProfile,
  onAddSkillsToProfile,
}: JobDetailDrawerProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [reanalyzeError, setReanalyzeError] = useState<string | null>(null);
  const [showQuickCopy, setShowQuickCopy] = useState(false);

  const [tailorModalOpen, setTailorModalOpen] = useState(false);
  const [tailoring, setTailoring] = useState(false);
  const [tailorError, setTailorError] = useState<string | null>(null);
  const [tailoredByJobId, setTailoredByJobId] = useState<Record<string, TailoredResumeResult>>({});
  const [tailoredSkillsSigByJobId, setTailoredSkillsSigByJobId] = useState<Record<string, string>>({});
  const [selectedMissingByJobId, setSelectedMissingByJobId] = useState<Record<string, string[]>>({});
  const [syncedSessionSkillsByJobId, setSyncedSessionSkillsByJobId] = useState<Record<string, string[]>>({});
  const [retailoredByJobId, setRetailoredByJobId] = useState<Record<string, boolean>>({});

  const [descriptionScan, setDescriptionScan] = useState<DescriptionScanResult | null>(null);
  const [showDescription, setShowDescription] = useState(false);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const descriptionSectionRef = useRef<HTMLElement | null>(null);
  const descriptionBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setConfirmDelete(false);
    setReanalyzeError(null);
    setTailorModalOpen(false);
    setTailorError(null);
    setActiveMatchIndex(0);
    setDescriptionScan(null);
    setShowDescription(false);
  }, [job?.id]);

  // Background check: scan job description for red-flag keywords whenever the job or redFlagSettings change
  useEffect(() => {
    const rawDescription = job?.rawDescription?.trim() || '';
    if (!job || !rawDescription) {
      setDescriptionScan(null);
      setShowDescription(false);
      return;
    }

    let cancelled = false;
    const runScan = () => {
      if (cancelled) return;
      const result = scanJobDescriptionRedFlags(job.rawDescription, redFlagSettings);
      if (cancelled) return;
      setDescriptionScan(result);
      setActiveMatchIndex(0);
      if (result.matches.length > 0) {
        setShowDescription(true);
      }
    };

    type IdleWindow = Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const idleWin = window as IdleWindow;

    if (typeof idleWin.requestIdleCallback === 'function') {
      const idleId = idleWin.requestIdleCallback(runScan, { timeout: 250 });
      return () => {
        cancelled = true;
        if (typeof idleWin.cancelIdleCallback === 'function') {
          idleWin.cancelIdleCallback(idleId);
        }
      };
    }

    const timerId = window.setTimeout(runScan, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [
    job?.id,
    job?.rawDescription,
    redFlagSettings.noSalary,
    redFlagSettings.staffingAgency,
    redFlagSettings.scamSignals,
  ]);

  useEffect(() => {
    if (!job || tailorModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [job, tailorModalOpen, onClose]);

  if (!job) return null;

  const daysSinceApplied = getDaysSince(job.dateApplied);
  const daysInStage = getDaysSince(job.lastStatusChange);
  const { badges: activeFlags } = evaluateJobRedFlags(job, redFlagSettings);
  const safeUrl = getSafeHttpUrl(job.jobUrl);
  const profileReady = hasProfileContent(applicantProfile);

  const handleStatusChange = (nextStatus: JobStatus) => {
    if (nextStatus === job.status) return;
    const nowIso = new Date().toISOString();
    const nextDateApplied =
      job.dateApplied || (nextStatus !== 'Saved' ? nowIso : null);
    onUpdateJob({
      ...job,
      status: nextStatus,
      dateApplied: nextDateApplied,
      lastStatusChange: nowIso,
    });
  };

  const handleDateAppliedChange = (dateValue: string) => {
    if (!dateValue) {
      onUpdateJob({ ...job, dateApplied: null });
      return;
    }
    const iso = new Date(`${dateValue}T12:00:00`).toISOString();
    onUpdateJob({ ...job, dateApplied: iso });
  };

  const handleNotesChange = (notes: string) => {
    onUpdateJob({ ...job, notes });
  };

  const handleReanalyzeMatch = async () => {
    if (!job.rawDescription.trim()) return;
    setReanalyzing(true);
    setReanalyzeError(null);
    try {
      const data = await postJsonApi<Pick<
        JobApplication,
        'matchScore' | 'matchedSkills' | 'missingSkills' | 'tailoredBullets' | 'profileWasEmpty'
      >>(
        '/api/jobs/analyze',
        {
          rawText: job.rawDescription,
          jobUrl: job.jobUrl === 'Not listed' ? '' : job.jobUrl,
          applicantProfile,
        },
        'Could not re-evaluate resume match. Please try again.'
      );
      onUpdateJob({
        ...job,
        matchScore: data.matchScore,
        matchedSkills: data.matchedSkills,
        missingSkills: data.missingSkills,
        tailoredBullets: data.tailoredBullets,
        profileWasEmpty: data.profileWasEmpty,
      });
    } catch (err) {
      setReanalyzeError(
        err instanceof Error ? err.message : 'Failed to re-evaluate resume match. Please try again.'
      );
    } finally {
      setReanalyzing(false);
    }
  };

  const currentSelectedMissingSkills = selectedMissingByJobId[job.id] ?? [];
  const currentProfileSkillsSig = applicantProfile.skills
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .sort()
    .join('|');

  const runTailorResume = async (
    forceRefresh = false,
    skillsOverride?: string[]
  ) => {
    const skillsToInclude = mergeSkillsCaseInsensitive(
      [],
      skillsOverride ?? currentSelectedMissingSkills
    );
    setTailorModalOpen(true);

    const hasFreshCache =
      Boolean(tailoredByJobId[job.id]) &&
      tailoredSkillsSigByJobId[job.id] === currentProfileSkillsSig;
    if (!forceRefresh && hasFreshCache) {
      setTailorError(null);
      return;
    }

    let profileForRequest = applicantProfile;
    let nextProfileSkillsSig = currentProfileSkillsSig;

    if (forceRefresh && skillsToInclude.length > 0) {
      // Auto-sync added skills to Applicant Profile immediately (case-insensitive dedupe)
      onAddSkillsToProfile(skillsToInclude);
      const mergedSkills = mergeSkillsCaseInsensitive(
        applicantProfile.skills,
        skillsToInclude
      );
      profileForRequest = {
        ...applicantProfile,
        skills: mergedSkills,
      };
      nextProfileSkillsSig = mergedSkills
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
        .sort()
        .join('|');
    }

    setTailoring(true);
    setTailorError(null);
    try {
      const data = await postJsonApi<TailoredResumeResult>(
        '/api/resume/tailor',
        {
          applicantProfile: profileForRequest,
          includedMissingSkills: skillsToInclude,
          job: {
            company: job.company,
            role: job.role,
            location: job.location,
            requiredSkills: job.requiredSkills,
            matchedSkills: job.matchedSkills,
            missingSkills: job.missingSkills,
            rawDescription: job.rawDescription,
          },
        },
        'Could not generate a tailored resume. Please try again.',
        60000
      );
      setTailoredByJobId((prev) => ({ ...prev, [job.id]: data }));
      setTailoredSkillsSigByJobId((prev) => ({
        ...prev,
        [job.id]: nextProfileSkillsSig,
      }));
      if (forceRefresh && skillsToInclude.length > 0) {
        setRetailoredByJobId((prev) => ({ ...prev, [job.id]: true }));
        setSyncedSessionSkillsByJobId((prev) => ({
          ...prev,
          [job.id]: mergeSkillsCaseInsensitive(prev[job.id] ?? [], skillsToInclude),
        }));
        setSelectedMissingByJobId((prev) => ({ ...prev, [job.id]: [] }));
      }
    } catch (err) {
      setTailorError(
        err instanceof Error
          ? err.message
          : 'Failed to generate tailored resume. Please try again.'
      );
    } finally {
      setTailoring(false);
    }
  };

  const handleUpdateJobMatchScore = (update: MatchScoreUpdatePayload) => {
    onUpdateJob({
      ...job,
      matchScore: update.matchScore,
      matchedSkills: update.matchedSkills,
      missingSkills: update.missingSkills,
      requiredSkills: update.requiredSkills,
      profileWasEmpty: false,
    });
    setRetailoredByJobId((prev) => ({ ...prev, [job.id]: false }));
    setSyncedSessionSkillsByJobId((prev) => ({ ...prev, [job.id]: [] }));
  };

  const scrollToHighlightedMatch = (targetIndex: number) => {
    const total = descriptionScan?.matches.length ?? 0;
    if (total === 0) return;
    const safeIdx = ((targetIndex % total) + total) % total;
    setShowDescription(true);
    setActiveMatchIndex(safeIdx);
    window.requestAnimationFrame(() => {
      const container = descriptionBodyRef.current;
      const markEl = container?.querySelector<HTMLElement>(
        `mark[data-red-flag-index="${safeIdx}"]`
      );
      if (markEl) {
        markEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        descriptionSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  const quickCopyEntries = [
    { label: 'Email', value: applicantProfile.email || '' },
    { label: 'Phone', value: applicantProfile.phone || '' },
    { label: 'Location', value: applicantProfile.location },
    { label: 'Graduation Date', value: applicantProfile.graduationDate },
    { label: 'Work Authorization', value: applicantProfile.workAuthorization },
    { label: 'LinkedIn', value: applicantProfile.linkedinUrl },
    { label: 'GitHub', value: applicantProfile.githubUrl },
    { label: 'Portfolio', value: applicantProfile.portfolioUrl },
  ].filter((item) => item.value.trim().length > 0);

  const dateAppliedInputVal = job.dateApplied
    ? new Date(job.dateApplied).toISOString().slice(0, 10)
    : '';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 dark:bg-slate-950/75 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="job-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* Sticky Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 px-6 py-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-300">{job.company}</span>
              <span aria-hidden="true">·</span>
              <span>{job.location}</span>
              {safeUrl && (
                <>
                  <span aria-hidden="true">·</span>
                  <a
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <span>Open Posting</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </>
              )}
            </div>
            <h2
              id="job-detail-title"
              className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100 break-words"
            >
              {job.role}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => runTailorResume(false)}
              disabled={!profileReady || !job.rawDescription.trim()}
              title={
                !profileReady
                  ? 'Save your Applicant Profile first to tailor your resume'
                  : !job.rawDescription.trim()
                    ? 'Job description text is required to tailor your resume'
                    : 'Generate a tailored version of your resume for this role'
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 dark:bg-blue-600 px-3 text-xs font-medium text-white hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Tailor Resume</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close job details"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {/* Status & Process Time Row */}
          <div className="grid gap-4 sm:grid-cols-3 border-b border-slate-200 dark:border-slate-800 pb-6">
            <div>
              <label
                htmlFor="detail-status-select"
                className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
              >
                Application Status
              </label>
              <select
                id="detail-status-select"
                value={job.status}
                onChange={(e) => handleStatusChange(e.target.value as JobStatus)}
                className={`h-9 w-full rounded-md border px-2.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-600/20 ${getStatusBadgeClasses(
                  job.status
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
            </div>

            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Days Since Applied
              </div>
              <div className="mt-1.5 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {formatDaysLabel(daysSinceApplied)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {job.dateApplied ? `Applied ${formatShortDate(job.dateApplied)}` : 'Not applied yet'}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Days in Current Stage
              </div>
              <div className="mt-1.5 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {formatDaysLabel(daysInStage)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Changed {formatShortDate(job.lastStatusChange)}
              </div>
            </div>
          </div>

          {/* Red-Flag Warnings */}
          {(activeFlags.length > 0 || (descriptionScan && descriptionScan.matches.length > 0)) && (
            <section className="rounded-md border border-amber-200 dark:border-amber-500/30 bg-amber-50/75 dark:bg-amber-950/30 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-amber-950 dark:text-amber-200">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                  <span>
                    Flagged Warnings (
                    {activeFlags.length > 0
                      ? activeFlags.length
                      : descriptionScan?.uniqueTerms.length ?? 0}
                    )
                  </span>
                </div>
                {descriptionScan && descriptionScan.matches.length > 0 && (
                  <button
                    type="button"
                    onClick={() => scrollToHighlightedMatch(0)}
                    className="font-medium text-amber-900 dark:text-amber-300 underline decoration-amber-400 dark:decoration-amber-500/60 underline-offset-2 hover:text-slate-900 dark:hover:text-amber-100 transition-colors whitespace-nowrap"
                  >
                    View {descriptionScan.matches.length} highlighted{' '}
                    {descriptionScan.matches.length === 1 ? 'keyword' : 'keywords'} in description
                  </button>
                )}
              </div>

              {activeFlags.length > 0 ? (
                <div className="space-y-2">
                  {activeFlags.map((flag) => (
                    <div key={flag.key} className="flex items-start gap-2.5 text-sm">
                      <span
                        className={`mt-0.5 inline-flex shrink-0 items-center rounded border px-2 py-0.5 text-xs font-medium ${
                          flag.severity === 'red'
                            ? 'border-red-200 bg-red-50 text-red-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300'
                            : flag.severity === 'orange'
                              ? 'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300'
                              : 'border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
                        }`}
                      >
                        {flag.label}
                      </span>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        {flag.detail}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  Background keyword scan detected{' '}
                  <span className="font-mono tabular-nums font-semibold">
                    {descriptionScan?.matches.length}
                  </span>{' '}
                  red-flag{' '}
                  {descriptionScan?.matches.length === 1 ? 'phrase' : 'phrases'} in the job
                  description matching your active filter rules.
                </p>
              )}
            </section>
          )}

          {/* Core Extracted Job Metadata */}
          <section className="grid gap-4 sm:grid-cols-3 border-b border-slate-200 dark:border-slate-800 pb-6">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Salary Range</div>
              <div
                className={`mt-1 text-sm font-medium ${
                  job.salaryRange === 'Not listed'
                    ? 'text-slate-400 dark:text-slate-500 italic'
                    : 'font-mono tabular-nums text-slate-900 dark:text-slate-100'
                }`}
              >
                {job.salaryRange}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Application Deadline</div>
              <div
                className={`mt-1 text-sm font-medium ${
                  job.applicationDeadline === 'Not listed'
                    ? 'text-slate-400 dark:text-slate-500 italic'
                    : 'font-mono tabular-nums text-slate-900 dark:text-slate-100'
                }`}
              >
                {job.applicationDeadline}
              </div>
            </div>

            <div>
              <label
                htmlFor="detail-date-applied"
                className="block text-xs text-slate-500 dark:text-slate-400"
              >
                Date Applied
              </label>
              <input
                id="detail-date-applied"
                type="date"
                value={dateAppliedInputVal}
                onChange={(e) => handleDateAppliedChange(e.target.value)}
                className="mt-1 h-8 w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200 focus:border-blue-600 dark:focus:border-blue-500 focus:outline-none"
              />
            </div>
          </section>

          {/* Imported Custom Fields (Preserved Extra Spreadsheet Columns) */}
          {job.customFields && Object.keys(job.customFields).length > 0 && (
            <section className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-6">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Imported Custom Fields ({Object.keys(job.customFields).length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Extra columns preserved from your imported tracker spreadsheet.
                </p>
              </div>
              <dl className="grid gap-3 sm:grid-cols-2">
                {Object.entries(job.customFields).map(([fieldName, fieldValue]) => {
                  const maybeLink =
                    /^https?:\/\//i.test(fieldValue.trim()) || /^www\./i.test(fieldValue.trim())
                      ? getSafeHttpUrl(fieldValue)
                      : null;
                  return (
                    <div
                      key={fieldName}
                      className="flex items-start justify-between gap-2 rounded-lg border border-slate-200/90 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/40"
                    >
                      <div className="min-w-0">
                        <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {fieldName}
                        </dt>
                        <dd className="mt-0.5 text-sm text-slate-900 dark:text-slate-100 break-words">
                          {maybeLink ? (
                            <a
                              href={maybeLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline break-all"
                            >
                              <span>{fieldValue}</span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ) : (
                            fieldValue
                          )}
                        </dd>
                      </div>
                      <CopyButton value={fieldValue} label="Copy" compact />
                    </div>
                  );
                })}
              </dl>
            </section>
          )}

          {/* Match Score Breakdown */}
          <section className="space-y-4 border-b border-slate-200 dark:border-slate-800 pb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Resume Match Breakdown
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Compared strictly against skills and experience in your saved Applicant Profile.
                </p>
              </div>
              <div className="flex items-center gap-3">
                {job.rawDescription && (
                  <button
                    type="button"
                    onClick={handleReanalyzeMatch}
                    disabled={reanalyzing || !profileReady}
                    title={
                      profileReady
                        ? 'Re-run match score against your latest saved profile'
                        : 'Save your profile first to run resume matching'
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap disabled:opacity-40"
                  >
                    {reanalyzing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>Re-evaluate</span>
                  </button>
                )}
                <div className="font-mono text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {job.profileWasEmpty ? '—' : `${job.matchScore}%`}
                </div>
              </div>
            </div>

            {!profileReady && (
              <div className="flex items-center justify-between gap-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-4 py-3 text-sm text-slate-700 dark:text-slate-300">
                <span>
                  Complete your Applicant Profile to unlock resume match scoring and tailored bullets.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onGoToProfile();
                  }}
                  className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Open Profile
                </button>
              </div>
            )}

            {reanalyzeError && (
              <div className="rounded-md border border-red-200 dark:border-rose-500/30 bg-red-50 dark:bg-rose-950/35 px-3.5 py-2.5 text-xs text-red-700 dark:text-rose-300">
                {reanalyzeError}
              </div>
            )}

            {/* Match bar */}
            {!job.profileWasEmpty && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    job.matchScore >= 75
                      ? 'bg-emerald-600 dark:bg-emerald-500'
                      : job.matchScore >= 50
                        ? 'bg-blue-600 dark:bg-blue-500'
                        : 'bg-amber-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, job.matchScore))}%` }}
                />
              </div>
            )}

            {(() => {
              const displayedMissingSkills = job.missingSkills.filter(
                (skill) => !isSkillInProfile(skill, applicantProfile.skills)
              );
              const profileCoveredMissing = job.missingSkills.filter((skill) =>
                isSkillInProfile(skill, applicantProfile.skills)
              );
              const displayedMatchedSkills = mergeSkillsCaseInsensitive(
                job.matchedSkills,
                profileCoveredMissing
              );

              return (
                <div className="grid gap-5 sm:grid-cols-2 pt-1">
                  <div>
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Matched Skills ({displayedMatchedSkills.length})
                    </div>
                    {displayedMatchedSkills.length === 0 ? (
                      <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                        None matched yet.
                      </p>
                    ) : (
                      <p className="mt-1.5 text-sm leading-relaxed text-emerald-800 dark:text-emerald-300">
                        {displayedMatchedSkills.join(' · ')}
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Missing Skills ({displayedMissingSkills.length})
                    </div>
                    {displayedMissingSkills.length === 0 ? (
                      <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                        No missing skills flagged.
                      </p>
                    ) : (
                      <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                        {displayedMissingSkills.join(' · ')}
                      </p>
                    )}
                  </div>
                </div>
              );
            })()}

            {job.requiredSkills.length > 0 && (
              <div className="pt-1">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  All Required Skills Listed in Posting ({job.requiredSkills.length})
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {job.requiredSkills.join(' · ')}
                </p>
              </div>
            )}
          </section>

          {/* Tailored Resume Bullets */}
          <section className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-6">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Tailored Resume Bullet Suggestions
            </h3>
            {job.tailoredBullets.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Add your experience or projects in your Applicant Profile, then click Re-evaluate to generate tailored bullets.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {job.tailoredBullets.map((bullet, idx) => (
                  <li
                    key={idx}
                    className="flex items-start justify-between gap-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3 text-sm text-slate-800 dark:text-slate-200"
                  >
                    <span className="leading-relaxed">{bullet}</span>
                    <CopyButton value={bullet} label="Copy" compact />
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Job Description with Automatic Background Red-Flag Keyword Highlighting */}
          {job.rawDescription.trim().length > 0 && (
            <section
              ref={descriptionSectionRef}
              className="border-b border-slate-200 dark:border-slate-800 pb-6"
            >
              <button
                type="button"
                onClick={() => setShowDescription((prev) => !prev)}
                className="flex w-full items-center justify-between gap-3 text-left"
              >
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Job Description
                  </h3>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {descriptionScan === null ? (
                      <span>Scanning description against active red-flag rules...</span>
                    ) : descriptionScan.activeRuleCategories.length === 0 ? (
                      <span>Red-flag keyword highlighting paused (all filter rules off)</span>
                    ) : descriptionScan.matches.length > 0 ? (
                      <>
                        <span className="font-mono tabular-nums font-medium text-amber-800 dark:text-amber-300">
                          {descriptionScan.matches.length}{' '}
                          {descriptionScan.matches.length === 1
                            ? 'red-flag term'
                            : 'red-flag terms'}{' '}
                          highlighted
                        </span>
                        {descriptionScan.countsByCategory.scamSignals > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-red-700 dark:text-rose-400 font-medium">
                              Scam ({descriptionScan.countsByCategory.scamSignals})
                            </span>
                          </>
                        )}
                        {descriptionScan.countsByCategory.staffingAgency > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-orange-800 dark:text-orange-400 font-medium">
                              Staffing ({descriptionScan.countsByCategory.staffingAgency})
                            </span>
                          </>
                        )}
                        {descriptionScan.countsByCategory.noSalary > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-800 dark:text-amber-300 font-medium">
                              Compensation ({descriptionScan.countsByCategory.noSalary})
                            </span>
                          </>
                        )}
                      </>
                    ) : (
                      <span>No red-flag keywords found in description</span>
                    )}
                  </div>
                </div>
                {showDescription ? (
                  <ChevronUp className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" />
                )}
              </button>

              {showDescription && (
                <div className="mt-3.5 space-y-3">
                  {/* Matched Term Navigator */}
                  {descriptionScan && descriptionScan.matches.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                        {descriptionScan.uniqueTerms.map((term) => {
                          const firstIdx = descriptionScan.matches.findIndex(
                            (m) =>
                              m.category === term.category &&
                              m.text.toLowerCase() === term.text.toLowerCase()
                          );
                          const colorClass =
                            term.severity === 'red'
                              ? 'text-red-700 decoration-red-400 dark:text-rose-300 dark:decoration-rose-500/70'
                              : term.severity === 'orange'
                                ? 'text-orange-800 decoration-orange-400 dark:text-orange-300 dark:decoration-orange-500/70'
                                : 'text-amber-900 decoration-amber-400 dark:text-amber-300 dark:decoration-amber-500/70';
                          return (
                            <button
                              key={`${term.category}-${term.text.toLowerCase()}`}
                              type="button"
                              title={`${term.label}: ${term.reason}`}
                              onClick={() => scrollToHighlightedMatch(firstIdx)}
                              className={`font-medium underline underline-offset-2 hover:opacity-80 transition-opacity whitespace-nowrap ${colorClass}`}
                            >
                              {term.text}
                              {term.count > 1 ? ` (×${term.count})` : ''}
                            </button>
                          );
                        })}
                      </div>

                      {descriptionScan.matches.length > 1 && (
                        <button
                          type="button"
                          onClick={() => scrollToHighlightedMatch(activeMatchIndex + 1)}
                          className="h-7 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 font-mono text-xs tabular-nums font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                        >
                          Next ({activeMatchIndex + 1}/{descriptionScan.matches.length})
                        </button>
                      )}
                    </div>
                  )}

                  {/* Safely Highlighted Job Description Text */}
                  <div
                    ref={descriptionBodyRef}
                    className="max-h-80 overflow-y-auto rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/60 p-4 text-sm leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words"
                  >
                    {descriptionScan
                      ? (() => {
                          let matchCounter = 0;
                          return descriptionScan.segments.map((segment, segIdx) => {
                            if (!segment.match) {
                              return <span key={segIdx}>{segment.text}</span>;
                            }
                            const currentMatchIdx = matchCounter;
                            matchCounter += 1;
                            const isFocused = currentMatchIdx === activeMatchIndex;
                            const highlightStyle =
                              segment.match.severity === 'red'
                                ? 'bg-red-100 text-red-950 decoration-red-500/80 dark:bg-rose-500/25 dark:text-rose-200 dark:decoration-rose-400'
                                : segment.match.severity === 'orange'
                                  ? 'bg-orange-100 text-orange-950 decoration-orange-500/80 dark:bg-orange-500/25 dark:text-orange-200 dark:decoration-orange-400'
                                  : 'bg-amber-100 text-amber-950 decoration-amber-500/80 dark:bg-amber-500/25 dark:text-amber-200 dark:decoration-amber-400';

                            return (
                              <mark
                                key={segIdx}
                                data-red-flag-index={currentMatchIdx}
                                title={`${segment.match.label}: ${segment.match.reason}`}
                                className={`rounded-[2px] px-1 py-0.5 font-medium underline decoration-2 underline-offset-2 ${highlightStyle} ${
                                  isFocused ? 'ring-2 ring-slate-900/25 dark:ring-white/40' : ''
                                }`}
                              >
                                {segment.text}
                              </mark>
                            );
                          });
                        })()
                      : job.rawDescription}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Quick-Copy Profile Info Helper */}
          {quickCopyEntries.length > 0 && (
            <section className="border-b border-slate-200 dark:border-slate-800 pb-6">
              <button
                type="button"
                onClick={() => setShowQuickCopy((prev) => !prev)}
                className="flex w-full items-center justify-between text-left"
              >
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Quick-Copy Application Fields
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Copy your saved profile answers while filling out this application.
                  </p>
                </div>
                {showQuickCopy ? (
                  <ChevronUp className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                )}
              </button>

              {showQuickCopy && (
                <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800 rounded-md border border-slate-200 dark:border-slate-800">
                  {quickCopyEntries.map((entry) => (
                    <div
                      key={entry.label}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {entry.label}
                        </div>
                        <div className="truncate text-sm text-slate-900 dark:text-slate-100">
                          {entry.value}
                        </div>
                      </div>
                      <CopyButton value={entry.value} label="Copy" compact />
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Editable Notes */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <label
                htmlFor="job-detail-notes"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Notes
              </label>
              <span className="text-xs text-slate-400 dark:text-slate-500">Auto-saved locally</span>
            </div>
            <textarea
              id="job-detail-notes"
              rows={4}
              value={job.notes}
              onChange={(e) => handleNotesChange(e.target.value)}
              placeholder="Add recruiter contacts, referral details, OA prep notes, or interview feedback..."
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 dark:focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 px-6 py-4 bg-slate-50/60 dark:bg-slate-950/50">
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-red-600 dark:text-rose-400 hover:border-red-200 dark:hover:border-rose-500/40 hover:bg-red-50 dark:hover:bg-rose-500/10 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete Entry</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-red-700 dark:text-rose-300">
                Delete this job?
              </span>
              <button
                type="button"
                onClick={() => {
                  onDeleteJob(job.id);
                  onClose();
                }}
                className="h-8 rounded-md bg-red-600 dark:bg-rose-600 px-3 text-xs font-medium text-white hover:bg-red-700 dark:hover:bg-rose-500 transition-colors"
              >
                Confirm Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-8 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
              >
                Cancel
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-md bg-slate-900 dark:bg-slate-100 px-4 text-xs font-medium text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white transition-colors"
          >
            Done
          </button>
        </div>
      </div>

      <TailoredResumeModal
        isOpen={tailorModalOpen}
        onClose={() => setTailorModalOpen(false)}
        job={job}
        profileSkills={applicantProfile.skills}
        originalResumeText={applicantProfile.resumeRawText}
        loading={tailoring}
        error={tailorError}
        result={tailoredByJobId[job.id] ?? null}
        selectedMissingSkills={currentSelectedMissingSkills}
        syncedSessionSkills={syncedSessionSkillsByJobId[job.id] ?? []}
        hasRetailored={Boolean(retailoredByJobId[job.id])}
        onChangeSelectedMissingSkills={(nextSkills) =>
          setSelectedMissingByJobId((prev) => ({ ...prev, [job.id]: nextSkills }))
        }
        onRegenerate={(skillsToInclude) => runTailorResume(true, skillsToInclude)}
        onUpdateJobMatchScore={handleUpdateJobMatchScore}
      />
    </div>
  );
}
