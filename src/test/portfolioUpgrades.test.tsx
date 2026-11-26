import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  DEFAULT_RED_FLAG_SETTINGS,
  EMPTY_PROFILE,
  JobApplication,
  TailoredResumeResult,
} from '../types';
import {
  formatPostedDateAndAge,
  inferExperienceLevelFromProfile,
  inferRoleFromProfile,
  normalizeLocationForSearch,
  tokenMatchesWithTypoTolerance,
} from '../utils/jobSearchHelpers';
import {
  buildFollowUpMessage,
  computeTopMissingSkills,
  extractDiffHighlightTerms,
  isStaleAppliedJob,
  splitTextWithHighlights,
} from '../utils/dashboardAnalytics';
import { FindJobsView } from '../components/FindJobsView';
import { TrackerDashboard } from '../components/TrackerDashboard';
import { TailoredResumeModal } from '../components/TailoredResumeModal';

function makeJob(overrides: Partial<JobApplication> = {}): JobApplication {
  const now = new Date().toISOString();
  return {
    id: overrides.id || 'job-1',
    company: overrides.company || 'Acme Corp',
    role: overrides.role || 'Software Engineer',
    location: overrides.location || 'New York, NY',
    salaryRange: overrides.salaryRange || '$120,000 - $140,000',
    applicationDeadline: overrides.applicationDeadline || 'Not listed',
    requiredSkills: overrides.requiredSkills || ['TypeScript', 'React', 'Docker'],
    jobUrl: overrides.jobUrl || 'https://boards.greenhouse.io/acme/jobs/123',
    matchScore: overrides.matchScore ?? 70,
    matchedSkills: overrides.matchedSkills || ['TypeScript', 'React'],
    missingSkills: overrides.missingSkills || ['Docker'],
    tailoredBullets: overrides.tailoredBullets || [],
    redFlags: overrides.redFlags || {
      noSalary: false,
      staffingAgency: false,
      staffingReason: '',
      scamSignals: false,
      scamReasons: [],
    },
    status: overrides.status || 'Applied',
    rawDescription: overrides.rawDescription || 'Sample job description',
    dateAdded: overrides.dateAdded || now,
    dateApplied: overrides.dateApplied !== undefined ? overrides.dateApplied : now,
    lastStatusChange: overrides.lastStatusChange || now,
    notes: overrides.notes || '',
  };
}

describe('Auto-fill priority, normalization, typo tolerance, and Workday ATS links', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('always defaults students with future graduation year & older non-engineering jobs to Entry / New Grad, cleans role title, and normalizes NYC boroughs & ZIP codes', () => {
    const studentWithOlderWork = {
      ...EMPTY_PROFILE,
      fullName: 'Sam Patel',
      location: 'Astoria, NY 11102',
      graduationDate: 'May 2027',
      resumeRawText:
        'Undergraduate Computer Science Student, Expected May 2027. Worked as Retail Shift Lead 2018 - 2025. Software Engineering Intern (Full Stack) — Platform Team.',
      skills: ['TypeScript', 'React', 'Python'],
      education: [
        {
          id: 'edu-1',
          school: 'CUNY Hunter College',
          degree: 'B.A.',
          field: 'Computer Science',
          graduationDate: 'May 2027',
          details: 'Undergraduate student',
        },
      ],
      experience: [
        {
          id: 'exp-1',
          company: 'TechLab',
          role: 'Software Engineer Intern (Full Stack) — Core UI',
          duration: 'Jun 2026 - Aug 2026',
          highlights: ['Built React dashboard'],
        },
        {
          id: 'exp-2',
          company: 'Local Cafe',
          role: 'Barista',
          duration: '2018 - 2025',
          highlights: ['Managed shifts for 7 years of work experience'],
        },
      ],
    };

    // Student signal has highest priority — never misclassified as senior despite 7 years of non-engineering work
    expect(inferExperienceLevelFromProfile(studentWithOlderWork, 2026)).toBe('entry');

    // Clean searchable role title strips parenthetical tags, dash qualifiers, and never prepends Senior
    expect(inferRoleFromProfile(studentWithOlderWork, 'entry')).toBe('Software Engineer');
    expect(inferRoleFromProfile(studentWithOlderWork, 'senior')).toBe('Software Engineer');

    // Location normalization strips ZIP codes and normalizes NYC boroughs/neighborhoods & major metros
    expect(normalizeLocationForSearch('Astoria, NY 11102')).toBe('New York, NY');
    expect(normalizeLocationForSearch('Long Island City, NY 11101')).toBe('New York, NY');
    expect(normalizeLocationForSearch('Brooklyn, New York 11211')).toBe('New York, NY');
    expect(normalizeLocationForSearch('Queens, NY')).toBe('New York, NY');
    expect(normalizeLocationForSearch('sf')).toBe('San Francisco, CA');
    expect(normalizeLocationForSearch('boston')).toBe('Boston, MA');
    expect(normalizeLocationForSearch('seattle')).toBe('Seattle, WA');
    expect(normalizeLocationForSearch('austin')).toBe('Austin, TX');
    expect(normalizeLocationForSearch('chicago')).toBe('Chicago, IL');
  });

  it('supports typo-tolerant token matching and formats calendar + relative postedAt dates without defaulting missing dates to today', () => {
    expect(tokenMatchesWithTypoTolerance('enginer', ['software', 'engineer'])).toBe(true);
    expect(tokenMatchesWithTypoTolerance('sofware', ['software', 'developer'])).toBe(true);
    expect(tokenMatchesWithTypoTolerance('accountant', ['software', 'engineer'])).toBe(false);

    const refNow = new Date('2026-11-26T18:00:00.000Z').getTime();
    expect(formatPostedDateAndAge('2026-11-26T12:00:00.000Z', refNow)).toBe(
      'Posted Nov 26, 2026 · Today'
    );
    expect(formatPostedDateAndAge('2026-11-20T12:00:00.000Z', refNow)).toBe(
      'Posted Nov 20, 2026 · 6d ago'
    );
    expect(formatPostedDateAndAge(undefined, refNow)).toBe('Date unlisted');
    expect(formatPostedDateAndAge('', refNow)).toBe('Date unlisted');
    expect(formatPostedDateAndAge('not-a-date', refNow)).toBe('Date unlisted');
  });

  it('renders Workday alongside Greenhouse, Lever, and Ashby in FindJobsView and displays Date unlisted when postedAt is absent', () => {
    render(
      <FindJobsView
        applicantProfile={EMPTY_PROFILE}
        existingJobs={[]}
        query={{
          role: 'Software Engineer',
          location: 'Astoria, NY 11102',
          keywords: 'React',
          experienceLevel: 'entry',
          workMode: 'onsite',
        }}
        onChangeQuery={vi.fn()}
        searchResponse={{
          querySummary: 'Showing 1 live posting',
          sources: [],
          results: [
            {
              id: 'simplify-1',
              company: 'Datadog',
              title: 'Software Engineer - New Grad',
              location: 'New York, NY',
              url: 'https://boards.greenhouse.io/datadog/jobs/123',
              sourceBoard: 'SimplifyJobs (New Grad)',
              snippet: 'Category: Software · Degrees: Bachelor’s',
              isRemote: false,
            },
          ],
        }}
        onChangeSearchResponse={vi.fn()}
        onAnalyzeAndAdd={vi.fn()}
        onViewExistingJob={vi.fn()}
      />
    );

    const workdayLink = screen.getByRole('link', { name: /search workday/i });
    const decodedWorkday = decodeURIComponent(workdayLink.getAttribute('href') || '');
    expect(decodedWorkday).toContain('site:myworkdayjobs.com');
    expect(decodedWorkday).toContain('"New York, NY"');
    expect(decodedWorkday).toContain('-"remote"');
    expect(decodedWorkday).toContain('("Entry Level" OR "New Grad" OR "Junior")');

    // Missing date renders "Date unlisted" instead of defaulting to today
    expect(screen.getByText('Date unlisted')).toBeInTheDocument();
  });
});

describe('Zero-Quota Dashboard Analytics, Stale Nudges & Side-by-Side Resume Diff', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('aggregates Top Missing Skills across tracked jobs and flags Applied jobs > 14 days with one-click follow-up copy', async () => {
    const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
    const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();

    const jobs: JobApplication[] = [
      makeJob({
        id: 'stale-applied',
        company: 'Stripe',
        role: 'Software Engineer',
        status: 'Applied',
        dateApplied: twentyDaysAgo,
        missingSkills: ['Docker', 'Kubernetes', 'GraphQL'],
      }),
      makeJob({
        id: 'fresh-applied',
        company: 'Vercel',
        role: 'Frontend Engineer',
        status: 'Applied',
        dateApplied: fiveDaysAgo,
        missingSkills: ['Docker', 'GraphQL'],
      }),
      makeJob({
        id: 'old-interview',
        company: 'Linear',
        role: 'Full Stack Engineer',
        status: 'Interview',
        dateApplied: twentyDaysAgo,
        missingSkills: ['docker', 'Terraform'],
      }),
    ];

    const topSkills = computeTopMissingSkills(jobs, 5);
    expect(topSkills[0]).toEqual({ skill: 'Docker', count: 3 });
    expect(topSkills[1]).toEqual({ skill: 'GraphQL', count: 2 });

    expect(isStaleAppliedJob(jobs[0])).toBe(true);
    expect(isStaleAppliedJob(jobs[1])).toBe(false);
    expect(isStaleAppliedJob(jobs[2])).toBe(false); // Interview status should NOT be flagged

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });

    const profile = { ...EMPTY_PROFILE, fullName: 'Alex Rivera', skills: ['React', 'TypeScript'] };
    const msg = buildFollowUpMessage(jobs[0], profile);
    expect(msg).toContain('Stripe');
    expect(msg).toContain('Software Engineer');
    expect(msg).toContain('Alex Rivera');

    const onSelectJob = vi.fn();

    render(
      <TrackerDashboard
        jobs={jobs}
        applicantProfile={profile}
        redFlagSettings={DEFAULT_RED_FLAG_SETTINGS}
        welcomeDismissed={true}
        onDismissWelcome={vi.fn()}
        onChangeRedFlagSettings={vi.fn()}
        onUpdateJobStatus={vi.fn()}
        onSelectJob={onSelectJob}
        onOpenAddJob={vi.fn()}
        onOpenImportTracker={vi.fn()}
        onExportCsv={vi.fn()}
        onLoadDemoData={vi.fn()}
        onOpenProfile={vi.fn()}
      />
    );

    // Top Missing Skills analytics card renders top aggregated counts
    expect(screen.getByText('Top Missing Skills')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /docker\s*\(3 jobs\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /graphql\s*\(2 jobs\)/i })).toBeInTheDocument();

    // Only the stale Applied job (>14 days) gets the "Follow up?" badge
    expect(screen.getAllByText('Follow up?')).toHaveLength(1);

    const copyBtn = screen.getByRole('button', { name: /copy follow-up message for stripe/i });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
      expect(writeTextMock.mock.calls[0][0]).toContain('Hi Stripe Recruiting Team');
      expect(screen.getByText('Copied')).toBeInTheDocument();
    });

    // Clicking Copy Follow-Up must not trigger row selection
    expect(onSelectJob).not.toHaveBeenCalled();
  });

  it('toggles Side-by-Side Show Diff in TailoredResumeModal and highlights newly tailored keywords in green', () => {
    const originalResume =
      'Alex Rivera\nComputer Science Student\nSkills: TypeScript, React, Python\nBuilt web dashboards.';

    const tailoredResult: TailoredResumeResult = {
      fullName: 'Alex Rivera',
      contactLine: 'alex@example.com | New York, NY',
      summary: 'Software engineer experienced with TypeScript, React, and Docker deployments.',
      skills: ['TypeScript', 'React', 'Python', 'Docker', 'CI/CD'],
      experience: [
        {
          company: 'TechLab',
          role: 'Software Engineer Intern',
          duration: 'Summer 2026',
          bullets: ['Containerized microservices with Docker and automated CI/CD pipelines.'],
        },
      ],
      projects: [],
      education: [],
      plainTextResume: 'Alex Rivera tailored resume',
      changesMade: {
        keywordsAdded: ['Docker', 'CI/CD'],
        adjustments: ['Mirrored Docker and CI/CD terminology'],
        unfilledGaps: [],
      },
    };

    const terms = extractDiffHighlightTerms(originalResume, tailoredResult);
    expect(terms).toContain('Docker');
    expect(terms).toContain('CI/CD');

    const segments = splitTextWithHighlights('Containerized with Docker and CI/CD.', terms);
    expect(segments.filter((s) => s.highlighted).map((s) => s.text)).toEqual(['Docker', 'CI/CD']);

    render(
      <TailoredResumeModal
        isOpen={true}
        onClose={vi.fn()}
        job={makeJob()}
        profileSkills={['TypeScript', 'React', 'Python']}
        originalResumeText={originalResume}
        syncedSessionSkills={[]}
        loading={false}
        error={null}
        result={tailoredResult}
        selectedMissingSkills={[]}
        hasRetailored={false}
        onChangeSelectedMissingSkills={vi.fn()}
        onRegenerate={vi.fn()}
        onUpdateJobMatchScore={vi.fn()}
      />
    );

    // Original Resume pane is hidden before toggling Show Diff
    expect(screen.queryByLabelText('Original Resume')).not.toBeInTheDocument();

    const showDiffBtn = screen.getByRole('button', { name: /show diff/i });
    fireEvent.click(showDiffBtn);

    // Side-by-side Original Resume pane appears with raw text
    const origPane = screen.getByLabelText('Original Resume');
    expect(origPane).toBeInTheDocument();
    expect(origPane).toHaveTextContent('Built web dashboards.');

    // Newly added keywords are highlighted inside <mark> tags in green inside Tailored Resume preview
    const previewPane = screen.getByLabelText('Tailored Resume Preview');
    const marks = previewPane.querySelectorAll('mark');
    expect(marks.length).toBeGreaterThanOrEqual(2);
    const markedTexts = Array.from(marks).map((m) => m.textContent);
    expect(markedTexts).toContain('Docker');
    expect(markedTexts).toContain('CI/CD');
  });
});
