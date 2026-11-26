import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import {
  ApplicantProfile,
  DEFAULT_RED_FLAG_SETTINGS,
  JobApplication,
  RedFlagSettings,
} from '../types';
import {
  loadJobs,
  loadProfile,
  loadRedFlagSettings,
  loadTheme,
  parseWorkspaceBackupJson,
  saveJobs,
  saveOnboardingDone,
  saveProfile,
  saveRedFlagSettings,
  saveWelcomeDismissed,
  serializeWorkspaceBackup,
} from '../utils/storage';

const SAMPLE_PROFILE: ApplicantProfile = {
  fullName: 'Yousif Al-Dirawi',
  email: 'yousif@example.com',
  phone: '555-0199',
  location: 'New York, NY',
  graduationDate: 'May 2027',
  workAuthorization: 'US Citizen',
  linkedinUrl: 'https://linkedin.com/in/yousif',
  githubUrl: 'https://github.com/yousif',
  portfolioUrl: 'https://yousif.dev',
  skills: ['TypeScript', 'React', 'Python', 'Node.js', 'PostgreSQL'],
  education: [
    {
      id: 'edu-1',
      school: 'The City College of New York',
      degree: 'B.E.',
      field: 'Computer Engineering',
      graduationDate: 'May 2027',
      details: 'CGPA: 3.84',
    },
  ],
  projects: [
    {
      id: 'proj-1',
      name: 'CourseTrek',
      technologies: ['React', 'TypeScript', 'Node.js'],
      description: 'Built an academic degree planner serving students.',
    },
  ],
  experience: [
    {
      id: 'exp-1',
      company: 'Acme Labs',
      role: 'Software Engineering Intern',
      duration: 'Summer 2026',
      highlights: ['Improved API throughput by ~3x with Redis caching.'],
    },
  ],
  resumeRawText: 'Yousif Al-Dirawi\nThe City College of New York - B.E. Computer Engineering',
  updatedAt: '2026-10-10T12:00:00.000Z',
};

const SAMPLE_JOBS: JobApplication[] = [
  {
    id: 'job-stripe',
    company: 'Stripe',
    role: 'Software Engineer Intern',
    location: 'San Francisco, CA',
    salaryRange: '$58/hr',
    applicationDeadline: '2026-12-01',
    requiredSkills: ['TypeScript', 'React', 'Docker'],
    jobUrl: 'https://boards.greenhouse.io/stripe/jobs/123456',
    matchScore: 78,
    matchedSkills: ['TypeScript', 'React'],
    missingSkills: ['Docker'],
    tailoredBullets: ['Built scalable React + TypeScript dashboards.'],
    redFlags: {
      noSalary: false,
      staffingAgency: false,
      staffingReason: '',
      scamSignals: false,
      scamReasons: [],
    },
    profileWasEmpty: false,
    status: 'Applied',
    rawDescription: 'Looking for an intern skilled in TypeScript, React, and Docker.',
    dateAdded: '2026-10-01T12:00:00.000Z',
    dateApplied: '2026-10-01T12:00:00.000Z',
    lastStatusChange: '2026-10-01T12:00:00.000Z',
    notes: 'Referred at career fair',
    customFields: {
      Referral: 'Alex Chen',
      Recruiter: 'Jamie Park',
    },
  },
  {
    id: 'job-figma',
    company: 'Figma',
    role: 'Frontend Intern',
    location: 'New York, NY',
    salaryRange: 'Not listed',
    applicationDeadline: 'Not listed',
    requiredSkills: ['TypeScript', 'React'],
    jobUrl: 'https://boards.greenhouse.io/figma/jobs/789',
    matchScore: 92,
    matchedSkills: ['TypeScript', 'React'],
    missingSkills: [],
    tailoredBullets: [],
    redFlags: {
      noSalary: true,
      staffingAgency: false,
      staffingReason: '',
      scamSignals: false,
      scamReasons: [],
    },
    profileWasEmpty: false,
    status: 'Interview',
    rawDescription: 'Frontend engineering internship.',
    dateAdded: '2026-10-05T12:00:00.000Z',
    dateApplied: '2026-10-05T12:00:00.000Z',
    lastStatusChange: '2026-10-06T12:00:00.000Z',
    notes: 'Technical screen next Tuesday',
  },
];

const CUSTOM_RED_FLAGS: RedFlagSettings = {
  noSalary: 'flag',
  staffingAgency: 'hide',
  scamSignals: 'hide',
};

function seedWorkspaceStorage() {
  saveProfile(SAMPLE_PROFILE);
  saveJobs(SAMPLE_JOBS);
  saveRedFlagSettings(CUSTOM_RED_FLAGS);
  saveOnboardingDone(true);
  saveWelcomeDismissed(true);
}

describe('localStorage persistence & .json backup export/import integration', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('persists job status updates and theme toggles to localStorage across unmount/remount', () => {
    seedWorkspaceStorage();

    const { unmount } = render(<App />);

    // Both seeded jobs render immediately from localStorage
    expect(screen.getByText('Stripe')).toBeInTheDocument();
    expect(screen.getByText('Figma')).toBeInTheDocument();

    // Update Stripe status from Applied -> Interview
    const stripeStatusSelect = screen.getByLabelText('Status for Stripe Software Engineer Intern');
    fireEvent.change(stripeStatusSelect, { target: { value: 'Interview' } });

    // Toggle dark mode
    const themeToggle = screen.getByRole('button', { name: /switch to dark mode/i });
    fireEvent.click(themeToggle);

    // Verify immediate localStorage persistence
    const savedJobs = loadJobs();
    expect(savedJobs.find((j) => j.id === 'job-stripe')?.status).toBe('Interview');
    expect(loadTheme()).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Unmount and remount App to verify full rehydration from localStorage
    unmount();
    render(<App />);

    expect(
      (screen.getByLabelText('Status for Stripe Software Engineer Intern') as HTMLSelectElement).value
    ).toBe('Interview');
    expect(screen.getByRole('button', { name: /switch to light mode/i })).toBeInTheDocument();
  });

  it('degrades safely when localStorage contains corrupted JSON', () => {
    localStorage.setItem('job_tracker_v1_profile', '{broken-json');
    localStorage.setItem('job_tracker_v1_jobs', 'not-an-array');
    localStorage.setItem('job_tracker_v1_red_flag_settings', '{{{');

    expect(loadProfile().skills).toEqual([]);
    expect(loadJobs()).toEqual([]);
    expect(loadRedFlagSettings()).toEqual(DEFAULT_RED_FLAG_SETTINGS);
  });

  it('exports a .json workspace backup and restores identical profile, jobs, customFields, and settings via Import Backup', async () => {
    seedWorkspaceStorage();

    // Capture the exact Blob written during Export Backup
    let capturedBlob: Blob | null = null;
    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockImplementation((obj: Blob | MediaSource) => {
        capturedBlob = obj as Blob;
        return 'blob:mock-workspace-backup';
      });
    const revokeObjectUrlSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    const { unmount } = render(<App />);

    // Click "Export Backup" in the header
    fireEvent.click(screen.getByRole('button', { name: /export backup/i }));

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-workspace-backup');
    expect(capturedBlob).not.toBeNull();

    const exportedJsonText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(capturedBlob!);
    });

    // Wipe localStorage completely and remount fresh (onboarding screen)
    unmount();
    localStorage.clear();
    expect(loadJobs()).toEqual([]);
    expect(loadProfile().fullName).toBe('');

    const { container } = render(<App />);

    // Upload the exact exported .json file into the hidden workspace backup input
    const fileInput = container.querySelector('input[type="file"][accept*=".json"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();

    const backupFile = new File([exportedJsonText], 'job-tracker-workspace.json', {
      type: 'application/json',
    });
    // Ensure File.prototype.text works consistently in jsdom
    Object.defineProperty(backupFile, 'text', {
      value: () => Promise.resolve(exportedJsonText),
    });

    fireEvent.change(fileInput, { target: { files: [backupFile] } });

    // Wait for restoration status banner and UI refresh
    await waitFor(() => {
      expect(screen.getByText(/Workspace restored: 2 jobs and 5 profile skills loaded/i)).toBeInTheDocument();
    });

    expect(screen.getByText('Stripe')).toBeInTheDocument();
    expect(screen.getByText('Figma')).toBeInTheDocument();

    // Verify byte-level data integrity in localStorage
    const restoredProfile = loadProfile();
    const restoredJobs = loadJobs();
    const restoredRedFlags = loadRedFlagSettings();

    expect(restoredProfile).toEqual(SAMPLE_PROFILE);
    expect(restoredJobs).toEqual(SAMPLE_JOBS);
    expect(restoredRedFlags).toEqual(CUSTOM_RED_FLAGS);
    expect(restoredJobs[0].customFields).toEqual({
      Referral: 'Alex Chen',
      Recruiter: 'Jamie Park',
    });
  });

  it('rejects invalid backup JSON without clobbering existing localStorage data', async () => {
    seedWorkspaceStorage();

    const { container } = render(<App />);
    const fileInput = container.querySelector('input[type="file"][accept*=".json"]') as HTMLInputElement;

    const badFile = new File(['{not valid json'], 'corrupt.json', { type: 'application/json' });
    Object.defineProperty(badFile, 'text', {
      value: () => Promise.resolve('{not valid json'),
    });

    fireEvent.change(fileInput, { target: { files: [badFile] } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/valid \.json workspace backup/i);
    });

    // Original localStorage state remains intact
    expect(loadJobs()).toHaveLength(2);
    expect(loadProfile().fullName).toBe('Yousif Al-Dirawi');
  });

  it('normalizes and sanitizes edge-case payloads in parseWorkspaceBackupJson round-trips', () => {
    const raw = serializeWorkspaceBackup({
      profile: {
        ...SAMPLE_PROFILE,
        skills: ['TypeScript', 'typescript', '  React  ', ''],
      },
      jobs: [
        {
          ...SAMPLE_JOBS[0],
          matchScore: 125,
          customFields: { Referral: 'Sam', __proto__: 'bad' } as Record<string, string>,
        },
      ],
      redFlagSettings: CUSTOM_RED_FLAGS,
      onboardingDone: true,
      welcomeDismissed: true,
    });

    const parsed = parseWorkspaceBackupJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.data.profile.skills).toEqual(['TypeScript', 'React']);
    expect(parsed.data.jobs[0].matchScore).toBe(100);
    expect(parsed.data.jobs[0].customFields).toEqual({ Referral: 'Sam' });
    expect(Object.prototype.hasOwnProperty.call(parsed.data.jobs[0].customFields, '__proto__')).toBe(
      false
    );

    // Rejects non-backup JSON objects
    const missingData = parseWorkspaceBackupJson(JSON.stringify({ hello: 'world' }));
    expect(missingData.ok).toBe(false);
  });

  it('mocks Gemini /api/jobs/parse-notes during tracker import, skips duplicates, preserves unknown statuses, and persists new jobs', async () => {
    seedWorkspaceStorage();

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          jobs: [
            // Duplicate of existing Stripe job (URL with extra query param)
            {
              company: 'Stripe',
              role: 'Software Engineer Intern',
              jobUrl: 'https://boards.greenhouse.io/stripe/jobs/123456?utm_source=notes',
              status: 'Applied',
              dateApplied: '2026-10-01',
              location: 'San Francisco, CA',
              salaryRange: '$58/hr',
              notes: '',
            },
            // New job with custom unknown status label
            {
              company: 'Datadog',
              role: 'Backend Intern',
              jobUrl: 'https://careers.datadoghq.com/detail/555',
              status: 'Waiting on Recruiter',
              dateApplied: '2026-10-18',
              location: 'New York, NY',
              salaryRange: '$55/hr',
              notes: 'Met at campus event',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    render(<App />);

    // Open Import Tracker modal -> switch to Paste Notes tab
    fireEvent.click(screen.getAllByRole('button', { name: /import tracker/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /paste notes/i }));

    const textarea = screen.getByLabelText(/paste application notes/i);
    fireEvent.change(textarea, {
      target: {
        value: 'Stripe SWE Intern - applied\nDatadog Backend Intern - waiting on recruiter',
      },
    });

    fireEvent.click(screen.getByRole('button', { name: /extract jobs from notes/i }));

    // Verify mocked Gemini API route was called and duplicate guard worked
    await waitFor(() => {
      expect(screen.getByText(/^1 new$/i)).toBeInTheDocument();
      expect(screen.getByText(/^1 duplicate$/i)).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/jobs/parse-notes',
      expect.objectContaining({ method: 'POST' })
    );

    // Confirm import (skipDuplicates is enabled by default -> imports only Datadog)
    fireEvent.click(screen.getByRole('button', { name: /import 1 job/i }));

    await waitFor(() => {
      expect(screen.getByText(/Imported 1 job into your tracker \(1 duplicate skipped\)/i)).toBeInTheDocument();
    });

    const persisted = loadJobs();
    expect(persisted).toHaveLength(3);
    const datadog = persisted.find((j) => j.company === 'Datadog');
    expect(datadog).toBeDefined();
    expect(datadog?.status).toBe('Applied');
    expect(datadog?.notes).toContain('Met at campus event');
    expect(datadog?.notes).toContain('Original status: "Waiting on Recruiter"');
  });
});
