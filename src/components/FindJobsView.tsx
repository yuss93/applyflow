import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownWideNarrow,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  ApplicantProfile,
  ExperienceLevel,
  JobApplication,
  JobSearchResponse,
  JobSearchResultItem,
  WorkMode,
} from '../types';
import {
  findDuplicateJob,
  formatShortDate,
  getSafeHttpUrl,
  getStatusBadgeClasses,
  hasProfileContent,
} from '../utils/storage';
import {
  EXPERIENCE_LEVEL_OPTIONS,
  WORK_MODE_OPTIONS,
  buildAtsQuickSearchUrl,
  evaluateJobExperienceLevel,
  formatPostedDateAndAge,
  inferExperienceLevelFromProfile,
  inferRoleFromProfile,
  matchJobToProfileSkills,
  matchesWorkModeAndGeo,
  normalizeLocationForSearch,
  shouldEnforceStrictUsaRemote,
} from '../utils/jobSearchHelpers';
import { postJsonApi } from '../utils/api';

export { buildAtsQuickSearchUrl };

export interface FindJobsQueryState {
  role: string;
  location: string;
  keywords: string;
  experienceLevel: ExperienceLevel;
  workMode: WorkMode;
}

type FindJobsSortMode = 'match' | 'newest';

interface FindJobsViewProps {
  applicantProfile: ApplicantProfile;
  existingJobs: JobApplication[];
  query: FindJobsQueryState;
  onChangeQuery: (next: FindJobsQueryState) => void;
  searchResponse: JobSearchResponse | null;
  onChangeSearchResponse: (next: JobSearchResponse | null) => void;
  onAnalyzeAndAdd: (item: JobSearchResultItem) => void;
  onViewExistingJob: (jobId: string) => void;
}

const ATS_QUICK_BOARDS = [
  {
    id: 'greenhouse',
    label: 'Greenhouse',
    site: 'boards.greenhouse.io',
  },
  {
    id: 'lever',
    label: 'Lever',
    site: 'jobs.lever.co',
  },
  {
    id: 'ashby',
    label: 'Ashby',
    site: 'jobs.ashbyhq.com',
  },
  {
    id: 'workday',
    label: 'Workday',
    site: 'myworkdayjobs.com',
  },
] as const;

function getPublishedTimestamp(iso?: string): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export function FindJobsView({
  applicantProfile,
  existingJobs,
  query,
  onChangeQuery,
  searchResponse,
  onChangeSearchResponse,
  onAnalyzeAndAdd,
  onViewExistingJob,
}: FindJobsViewProps) {
  const [searching, setSearching] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hideTracked, setHideTracked] = useState(false);
  const [sortBy, setSortBy] = useState<FindJobsSortMode>('match');
  const userManuallySelectedLevelRef = useRef(false);

  const profileReady = hasProfileContent(applicantProfile);
  const detectedLevel = useMemo(
    () => inferExperienceLevelFromProfile(applicantProfile),
    [applicantProfile]
  );

  const strictUsaRemote = useMemo(
    () => shouldEnforceStrictUsaRemote(query.location, applicantProfile.location),
    [query.location, applicantProfile.location]
  );

  // On initial mount (or when a profile loads before manual selection), default Experience Level from profile
  useEffect(() => {
    if (
      !userManuallySelectedLevelRef.current &&
      profileReady &&
      query.experienceLevel === 'all' &&
      detectedLevel !== 'all'
    ) {
      onChangeQuery({
        ...query,
        experienceLevel: detectedLevel,
      });
    }
  }, [profileReady, detectedLevel, query, onChangeQuery]);

  const activeLevelOption = useMemo(
    () =>
      EXPERIENCE_LEVEL_OPTIONS.find((opt) => opt.value === query.experienceLevel) ??
      EXPERIENCE_LEVEL_OPTIONS[0],
    [query.experienceLevel]
  );

  const activeWorkModeOption = useMemo(
    () =>
      WORK_MODE_OPTIONS.find((opt) => opt.value === query.workMode) ?? WORK_MODE_OPTIONS[0],
    [query.workMode]
  );

  const handleAutofillFromProfile = () => {
    const inferredLevel = inferExperienceLevelFromProfile(applicantProfile);
    const inferredRole = inferRoleFromProfile(applicantProfile, inferredLevel);
    const inferredLocation = normalizeLocationForSearch(applicantProfile.location);
    const topSkills = applicantProfile.skills.slice(0, 5).join(', ');
    userManuallySelectedLevelRef.current = false;
    onChangeQuery({
      ...query,
      role: inferredRole,
      location: inferredLocation || query.location,
      keywords: topSkills || query.keywords,
      experienceLevel: inferredLevel,
    });
    setErrorMessage(null);
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedRole = query.role.trim();
    if (trimmedRole.length < 2) {
      setErrorMessage('Enter a target role or title (e.g., Software Engineer Intern).');
      return;
    }

    setSearching(true);
    setErrorMessage(null);

    try {
      const data = await postJsonApi<JobSearchResponse>(
        '/api/jobs/search',
        {
          role: trimmedRole,
          location: query.location.trim(),
          keywords: query.keywords.trim(),
          experienceLevel: query.experienceLevel,
          workMode: query.workMode,
          profileLocation: applicantProfile.location.trim(),
        },
        'Could not search live job postings right now. Please try again.'
      );
      onChangeSearchResponse(data);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Live job search failed. Please try again in a moment.'
      );
    } finally {
      setSearching(false);
    }
  };

  // Locally filter by Experience Level + Work Mode + Strict USA Remote allowlist, score against profile.skills (0 AI quota), and check duplicates
  const evaluatedResults = useMemo(() => {
    if (!searchResponse) return [];
    const items = searchResponse.results
      .map((item) => {
        const levelEval = evaluateJobExperienceLevel(item, query.experienceLevel);
        const workModeAndGeoOk = matchesWorkModeAndGeo(item, query.workMode, strictUsaRemote);
        const skillMatch = matchJobToProfileSkills(item, applicantProfile.skills);
        const duplicate = findDuplicateJob(
          { company: item.company, role: item.title, jobUrl: item.url },
          existingJobs
        );
        return {
          item,
          included: levelEval.included && workModeAndGeoOk,
          levelBoost: levelEval.levelBoost,
          matchCount: skillMatch.matchCount,
          matchedSkills: skillMatch.matchedSkills,
          publishedMs: getPublishedTimestamp(item.postedAt || item.publishedAt),
          duplicate,
        };
      })
      .filter((entry) => entry.included);

    items.sort((a, b) => {
      if (sortBy === 'newest') {
        if (b.publishedMs !== a.publishedMs) return b.publishedMs - a.publishedMs;
        if (b.matchCount !== a.matchCount) return b.matchCount - a.matchCount;
        return b.levelBoost - a.levelBoost;
      }
      // Best Profile Match first (0 AI quota), breaking ties by level priority & recency
      if (b.matchCount !== a.matchCount) return b.matchCount - a.matchCount;
      if (b.levelBoost !== a.levelBoost) return b.levelBoost - a.levelBoost;
      return b.publishedMs - a.publishedMs;
    });

    return items;
  }, [
    searchResponse,
    existingJobs,
    applicantProfile.skills,
    query.experienceLevel,
    query.workMode,
    strictUsaRemote,
    sortBy,
  ]);

  const trackedMatchCount = useMemo(
    () => evaluatedResults.filter((r) => Boolean(r.duplicate)).length,
    [evaluatedResults]
  );

  const visibleResults = useMemo(() => {
    if (!hideTracked) return evaluatedResults;
    return evaluatedResults.filter((r) => !r.duplicate);
  }, [evaluatedResults, hideTracked]);

  const atsSyncSummary = useMemo(() => {
    const parts: string[] = [];
    if (query.experienceLevel !== 'all') parts.push(activeLevelOption.label);
    if (query.workMode === 'remote') parts.push('Remote + USA');
    if (query.workMode === 'onsite') parts.push('On-site / Hybrid (excludes "remote")');
    if (parts.length === 0) {
      return 'Open fresh direct ATS listings, then paste any URL into Add Job';
    }
    return `Synced with ${parts.join(' · ')} · Paste any URL into Add Job`;
  }, [query.experienceLevel, query.workMode, activeLevelOption.label]);

  return (
    <div className="space-y-6">
      {/* Page Header & Search Card */}
      <section className="rounded-xl border border-slate-200/90 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-slate-900 transition-colors duration-150 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Find Live Job Postings
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              100% free live search tailored to your experience level, work mode, and skills (zero AI quota), plus synced ATS quick-search for Greenhouse, Lever, Ashby, and Workday.
            </p>
          </div>

          <button
            type="button"
            onClick={handleAutofillFromProfile}
            disabled={!profileReady}
            title={
              profileReady
                ? 'Auto-fill target role, experience level, location, and top skills from your saved Applicant Profile'
                : 'Save your Applicant Profile first to use auto-fill'
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span>Auto-fill from Profile</span>
          </button>
        </div>

        <form onSubmit={handleSearch} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label
                htmlFor="find-jobs-role"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Role / Title
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                <input
                  id="find-jobs-role"
                  type="text"
                  required
                  value={query.role}
                  onChange={(e) => onChangeQuery({ ...query, role: e.target.value })}
                  placeholder="e.g. Software Engineer"
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="find-jobs-level"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Experience Level
                </label>
                {profileReady &&
                  detectedLevel !== 'all' &&
                  query.experienceLevel === detectedLevel && (
                    <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                      Auto-detected
                    </span>
                  )}
              </div>
              <select
                id="find-jobs-level"
                value={query.experienceLevel}
                onChange={(e) => {
                  userManuallySelectedLevelRef.current = true;
                  onChangeQuery({
                    ...query,
                    experienceLevel: e.target.value as ExperienceLevel,
                  });
                }}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {EXPERIENCE_LEVEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="find-jobs-location"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Location{' '}
                <span className="font-normal text-slate-400 dark:text-slate-500">(optional)</span>
              </label>
              <div className="relative">
                <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                <input
                  id="find-jobs-location"
                  type="text"
                  value={query.location}
                  onChange={(e) => onChangeQuery({ ...query, location: e.target.value })}
                  placeholder="e.g. New York, NY or Remote"
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="find-jobs-keywords"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Keywords / Skills{' '}
                <span className="font-normal text-slate-400 dark:text-slate-500">(optional)</span>
              </label>
              <input
                id="find-jobs-keywords"
                type="text"
                value={query.keywords}
                onChange={(e) => onChangeQuery({ ...query, keywords: e.target.value })}
                placeholder="e.g. React, TypeScript, Python"
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
              />
            </div>
          </div>

          {/* Work Mode Segmented Toggle + Search Submit */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                  Work Mode
                </span>
                <div
                  role="group"
                  aria-label="Work Mode"
                  className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/90 p-0.5 dark:border-slate-700 dark:bg-slate-800/80"
                >
                  {WORK_MODE_OPTIONS.map((opt) => {
                    const active = query.workMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChangeQuery({ ...query, workMode: opt.value })}
                        className={`inline-flex h-8 items-center rounded-md px-2.5 sm:px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {strictUsaRemote && query.workMode !== 'onsite' && (
                <span
                  title="Remote listings are strictly filtered to USA / US / United States or valid US states & cities"
                  className="inline-flex items-center gap-1 rounded-md border border-blue-200/90 bg-blue-50/80 px-2 py-1 text-[11px] font-medium text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300"
                >
                  <Globe className="h-3 w-3 shrink-0" />
                  <span>USA-Only Remote Active</span>
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={searching || query.role.trim().length < 2}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {searching ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Searching Live Postings...</span>
                </>
              ) : (
                <>
                  <Compass className="h-4 w-4" />
                  <span>Search Live Jobs</span>
                </>
              )}
            </button>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {query.workMode === 'onsite'
              ? query.experienceLevel === 'entry' || query.experienceLevel === 'internship'
                ? 'On-site / Hybrid mode queries The Muse & SimplifyJobs feeds by location (skipping remote-only APIs) · 0 AI quota used'
                : 'On-site / Hybrid mode queries The Muse by location (skipping remote-only APIs) · 0 AI quota used'
              : query.experienceLevel === 'entry' || query.experienceLevel === 'internship'
                ? 'Powered by free public feeds (The Muse, SimplifyJobs, Remotive & Jobicy) · Local profile ranking · 0 AI quota used'
                : 'Powered by free public job APIs (The Muse, Remotive & Jobicy) · Local profile ranking · 0 AI quota used'}
          </p>
        </form>

        {/* Smart ATS Quick-Search Links (Greenhouse, Lever, Ashby) synced with Experience Level & Work Mode */}
        <div className="border-t border-slate-200/80 dark:border-slate-800 pt-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Smart ATS Quick-Search on Google
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">{atsSyncSummary}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ATS_QUICK_BOARDS.map((board) => {
              const href = buildAtsQuickSearchUrl({
                site: board.site,
                role: query.role,
                location: query.location,
                keywords: query.keywords,
                experienceLevel: query.experienceLevel,
                workMode: query.workMode,
              });
              return (
                <a
                  key={board.id}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/90 px-3 text-xs font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:bg-blue-500/10 dark:hover:text-blue-300 transition-colors whitespace-nowrap"
                >
                  <span>Search {board.label}</span>
                  <span className="hidden sm:inline font-mono text-[11px] text-slate-400 dark:text-slate-500">
                    ({board.site})
                  </span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                </a>
              );
            })}
          </div>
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
      </section>

      {/* Loading State */}
      {searching && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200/90 bg-white px-6 py-16 text-center dark:border-slate-800 dark:bg-slate-900">
          <Loader2 className="h-7 w-7 animate-spin text-blue-600 dark:text-blue-400" />
          <h3 className="mt-4 text-sm font-semibold text-slate-900 dark:text-white">
            Searching live job boards for &ldquo;{query.role.trim()}&rdquo;
          </h3>
          <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
            Filtering by {activeLevelOption.label} · {activeWorkModeOption.label}
            {strictUsaRemote && query.workMode !== 'onsite' ? ' (USA-only remote)' : ''}, ranking against your saved skills locally, and checking for duplicates.
          </p>
        </div>
      )}

      {/* Results List */}
      {!searching && searchResponse && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-slate-900 dark:text-white font-mono tabular-nums">
                  {evaluatedResults.length}{' '}
                  {evaluatedResults.length === 1 ? 'live posting' : 'live postings'} found
                </span>
                {query.experienceLevel !== 'all' && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-xs font-medium text-blue-700 dark:text-blue-400">
                      {activeLevelOption.label}
                    </span>
                  </>
                )}
                {query.workMode !== 'all' && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {activeWorkModeOption.label}
                    </span>
                  </>
                )}
                {trackedMatchCount > 0 && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono text-xs tabular-nums font-medium text-amber-700 dark:text-amber-400">
                      {trackedMatchCount} already tracked
                    </span>
                  </>
                )}
              </div>
              {searchResponse.querySummary && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {searchResponse.querySummary}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Sort Toggle: Best Profile Match vs Newest */}
              <div
                role="group"
                aria-label="Sort job results"
                className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/90 p-0.5 dark:border-slate-700 dark:bg-slate-800/80"
              >
                <button
                  type="button"
                  onClick={() => setSortBy('match')}
                  aria-pressed={sortBy === 'match'}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    sortBy === 'match'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <ArrowDownWideNarrow className="h-3.5 w-3.5" />
                  <span>Best Match</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSortBy('newest')}
                  aria-pressed={sortBy === 'newest'}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    sortBy === 'newest'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>Newest</span>
                </button>
              </div>

              {trackedMatchCount > 0 && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 select-none">
                  <input
                    type="checkbox"
                    checked={hideTracked}
                    onChange={(e) => setHideTracked(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800"
                  />
                  <span>Hide already tracked</span>
                </label>
              )}
            </div>
          </div>

          {visibleResults.length === 0 ? (
            <div className="rounded-xl border border-slate-200/90 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {evaluatedResults.length > 0
                  ? 'All returned postings are already in your tracker'
                  : `No direct ${
                      query.workMode !== 'all' ? `${activeWorkModeOption.label} ` : ''
                    }${
                      query.experienceLevel !== 'all' ? `${activeLevelOption.label} ` : ''
                    }postings matched that query`}
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {evaluatedResults.length > 0
                  ? 'Uncheck "Hide already tracked" above or broaden your keywords to find new roles.'
                  : 'Try switching Work Mode or Experience Level, or use the Greenhouse, Lever, Ashby, and Workday Quick-Search links above.'}
              </p>
            </div>
          ) : (
            <div className="grid gap-3.5">
              {visibleResults.map(({ item, duplicate, matchCount, matchedSkills }) => {
                const safeUrl = getSafeHttpUrl(item.url);
                const previewSkills = matchedSkills.slice(0, 4);
                const extraSkillsCount = Math.max(0, matchedSkills.length - previewSkills.length);

                return (
                  <article
                    key={item.id}
                    className={`rounded-xl border bg-white p-5 transition-all duration-150 dark:bg-slate-900 ${
                      duplicate
                        ? 'border-amber-200/90 dark:border-amber-500/30'
                        : 'border-slate-200/90 hover:border-slate-300 dark:border-slate-800 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-2 flex-1">
                        {/* Company, Source Board & Location */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                            <Building2 className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                            <span>{item.company}</span>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{item.location}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {item.sourceBoard}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {formatPostedDateAndAge(item.postedAt || item.publishedAt)}
                          </span>
                        </div>

                        {/* Title + Duplicate Guard Badge */}
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-slate-900 dark:text-white break-words">
                            {item.title}
                          </h3>
                          {duplicate && (
                            <span
                              className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap"
                              title={`Matched existing tracker entry by ${
                                duplicate.reason === 'url' ? 'normalized URL' : 'company and title'
                              }`}
                            >
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              <span>
                                {duplicate.existingJob.status !== 'Saved'
                                  ? 'Already Applied'
                                  : 'Already Tracked'}
                              </span>
                            </span>
                          )}
                        </div>

                        {/* Local Profile-Aligned Matched Skills Pill (0 AI quota) */}
                        {matchCount > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/90 bg-emerald-50/90 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                              <span>
                                {matchCount} {matchCount === 1 ? 'skill' : 'skills'} matched:{' '}
                                {previewSkills.join(', ')}
                                {extraSkillsCount > 0 ? ` +${extraSkillsCount}` : ''}
                              </span>
                            </span>
                          </div>
                        )}

                        {item.snippet && (
                          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                            {item.snippet}
                          </p>
                        )}

                        {duplicate && (
                          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-amber-900 dark:text-amber-300/90">
                            <span>In your tracker as</span>
                            <span
                              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-semibold ${getStatusBadgeClasses(
                                duplicate.existingJob.status
                              )}`}
                            >
                              {duplicate.existingJob.status}
                            </span>
                            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {duplicate.existingJob.dateApplied
                                ? `Applied ${formatShortDate(duplicate.existingJob.dateApplied)}`
                                : `Added ${formatShortDate(duplicate.existingJob.dateAdded)}`}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0 sm:flex-col sm:items-end">
                        {duplicate ? (
                          <button
                            type="button"
                            onClick={() => onViewExistingJob(duplicate.existingJob.id)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 text-xs font-medium text-amber-950 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25 transition-colors whitespace-nowrap"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>View in Tracker</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onAnalyzeAndAdd(item)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Analyze &amp; Add</span>
                          </button>
                        )}

                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                          >
                            <span>Open Posting</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Public Job Feed Sources Attribution */}
          {searchResponse.sources.length > 0 && (
            <div className="rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                <Globe className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                <span>Public Job Sources ({searchResponse.sources.length})</span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                {searchResponse.sources.map((src) => {
                  const safeUri = getSafeHttpUrl(src.uri);
                  if (!safeUri) return null;
                  return (
                    <a
                      key={safeUri}
                      href={safeUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-blue-600 hover:underline dark:text-blue-400 max-w-xs truncate"
                    >
                      <span className="truncate">{src.title}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
