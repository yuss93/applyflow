import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Award,
  Briefcase,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Target,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  ApplicantProfile,
  JOB_STATUSES,
  JobApplication,
  JobStatus,
  RedFlagRuleMode,
  RedFlagSettings,
} from '../types';
import {
  evaluateJobRedFlags,
  formatDaysLabel,
  getDaysSince,
  getSafeHttpUrl,
  getStatusBadgeClasses,
  hasProfileContent,
} from '../utils/storage';
import {
  buildFollowUpMessage,
  computeTopMissingSkills,
  isStaleAppliedJob,
} from '../utils/dashboardAnalytics';

interface TrackerDashboardProps {
  jobs: JobApplication[];
  applicantProfile: ApplicantProfile;
  redFlagSettings: RedFlagSettings;
  welcomeDismissed: boolean;
  onDismissWelcome: () => void;
  onChangeRedFlagSettings: (next: RedFlagSettings) => void;
  onUpdateJobStatus: (jobId: string, status: JobStatus) => void;
  onSelectJob: (jobId: string) => void;
  onOpenAddJob: () => void;
  onOpenImportTracker: () => void;
  onExportCsv: () => void;
  onLoadDemoData: () => void;
  onOpenProfile: () => void;
}

type SortKey =
  | 'dateAdded'
  | 'company'
  | 'matchScore'
  | 'status'
  | 'daysSinceApplied'
  | 'daysInStage';

export function TrackerDashboard({
  jobs,
  applicantProfile,
  redFlagSettings,
  welcomeDismissed,
  onDismissWelcome,
  onChangeRedFlagSettings,
  onUpdateJobStatus,
  onSelectJob,
  onOpenAddJob,
  onOpenImportTracker,
  onExportCsv,
  onLoadDemoData,
  onOpenProfile,
}: TrackerDashboardProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<JobStatus | 'All'>('All');
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [showFilterSettings, setShowFilterSettings] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('dateAdded');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [copiedFollowUpId, setCopiedFollowUpId] = useState<string | null>(null);

  const profileDone = hasProfileContent(applicantProfile);
  const hasJobs = jobs.length > 0;
  const hasTrackedProgress = jobs.some((j) => j.status !== 'Saved');

  const topMissingSkills = useMemo(() => computeTopMissingSkills(jobs, 5), [jobs]);

  const handleCopyFollowUp = async (job: JobApplication) => {
    const message = buildFollowUpMessage(job, applicantProfile);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(message);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = message;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedFollowUpId(job.id);
      window.setTimeout(() => {
        setCopiedFollowUpId((prev) => (prev === job.id ? null : prev));
      }, 2400);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const evaluatedJobs = useMemo(() => {
    return jobs.map((job) => {
      const flagEval = evaluateJobRedFlags(job, redFlagSettings);
      return {
        job,
        badges: flagEval.badges,
        isHidden: flagEval.isHidden,
        isStaleApplied: isStaleAppliedJob(job),
        daysSinceApplied: getDaysSince(job.dateApplied),
        daysInStage: getDaysSince(job.lastStatusChange) ?? 0,
      };
    });
  }, [jobs, redFlagSettings]);

  const hiddenByRulesCount = useMemo(
    () => evaluatedJobs.filter((item) => item.isHidden).length,
    [evaluatedJobs]
  );

  const metrics = useMemo(() => {
    const total = jobs.length;
    const activePipeline = jobs.filter(
      (j) =>
        j.status === 'Applied' ||
        j.status === 'OA / Assessment' ||
        j.status === 'Interview'
    ).length;
    const activeInterviews = jobs.filter((j) => j.status === 'Interview').length;
    const oaCount = jobs.filter((j) => j.status === 'OA / Assessment').length;
    const offers = jobs.filter((j) => j.status === 'Offer').length;
    const scoredJobs = jobs.filter((j) => !j.profileWasEmpty);
    const avgMatch =
      scoredJobs.length > 0
        ? Math.round(
            scoredJobs.reduce((sum, j) => sum + j.matchScore, 0) / scoredJobs.length
          )
        : null;
    const flaggedCount = evaluatedJobs.filter(
      (item) => !item.isHidden && item.badges.length > 0
    ).length;

    return {
      total,
      activePipeline,
      activeInterviews,
      oaCount,
      offers,
      avgMatch,
      scoredCount: scoredJobs.length,
      flaggedCount,
    };
  }, [jobs, evaluatedJobs]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { All: 0 };
    JOB_STATUSES.forEach((s) => {
      counts[s] = 0;
    });
    for (const item of evaluatedJobs) {
      if (item.isHidden) continue;
      counts.All += 1;
      counts[item.job.status] = (counts[item.job.status] || 0) + 1;
    }
    return counts;
  }, [evaluatedJobs]);

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const visible = evaluatedJobs.filter((item) => {
      if (item.isHidden) return false;
      if (statusFilter !== 'All' && item.job.status !== statusFilter) return false;
      if (flaggedOnly && item.badges.length === 0) return false;
      if (q) {
        const haystack = [
          item.job.company,
          item.job.role,
          item.job.location,
          item.job.salaryRange,
          item.job.notes,
          ...item.job.requiredSkills,
          ...(item.job.customFields
            ? Object.entries(item.job.customFields).flat()
            : []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...visible].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'company':
          cmp = a.job.company.localeCompare(b.job.company);
          break;
        case 'matchScore':
          cmp = a.job.matchScore - b.job.matchScore;
          break;
        case 'status':
          cmp = JOB_STATUSES.indexOf(a.job.status) - JOB_STATUSES.indexOf(b.job.status);
          break;
        case 'daysSinceApplied':
          cmp = (a.daysSinceApplied ?? -1) - (b.daysSinceApplied ?? -1);
          break;
        case 'daysInStage':
          cmp = a.daysInStage - b.daysInStage;
          break;
        case 'dateAdded':
        default:
          cmp = new Date(a.job.dateAdded).getTime() - new Date(b.job.dateAdded).getTime();
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return sorted;
  }, [evaluatedJobs, searchQuery, statusFilter, flaggedOnly, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'company' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5 text-slate-900 dark:text-white" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5 text-slate-900 dark:text-white" />
    );
  };

  const updateRule = (
    ruleKey: keyof RedFlagSettings,
    mode: RedFlagRuleMode
  ) => {
    onChangeRedFlagSettings({
      ...redFlagSettings,
      [ruleKey]: mode,
    });
  };

  const activeFilterRuleSummary = useMemo(() => {
    const hideCount = Object.values(redFlagSettings).filter((v) => v === 'hide').length;
    const flagCount = Object.values(redFlagSettings).filter((v) => v === 'flag').length;
    if (hideCount > 0) return `${hideCount} hiding · ${flagCount} flagging`;
    if (flagCount > 0) return `${flagCount} flagging`;
    return 'All off';
  }, [redFlagSettings]);

  return (
    <div className="space-y-6">
      {/* Dismissible First-Time Welcome Banner */}
      {!welcomeDismissed && (
        <section className="rounded-xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-slate-900 px-5 py-4 transition-colors duration-150">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-3 flex-1">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Getting Started with Your Application Tracker
                </h2>
                <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                  Follow these three quick steps to replace manual spreadsheets and score every posting against your resume.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 dark:hover:border-slate-700 dark:hover:bg-slate-800 transition-colors"
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold ${
                      profileDone
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'bg-slate-900 text-white dark:bg-blue-600'
                    }`}
                  >
                    {profileDone ? <CheckCircle2 className="h-3.5 w-3.5" /> : '1'}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      1. Set up Profile
                    </div>
                    <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {profileDone ? 'Resume & quick-copy fields saved' : 'Paste or upload resume'}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={onOpenAddJob}
                  className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50 dark:hover:border-slate-700 dark:hover:bg-slate-800 transition-colors"
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold ${
                      hasJobs
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'bg-slate-900 text-white dark:bg-blue-600'
                    }`}
                  >
                    {hasJobs ? <CheckCircle2 className="h-3.5 w-3.5" /> : '2'}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      2. Add a Job
                    </div>
                    <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {hasJobs ? `${jobs.length} tracked so far` : 'Paste URL or posting text'}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/50">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-semibold ${
                      hasTrackedProgress
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {hasTrackedProgress ? <CheckCircle2 className="h-3.5 w-3.5" /> : '3'}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      3. Track Progress
                    </div>
                    <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                      Update stages &amp; monitor response times
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onDismissWelcome}
              aria-label="Dismiss welcome banner"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {/* 4-Card KPI Summary Row */}
      <section
        aria-label="Application pipeline summary"
        className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4"
      >
        {/* KPI 1: Total Jobs */}
        <div className="rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900 transition-all duration-150 hover:border-slate-300 dark:hover:border-slate-700 hover:-translate-y-0.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Jobs
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <Briefcase className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums tracking-tight text-slate-900 dark:text-white">
              {metrics.total}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
              {metrics.activePipeline}
            </span>{' '}
            active in pipeline
          </p>
        </div>

        {/* KPI 2: Average Match % */}
        <div className="rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900 transition-all duration-150 hover:border-slate-300 dark:hover:border-slate-700 hover:-translate-y-0.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Average Match %
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400">
              <Target className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums tracking-tight text-slate-900 dark:text-white">
              {metrics.avgMatch !== null ? `${metrics.avgMatch}%` : '—'}
            </span>
          </div>
          <div className="mt-2 space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className={`h-full origin-left rounded-full transition-transform duration-300 ${
                  (metrics.avgMatch ?? 0) >= 75
                    ? 'bg-emerald-500'
                    : (metrics.avgMatch ?? 0) >= 50
                      ? 'bg-blue-600 dark:bg-blue-500'
                      : 'bg-amber-500'
                }`}
                style={{
                  transform: `scaleX(${Math.min(100, Math.max(0, metrics.avgMatch ?? 0)) / 100})`,
                }}
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {metrics.scoredCount > 0
                ? `Across ${metrics.scoredCount} scored ${metrics.scoredCount === 1 ? 'role' : 'roles'}`
                : 'Add resume to score roles'}
            </p>
          </div>
        </div>

        {/* KPI 3: Active Interviews */}
        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) => (prev === 'Interview' ? 'All' : 'Interview'))
          }
          className={`rounded-xl border p-4 sm:p-5 text-left transition-all duration-150 hover:-translate-y-0.5 ${
            statusFilter === 'Interview'
              ? 'border-violet-300 bg-violet-50/40 dark:border-violet-500/50 dark:bg-violet-500/10'
              : 'border-slate-200/90 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Active Interviews
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400">
              <CalendarCheck className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums tracking-tight text-slate-900 dark:text-white">
              {metrics.activeInterviews}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
              {metrics.oaCount}
            </span>{' '}
            in OA / Assessment
          </p>
        </button>

        {/* KPI 4: Offers */}
        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'Offer' ? 'All' : 'Offer'))}
          className={`rounded-xl border p-4 sm:p-5 text-left transition-all duration-150 hover:-translate-y-0.5 ${
            statusFilter === 'Offer'
              ? 'border-emerald-300 bg-emerald-50/40 dark:border-emerald-500/50 dark:bg-emerald-500/10'
              : 'border-slate-200/90 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Offers
            </span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400">
              <Award className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums tracking-tight text-slate-900 dark:text-white">
              {metrics.offers}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {metrics.offers > 0 ? 'Click to filter offers' : 'No offers recorded yet'}
          </p>
        </button>
      </section>

      {/* Top Missing Skills Local Analytics Card (Zero AI Quota) */}
      {topMissingSkills.length > 0 && (
        <section
          aria-label="Top Missing Skills"
          className="rounded-xl border border-slate-200/90 bg-white px-4 py-3.5 sm:px-5 dark:border-slate-800 dark:bg-slate-900 transition-colors duration-150"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
                <TrendingUp className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Top Missing Skills
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Most-requested skills across your tracked applications — click to filter
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {topMissingSkills.map(({ skill, count }) => {
                const isActiveFilter =
                  searchQuery.trim().toLowerCase() === skill.toLowerCase();
                return (
                  <button
                    key={skill}
                    type="button"
                    onClick={() =>
                      setSearchQuery((prev) =>
                        prev.trim().toLowerCase() === skill.toLowerCase() ? '' : skill
                      )
                    }
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      isActiveFilter
                        ? 'border-blue-300 bg-blue-50 text-blue-800 dark:border-blue-500/50 dark:bg-blue-500/15 dark:text-blue-200'
                        : 'border-slate-200 bg-slate-50/90 text-slate-700 hover:border-amber-300 hover:bg-amber-50/60 hover:text-amber-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-amber-500/40 dark:hover:bg-amber-500/10 dark:hover:text-amber-200'
                    }`}
                  >
                    <span>{skill}</span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      ({count} {count === 1 ? 'job' : 'jobs'})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Main Applications Table Surface */}
      <section className="rounded-xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden transition-colors duration-150">
        {/* Filter & Search Toolbar */}
        <div className="space-y-3 border-b border-slate-200/90 dark:border-slate-800 px-4 sm:px-5 py-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            {/* Search Input */}
            <div className="relative flex-1 lg:max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search company, role, location, skill, or note..."
                className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500 transition-colors"
              />
            </div>

            {/* Red-Flag Filter & Tracker Import/Export Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setFlaggedOnly((prev) => !prev)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                  flaggedOnly
                    ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Flagged ({metrics.flaggedCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setShowFilterSettings((prev) => !prev)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                  showFilterSettings
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-blue-500 dark:bg-blue-600'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Red-Flag Rules</span>
                <span
                  className={`hidden sm:inline font-mono text-[11px] ${
                    showFilterSettings
                      ? 'text-slate-300 dark:text-blue-100'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  · {activeFilterRuleSummary}
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenImportTracker}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors duration-150 whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                <span>Import Tracker</span>
              </button>

              <button
                type="button"
                onClick={onExportCsv}
                disabled={jobs.length === 0}
                title="Download tracked jobs, statuses, and match scores as a CSV spreadsheet"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors duration-150 whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Download className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                <span>Export CSV</span>
              </button>
            </div>
          </div>

          {/* Configurable Red-Flag & Quality Filter Drawer */}
          {showFilterSettings && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    Red-Flag &amp; Quality Filter Rules
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Choose whether each signal displays a warning badge (Flag), removes matching rows from the table (Hide), or is ignored (Off).
                  </p>
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-3">
                {(
                  [
                    {
                      key: 'noSalary',
                      title: 'No salary listed',
                      desc: 'Postings that do not state compensation.',
                    },
                    {
                      key: 'staffingAgency',
                      title: 'Third-party staffing agencies',
                      desc: 'Recruiting & placement firms posting for clients.',
                    },
                    {
                      key: 'scamSignals',
                      title: 'Potential fake / scam signals',
                      desc: 'Vague roles, non-company emails, fees, or unrealistic pay.',
                    },
                  ] as const
                ).map((rule) => (
                  <div
                    key={rule.key}
                    className="flex flex-col justify-between gap-2.5 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {rule.title}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {rule.desc}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800 p-0.5">
                      {(['flag', 'hide', 'off'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => updateRule(rule.key, mode)}
                          className={`flex-1 rounded px-2 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                            redFlagSettings[rule.key] === mode
                              ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                          }`}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Segmented Status Filter Bar */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {(['All', ...JOB_STATUSES] as const).map((status) => {
              const active = statusFilter === status;
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  <span>{status}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      active
                        ? 'text-slate-300 dark:text-blue-100'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {statusCounts[status] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Hidden Jobs Notice */}
        {hiddenByRulesCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/90 bg-slate-50 px-5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
            <span>
              <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                {hiddenByRulesCount}
              </strong>{' '}
              {hiddenByRulesCount === 1 ? 'job is' : 'jobs are'} currently hidden by your Red-Flag filter rules.
            </span>
            <button
              type="button"
              onClick={() => setShowFilterSettings(true)}
              className="font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Adjust rules
            </button>
          </div>
        )}

        {/* Data Table or Empty States */}
        {jobs.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              No applications tracked yet
            </h3>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600 dark:text-slate-400">
              Paste a job posting URL or description to extract key details, detect red flags, prevent duplicates, and score alignment against your resume.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onOpenAddJob}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span>Add Your First Job</span>
              </button>
              <button
                type="button"
                onClick={onLoadDemoData}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 text-sm font-medium text-blue-800 hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-200 dark:hover:bg-blue-500/25 transition-colors whitespace-nowrap"
              >
                <Play className="h-4 w-4" />
                <span>Try Demo Mode</span>
              </button>
              <button
                type="button"
                onClick={onOpenImportTracker}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>Import Existing Tracker</span>
              </button>
              {!profileDone && (
                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                >
                  <span>Set up Applicant Profile</span>
                </button>
              )}
            </div>
          </div>
        ) : filteredAndSorted.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              No jobs match the current filters
            </h3>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Try clearing your search query, status filter, or hidden red-flag rules.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('All');
                setFlaggedOnly(false);
              }}
              className="mt-4 inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors"
            >
              Reset table filters
            </button>
          </div>
        ) : (
          <div className="md:overflow-x-auto">
            <table className="block w-full md:table md:min-w-[920px] border-collapse text-left">
              <thead className="hidden md:table-header-group">
                <tr className="border-b border-slate-200/90 bg-slate-50/80 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-400">
                  <th className="py-3 pl-5 pr-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('company')}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                    >
                      <span>Company &amp; Role</span>
                      {renderSortIcon('company')}
                    </button>
                  </th>
                  <th className="px-3 py-3">
                    <button
                      type="button"
                      onClick={() => toggleSort('status')}
                      className="inline-flex items-center gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                    >
                      <span>Status</span>
                      {renderSortIcon('status')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('matchScore')}
                      className="inline-flex items-center justify-end gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                    >
                      <span>Match</span>
                      {renderSortIcon('matchScore')}
                    </button>
                  </th>
                  <th className="px-3 py-3 whitespace-nowrap">Salary Range</th>
                  <th className="px-3 py-3 whitespace-nowrap">Location</th>
                  <th className="px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('daysSinceApplied')}
                      className="inline-flex items-center justify-end gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                    >
                      <span>Since Applied</span>
                      {renderSortIcon('daysSinceApplied')}
                    </button>
                  </th>
                  <th className="px-3 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('daysInStage')}
                      className="inline-flex items-center justify-end gap-1.5 hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap"
                    >
                      <span>In Stage</span>
                      {renderSortIcon('daysInStage')}
                    </button>
                  </th>
                  <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">Link</th>
                </tr>
              </thead>
              <tbody className="block md:table-row-group divide-y divide-slate-200/80 dark:divide-slate-800 text-sm">
                {filteredAndSorted.map(
                  ({ job, badges, isStaleApplied, daysSinceApplied, daysInStage }) => {
                    const safeUrl = getSafeHttpUrl(job.jobUrl);
                    const followUpCopied = copiedFollowUpId === job.id;
                    return (
                      <tr
                        key={job.id}
                        onClick={() => onSelectJob(job.id)}
                        className="group block md:table-row px-4 py-3.5 md:p-0 space-y-2.5 md:space-y-0 cursor-pointer hover:bg-slate-50/90 dark:hover:bg-slate-800/45 transition-colors duration-150"
                      >
                        {/* Company, Role & Warning Badges */}
                        <td className="block md:table-cell md:py-3.5 md:pl-5 md:pr-3 align-top">
                          <div className="font-semibold text-slate-900 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400 transition-colors">
                            {job.role}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {job.company}
                            </span>
                            {job.applicationDeadline !== 'Not listed' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  Due {job.applicationDeadline}
                                </span>
                              </>
                            )}
                          </div>
                          {(badges.length > 0 || isStaleApplied) && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              {isStaleApplied && (
                                <div
                                  className="inline-flex items-center gap-1"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <span
                                    title="In Applied status for more than 14 days"
                                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap"
                                  >
                                    <Clock className="h-3 w-3 shrink-0" />
                                    <span>Follow up?</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleCopyFollowUp(job)}
                                    aria-label={`Copy follow-up message for ${job.company}`}
                                    title="Copy a pre-filled recruiter follow-up message"
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:bg-blue-500/15 dark:hover:text-blue-300 transition-colors whitespace-nowrap"
                                  >
                                    {followUpCopied ? (
                                      <>
                                        <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                        <span>Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-3 w-3 shrink-0" />
                                        <span>Copy Follow-Up</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              )}
                              {badges.map((badge) => (
                                <span
                                  key={badge.key}
                                  title={badge.detail}
                                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                                    badge.severity === 'red'
                                      ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300'
                                      : badge.severity === 'orange'
                                        ? 'border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-300'
                                        : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300'
                                  }`}
                                >
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  <span>{badge.label}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </td>

                      {/* Color-coded Inline Status Selector */}
                      <td
                        className="flex items-center justify-between gap-2 md:table-cell md:px-3 md:py-3.5 align-top whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 md:hidden">
                          Status
                        </span>
                        <select
                          aria-label={`Status for ${job.company} ${job.role}`}
                          value={job.status}
                          onChange={(e) =>
                            onUpdateJobStatus(job.id, e.target.value as JobStatus)
                          }
                          className={`h-8 rounded-lg border px-2.5 text-xs font-semibold cursor-pointer transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-blue-600/20 ${getStatusBadgeClasses(
                            job.status
                          )}`}
                        >
                          {JOB_STATUSES.map((st) => (
                            <option
                              key={st}
                              value={st}
                              className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                            >
                              {st}
                            </option>
                          ))}
                        </select>
                      </td>

                      {/* Match Score */}
                      <td className="flex items-center justify-between gap-2 md:table-cell md:px-3 md:py-3.5 align-top md:text-right whitespace-nowrap">
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 md:hidden">
                          Match
                        </span>
                        {job.profileWasEmpty ? (
                          <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                            —
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-2 md:flex-col md:items-end md:gap-1">
                            <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                              {job.matchScore}%
                            </span>
                            <div className="h-1.5 w-16 md:w-14 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className={`h-full rounded-full ${
                                  job.matchScore >= 75
                                    ? 'bg-emerald-600 dark:bg-emerald-500'
                                    : job.matchScore >= 50
                                      ? 'bg-blue-600 dark:bg-blue-500'
                                      : 'bg-amber-500'
                                }`}
                                style={{
                                  width: `${Math.min(100, Math.max(0, job.matchScore))}%`,
                                }}
                              />
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Salary Range */}
                      <td className="flex items-center justify-between gap-2 md:table-cell md:px-3 md:py-3.5 align-top whitespace-nowrap">
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 md:hidden">
                          Salary
                        </span>
                        <span
                          className={
                            job.salaryRange === 'Not listed'
                              ? 'text-xs italic text-slate-400 dark:text-slate-500'
                              : 'font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200'
                          }
                        >
                          {job.salaryRange}
                        </span>
                      </td>

                      {/* Location */}
                      <td className="flex items-center justify-between gap-2 md:table-cell md:px-3 md:py-3.5 align-top md:max-w-[180px]">
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 md:hidden shrink-0">
                          Location
                        </span>
                        <span
                          className={`block truncate text-xs text-right md:text-left ${
                            job.location === 'Not listed'
                              ? 'italic text-slate-400 dark:text-slate-500'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                          title={job.location}
                        >
                          {job.location}
                        </span>
                      </td>

                      {/* Days Since Applied */}
                      <td className="flex items-center justify-between gap-2 md:table-cell md:px-3 md:py-3.5 align-top md:text-right whitespace-nowrap">
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 md:hidden">
                          Since Applied
                        </span>
                        <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                          {formatDaysLabel(daysSinceApplied)}
                        </span>
                      </td>

                      {/* Days in Current Stage */}
                      <td className="flex items-center justify-between gap-2 md:table-cell md:px-3 md:py-3.5 align-top md:text-right whitespace-nowrap">
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 md:hidden">
                          In Stage
                        </span>
                        <span className="font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                          {formatDaysLabel(daysInStage)}
                        </span>
                      </td>

                      {/* External Link */}
                      <td
                        className="flex items-center justify-between gap-2 pt-1 md:pt-3.5 md:table-cell md:py-3.5 md:pl-3 md:pr-5 align-top md:text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 md:hidden">
                          Job Link
                        </span>
                        {safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open job posting for ${job.company}`}
                            className="inline-flex h-8 items-center justify-center gap-1 rounded-lg px-2 md:w-8 md:px-0 text-xs font-medium text-blue-600 md:text-slate-400 hover:bg-slate-100 hover:text-blue-600 dark:text-blue-400 md:dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-blue-400 transition-colors"
                          >
                            <span className="md:hidden">Open Posting</span>
                            <ExternalLink className="h-4 w-4" />
                          </a>
                        ) : (
                          <span className="text-xs text-slate-300 dark:text-slate-700">—</span>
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
    </div>
  );
}
