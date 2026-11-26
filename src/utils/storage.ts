import {
  ActiveFlagBadge,
  ApplicantProfile,
  DEFAULT_RED_FLAG_SETTINGS,
  DuplicateMatch,
  EMPTY_PROFILE,
  JOB_STATUSES,
  JobApplication,
  JobStatus,
  RedFlagSettings,
} from '../types';

export type ThemeMode = 'light' | 'dark';

export interface WorkspaceBackup {
  version: number;
  exportedAt: string;
  profile: ApplicantProfile;
  jobs: JobApplication[];
  redFlagSettings: RedFlagSettings;
  onboardingDone?: boolean;
  welcomeDismissed?: boolean;
}

const KEYS = {
  PROFILE: 'job_tracker_v1_profile',
  JOBS: 'job_tracker_v1_jobs',
  RED_FLAGS: 'job_tracker_v1_red_flag_settings',
  ONBOARDING_DONE: 'job_tracker_v1_onboarding_done',
  WELCOME_DISMISSED: 'job_tracker_v1_welcome_dismissed',
  THEME: 'job_tracker_v1_theme',
  DEMO_MODE: 'job_tracker_v1_demo_mode',
} as const;

type StorageQuotaListener = (message: string) => void;
const storageQuotaListeners = new Set<StorageQuotaListener>();

export function subscribeStorageQuotaError(listener: StorageQuotaListener): () => void {
  storageQuotaListeners.add(listener);
  return () => {
    storageQuotaListeners.delete(listener);
  };
}

export function isStorageQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014 ||
    (typeof e.message === 'string' && /quota/i.test(e.message))
  );
}

export function safeSetStorageItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    if (isStorageQuotaError(err)) {
      const msg =
        'Your browser storage is full (QuotaExceededError). Export a .json backup now so you do not lose recent changes, then remove older job descriptions to free space.';
      storageQuotaListeners.forEach((listener) => listener(msg));
    }
    return false;
  }
}

export function loadTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(KEYS.THEME);
    if (saved === 'dark' || saved === 'light') return saved;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    ) {
      return 'dark';
    }
  } catch {
    // Ignore storage read error
  }
  return 'light';
}

export function saveTheme(theme: ThemeMode): void {
  safeSetStorageItem(KEYS.THEME, theme);
}

export function loadDemoMode(): boolean {
  try {
    return localStorage.getItem(KEYS.DEMO_MODE) === 'true';
  } catch {
    return false;
  }
}

export function saveDemoMode(active: boolean): boolean {
  return safeSetStorageItem(KEYS.DEMO_MODE, active ? 'true' : 'false');
}

export function loadProfile(): ApplicantProfile {
  try {
    const raw = localStorage.getItem(KEYS.PROFILE);
    if (!raw) return EMPTY_PROFILE;
    const parsed = JSON.parse(raw);
    return {
      ...EMPTY_PROFILE,
      ...parsed,
      skills: Array.isArray(parsed.skills) ? parsed.skills : [],
      education: Array.isArray(parsed.education) ? parsed.education : [],
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      experience: Array.isArray(parsed.experience) ? parsed.experience : [],
    };
  } catch {
    return EMPTY_PROFILE;
  }
}

export function saveProfile(profile: ApplicantProfile): boolean {
  return safeSetStorageItem(KEYS.PROFILE, JSON.stringify(profile));
}

export function loadJobs(): JobApplication[] {
  try {
    const raw = localStorage.getItem(KEYS.JOBS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveJobs(jobs: JobApplication[]): boolean {
  return safeSetStorageItem(KEYS.JOBS, JSON.stringify(jobs));
}

export function loadRedFlagSettings(): RedFlagSettings {
  try {
    const raw = localStorage.getItem(KEYS.RED_FLAGS);
    if (!raw) return DEFAULT_RED_FLAG_SETTINGS;
    return { ...DEFAULT_RED_FLAG_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_RED_FLAG_SETTINGS;
  }
}

export function saveRedFlagSettings(settings: RedFlagSettings): boolean {
  return safeSetStorageItem(KEYS.RED_FLAGS, JSON.stringify(settings));
}

export function loadOnboardingDone(): boolean {
  try {
    return localStorage.getItem(KEYS.ONBOARDING_DONE) === 'true';
  } catch {
    return false;
  }
}

export function saveOnboardingDone(done: boolean): boolean {
  return safeSetStorageItem(KEYS.ONBOARDING_DONE, done ? 'true' : 'false');
}

export function loadWelcomeDismissed(): boolean {
  try {
    return localStorage.getItem(KEYS.WELCOME_DISMISSED) === 'true';
  } catch {
    return false;
  }
}

export function saveWelcomeDismissed(dismissed: boolean): boolean {
  return safeSetStorageItem(KEYS.WELCOME_DISMISSED, dismissed ? 'true' : 'false');
}

export function hasProfileContent(profile: ApplicantProfile): boolean {
  return Boolean(
    profile.fullName.trim() ||
      profile.skills.length > 0 ||
      profile.education.length > 0 ||
      profile.projects.length > 0 ||
      profile.experience.length > 0 ||
      profile.resumeRawText.trim()
  );
}

/**
 * Safely validates external URLs to prevent javascript: or data: URL injection.
 */
export function getSafeHttpUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'not listed') return null;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Normalizes a job URL for reliable duplicate detection by lowercasing the host
 * (without www.), stripping trailing slashes, hash fragments, and ALL query parameters.
 */
export function normalizeJobUrl(rawUrl: string): string {
  const safe = getSafeHttpUrl(rawUrl);
  if (!safe) return '';
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${pathname}`;
  } catch {
    return '';
  }
}

export function normalizeTextKey(val: string): string {
  return val
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Global Duplicate Job Guard helper:
 * Checks existing entries for a matching normalized URL (query params stripped)
 * OR a matching normalized Company + Role/Title (case-insensitive).
 */
export function findDuplicateJob(
  candidate: { company: string; role: string; jobUrl?: string },
  existingJobs: JobApplication[]
): DuplicateMatch | null {
  const candidateUrl = normalizeJobUrl(candidate.jobUrl || '');
  const candidateCompany = normalizeTextKey(candidate.company || '');
  const candidateRole = normalizeTextKey(candidate.role || '');

  for (const job of existingJobs) {
    if (candidateUrl) {
      const existingUrl = normalizeJobUrl(job.jobUrl || '');
      if (existingUrl && existingUrl === candidateUrl) {
        return { existingJob: job, reason: 'url' };
      }
    }

    if (
      candidateCompany &&
      candidateRole &&
      candidateCompany !== 'not listed' &&
      candidateRole !== 'not listed'
    ) {
      const existingCompany = normalizeTextKey(job.company);
      const existingRole = normalizeTextKey(job.role);
      if (existingCompany === candidateCompany && existingRole === candidateRole) {
        return { existingJob: job, reason: 'company_role' };
      }
    }
  }

  return null;
}

/**
 * Classifies every row in a bulk import batch against both existing tracker jobs
 * and earlier rows within the same import batch.
 */
export function classifyBulkImportDuplicates(
  drafts: import('../types').ImportedJobDraft[],
  existingJobs: JobApplication[]
): import('../types').ClassifiedImportRow[] {
  const seenUrls = new Map<string, number>();
  const seenCompanyRoles = new Map<string, number>();

  return drafts.map((draft, idx) => {
    const trackerDup = findDuplicateJob(
      { company: draft.company, role: draft.role, jobUrl: draft.jobUrl },
      existingJobs
    );
    if (trackerDup) {
      return {
        draft,
        duplicate: {
          source: 'tracker',
          existingJob: trackerDup.existingJob,
          reason: trackerDup.reason,
        },
      };
    }

    const normUrl = normalizeJobUrl(draft.jobUrl || '');
    const normCompany = normalizeTextKey(draft.company || '');
    const normRole = normalizeTextKey(draft.role || '');
    const companyRoleKey =
      normCompany &&
      normRole &&
      normCompany !== 'not listed' &&
      normRole !== 'not listed'
        ? `${normCompany}||${normRole}`
        : '';

    if (normUrl && seenUrls.has(normUrl)) {
      return {
        draft,
        duplicate: {
          source: 'batch',
          firstRowIndex: seenUrls.get(normUrl)!,
          reason: 'url',
        },
      };
    }

    if (companyRoleKey && seenCompanyRoles.has(companyRoleKey)) {
      return {
        draft,
        duplicate: {
          source: 'batch',
          firstRowIndex: seenCompanyRoles.get(companyRoleKey)!,
          reason: 'company_role',
        },
      };
    }

    if (normUrl) seenUrls.set(normUrl, idx);
    if (companyRoleKey) seenCompanyRoles.set(companyRoleKey, idx);

    return {
      draft,
      duplicate: null,
    };
  });
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Safely sanitizes dynamic customFields objects to prevent prototype pollution
 * and remove empty keys/values.
 */
export function sanitizeCustomFields(
  raw: unknown
): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const result: Record<string, string> = {};
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
    const key = rawKey.trim().slice(0, 80);
    if (!key || UNSAFE_OBJECT_KEYS.has(key.toLowerCase())) continue;
    const val =
      rawVal === null || rawVal === undefined
        ? ''
        : typeof rawVal === 'string'
          ? rawVal.trim()
          : String(rawVal).trim();
    if (!val) continue;
    result[key] = val.slice(0, 1000);
    count += 1;
    if (count >= 50) break;
  }
  return count > 0 ? result : undefined;
}

/**
 * Smart status normalization with metadata:
 * Maps common tracker variations into canonical JobStatus values and flags unknown
 * non-empty labels so callers can default to "Applied" while preserving the original label in notes.
 */
export function normalizeImportedStatusWithMeta(rawStatus: unknown): {
  status: JobStatus;
  wasUnknown: boolean;
  originalLabel: string;
} {
  if (typeof rawStatus !== 'string') {
    return { status: 'Applied', wasUnknown: false, originalLabel: '' };
  }
  const originalLabel = rawStatus.trim();
  if (!originalLabel) {
    return { status: 'Applied', wasUnknown: false, originalLabel: '' };
  }

  const cleaned = originalLabel.toLowerCase();

  const exactMatch = JOB_STATUSES.find((s) => s.toLowerCase() === cleaned);
  if (exactMatch) {
    return { status: exactMatch, wasUnknown: false, originalLabel };
  }

  if (/\b(offer|offered|accepted|signed|verbal offer|written offer|negotiating)\b/.test(cleaned)) {
    return { status: 'Offer', wasUnknown: false, originalLabel };
  }
  if (
    /\b(reject|rejected|declined|denied|ghosted|no response|no longer|closed|expired|withdrew|withdrawn|not selected|unsuccessful|passed|archived)\b/.test(
      cleaned
    )
  ) {
    return { status: 'Rejected', wasUnknown: false, originalLabel };
  }
  if (
    /\b(interview|interviewing|phone screen|phone call|recruiter screen|recruiter call|screening|technical screen|tech screen|onsite|on-site|virtual onsite|final round|final|hiring manager|\bhm\b|superday|panel|round\s*\d|\d(?:st|nd|rd|th)\s*round)\b/.test(
      cleaned
    )
  ) {
    return { status: 'Interview', wasUnknown: false, originalLabel };
  }
  if (
    /\b(oa|online assessment|assessment|coding challenge|coding test|hackerrank|codesignal|codility|hirevue|karat|take[- ]?home|technical test|test)\b/.test(
      cleaned
    )
  ) {
    return { status: 'OA / Assessment', wasUnknown: false, originalLabel };
  }
  if (
    /\b(saved|wishlist|interested|to apply|not applied|bookmark|bookmarked|draft|backlog|watching)\b/.test(
      cleaned
    )
  ) {
    return { status: 'Saved', wasUnknown: false, originalLabel };
  }
  if (
    /\b(applied|submitted|sent|in review|under review|application received|completed|pending review)\b/.test(
      cleaned
    )
  ) {
    return { status: 'Applied', wasUnknown: false, originalLabel };
  }

  // Unknown non-empty status label -> default to Applied and keep original label in notes
  return { status: 'Applied', wasUnknown: true, originalLabel };
}

/**
 * Maps messy spreadsheet / note status labels onto canonical JobStatus values.
 */
export function normalizeImportedStatus(rawStatus: unknown): JobStatus {
  return normalizeImportedStatusWithMeta(rawStatus).status;
}

/**
 * Parses Date objects, Excel serial numbers, or common date strings into an ISO string.
 */
export function parseFlexibleDateToIso(rawValue: unknown): string | null {
  if (rawValue === null || rawValue === undefined || rawValue === '') return null;

  if (rawValue instanceof Date) {
    if (!Number.isNaN(rawValue.getTime())) {
      return rawValue.toISOString();
    }
    return null;
  }

  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    // Excel serial date number (e.g., 45500 -> ~2024)
    if (rawValue > 20000 && rawValue < 80000) {
      const utcMs = Math.round((rawValue - 25569) * 86400 * 1000);
      const date = new Date(utcMs);
      if (!Number.isNaN(date.getTime())) {
        return date.toISOString();
      }
    }
    return null;
  }

  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed || trimmed.toLowerCase() === 'not listed' || trimmed.toLowerCase() === 'n/a') {
      return null;
    }
    // Handle YYYY-MM-DD directly as local noon to avoid timezone day-shift
    const isoDateOnly = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (isoDateOnly) {
      const dt = new Date(
        Number(isoDateOnly[1]),
        Number(isoDateOnly[2]) - 1,
        Number(isoDateOnly[3]),
        12,
        0,
        0
      );
      if (!Number.isNaN(dt.getTime())) return dt.toISOString();
    }

    // Handle MM/DD or MM/DD/YY or MM/DD/YYYY
    const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
    if (slashMatch) {
      const month = Number(slashMatch[1]);
      const day = Number(slashMatch[2]);
      let year = slashMatch[3] ? Number(slashMatch[3]) : new Date().getFullYear();
      if (year < 100) year += 2000;
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        const dt = new Date(year, month - 1, day, 12, 0, 0);
        if (!Number.isNaN(dt.getTime())) return dt.toISOString();
      }
    }

    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2000 && parsed.getFullYear() <= 2100) {
      return parsed.toISOString();
    }
  }

  return null;
}

/**
 * Computes active red-flag badges and whether a job should be hidden under current settings.
 */
export function evaluateJobRedFlags(
  job: Pick<JobApplication, 'salaryRange' | 'redFlags'>,
  settings: RedFlagSettings
): { badges: ActiveFlagBadge[]; isHidden: boolean } {
  const badges: ActiveFlagBadge[] = [];
  let isHidden = false;

  const isNoSalary =
    job.redFlags.noSalary ||
    !job.salaryRange ||
    job.salaryRange.trim().toLowerCase() === 'not listed';

  if (isNoSalary) {
    if (settings.noSalary === 'hide') {
      isHidden = true;
    } else if (settings.noSalary === 'flag') {
      badges.push({
        key: 'noSalary',
        label: 'No salary listed',
        detail: 'Compensation range was not explicitly stated in this job posting.',
        severity: 'amber',
      });
    }
  }

  if (job.redFlags.staffingAgency) {
    if (settings.staffingAgency === 'hide') {
      isHidden = true;
    } else if (settings.staffingAgency === 'flag') {
      badges.push({
        key: 'staffingAgency',
        label: 'Staffing agency',
        detail:
          job.redFlags.staffingReason ||
          'Posting appears to be from a third-party staffing or recruiting firm.',
        severity: 'orange',
      });
    }
  }

  if (job.redFlags.scamSignals) {
    if (settings.scamSignals === 'hide') {
      isHidden = true;
    } else if (settings.scamSignals === 'flag') {
      badges.push({
        key: 'scamSignals',
        label: 'Scam signal',
        detail:
          job.redFlags.scamReasons.length > 0
            ? job.redFlags.scamReasons.join(' ')
            : 'Posting contains potential fake or scam indicators.',
        severity: 'red',
      });
    }
  }

  return { badges, isHidden };
}

/**
 * Calculates whole calendar days elapsed from an ISO date string to today.
 */
export function getDaysSince(isoDate: string | null | undefined): number | null {
  if (!isoDate) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  const startOfThen = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffMs = startOfToday.getTime() - startOfThen.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

export function formatDaysLabel(days: number | null): string {
  if (days === null) return '—';
  if (days === 0) return 'Today';
  if (days === 1) return '1 day';
  return `${days} days`;
}

export function formatShortDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function getStatusBadgeClasses(status: JobStatus): string {
  switch (status) {
    case 'Saved':
      return 'bg-slate-100 text-slate-700 border-slate-200/90 dark:bg-slate-800/90 dark:text-slate-200 dark:border-slate-700';
    case 'Applied':
      return 'bg-blue-50 text-blue-700 border-blue-200/90 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30';
    case 'OA / Assessment':
      return 'bg-amber-50 text-amber-800 border-amber-200/90 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30';
    case 'Interview':
      return 'bg-violet-50 text-violet-700 border-violet-200/90 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30';
    case 'Offer':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200/90 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30';
    case 'Rejected':
      return 'bg-rose-50 text-rose-700 border-rose-200/90 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30';
  }
}

/**
 * Neutralizes spreadsheet formula injection and properly escapes RFC-4180 CSV fields.
 */
function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportJobsToCsv(jobs: JobApplication[], settings: RedFlagSettings): void {
  const headers = [
    'Company',
    'Role',
    'Status',
    'Match Score (%)',
    'Location',
    'Salary Range',
    'Application Deadline',
    'Job URL',
    'Date Applied',
    'Last Status Change',
    'Days Since Applied',
    'Days in Current Stage',
    'Red Flags',
    'Matched Skills',
    'Missing Skills',
    'Required Skills',
    'Notes',
  ];

  const rows = jobs.map((job) => {
    const daysApplied = getDaysSince(job.dateApplied);
    const daysInStage = getDaysSince(job.lastStatusChange);
    const { badges } = evaluateJobRedFlags(job, settings);
    const flagSummary = badges.map((b) => `${b.label}: ${b.detail}`).join(' | ');

    return [
      job.company,
      job.role,
      job.status,
      job.matchScore,
      job.location,
      job.salaryRange,
      job.applicationDeadline,
      job.jobUrl || 'Not listed',
      job.dateApplied ? formatShortDate(job.dateApplied) : 'Not applied',
      formatShortDate(job.lastStatusChange),
      daysApplied !== null ? daysApplied : '',
      daysInStage !== null ? daysInStage : '',
      flagSummary || 'None',
      job.matchedSkills.join('; '),
      job.missingSkills.join('; '),
      job.requiredSkills.join('; '),
      job.notes,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csvContent = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const today = new Date().toISOString().slice(0, 10);
  const link = document.createElement('a');
  link.href = url;
  link.download = `job-applications-${today}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function serializeWorkspaceBackup(params: {
  profile: ApplicantProfile;
  jobs: JobApplication[];
  redFlagSettings: RedFlagSettings;
  onboardingDone: boolean;
  welcomeDismissed: boolean;
}): string {
  const backup: WorkspaceBackup = {
    version: 1,
    exportedAt: new Date().toISOString(),
    profile: params.profile,
    jobs: params.jobs,
    redFlagSettings: params.redFlagSettings,
    onboardingDone: params.onboardingDone,
    welcomeDismissed: params.welcomeDismissed,
  };
  return JSON.stringify(backup, null, 2);
}

export function exportWorkspaceToJson(params: {
  profile: ApplicantProfile;
  jobs: JobApplication[];
  redFlagSettings: RedFlagSettings;
  onboardingDone: boolean;
  welcomeDismissed: boolean;
}): string {
  const jsonString = serializeWorkspaceBackup(params);
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const today = new Date().toISOString().slice(0, 10);
  const filename = `job-tracker-workspace-${today}.json`;
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return filename;
}

function normalizeStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of val) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function parseWorkspaceBackupJson(
  rawText: string
): { ok: true; data: WorkspaceBackup } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Invalid backup file: expected a JSON object.' };
    }

    const rawProfile = parsed.profile;
    const rawJobs = parsed.jobs;

    if (!rawProfile && !Array.isArray(rawJobs)) {
      return {
        ok: false,
        error: 'This file does not look like a workspace backup (missing profile and jobs data).',
      };
    }

    const pObj =
      rawProfile && typeof rawProfile === 'object' && !Array.isArray(rawProfile)
        ? (rawProfile as Record<string, unknown>)
        : {};

    const normalizedProfile: ApplicantProfile = {
      ...EMPTY_PROFILE,
      fullName: typeof pObj.fullName === 'string' ? pObj.fullName : '',
      email: typeof pObj.email === 'string' ? pObj.email : '',
      phone: typeof pObj.phone === 'string' ? pObj.phone : '',
      location: typeof pObj.location === 'string' ? pObj.location : '',
      graduationDate: typeof pObj.graduationDate === 'string' ? pObj.graduationDate : '',
      workAuthorization: typeof pObj.workAuthorization === 'string' ? pObj.workAuthorization : '',
      linkedinUrl: typeof pObj.linkedinUrl === 'string' ? pObj.linkedinUrl : '',
      githubUrl: typeof pObj.githubUrl === 'string' ? pObj.githubUrl : '',
      portfolioUrl: typeof pObj.portfolioUrl === 'string' ? pObj.portfolioUrl : '',
      resumeRawText: typeof pObj.resumeRawText === 'string' ? pObj.resumeRawText : '',
      skills: normalizeStringArray(pObj.skills),
      education: Array.isArray(pObj.education)
        ? pObj.education.map((ed) => {
            const e = (ed || {}) as Record<string, unknown>;
            return {
              id: typeof e.id === 'string' && e.id ? e.id : generateId(),
              school: typeof e.school === 'string' ? e.school : '',
              degree: typeof e.degree === 'string' ? e.degree : '',
              field: typeof e.field === 'string' ? e.field : '',
              graduationDate: typeof e.graduationDate === 'string' ? e.graduationDate : '',
              details: typeof e.details === 'string' ? e.details : '',
            };
          })
        : [],
      projects: Array.isArray(pObj.projects)
        ? pObj.projects.map((proj) => {
            const pr = (proj || {}) as Record<string, unknown>;
            return {
              id: typeof pr.id === 'string' && pr.id ? pr.id : generateId(),
              name: typeof pr.name === 'string' ? pr.name : '',
              technologies: normalizeStringArray(pr.technologies),
              description: typeof pr.description === 'string' ? pr.description : '',
            };
          })
        : [],
      experience: Array.isArray(pObj.experience)
        ? pObj.experience.map((exp) => {
            const ex = (exp || {}) as Record<string, unknown>;
            return {
              id: typeof ex.id === 'string' && ex.id ? ex.id : generateId(),
              company: typeof ex.company === 'string' ? ex.company : '',
              role: typeof ex.role === 'string' ? ex.role : '',
              duration: typeof ex.duration === 'string' ? ex.duration : '',
              highlights: Array.isArray(ex.highlights)
                ? ex.highlights.filter((h): h is string => typeof h === 'string')
                : [],
            };
          })
        : [],
      updatedAt:
        typeof pObj.updatedAt === 'string' ? pObj.updatedAt : new Date().toISOString(),
    };

    const validStatuses = new Set<string>(JOB_STATUSES);
    const nowIso = new Date().toISOString();

    const normalizedJobs: JobApplication[] = Array.isArray(rawJobs)
      ? rawJobs
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((j) => {
            const rf =
              j.redFlags && typeof j.redFlags === 'object'
                ? (j.redFlags as Record<string, unknown>)
                : {};
            const salaryRange =
              typeof j.salaryRange === 'string' && j.salaryRange.trim()
                ? j.salaryRange
                : 'Not listed';
            const statusCandidate = typeof j.status === 'string' ? j.status : 'Saved';
            const status: JobStatus = validStatuses.has(statusCandidate)
              ? (statusCandidate as JobStatus)
              : 'Saved';
            const matchScore =
              typeof j.matchScore === 'number' && Number.isFinite(j.matchScore)
                ? Math.min(100, Math.max(0, Math.round(j.matchScore)))
                : 0;

            return {
              id: typeof j.id === 'string' && j.id ? j.id : generateId(),
              company:
                typeof j.company === 'string' && j.company.trim() ? j.company : 'Not listed',
              role: typeof j.role === 'string' && j.role.trim() ? j.role : 'Not listed',
              location:
                typeof j.location === 'string' && j.location.trim() ? j.location : 'Not listed',
              salaryRange,
              applicationDeadline:
                typeof j.applicationDeadline === 'string' && j.applicationDeadline.trim()
                  ? j.applicationDeadline
                  : 'Not listed',
              requiredSkills: normalizeStringArray(j.requiredSkills),
              jobUrl:
                typeof j.jobUrl === 'string' && j.jobUrl.trim() ? j.jobUrl : 'Not listed',
              rawDescription: typeof j.rawDescription === 'string' ? j.rawDescription : '',
              status,
              dateAdded: typeof j.dateAdded === 'string' && j.dateAdded ? j.dateAdded : nowIso,
              dateApplied: typeof j.dateApplied === 'string' ? j.dateApplied : null,
              lastStatusChange:
                typeof j.lastStatusChange === 'string' && j.lastStatusChange
                  ? j.lastStatusChange
                  : nowIso,
              matchScore,
              matchedSkills: normalizeStringArray(j.matchedSkills),
              missingSkills: normalizeStringArray(j.missingSkills),
              tailoredBullets: Array.isArray(j.tailoredBullets)
                ? j.tailoredBullets.filter((b): b is string => typeof b === 'string')
                : [],
              profileWasEmpty: Boolean(j.profileWasEmpty),
              redFlags: {
                noSalary:
                  typeof rf.noSalary === 'boolean'
                    ? rf.noSalary
                    : salaryRange.toLowerCase() === 'not listed',
                staffingAgency: Boolean(rf.staffingAgency),
                staffingReason: typeof rf.staffingReason === 'string' ? rf.staffingReason : '',
                scamSignals: Boolean(rf.scamSignals),
                scamReasons: Array.isArray(rf.scamReasons)
                  ? rf.scamReasons.filter((r): r is string => typeof r === 'string')
                  : [],
              },
              notes: typeof j.notes === 'string' ? j.notes : '',
              customFields: sanitizeCustomFields(j.customFields),
            };
          })
      : [];

    const validModes = new Set(['flag', 'hide', 'off']);
    const rawRfSettings =
      parsed.redFlagSettings && typeof parsed.redFlagSettings === 'object'
        ? (parsed.redFlagSettings as Record<string, unknown>)
        : {};
    const normalizedRedFlagSettings: RedFlagSettings = {
      noSalary:
        typeof rawRfSettings.noSalary === 'string' && validModes.has(rawRfSettings.noSalary)
          ? (rawRfSettings.noSalary as RedFlagSettings['noSalary'])
          : DEFAULT_RED_FLAG_SETTINGS.noSalary,
      staffingAgency:
        typeof rawRfSettings.staffingAgency === 'string' &&
        validModes.has(rawRfSettings.staffingAgency)
          ? (rawRfSettings.staffingAgency as RedFlagSettings['staffingAgency'])
          : DEFAULT_RED_FLAG_SETTINGS.staffingAgency,
      scamSignals:
        typeof rawRfSettings.scamSignals === 'string' && validModes.has(rawRfSettings.scamSignals)
          ? (rawRfSettings.scamSignals as RedFlagSettings['scamSignals'])
          : DEFAULT_RED_FLAG_SETTINGS.scamSignals,
    };

    return {
      ok: true,
      data: {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        exportedAt:
          typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
        profile: normalizedProfile,
        jobs: normalizedJobs,
        redFlagSettings: normalizedRedFlagSettings,
        onboardingDone:
          typeof parsed.onboardingDone === 'boolean' ? parsed.onboardingDone : true,
        welcomeDismissed:
          typeof parsed.welcomeDismissed === 'boolean' ? parsed.welcomeDismissed : undefined,
      },
    };
  } catch {
    return {
      ok: false,
      error: 'Could not read that file. Please choose a valid .json workspace backup.',
    };
  }
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
