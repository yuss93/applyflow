import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from '../App';
import { AddJobModal } from '../components/AddJobModal';
import { FindJobsView, buildAtsQuickSearchUrl } from '../components/FindJobsView';
import { DEFAULT_RED_FLAG_SETTINGS, EMPTY_PROFILE } from '../types';
import {
  isStorageQuotaError,
  loadDemoMode,
  loadJobs,
  loadProfile,
  safeSetStorageItem,
  subscribeStorageQuotaError,
} from '../utils/storage';
import { createDemoWorkspace } from '../utils/demoData';

describe('Production-grade resilience & Find Jobs features', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads Demo Mode in one click from onboarding and resets cleanly with Clear Demo Data', async () => {
    render(<App />);

    // Onboarding screen shows Try Demo Mode CTA
    const tryDemoBtn = screen.getByRole('button', { name: /try demo mode/i });
    fireEvent.click(tryDemoBtn);

    // Demo workspace populates 6 jobs across Saved, Applied, OA, Interview, Offer
    await waitFor(() => {
      expect(screen.getByText(/demo mode active/i)).toBeInTheDocument();
      expect(screen.getByText('Stripe')).toBeInTheDocument();
      expect(screen.getByText('Datadog')).toBeInTheDocument();
      expect(screen.getByText('Figma')).toBeInTheDocument();
      expect(screen.getByText('Vercel')).toBeInTheDocument();
      expect(screen.getByText('Ramp')).toBeInTheDocument();
      expect(screen.getByText('Linear')).toBeInTheDocument();
    });

    // Persisted in localStorage with full Alex Rivera profile
    expect(loadDemoMode()).toBe(true);
    expect(loadProfile().fullName).toBe('Alex Rivera');
    expect(loadJobs()).toHaveLength(6);

    // Export CSV button is present right alongside Import Tracker and enabled
    const exportCsvBtn = screen.getByRole('button', { name: /export csv/i });
    expect(exportCsvBtn).toBeEnabled();

    // Clear Demo Data resets profile, jobs, and demo flag
    const clearButtons = screen.getAllByRole('button', { name: /clear demo data/i });
    fireEvent.click(clearButtons[0]);

    await waitFor(() => {
      expect(loadDemoMode()).toBe(false);
      expect(loadJobs()).toHaveLength(0);
      expect(loadProfile().fullName).toBe('');
    });
  });

  it('gracefully falls back to highlighted Paste Job Description when a job URL is blocked by an ATS', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: false,
        reason: 'blocked',
        message: 'LinkedIn blocked automated access (HTTP 999).',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { profile } = createDemoWorkspace();

    render(
      <AddJobModal
        isOpen={true}
        onClose={vi.fn()}
        applicantProfile={profile}
        existingJobs={[]}
        redFlagSettings={DEFAULT_RED_FLAG_SETTINGS}
        onSaveJob={vi.fn()}
        onViewExistingJob={vi.fn()}
      />
    );

    const urlInput = screen.getByLabelText(/job posting url/i);
    fireEvent.change(urlInput, {
      target: { value: 'https://www.linkedin.com/jobs/view/987654321' },
    });

    fireEvent.click(screen.getByRole('button', { name: /fetch & analyze/i }));

    await waitFor(() => {
      expect(
        screen.getByText(
          'This site blocked automated reading—paste the job description below to analyze it anyway.'
        )
      ).toBeInTheDocument();
    });

    // Immediately switched to the highlighted Paste Job Description textarea
    const textarea = screen.getByLabelText(/paste job description/i);
    expect(textarea).toBeInTheDocument();
    expect(textarea.className).toContain('border-amber-400');
    expect(screen.getByText('Paste here')).toBeInTheDocument();
  });

  it('catches localStorage QuotaExceededError safely and notifies listeners with a backup prompt', () => {
    const quotaErr = new DOMException('Storage quota exceeded', 'QuotaExceededError');
    expect(isStorageQuotaError(quotaErr)).toBe(true);

    const setItemSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw quotaErr;
      });

    const listener = vi.fn();
    const unsubscribe = subscribeStorageQuotaError(listener);

    const ok = safeSetStorageItem('test_key', 'payload');
    expect(ok).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatch(/QuotaExceededError/i);
    expect(listener.mock.calls[0][0]).toMatch(/Export a \.json backup/i);

    unsubscribe();
    setItemSpy.mockRestore();
  });

  it('displays an actionable storage quota alert banner with Export .json Backup when quota is hit in App', async () => {
    // Start with demo data so dashboard is active
    const demo = createDemoWorkspace();
    localStorage.setItem('job_tracker_v1_profile', JSON.stringify(demo.profile));
    localStorage.setItem('job_tracker_v1_jobs', JSON.stringify(demo.jobs));
    localStorage.setItem('job_tracker_v1_onboarding_done', 'true');

    render(<App />);

    const quotaErr = new DOMException('Quota exceeded', 'QuotaExceededError');
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw quotaErr;
    });

    // Trigger a save via status dropdown change on the first job
    const stripeStatus = screen.getByLabelText(/status for stripe/i);
    fireEvent.change(stripeStatus, { target: { value: 'Interview' } });

    await waitFor(() => {
      expect(screen.getByText(/browser storage is full/i)).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /export \.json backup/i })
      ).toBeInTheDocument();
    });

    setItemSpy.mockRestore();
  });

  it('builds and renders Smart ATS Quick-Search Google links for Greenhouse, Lever, and Ashby', () => {
    const ghUrl = buildAtsQuickSearchUrl({
      site: 'boards.greenhouse.io',
      role: 'Software Engineer Intern',
      location: 'New York, NY',
      keywords: 'React TypeScript',
    });
    expect(ghUrl).toContain('https://www.google.com/search?q=');
    expect(decodeURIComponent(ghUrl)).toBe(
      'https://www.google.com/search?q=site:boards.greenhouse.io "Software Engineer Intern" "New York, NY" React TypeScript'
    );

    render(
      <FindJobsView
        applicantProfile={EMPTY_PROFILE}
        existingJobs={[]}
        query={{
          role: 'Backend Engineer',
          location: 'Remote',
          keywords: 'Node.js',
          experienceLevel: 'all',
          workMode: 'all',
        }}
        onChangeQuery={vi.fn()}
        searchResponse={null}
        onChangeSearchResponse={vi.fn()}
        onAnalyzeAndAdd={vi.fn()}
        onViewExistingJob={vi.fn()}
      />
    );

    const greenhouseLink = screen.getByRole('link', { name: /search greenhouse/i });
    const leverLink = screen.getByRole('link', { name: /search lever/i });
    const ashbyLink = screen.getByRole('link', { name: /search ashby/i });

    expect(decodeURIComponent(greenhouseLink.getAttribute('href') || '')).toContain(
      'site:boards.greenhouse.io "Backend Engineer" "Remote" Node.js'
    );
    expect(decodeURIComponent(leverLink.getAttribute('href') || '')).toContain(
      'site:jobs.lever.co "Backend Engineer" "Remote" Node.js'
    );
    expect(decodeURIComponent(ashbyLink.getAttribute('href') || '')).toContain(
      'site:jobs.ashbyhq.com "Backend Engineer" "Remote" Node.js'
    );

    // Safe external link attributes
    for (const link of [greenhouseLink, leverLink, ashbyLink]) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });

  it('infers experience level from student, mid-level, and senior profiles and syncs ATS links with level keywords', async () => {
    const {
      inferExperienceLevelFromProfile,
      evaluateJobExperienceLevel,
      matchJobToProfileSkills,
    } = await import('../utils/jobSearchHelpers');

    const { profile: studentProfile } = createDemoWorkspace();
    expect(inferExperienceLevelFromProfile(studentProfile, 2026)).toBe('entry');

    const seniorProfile = {
      ...EMPTY_PROFILE,
      fullName: 'Jordan Lee',
      resumeRawText:
        'Staff Software Engineer with 7+ years of experience building distributed cloud services in Go, Kubernetes, and PostgreSQL.',
      skills: ['Go', 'Kubernetes', 'PostgreSQL', 'TypeScript'],
      experience: [
        {
          id: 'exp-1',
          company: 'CloudScale',
          role: 'Staff Software Engineer',
          duration: '2021 - Present',
          highlights: ['Led platform architecture'],
        },
      ],
    };
    expect(inferExperienceLevelFromProfile(seniorProfile, 2026)).toBe('senior');

    const midProfile = {
      ...EMPTY_PROFILE,
      fullName: 'Taylor Chen',
      graduationDate: 'May 2022',
      resumeRawText: 'Software Engineer with 3 years of experience in React and Node.js.',
      skills: ['React', 'Node.js'],
      experience: [
        {
          id: 'exp-mid',
          company: 'Acme Corp',
          role: 'Software Engineer',
          duration: '2022 - 2025',
          highlights: ['Shipped web apps'],
        },
      ],
    };
    expect(inferExperienceLevelFromProfile(midProfile, 2026)).toBe('mid');

    // Level filtering excludes Senior/Staff/Manager roles when Entry or Internship is selected
    expect(
      evaluateJobExperienceLevel(
        { title: 'Senior Staff Software Engineer', snippet: 'Lead platform team' },
        'entry'
      ).included
    ).toBe(false);
    expect(
      evaluateJobExperienceLevel(
        { title: 'Engineering Manager', snippet: 'Manage 10 engineers' },
        'internship'
      ).included
    ).toBe(false);
    expect(
      evaluateJobExperienceLevel(
        { title: 'Software Engineer Intern', snippet: 'Summer 2027 internship' },
        'senior'
      ).included
    ).toBe(false);
    expect(
      evaluateJobExperienceLevel(
        { title: 'Senior Backend Engineer', snippet: 'Distributed systems' },
        'senior'
      ).levelBoost
    ).toBeGreaterThan(0);

    // ATS quick-search syncs selected Experience Level keywords
    const entryGh = decodeURIComponent(
      buildAtsQuickSearchUrl({
        site: 'boards.greenhouse.io',
        role: 'Software Engineer',
        location: 'New York, NY',
        experienceLevel: 'entry',
      })
    );
    expect(entryGh).toContain('("Entry Level" OR "New Grad" OR "Junior")');

    const seniorLever = decodeURIComponent(
      buildAtsQuickSearchUrl({
        site: 'jobs.lever.co',
        role: 'Backend Engineer',
        location: 'Remote',
        experienceLevel: 'senior',
      })
    );
    expect(seniorLever).toContain('("Senior" OR "Staff" OR "Lead")');

    // Boundary-safe local profile skill matching (Java does not match JavaScript; Go does not match Google)
    const matchRes = matchJobToProfileSkills(
      {
        title: 'Frontend Engineer (React / TypeScript)',
        snippet: 'Join Google building modern JavaScript and Python web tools.',
      },
      ['React', 'TypeScript', 'Python', 'Java', 'Go']
    );
    expect(matchRes.matchedSkills).toEqual(['React', 'TypeScript', 'Python']);
    expect(matchRes.matchCount).toBe(3);
  });

  it('ranks Find Jobs results locally by profile.skills, displays matched skills pill, and toggles to Newest', () => {
    const profile = {
      ...EMPTY_PROFILE,
      fullName: 'Casey Morgan',
      skills: ['React', 'TypeScript', 'Python', 'PostgreSQL'],
      graduationDate: 'May 2027',
    };

    const searchResponse = {
      querySummary: 'Showing 3 live postings',
      sources: [],
      results: [
        {
          id: 'job-newest-low-match',
          company: 'FreshCo',
          title: 'Software Engineer (Ruby)',
          location: 'Remote',
          url: 'https://example.com/jobs/1',
          sourceBoard: 'Jobicy',
          snippet: 'Build backend services with Ruby on Rails.',
          publishedAt: '2026-11-26T12:00:00.000Z',
          postedHint: 'Posted today',
        },
        {
          id: 'job-high-match',
          company: 'StackMatch Inc',
          title: 'Full Stack Software Engineer',
          location: 'Remote',
          url: 'https://example.com/jobs/2',
          sourceBoard: 'Remotive',
          snippet: 'Work with React, TypeScript, and Python daily.',
          descriptionText: 'Tech stack: React, TypeScript, Python, PostgreSQL.',
          publishedAt: '2026-11-20T12:00:00.000Z',
          postedHint: 'Posted 6d ago',
        },
        {
          id: 'job-senior-excluded',
          company: 'BigCorp',
          title: 'Senior Staff Software Engineer',
          location: 'Remote',
          url: 'https://example.com/jobs/3',
          sourceBoard: 'Remotive',
          snippet: 'Lead React and TypeScript architecture.',
          publishedAt: '2026-11-25T12:00:00.000Z',
        },
      ],
    };

    render(
      <FindJobsView
        applicantProfile={profile}
        existingJobs={[]}
        query={{
          role: 'Software Engineer',
          location: 'Remote',
          keywords: '',
          experienceLevel: 'entry',
          workMode: 'all',
        }}
        onChangeQuery={vi.fn()}
        searchResponse={searchResponse}
        onChangeSearchResponse={vi.fn()}
        onAnalyzeAndAdd={vi.fn()}
        onViewExistingJob={vi.fn()}
      />
    );

    // Senior Staff role is excluded when Entry / New Grad is selected
    expect(screen.queryByText('BigCorp')).not.toBeInTheDocument();

    // Default sort is Best Profile Match -> StackMatch Inc appears before FreshCo
    const cardsBeforeToggle = screen.getAllByRole('article');
    expect(cardsBeforeToggle).toHaveLength(2);
    expect(cardsBeforeToggle[0]).toHaveTextContent('StackMatch Inc');
    expect(cardsBeforeToggle[0]).toHaveTextContent(
      '4 skills matched: React, TypeScript, Python, PostgreSQL'
    );
    expect(cardsBeforeToggle[1]).toHaveTextContent('FreshCo');

    // Toggle to Newest -> FreshCo (Nov 26) moves above StackMatch Inc (Nov 20)
    fireEvent.click(screen.getByRole('button', { name: /newest/i }));
    const cardsAfterToggle = screen.getAllByRole('article');
    expect(cardsAfterToggle[0]).toHaveTextContent('FreshCo');
    expect(cardsAfterToggle[1]).toHaveTextContent('StackMatch Inc');
  });

  it('enforces strict USA-only remote allowlist and syncs Work Mode with ATS quick-search links', async () => {
    const {
      isAllowedStrictUsaRemoteLocation,
      shouldEnforceStrictUsaRemote,
      matchesWorkModeAndGeo,
    } = await import('../utils/jobSearchHelpers');

    // US context detection from search location or Applicant Profile
    expect(shouldEnforceStrictUsaRemote('New York, NY', '')).toBe(true);
    expect(shouldEnforceStrictUsaRemote('Remote', 'San Francisco, CA')).toBe(true);
    expect(shouldEnforceStrictUsaRemote('London, UK', 'New York, NY')).toBe(false);

    // Strict USA-only allowlist keeps explicit USA / US / United States / US states & cities
    expect(isAllowedStrictUsaRemoteLocation('USA')).toBe(true);
    expect(isAllowedStrictUsaRemoteLocation('Remote (US)')).toBe(true);
    expect(isAllowedStrictUsaRemoteLocation('Remote (United States)')).toBe(true);
    expect(isAllowedStrictUsaRemoteLocation('Remote (New York, NY)')).toBe(true);
    expect(isAllowedStrictUsaRemoteLocation('Remote (Austin, TX)')).toBe(true);
    expect(isAllowedStrictUsaRemoteLocation('Remote (North America, USA)')).toBe(true);
    expect(isAllowedStrictUsaRemoteLocation('Remote (USA, Canada)')).toBe(true);

    // Strictly excludes Worldwide, Anywhere, North America (without USA/US), Europe, UK, Canada-only, Portugal, LATAM, APAC
    expect(isAllowedStrictUsaRemoteLocation('Remote (Worldwide)')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Anywhere')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Remote (North America)')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Remote (Europe)')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Remote (UK)')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Remote (Canada)')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Remote (Portugal)')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Remote (LATAM)')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Remote (APAC)')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Remote (LATAM, Europe, USA, Canada, APAC)')).toBe(false);
    expect(isAllowedStrictUsaRemoteLocation('Flexible / Remote')).toBe(false);

    // Work Mode filtering: On-site / Hybrid excludes remote-only boards and remote-only listings
    expect(
      matchesWorkModeAndGeo(
        { location: 'Remote (USA)', title: 'SWE', sourceBoard: 'Jobicy', isRemote: true },
        'onsite',
        true
      )
    ).toBe(false);
    expect(
      matchesWorkModeAndGeo(
        { location: 'New York, NY', title: 'SWE', sourceBoard: 'The Muse', isRemote: false },
        'onsite',
        true
      )
    ).toBe(true);
    // Remote Only excludes on-site-only listings
    expect(
      matchesWorkModeAndGeo(
        { location: 'New York, NY', title: 'SWE', sourceBoard: 'The Muse', isRemote: false },
        'remote',
        true
      )
    ).toBe(false);

    // Smart ATS Quick-Search URL sync for Remote Only vs On-site / Hybrid
    const remoteGh = decodeURIComponent(
      buildAtsQuickSearchUrl({
        site: 'boards.greenhouse.io',
        role: 'Software Engineer',
        location: 'Remote',
        experienceLevel: 'entry',
        workMode: 'remote',
      })
    );
    expect(remoteGh).toContain('"remote" ("USA" OR "United States")');

    const onsiteLever = decodeURIComponent(
      buildAtsQuickSearchUrl({
        site: 'jobs.lever.co',
        role: 'Software Engineer',
        location: 'New York, NY',
        experienceLevel: 'entry',
        workMode: 'onsite',
      })
    );
    expect(onsiteLever).toContain('-"remote"');
    expect(onsiteLever).toContain('"New York, NY"');
  });
});
