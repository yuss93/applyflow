/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Compass,
  Download,
  FileSpreadsheet,
  Menu,
  Moon,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sun,
  Upload,
  User,
  X,
} from 'lucide-react';
import {
  ApplicantProfile,
  EMPTY_PROFILE,
  JobApplication,
  JobSearchResponse,
  JobSearchResultItem,
  JobStatus,
  RedFlagSettings,
} from './types';
import {
  ThemeMode,
  exportJobsToCsv,
  exportWorkspaceToJson,
  hasProfileContent,
  loadDemoMode,
  loadJobs,
  loadOnboardingDone,
  loadProfile,
  loadRedFlagSettings,
  loadTheme,
  loadWelcomeDismissed,
  parseWorkspaceBackupJson,
  saveDemoMode,
  saveJobs,
  saveOnboardingDone,
  saveProfile,
  saveRedFlagSettings,
  saveTheme,
  saveWelcomeDismissed,
  subscribeStorageQuotaError,
} from './utils/storage';
import { createDemoWorkspace } from './utils/demoData';
import { inferExperienceLevelFromProfile } from './utils/jobSearchHelpers';
import { mergeUniqueSkills } from './utils/skillsAndMatch';
import { OnboardingView } from './components/OnboardingView';
import { TrackerDashboard } from './components/TrackerDashboard';
import { ProfileEditor } from './components/ProfileEditor';
import { AddJobModal } from './components/AddJobModal';
import { JobDetailDrawer } from './components/JobDetailDrawer';
import { ImportTrackerModal } from './components/ImportTrackerModal';
import { FindJobsQueryState, FindJobsView } from './components/FindJobsView';

type ActiveTab = 'tracker' | 'find-jobs' | 'profile';

interface WorkspaceNotice {
  type: 'success' | 'error';
  message: string;
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  const [profile, setProfile] = useState<ApplicantProfile>(() => loadProfile());
  const [jobs, setJobs] = useState<JobApplication[]>(() => loadJobs());
  const [redFlagSettings, setRedFlagSettings] = useState<RedFlagSettings>(() =>
    loadRedFlagSettings()
  );
  const [onboardingDone, setOnboardingDone] = useState<boolean>(() => {
    const savedFlag = loadOnboardingDone();
    if (savedFlag) return true;
    return hasProfileContent(loadProfile()) || loadJobs().length > 0;
  });
  const [welcomeDismissed, setWelcomeDismissed] = useState<boolean>(() =>
    loadWelcomeDismissed()
  );
  const [demoMode, setDemoMode] = useState<boolean>(() => loadDemoMode());
  const [storageQuotaError, setStorageQuotaError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('tracker');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isAddJobOpen, setIsAddJobOpen] = useState(false);
  const [addJobPrefillUrl, setAddJobPrefillUrl] = useState<string | null>(null);
  const [addJobAutoAnalyze, setAddJobAutoAnalyze] = useState(false);
  const [isImportTrackerOpen, setIsImportTrackerOpen] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [workspaceNotice, setWorkspaceNotice] = useState<WorkspaceNotice | null>(null);
  const [findJobsQuery, setFindJobsQuery] = useState<FindJobsQueryState>(() => ({
    role: '',
    location: '',
    keywords: '',
    experienceLevel: inferExperienceLevelFromProfile(loadProfile()),
    workMode: 'all',
  }));
  const [findJobsResponse, setFindJobsResponse] = useState<JobSearchResponse | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    return subscribeStorageQuotaError((message) => {
      setStorageQuotaError(message);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const showWorkspaceNotice = (notice: WorkspaceNotice) => {
    setWorkspaceNotice(notice);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setWorkspaceNotice(null);
    }, 5000);
  };

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const selectedJob = jobs.find((j) => j.id === selectedJobId) ?? null;

  const handleSaveProfile = (updated: ApplicantProfile) => {
    setProfile(updated);
    saveProfile(updated);
    if (!onboardingDone) {
      setOnboardingDone(true);
      saveOnboardingDone(true);
    }
  };

  const handleAddSkillsToProfile = (newSkills: string[]) => {
    if (newSkills.length === 0) return;
    setProfile((prev) => {
      const { merged, added } = mergeUniqueSkills(prev.skills, newSkills);
      if (added.length === 0) return prev;
      const updated: ApplicantProfile = {
        ...prev,
        skills: merged,
        updatedAt: new Date().toISOString(),
      };
      saveProfile(updated);
      return updated;
    });
  };

  const handleSkipOnboarding = () => {
    setOnboardingDone(true);
    saveOnboardingDone(true);
  };

  const handleLoadDemoData = () => {
    const { profile: demoProfile, jobs: demoJobs } = createDemoWorkspace();
    saveProfile(demoProfile);
    saveJobs(demoJobs);
    saveOnboardingDone(true);
    saveWelcomeDismissed(true);
    saveDemoMode(true);

    setProfile(demoProfile);
    setJobs(demoJobs);
    setOnboardingDone(true);
    setWelcomeDismissed(true);
    setDemoMode(true);
    setSelectedJobId(null);
    setFindJobsQuery((prev) => ({
      ...prev,
      experienceLevel: inferExperienceLevelFromProfile(demoProfile),
    }));
    setActiveTab('tracker');

    showWorkspaceNotice({
      type: 'success',
      message: `Demo Mode loaded with ${demoProfile.fullName}'s profile and ${demoJobs.length} sample jobs across all stages.`,
    });
  };

  const handleClearDemoData = () => {
    saveProfile(EMPTY_PROFILE);
    saveJobs([]);
    saveDemoMode(false);
    saveWelcomeDismissed(false);

    setProfile(EMPTY_PROFILE);
    setJobs([]);
    setDemoMode(false);
    setWelcomeDismissed(false);
    setSelectedJobId(null);
    setFindJobsQuery((prev) => ({
      ...prev,
      experienceLevel: 'all',
    }));
    setActiveTab('tracker');

    showWorkspaceNotice({
      type: 'success',
      message: 'Demo data cleared. Your workspace is ready for your own resume and applications.',
    });
  };

  const handleDismissWelcome = () => {
    setWelcomeDismissed(true);
    saveWelcomeDismissed(true);
  };

  const handleUpdateRedFlagSettings = (next: RedFlagSettings) => {
    setRedFlagSettings(next);
    saveRedFlagSettings(next);
  };

  const handleAddJob = (newJob: JobApplication) => {
    setJobs((prev) => {
      const next = [newJob, ...prev];
      saveJobs(next);
      return next;
    });
    setActiveTab('tracker');
  };

  const handleImportTrackerJobs = (
    importedJobs: JobApplication[],
    skippedDuplicatesCount: number
  ) => {
    if (importedJobs.length === 0) return;
    setJobs((prev) => {
      const next = [...importedJobs, ...prev];
      saveJobs(next);
      return next;
    });
    setActiveTab('tracker');
    const skippedSuffix =
      skippedDuplicatesCount > 0
        ? ` (${skippedDuplicatesCount} ${
            skippedDuplicatesCount === 1 ? 'duplicate' : 'duplicates'
          } skipped)`
        : '';
    showWorkspaceNotice({
      type: 'success',
      message: `Imported ${importedJobs.length} ${
        importedJobs.length === 1 ? 'job' : 'jobs'
      } into your tracker${skippedSuffix}.`,
    });
  };

  const handleUpdateJob = (updated: JobApplication) => {
    setJobs((prev) => {
      const next = prev.map((j) => (j.id === updated.id ? updated : j));
      saveJobs(next);
      return next;
    });
  };

  const handleUpdateJobStatus = (jobId: string, status: JobStatus) => {
    const nowIso = new Date().toISOString();
    setJobs((prev) => {
      const next = prev.map((job) => {
        if (job.id !== jobId || job.status === status) return job;
        return {
          ...job,
          status,
          dateApplied: job.dateApplied || (status !== 'Saved' ? nowIso : null),
          lastStatusChange: nowIso,
        };
      });
      saveJobs(next);
      return next;
    });
  };

  const handleDeleteJob = (jobId: string) => {
    setJobs((prev) => {
      const next = prev.filter((j) => j.id !== jobId);
      saveJobs(next);
      return next;
    });
    if (selectedJobId === jobId) {
      setSelectedJobId(null);
    }
  };

  const handleOpenAddJobBlank = () => {
    setAddJobPrefillUrl(null);
    setAddJobAutoAnalyze(false);
    setIsAddJobOpen(true);
  };

  const handleAnalyzeFoundJob = (item: JobSearchResultItem) => {
    setAddJobPrefillUrl(item.url);
    setAddJobAutoAnalyze(true);
    setIsAddJobOpen(true);
  };

  const handleCloseAddJob = () => {
    setIsAddJobOpen(false);
    setAddJobPrefillUrl(null);
    setAddJobAutoAnalyze(false);
  };

  const handleExportCsv = () => {
    exportJobsToCsv(jobs, redFlagSettings);
  };

  const handleExportWorkspace = () => {
    const filename = exportWorkspaceToJson({
      profile,
      jobs,
      redFlagSettings,
      onboardingDone,
      welcomeDismissed,
    });
    showWorkspaceNotice({
      type: 'success',
      message: `Exported ${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'} and your Applicant Profile to ${filename}.`,
    });
  };

  const triggerImportWorkspace = () => {
    importInputRef.current?.click();
  };

  const handleImportWorkspaceFile = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (file.size > 15 * 1024 * 1024) {
      showWorkspaceNotice({
        type: 'error',
        message: 'Backup file is too large (maximum 15 MB).',
      });
      return;
    }

    try {
      const rawText = await file.text();
      const parsed = parseWorkspaceBackupJson(rawText);
      if (parsed.ok === false) {
        showWorkspaceNotice({
          type: 'error',
          message: parsed.error,
        });
        return;
      }

      const {
        profile: restoredProfile,
        jobs: restoredJobs,
        redFlagSettings: restoredRedFlags,
        welcomeDismissed: restoredWelcomeDismissed,
      } = parsed.data;

      // Persist immediately to localStorage and refresh all React state
      saveProfile(restoredProfile);
      saveJobs(restoredJobs);
      saveRedFlagSettings(restoredRedFlags);
      saveOnboardingDone(true);
      saveDemoMode(false);
      const nextWelcomeDismissed =
        restoredWelcomeDismissed ?? (restoredJobs.length > 0 || hasProfileContent(restoredProfile));
      saveWelcomeDismissed(nextWelcomeDismissed);

      setProfile(restoredProfile);
      setJobs(restoredJobs);
      setRedFlagSettings(restoredRedFlags);
      setOnboardingDone(true);
      setDemoMode(false);
      setWelcomeDismissed(nextWelcomeDismissed);
      setStorageQuotaError(null);
      setSelectedJobId(null);
      setActiveTab('tracker');

      showWorkspaceNotice({
        type: 'success',
        message: `Workspace restored: ${restoredJobs.length} ${
          restoredJobs.length === 1 ? 'job' : 'jobs'
        } and ${restoredProfile.skills.length} profile ${
          restoredProfile.skills.length === 1 ? 'skill' : 'skills'
        } loaded.`,
      });
    } catch {
      showWorkspaceNotice({
        type: 'error',
        message: 'Could not read the selected .json file. Please try again.',
      });
    }
  };

  const hiddenImportInput = (
    <input
      ref={importInputRef}
      type="file"
      accept=".json,application/json"
      onChange={handleImportWorkspaceFile}
      className="hidden"
    />
  );

  if (!onboardingDone) {
    return (
      <>
        {hiddenImportInput}
        <OnboardingView
          profile={profile}
          theme={theme}
          onToggleTheme={toggleTheme}
          onImportWorkspace={triggerImportWorkspace}
          onLoadDemoData={handleLoadDemoData}
          importError={workspaceNotice?.type === 'error' ? workspaceNotice.message : null}
          onComplete={(saved) => {
            handleSaveProfile(saved);
            setActiveTab('tracker');
          }}
          onSkip={handleSkipOnboarding}
        />
      </>
    );
  }

  const profileReady = hasProfileContent(profile);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex transition-colors duration-150">
      {hiddenImportInput}

      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Workspace Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200/90 bg-white dark:border-slate-800 dark:bg-slate-900 transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200/90 dark:border-slate-800 px-5">
          <button
            type="button"
            onClick={() => {
              setActiveTab('tracker');
              setMobileMenuOpen(false);
            }}
            className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-white text-left leading-tight hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
          >
            Internship &amp; Job Tracker
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white lg:hidden transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Main navigation">
          <button
            type="button"
            onClick={() => {
              setActiveTab('tracker');
              setMobileMenuOpen(false);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
              activeTab === 'tracker'
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Briefcase
                className={`h-4 w-4 ${
                  activeTab === 'tracker'
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
              <span>Application Tracker</span>
            </span>
            <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {jobs.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('find-jobs');
              setMobileMenuOpen(false);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
              activeTab === 'find-jobs'
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <Compass
                className={`h-4 w-4 ${
                  activeTab === 'find-jobs'
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
              <span>Find Jobs</span>
            </span>
            {findJobsResponse && findJobsResponse.results.length > 0 && (
              <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {findJobsResponse.results.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('profile');
              setMobileMenuOpen(false);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
              activeTab === 'profile'
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <User
                className={`h-4 w-4 ${
                  activeTab === 'profile'
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
              <span>Applicant Profile</span>
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-400 dark:text-slate-500">
              {profileReady ? `${profile.skills.length} skills` : 'Empty'}
            </span>
          </button>
        </nav>

        {/* Sidebar Footer: Local Storage & Spreadsheet CSV Export */}
        <div className="border-t border-slate-200/90 dark:border-slate-800 p-4 space-y-3">
          <div className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            <ShieldCheck className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500 mt-0.5" />
            <span>Saved privately in your browser&apos;s local storage.</span>
          </div>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                setIsImportTrackerOpen(true);
                setMobileMenuOpen(false);
              }}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:border-slate-600 transition-colors whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import Tracker (.xlsx / Notes)</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={jobs.length === 0}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:border-slate-600 transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Export Table to CSV</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Header Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 sm:gap-4 border-b border-slate-200/90 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/95 px-3 sm:px-6 lg:px-8 transition-colors duration-150">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 lg:hidden shrink-0 transition-colors"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden md:inline text-slate-400 dark:text-slate-500 whitespace-nowrap">
                Workspace
              </span>
              <span
                className="hidden md:inline text-slate-300 dark:text-slate-700"
                aria-hidden="true"
              >
                /
              </span>
              <h1 className="truncate font-semibold text-slate-900 dark:text-white">
                {activeTab === 'tracker'
                  ? 'Applications'
                  : activeTab === 'find-jobs'
                    ? 'Find Jobs'
                    : 'Applicant Profile'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {demoMode ? (
              <button
                type="button"
                onClick={handleClearDemoData}
                title="Clear sample demo profile and jobs to start fresh"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 sm:px-3 text-xs font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25 transition-colors duration-150 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Clear Demo Data</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleLoadDemoData}
                title="Populate a realistic Software Engineer profile and 6 sample jobs to explore all features"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:border-slate-600 transition-colors duration-150 whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                <span className="hidden md:inline">Load Demo Data</span>
              </button>
            )}

            <button
              type="button"
              onClick={triggerImportWorkspace}
              title="Restore Applicant Profile and tracked jobs from a .json backup"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:border-slate-600 transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              <span className="hidden sm:inline">Import Backup</span>
            </button>

            <button
              type="button"
              onClick={handleExportWorkspace}
              title="Download a .json backup of your Applicant Profile and tracked jobs"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:border-slate-600 transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              <span className="hidden sm:inline">Export Backup</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white dark:hover:border-slate-600 transition-colors duration-150 shrink-0"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4 text-slate-600" />
              )}
            </button>

            <button
              type="button"
              onClick={handleOpenAddJobBlank}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 sm:px-3.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors duration-150 whitespace-nowrap shrink-0 shadow-xs"
            >
              <Plus className="h-4 w-4" />
              <span className="hidden min-[380px]:inline">Add Job</span>
            </button>
          </div>
        </header>

        {/* Page Viewport */}
        <main className="mx-auto w-full max-w-[1360px] flex-1 px-3 py-5 sm:px-6 sm:py-6 lg:px-8 space-y-5">
          {storageQuotaError && (
            <div
              role="alert"
              className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-950 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-100"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />
                <span>{storageQuotaError}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleExportWorkspace}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-rose-700 px-3 text-xs font-medium text-white hover:bg-rose-800 dark:bg-rose-600 dark:hover:bg-rose-500 transition-colors whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export .json Backup</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStorageQuotaError(null)}
                  aria-label="Dismiss storage warning"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {demoMode && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200/90 bg-blue-50/70 px-4 py-2.5 text-xs text-blue-950 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-100">
              <div className="flex items-center gap-2 min-w-0">
                <Play className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                <span>
                  <strong>Demo Mode active</strong> — exploring with sample Software Engineer profile and 6 tracked jobs.
                </span>
              </div>
              <button
                type="button"
                onClick={handleClearDemoData}
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-blue-300 bg-white px-2.5 text-xs font-medium text-blue-800 hover:bg-blue-50 dark:border-blue-500/40 dark:bg-slate-900 dark:text-blue-200 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Clear Demo Data</span>
              </button>
            </div>
          )}

          {workspaceNotice && (
            <div
              role={workspaceNotice.type === 'error' ? 'alert' : 'status'}
              className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm transition-colors ${
                workspaceNotice.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
                  : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {workspaceNotice.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                )}
                <span className="truncate">{workspaceNotice.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setWorkspaceNotice(null)}
                aria-label="Dismiss notification"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {activeTab === 'tracker' ? (
            <TrackerDashboard
              jobs={jobs}
              applicantProfile={profile}
              redFlagSettings={redFlagSettings}
              welcomeDismissed={welcomeDismissed}
              onDismissWelcome={handleDismissWelcome}
              onChangeRedFlagSettings={handleUpdateRedFlagSettings}
              onUpdateJobStatus={handleUpdateJobStatus}
              onSelectJob={(jobId) => setSelectedJobId(jobId)}
              onOpenAddJob={handleOpenAddJobBlank}
              onOpenImportTracker={() => setIsImportTrackerOpen(true)}
              onExportCsv={handleExportCsv}
              onLoadDemoData={handleLoadDemoData}
              onOpenProfile={() => setActiveTab('profile')}
            />
          ) : activeTab === 'find-jobs' ? (
            <FindJobsView
              applicantProfile={profile}
              existingJobs={jobs}
              query={findJobsQuery}
              onChangeQuery={setFindJobsQuery}
              searchResponse={findJobsResponse}
              onChangeSearchResponse={setFindJobsResponse}
              onAnalyzeAndAdd={handleAnalyzeFoundJob}
              onViewExistingJob={(existingId) => {
                setActiveTab('tracker');
                setSelectedJobId(existingId);
              }}
            />
          ) : (
            <div className="mx-auto max-w-4xl space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                    Applicant Profile
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    Update your parsed resume, skills, and reusable application answers anytime.
                  </p>
                </div>
                {profile.updatedAt && (
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Last updated{' '}
                    {new Date(profile.updatedAt).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </span>
                )}
              </div>

              <ProfileEditor
                profile={profile}
                onSave={handleSaveProfile}
                mode="profile"
              />
            </div>
          )}
        </main>
      </div>

      {/* Add Job Modal */}
      <AddJobModal
        isOpen={isAddJobOpen}
        onClose={handleCloseAddJob}
        applicantProfile={profile}
        existingJobs={jobs}
        redFlagSettings={redFlagSettings}
        onSaveJob={handleAddJob}
        onViewExistingJob={(existingId) => {
          setActiveTab('tracker');
          setSelectedJobId(existingId);
        }}
        initialJobUrl={addJobPrefillUrl}
        autoAnalyzeUrl={addJobAutoAnalyze}
      />

      {/* Import Existing Tracker Modal (.xlsx / .csv & AI Notes) */}
      <ImportTrackerModal
        isOpen={isImportTrackerOpen}
        onClose={() => setIsImportTrackerOpen(false)}
        existingJobs={jobs}
        onImportJobs={handleImportTrackerJobs}
      />

      {/* Job Detail Slide-Over Drawer */}
      <JobDetailDrawer
        job={selectedJob}
        onClose={() => setSelectedJobId(null)}
        applicantProfile={profile}
        redFlagSettings={redFlagSettings}
        onUpdateJob={handleUpdateJob}
        onDeleteJob={handleDeleteJob}
        onGoToProfile={() => setActiveTab('profile')}
        onAddSkillsToProfile={handleAddSkillsToProfile}
      />
    </div>
  );
}
