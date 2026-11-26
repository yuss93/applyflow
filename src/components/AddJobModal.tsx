import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  AnalyzedJobResult,
  ApplicantProfile,
  DuplicateMatch,
  JobApplication,
  JobStatus,
  RedFlagSettings,
} from '../types';
import {
  evaluateJobRedFlags,
  findDuplicateJob,
  formatShortDate,
  generateId,
  getSafeHttpUrl,
  getStatusBadgeClasses,
} from '../utils/storage';
import { postJsonApi } from '../utils/api';
import { CopyButton } from './CopyButton';

interface AddJobModalProps {
  isOpen: boolean;
  onClose: () => void;
  applicantProfile: ApplicantProfile;
  existingJobs: JobApplication[];
  redFlagSettings: RedFlagSettings;
  onSaveJob: (job: JobApplication) => void;
  onViewExistingJob: (jobId: string) => void;
  initialJobUrl?: string | null;
  autoAnalyzeUrl?: boolean;
}

type IntakeTab = 'url' | 'text';

export function AddJobModal({
  isOpen,
  onClose,
  applicantProfile,
  existingJobs,
  redFlagSettings,
  onSaveJob,
  onViewExistingJob,
  initialJobUrl,
  autoAnalyzeUrl,
}: AddJobModalProps) {
  const [intakeTab, setIntakeTab] = useState<IntakeTab>('url');
  const [jobUrl, setJobUrl] = useState('');
  const [rawText, setRawText] = useState('');
  const [loadingStage, setLoadingStage] = useState<'idle' | 'fetching' | 'analyzing'>('idle');
  const [urlFallbackNotice, setUrlFallbackNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [analyzed, setAnalyzed] = useState<AnalyzedJobResult | null>(null);
  const [analyzedRawText, setAnalyzedRawText] = useState('');
  const [initialStatus, setInitialStatus] = useState<JobStatus>('Saved');
  const [notes, setNotes] = useState('');
  const [duplicateMatch, setDuplicateMatch] = useState<DuplicateMatch | null>(null);

  const rawTextRef = useRef<HTMLTextAreaElement>(null);
  const autoTriggeredForOpenRef = useRef<string | null>(null);

  // Global Duplicate Job Guard: immediately check normalized URL (query params stripped) as soon as user pastes or types a link
  const liveUrlDuplicate = useMemo(() => {
    const trimmed = jobUrl.trim();
    if (!trimmed) return null;
    return findDuplicateJob({ company: '', role: '', jobUrl: trimmed }, existingJobs);
  }, [jobUrl, existingJobs]);

  const activeDuplicate = duplicateMatch ?? liveUrlDuplicate;

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const resetState = () => {
    setIntakeTab('url');
    setJobUrl('');
    setRawText('');
    setLoadingStage('idle');
    setUrlFallbackNotice(null);
    setErrorMessage(null);
    setAnalyzed(null);
    setAnalyzedRawText('');
    setInitialStatus('Saved');
    setNotes('');
    setDuplicateMatch(null);
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const runAnalysis = async (textToAnalyze: string, urlToAttach: string) => {
    setLoadingStage('analyzing');
    setErrorMessage(null);
    setDuplicateMatch(null);

    try {
      const result = await postJsonApi<AnalyzedJobResult>(
        '/api/jobs/analyze',
        {
          rawText: textToAnalyze,
          jobUrl: urlToAttach.trim(),
          applicantProfile,
        },
        'Could not analyze job posting. Please try again.'
      );
      setAnalyzed(result);
      setAnalyzedRawText(textToAnalyze);

      const dup = findDuplicateJob(
        {
          company: result.company,
          role: result.role,
          jobUrl: result.jobUrl,
        },
        existingJobs
      );
      setDuplicateMatch(dup);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to analyze job posting. Please try again.'
      );
    } finally {
      setLoadingStage('idle');
    }
  };

  const fetchAndAnalyzeUrl = async (targetUrl: string) => {
    const trimmedUrl = targetUrl.trim();
    if (!trimmedUrl) {
      setErrorMessage('Enter a job posting URL first.');
      return;
    }

    // Immediate pre-check for duplicate URL before even fetching!
    const preDup = findDuplicateJob({ company: '', role: '', jobUrl: trimmedUrl }, existingJobs);
    if (preDup) {
      setDuplicateMatch(preDup);
      setErrorMessage(null);
      setUrlFallbackNotice(null);
      return;
    }

    setErrorMessage(null);
    setUrlFallbackNotice(null);
    setDuplicateMatch(null);
    setLoadingStage('fetching');

    try {
      const fetchRes = await fetch('/api/jobs/fetch-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmedUrl }),
      });

      let fetchData: {
        ok?: boolean;
        extractedText?: string;
        finalUrl?: string;
        message?: string;
      } | null = null;
      try {
        fetchData = await fetchRes.json();
      } catch {
        fetchData = null;
      }

      if (!fetchRes.ok || !fetchData?.ok || !fetchData.extractedText) {
        // STANDING RULE: Never guess or fabricate details. Immediately switch to highlighted Paste Job Description fallback.
        setLoadingStage('idle');
        setUrlFallbackNotice(
          'This site blocked automated reading—paste the job description below to analyze it anyway.'
        );
        setIntakeTab('text');
        window.setTimeout(() => rawTextRef.current?.focus(), 60);
        return;
      }

      const resolvedUrl = fetchData.finalUrl || trimmedUrl;
      setJobUrl(resolvedUrl);

      // Re-check resolved redirect URL against tracker before calling Gemini analysis
      const resolvedDup = findDuplicateJob(
        { company: '', role: '', jobUrl: resolvedUrl },
        existingJobs
      );
      if (resolvedDup) {
        setLoadingStage('idle');
        setDuplicateMatch(resolvedDup);
        return;
      }

      await runAnalysis(fetchData.extractedText, resolvedUrl);
    } catch {
      setLoadingStage('idle');
      setUrlFallbackNotice(
        'This site blocked automated reading—paste the job description below to analyze it anyway.'
      );
      setIntakeTab('text');
      window.setTimeout(() => rawTextRef.current?.focus(), 60);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      autoTriggeredForOpenRef.current = null;
      return;
    }
    const prefill = initialJobUrl?.trim();
    if (!prefill) return;
    if (autoTriggeredForOpenRef.current === prefill) return;
    autoTriggeredForOpenRef.current = prefill;

    setIntakeTab('url');
    setJobUrl(prefill);
    setRawText('');
    setAnalyzed(null);
    setAnalyzedRawText('');
    setErrorMessage(null);
    setUrlFallbackNotice(null);
    setDuplicateMatch(null);

    if (autoAnalyzeUrl) {
      void fetchAndAnalyzeUrl(prefill);
    }
  }, [isOpen, initialJobUrl, autoAnalyzeUrl]);

  const handleFetchFromUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    await fetchAndAnalyzeUrl(jobUrl);
  };

  const handleAnalyzeRawText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rawText.trim().length < 30) {
      setErrorMessage('Please paste the full job description text so details can be extracted accurately.');
      return;
    }
    setUrlFallbackNotice(null);
    await runAnalysis(rawText.trim(), jobUrl.trim());
  };

  const handleConfirmSave = () => {
    if (!analyzed) return;
    const dup = findDuplicateJob(
      { company: analyzed.company, role: analyzed.role, jobUrl: analyzed.jobUrl },
      existingJobs
    );
    if (dup) {
      setDuplicateMatch(dup);
      return;
    }

    const nowIso = new Date().toISOString();
    const newJob: JobApplication = {
      ...analyzed,
      id: generateId(),
      status: initialStatus,
      rawDescription: analyzedRawText,
      dateAdded: nowIso,
      dateApplied: initialStatus === 'Saved' ? null : nowIso,
      lastStatusChange: nowIso,
      notes: notes.trim(),
    };

    onSaveJob(newJob);
    handleClose();
  };

  if (!isOpen) return null;

  const activeFlags = analyzed
    ? evaluateJobRedFlags(analyzed, redFlagSettings).badges
    : [];
  const safeAnalyzedUrl = analyzed ? getSafeHttpUrl(analyzed.jobUrl) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-job-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-6 py-4">
          <div>
            <h2
              id="add-job-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-white"
            >
              {analyzed ? 'Review Extracted Job Posting' : 'Add Job Application'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {analyzed
                ? 'Verify extracted details, match breakdown, and warnings before saving.'
                : 'Enter a job posting link or paste the raw job description text.'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-6 py-5 space-y-5">
          {/* Duplicate Alert Banner */}
          {activeDuplicate && (
            <div
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-3 dark:border-amber-500/40 dark:bg-amber-500/10"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-amber-950 dark:text-amber-200">
                    {activeDuplicate.existingJob.status !== 'Saved'
                      ? 'You Already Applied to This Role'
                      : 'Already Tracked in Your Applications'}
                  </h3>
                  <p className="text-sm text-amber-900 dark:text-amber-200/90">
                    Duplicate Guard matched an existing entry by{' '}
                    <span className="font-medium">
                      {activeDuplicate.reason === 'url'
                        ? 'Normalized Job URL'
                        : 'Company and Title'}
                    </span>
                    :
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-amber-950 dark:text-amber-100">
                    <span className="font-semibold">{activeDuplicate.existingJob.company}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeDuplicate.existingJob.role}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${getStatusBadgeClasses(
                        activeDuplicate.existingJob.status
                      )}`}
                    >
                      {activeDuplicate.existingJob.status}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {activeDuplicate.existingJob.dateApplied
                        ? `Applied ${formatShortDate(activeDuplicate.existingJob.dateApplied)}`
                        : `Added ${formatShortDate(activeDuplicate.existingJob.dateAdded)}`}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const id = activeDuplicate.existingJob.id;
                    handleClose();
                    onViewExistingJob(id);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap"
                >
                  <span>View Existing Entry</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {!analyzed ? (
            <>
              {/* Segmented Intake Mode Switcher */}
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setIntakeTab('url');
                    setErrorMessage(null);
                  }}
                  className={`flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                    intakeTab === 'url'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <Globe className="h-4 w-4" />
                  <span>From Job URL</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIntakeTab('text');
                    setErrorMessage(null);
                  }}
                  className={`flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                    intakeTab === 'text'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <FileText className="h-4 w-4" />
                  <span>Paste Job Description</span>
                </button>
              </div>

              {urlFallbackNotice && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
                >
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" />
                  <p className="font-medium leading-snug">{urlFallbackNotice}</p>
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                >
                  <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {intakeTab === 'url' ? (
                <form onSubmit={handleFetchFromUrl} className="space-y-4">
                  <div>
                    <label
                      htmlFor="job-url-input"
                      className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Job Posting URL
                    </label>
                    <input
                      id="job-url-input"
                      type="url"
                      required
                      value={jobUrl}
                      onChange={(e) => {
                        setJobUrl(e.target.value);
                        if (duplicateMatch) setDuplicateMatch(null);
                      }}
                      placeholder="https://boards.greenhouse.io/company/jobs/123456"
                      className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                    />
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      We attempt to read the posting page directly. If a site blocks automated access or requires a login, you will be prompted immediately to paste the raw job description instead.
                    </p>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={handleClose}
                      className="h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={loadingStage !== 'idle'}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap disabled:opacity-60"
                    >
                      {loadingStage === 'fetching' && (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Reading Page...</span>
                        </>
                      )}
                      {loadingStage === 'analyzing' && (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Extracting &amp; Matching...</span>
                        </>
                      )}
                      {loadingStage === 'idle' && <span>Fetch &amp; Analyze</span>}
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleAnalyzeRawText} className="space-y-4">
                  <div>
                    <label
                      htmlFor="job-url-optional"
                      className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Job Posting URL{' '}
                      <span className="font-normal text-slate-400 dark:text-slate-500">
                        (optional)
                      </span>
                    </label>
                    <input
                      id="job-url-optional"
                      type="text"
                      value={jobUrl}
                      onChange={(e) => setJobUrl(e.target.value)}
                      placeholder="https://company.com/careers/role"
                      className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                    />
                  </div>

                  <div
                    className={
                      urlFallbackNotice
                        ? 'rounded-xl border border-amber-300/90 bg-amber-50/40 p-3.5 transition-colors dark:border-amber-500/40 dark:bg-amber-500/5'
                        : ''
                    }
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="job-raw-text"
                        className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-300"
                      >
                        <span>Paste Job Description</span>
                        {urlFallbackNotice && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">
                            Paste here
                          </span>
                        )}
                      </label>
                      <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {rawText.length.toLocaleString()} chars
                      </span>
                    </div>
                    <textarea
                      ref={rawTextRef}
                      id="job-raw-text"
                      rows={9}
                      required
                      value={rawText}
                      onChange={(e) => setRawText(e.target.value)}
                      placeholder="Copy and paste the full job posting (title, company, location, salary if listed, responsibilities, requirements)..."
                      className={`w-full rounded-lg border px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 dark:text-slate-100 dark:placeholder:text-slate-500 transition-colors ${
                        urlFallbackNotice
                          ? 'border-amber-400 bg-white ring-2 ring-amber-400/30 focus:border-amber-500 focus:ring-amber-500/30 dark:border-amber-500/70 dark:bg-slate-950 dark:ring-amber-500/20'
                          : 'border-slate-300 bg-white focus:border-blue-600 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950'
                      }`}
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={handleClose}
                      className="h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={loadingStage !== 'idle' || rawText.trim().length < 30}
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap disabled:opacity-60"
                    >
                      {loadingStage === 'analyzing' ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Analyzing Posting...</span>
                        </>
                      ) : (
                        <span>Analyze Job Posting</span>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : (
            /* Step 2: Review Extracted Details */
            <div className="space-y-6">
              {/* Role & Company Header + Match Score */}
              <div className="flex flex-col gap-4 border-b border-slate-200 dark:border-slate-800 pb-5 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {analyzed.company}
                    </span>
                    {safeAnalyzedUrl && (
                      <>
                        <span aria-hidden="true">·</span>
                        <a
                          href={safeAnalyzedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          <span>Original Posting</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </>
                    )}
                  </div>
                  <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                    {analyzed.role}
                  </h3>
                </div>

                <div className="shrink-0 text-left sm:text-right">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Resume Match</div>
                  <div className="mt-0.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-white">
                    {analyzed.profileWasEmpty ? '—' : `${analyzed.matchScore}%`}
                  </div>
                  {analyzed.profileWasEmpty && (
                    <div className="text-xs text-amber-700 dark:text-amber-400">
                      Add resume in Profile to score
                    </div>
                  )}
                </div>
              </div>

              {/* Red Flag Warnings */}
              {activeFlags.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 space-y-2 dark:border-amber-500/30 dark:bg-amber-500/10">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-400" />
                    <span>Quality &amp; Red-Flag Warnings ({activeFlags.length})</span>
                  </div>
                  <ul className="space-y-1.5 text-sm text-amber-950 dark:text-slate-200">
                    {activeFlags.map((flag) => (
                      <li key={flag.key} className="flex items-start gap-2">
                        <span
                          className={`mt-0.5 inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 text-xs font-medium ${
                            flag.severity === 'red'
                              ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300'
                              : flag.severity === 'orange'
                                ? 'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300'
                                : 'border-amber-200 bg-amber-100 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
                          }`}
                        >
                          {flag.label}
                        </span>
                        <span className="text-slate-700 dark:text-slate-300">{flag.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Extracted Metadata Grid */}
              <div className="grid gap-4 sm:grid-cols-3 border-b border-slate-200 dark:border-slate-800 pb-5">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Location</div>
                  <div
                    className={`mt-1 text-sm font-medium ${
                      analyzed.location === 'Not listed'
                        ? 'text-slate-400 dark:text-slate-500 italic'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {analyzed.location}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Salary Range</div>
                  <div
                    className={`mt-1 font-mono text-sm tabular-nums font-medium ${
                      analyzed.salaryRange === 'Not listed'
                        ? 'text-slate-400 dark:text-slate-500 italic font-sans'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {analyzed.salaryRange}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Application Deadline
                  </div>
                  <div
                    className={`mt-1 font-mono text-sm tabular-nums font-medium ${
                      analyzed.applicationDeadline === 'Not listed'
                        ? 'text-slate-400 dark:text-slate-500 italic font-sans'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {analyzed.applicationDeadline}
                  </div>
                </div>
              </div>

              {/* Matched & Missing Skills */}
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Matched Skills ({analyzed.matchedSkills.length})
                  </h4>
                  {analyzed.matchedSkills.length === 0 ? (
                    <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                      {analyzed.profileWasEmpty
                        ? 'Save your resume in Profile to compare skills.'
                        : 'No direct skill matches detected.'}
                    </p>
                  ) : (
                    <p className="mt-1.5 text-sm leading-relaxed text-emerald-800 dark:text-emerald-400">
                      {analyzed.matchedSkills.join(' · ')}
                    </p>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Missing Skills ({analyzed.missingSkills.length})
                  </h4>
                  {analyzed.missingSkills.length === 0 ? (
                    <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                      None identified from the posting.
                    </p>
                  ) : (
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                      {analyzed.missingSkills.join(' · ')}
                    </p>
                  )}
                </div>
              </div>

              {/* Tailored Resume Bullets */}
              {analyzed.tailoredBullets.length > 0 && (
                <div className="space-y-2.5 border-t border-slate-200 dark:border-slate-800 pt-5">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Tailored Resume Bullet Suggestions
                  </h4>
                  <ul className="space-y-2">
                    {analyzed.tailoredBullets.map((bullet, idx) => (
                      <li
                        key={idx}
                        className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-sm text-slate-800 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-200"
                      >
                        <span className="leading-relaxed">{bullet}</span>
                        <CopyButton value={bullet} label="Copy" compact />
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Initial Status & Notes */}
              <div className="grid gap-4 border-t border-slate-200 dark:border-slate-800 pt-5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="initial-job-status"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Initial Status
                  </label>
                  <select
                    id="initial-job-status"
                    value={initialStatus}
                    onChange={(e) => setInitialStatus(e.target.value as JobStatus)}
                    className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="Saved">Saved (not applied yet)</option>
                    <option value="Applied">Applied (record today as Date Applied)</option>
                    <option value="OA / Assessment">OA / Assessment</option>
                    <option value="Interview">Interview</option>
                    <option value="Offer">Offer</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="initial-job-notes"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    Notes{' '}
                    <span className="font-normal text-slate-400 dark:text-slate-500">
                      (optional)
                    </span>
                  </label>
                  <input
                    id="initial-job-notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Referral name, recruiter email, key deadlines..."
                    className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                  />
                </div>
              </div>

              {/* Action Footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setAnalyzed(null);
                    setDuplicateMatch(null);
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors"
                >
                  <ArrowLeft className="h-4 w-4" />
                  <span>Back</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleClose}
                    className="h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(activeDuplicate)}
                    onClick={handleConfirmSave}
                    className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Save to Tracker</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
