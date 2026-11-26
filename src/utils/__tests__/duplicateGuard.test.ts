import { describe, expect, it } from 'vitest';
import { ImportedJobDraft, JobApplication } from '../../types';
import {
  classifyBulkImportDuplicates,
  findDuplicateJob,
  getSafeHttpUrl,
  normalizeJobUrl,
  normalizeTextKey,
} from '../storage';

function makeJob(overrides: Partial<JobApplication> = {}): JobApplication {
  return {
    id: 'job-1',
    company: 'Stripe',
    role: 'Software Engineer Intern',
    location: 'San Francisco, CA',
    salaryRange: '$55/hr',
    applicationDeadline: 'Not listed',
    requiredSkills: ['TypeScript', 'React'],
    jobUrl: 'https://boards.greenhouse.io/stripe/jobs/123456',
    matchScore: 80,
    matchedSkills: ['TypeScript'],
    missingSkills: ['React'],
    tailoredBullets: [],
    redFlags: {
      noSalary: false,
      staffingAgency: false,
      staffingReason: '',
      scamSignals: false,
      scamReasons: [],
    },
    profileWasEmpty: false,
    status: 'Applied',
    rawDescription: '',
    dateAdded: '2026-10-01T12:00:00.000Z',
    dateApplied: '2026-10-01T12:00:00.000Z',
    lastStatusChange: '2026-10-01T12:00:00.000Z',
    notes: '',
    ...overrides,
  };
}

function makeDraft(overrides: Partial<ImportedJobDraft> = {}): ImportedJobDraft {
  return {
    tempId: 'row-0',
    company: 'Datadog',
    role: 'Backend Intern',
    jobUrl: 'https://careers.datadoghq.com/detail/999',
    status: 'Applied',
    dateApplied: '2026-10-02T12:00:00.000Z',
    location: 'New York, NY',
    salaryRange: 'Not listed',
    notes: '',
    ...overrides,
  };
}

describe('getSafeHttpUrl', () => {
  it('accepts valid http and https URLs and adds https:// when scheme is omitted', () => {
    expect(getSafeHttpUrl('https://stripe.com/jobs/123')).toBe('https://stripe.com/jobs/123');
    expect(getSafeHttpUrl('http://example.org/careers')).toBe('http://example.org/careers');
    expect(getSafeHttpUrl('jobs.lever.co/figma/abc')).toBe('https://jobs.lever.co/figma/abc');
  });

  it('rejects dangerous protocols, empty strings, "Not listed", and bare hostnames', () => {
    expect(getSafeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(getSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(getSafeHttpUrl('   ')).toBeNull();
    expect(getSafeHttpUrl(null)).toBeNull();
    expect(getSafeHttpUrl(undefined)).toBeNull();
    expect(getSafeHttpUrl('Not listed')).toBeNull();
    expect(getSafeHttpUrl('localhost/jobs')).toBeNull();
  });
});

describe('normalizeJobUrl', () => {
  it('strips query parameters, hash fragments, trailing slashes, www., and normalizes case', () => {
    const a = normalizeJobUrl(
      'HTTPS://WWW.Boards.Greenhouse.io/Stripe/Jobs/123456/?utm_source=linkedin&gh_jid=987#apply'
    );
    const b = normalizeJobUrl('http://boards.greenhouse.io/stripe/jobs/123456');
    expect(a).toBe('boards.greenhouse.io/stripe/jobs/123456');
    expect(a).toBe(b);
  });

  it('returns empty string for invalid or non-HTTP URLs', () => {
    expect(normalizeJobUrl('')).toBe('');
    expect(normalizeJobUrl('Not listed')).toBe('');
    expect(normalizeJobUrl('javascript:void(0)')).toBe('');
  });
});

describe('normalizeTextKey', () => {
  it('lowercases, strips punctuation, and collapses repeated whitespace', () => {
    expect(normalizeTextKey('  Stripe, Inc. — SWE (Intern)  ')).toBe('stripe inc swe intern');
    expect(normalizeTextKey('Meta / Facebook')).toBe('meta facebook');
  });
});

describe('findDuplicateJob', () => {
  const existing = [
    makeJob({
      id: 'stripe-1',
      company: 'Stripe',
      role: 'Software Engineer Intern',
      jobUrl: 'https://boards.greenhouse.io/stripe/jobs/123456?utm_campaign=fall',
    }),
    makeJob({
      id: 'figma-1',
      company: 'Figma, Inc.',
      role: 'Product Engineer - Intern',
      jobUrl: 'Not listed',
    }),
    makeJob({
      id: 'unknown-1',
      company: 'Not listed',
      role: 'Not listed',
      jobUrl: 'Not listed',
    }),
  ];

  it('detects duplicates by normalized URL even when tracking params, scheme, or www differ', () => {
    const match = findDuplicateJob(
      {
        company: 'Different Name',
        role: 'Different Role',
        jobUrl: 'http://www.boards.greenhouse.io/stripe/jobs/123456/?ref=jobboard#top',
      },
      existing
    );
    expect(match).not.toBeNull();
    expect(match?.reason).toBe('url');
    expect(match?.existingJob.id).toBe('stripe-1');
  });

  it('detects duplicates by normalized company + role case-insensitively and punctuation-insensitively', () => {
    const match = findDuplicateJob(
      {
        company: 'figma inc',
        role: 'Product Engineer Intern',
        jobUrl: 'https://different-portal.example.com/999',
      },
      existing
    );
    expect(match).not.toBeNull();
    expect(match?.reason).toBe('company_role');
    expect(match?.existingJob.id).toBe('figma-1');
  });

  it('does not falsely match jobs whose company or role is "Not listed" or blank', () => {
    expect(
      findDuplicateJob({ company: 'Not listed', role: 'Not listed', jobUrl: '' }, existing)
    ).toBeNull();
    expect(findDuplicateJob({ company: '', role: 'Software Engineer Intern' }, existing)).toBeNull();
  });

  it('returns null when neither URL nor company+role match', () => {
    const match = findDuplicateJob(
      {
        company: 'Stripe',
        role: 'Machine Learning Engineer Intern',
        jobUrl: 'https://boards.greenhouse.io/stripe/jobs/999999',
      },
      existing
    );
    expect(match).toBeNull();
  });
});

describe('classifyBulkImportDuplicates', () => {
  const existing = [
    makeJob({
      id: 'existing-stripe',
      company: 'Stripe',
      role: 'Software Engineer Intern',
      jobUrl: 'https://boards.greenhouse.io/stripe/jobs/100',
    }),
  ];

  it('classifies tracker duplicates, intra-batch URL duplicates, intra-batch company+role duplicates, and unique rows', () => {
    const drafts: ImportedJobDraft[] = [
      // 0: matches existing tracker by URL (with extra query params)
      makeDraft({
        tempId: 'r0',
        company: 'Stripe Payments',
        role: 'SWE Intern',
        jobUrl: 'https://www.boards.greenhouse.io/stripe/jobs/100/?gh_src=abc',
      }),
      // 1: brand new job
      makeDraft({
        tempId: 'r1',
        company: 'Datadog',
        role: 'Backend Engineer Intern',
        jobUrl: 'https://careers.datadoghq.com/detail/500',
      }),
      // 2: intra-batch duplicate of row 1 by URL
      makeDraft({
        tempId: 'r2',
        company: 'Datadog Inc',
        role: 'Backend Intern',
        jobUrl: 'https://careers.datadoghq.com/detail/500?utm_medium=email',
      }),
      // 3: intra-batch duplicate of row 1 by company + role (different URL)
      makeDraft({
        tempId: 'r3',
        company: 'datadog',
        role: 'Backend Engineer Intern!',
        jobUrl: 'https://linkedin.com/jobs/view/77777',
      }),
      // 4: brand new job with no URL
      makeDraft({
        tempId: 'r4',
        company: 'Linear',
        role: 'Frontend Engineer',
        jobUrl: '',
      }),
    ];

    const classified = classifyBulkImportDuplicates(drafts, existing);

    expect(classified[0].duplicate).toEqual({
      source: 'tracker',
      existingJob: existing[0],
      reason: 'url',
    });
    expect(classified[1].duplicate).toBeNull();
    expect(classified[2].duplicate).toEqual({
      source: 'batch',
      firstRowIndex: 1,
      reason: 'url',
    });
    expect(classified[3].duplicate).toEqual({
      source: 'batch',
      firstRowIndex: 1,
      reason: 'company_role',
    });
    expect(classified[4].duplicate).toBeNull();
  });
});
