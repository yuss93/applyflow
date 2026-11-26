import { AlertCircle, Moon, Play, Sun, Upload } from 'lucide-react';
import { ApplicantProfile } from '../types';
import { ThemeMode } from '../utils/storage';
import { ProfileEditor } from './ProfileEditor';

interface OnboardingViewProps {
  profile: ApplicantProfile;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onImportWorkspace: () => void;
  onLoadDemoData: () => void;
  importError: string | null;
  onComplete: (profile: ApplicantProfile) => void;
  onSkip: () => void;
}

export function OnboardingView({
  profile,
  theme,
  onToggleTheme,
  onImportWorkspace,
  onLoadDemoData,
  importError,
  onComplete,
  onSkip,
}: OnboardingViewProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 transition-colors duration-150">
      <header className="border-b border-slate-200/90 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 sm:py-4">
          <span className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            Internship &amp; Job Application Tracker
          </span>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onLoadDemoData}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Try Demo Mode</span>
            </button>
            <button
              type="button"
              onClick={onImportWorkspace}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import Data</span>
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors shrink-0"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={onSkip}
              className="text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 pl-1"
            >
              Skip to Tracker
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-10 space-y-8">
        {importError && (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{importError}</span>
          </div>
        )}

        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2 max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Set up your Applicant Profile
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-400">
              Paste or upload your resume once to unlock accurate job-to-resume match scoring, tailored bullet suggestions, and one-click copy fields for repetitive application questions. Everything stays stored locally on your device.
            </p>
          </div>
          <button
            type="button"
            onClick={onLoadDemoData}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50/80 px-4 text-sm font-medium text-blue-800 hover:bg-blue-100/80 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200 dark:hover:bg-blue-500/20 transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="h-4 w-4" />
            <span>Explore with Sample Data</span>
          </button>
        </div>

        <ProfileEditor
          profile={profile}
          onSave={onComplete}
          mode="onboarding"
          onSkipOnboarding={onSkip}
        />
      </main>
    </div>
  );
}
