import { describe, expect, it } from 'vitest';
import {
  appendOriginalStatusToNotes,
  diceSimilarity,
  fuzzyAutoMapHeaders,
  getUnmappedColumns,
  mapSpreadsheetRowsToDrafts,
  normalizeImportedStatus,
  normalizeImportedStatusWithMeta,
} from '../spreadsheetMapper';
import { parseFlexibleDateToIso, sanitizeCustomFields } from '../storage';

describe('normalizeImportedStatusWithMeta & normalizeImportedStatus', () => {
  it('maps canonical statuses and common status variations accurately', () => {
    expect(normalizeImportedStatus('Submitted')).toBe('Applied');
    expect(normalizeImportedStatus('Sent')).toBe('Applied');
    expect(normalizeImportedStatus('In Review')).toBe('Applied');

    expect(normalizeImportedStatus('OA')).toBe('OA / Assessment');
    expect(normalizeImportedStatus('Online Assessment')).toBe('OA / Assessment');
    expect(normalizeImportedStatus('CodeSignal')).toBe('OA / Assessment');
    expect(normalizeImportedStatus('Take-home')).toBe('OA / Assessment');

    expect(normalizeImportedStatus('Phone Screen')).toBe('Interview');
    expect(normalizeImportedStatus('Onsite')).toBe('Interview');
    expect(normalizeImportedStatus('Virtual On-Site')).toBe('Interview');
    expect(normalizeImportedStatus('Final Round')).toBe('Interview');
    expect(normalizeImportedStatus('Round 2')).toBe('Interview');

    expect(normalizeImportedStatus('Ghosted')).toBe('Rejected');
    expect(normalizeImportedStatus('Declined')).toBe('Rejected');
    expect(normalizeImportedStatus('Withdrew')).toBe('Rejected');
    expect(normalizeImportedStatus('No Response')).toBe('Rejected');

    expect(normalizeImportedStatus('Verbal Offer')).toBe('Offer');
    expect(normalizeImportedStatus('Accepted')).toBe('Offer');

    expect(normalizeImportedStatus('Wishlist')).toBe('Saved');
    expect(normalizeImportedStatus('To Apply')).toBe('Saved');
    expect(normalizeImportedStatus('Bookmarked')).toBe('Saved');
  });

  it('defaults unknown non-empty statuses to Applied while flagging wasUnknown and originalLabel', () => {
    const meta = normalizeImportedStatusWithMeta('Coffee Chat Scheduled');
    expect(meta).toEqual({
      status: 'Applied',
      wasUnknown: true,
      originalLabel: 'Coffee Chat Scheduled',
    });
  });

  it('defaults blank or non-string statuses to Applied with wasUnknown: false', () => {
    expect(normalizeImportedStatusWithMeta('')).toEqual({
      status: 'Applied',
      wasUnknown: false,
      originalLabel: '',
    });
    expect(normalizeImportedStatusWithMeta('   ')).toEqual({
      status: 'Applied',
      wasUnknown: false,
      originalLabel: '',
    });
    expect(normalizeImportedStatusWithMeta(null)).toEqual({
      status: 'Applied',
      wasUnknown: false,
      originalLabel: '',
    });
    expect(normalizeImportedStatusWithMeta(42)).toEqual({
      status: 'Applied',
      wasUnknown: false,
      originalLabel: '',
    });
  });
});

describe('diceSimilarity & fuzzyAutoMapHeaders', () => {
  it('computes expected Dice bigram similarity bounds', () => {
    expect(diceSimilarity('company', 'company')).toBe(1);
    expect(diceSimilarity('', 'company')).toBe(0);
    expect(diceSimilarity('a', 'ab')).toBe(0);
    expect(diceSimilarity('companys', 'company')).toBeGreaterThan(0.8);
  });

  it('auto-maps non-standard custom spreadsheet headers without double-assigning columns', () => {
    const headers = [
      'Employer Name',
      'Position_Title',
      'Apply Link',
      'Pipeline Stage',
      'Submitted On',
      'Referral',
      'Recruiter',
      'Target Salary',
    ];
    const rows = [
      [
        'Stripe',
        'SWE Intern',
        'https://boards.greenhouse.io/stripe/jobs/1',
        'Phone Screen',
        '2026-10-05',
        'Alex Chen',
        'Jamie Recruiter',
        '$60/hr',
      ],
    ];

    const mapping = fuzzyAutoMapHeaders(headers, rows);
    expect(mapping).toEqual({
      company: 0,
      role: 1,
      jobUrl: 2,
      status: 3,
      dateApplied: 4,
    });

    const unmapped = getUnmappedColumns(headers, mapping);
    expect(unmapped.map((c) => c.header)).toEqual(['Referral', 'Recruiter', 'Target Salary']);
  });

  it('uses content-aware boosts to identify URL and date columns even with vague headers', () => {
    const headers = ['Org', 'Opening', 'Portal', 'Stage', 'When'];
    const rows = [
      ['Figma', 'Design Eng', 'https://boards.greenhouse.io/figma/1', 'OA', '10/14/2026'],
      ['Linear', 'FE Intern', 'https://linear.app/careers/2', 'Applied', '10/15/2026'],
    ];

    const mapping = fuzzyAutoMapHeaders(headers, rows);
    expect(mapping.company).toBe(0);
    expect(mapping.role).toBe(1);
    expect(mapping.jobUrl).toBe(2);
    expect(mapping.status).toBe(3);
  });

  it('returns -1 for core fields that do not exist in the spreadsheet', () => {
    const headers = ['Company', 'Role', 'Referral'];
    const rows = [['OpenAI', 'SWE Intern', 'Sam']];
    const mapping = fuzzyAutoMapHeaders(headers, rows);
    expect(mapping.company).toBe(0);
    expect(mapping.role).toBe(1);
    expect(mapping.jobUrl).toBe(-1);
    expect(mapping.status).toBe(-1);
    expect(mapping.dateApplied).toBe(-1);
  });
});

describe('mapSpreadsheetRowsToDrafts', () => {
  it('preserves unmapped columns as customFields, hydrates location/salary/notes, and preserves unknown statuses in notes', () => {
    const headers = [
      'Company',
      'Role',
      'Job URL',
      'Status',
      'Date Applied',
      'Referral',
      'Salary',
      'Location',
      'Notes',
      '__proto__',
    ];
    const rows: unknown[][] = [
      [
        'Stripe',
        'Backend Intern',
        'https://stripe.com/jobs/123',
        'Waitlisted',
        '2026-10-12',
        'Jordan Lee',
        '$58/hr',
        'NYC',
        'Applied via career fair',
        'polluted',
      ],
      [
        'Datadog',
        'Frontend Intern',
        'javascript:alert(1)',
        'Phone Screen',
        45500, // Excel serial date
        '',
        '',
        'Remote',
        '',
        '',
      ],
      // Completely empty row -> should be skipped
      ['', '', '', '', '', '', '', '', '', ''],
    ];

    const mapping = fuzzyAutoMapHeaders(headers, rows);
    const drafts = mapSpreadsheetRowsToDrafts({ headers, rows, columnMapping: mapping });

    expect(drafts).toHaveLength(2);

    // Row 0 checks
    expect(drafts[0].company).toBe('Stripe');
    expect(drafts[0].role).toBe('Backend Intern');
    expect(drafts[0].jobUrl).toBe('https://stripe.com/jobs/123');
    expect(drafts[0].status).toBe('Applied');
    expect(drafts[0].originalStatusLabel).toBe('Waitlisted');
    expect(drafts[0].notes).toBe('Applied via career fair | Original status: "Waitlisted"');
    expect(drafts[0].location).toBe('NYC');
    expect(drafts[0].salaryRange).toBe('$58/hr');
    expect(drafts[0].customFields).toEqual({
      Referral: 'Jordan Lee',
      Salary: '$58/hr',
      Location: 'NYC',
      Notes: 'Applied via career fair',
    });
    expect(Object.prototype.hasOwnProperty.call(drafts[0].customFields, '__proto__')).toBe(false);

    // Row 1 checks: unsafe URL stripped, Phone Screen -> Interview, Excel serial date parsed
    expect(drafts[1].jobUrl).toBe('');
    expect(drafts[1].status).toBe('Interview');
    expect(drafts[1].originalStatusLabel).toBeUndefined();
    expect(drafts[1].dateApplied).toMatch(/^2024-/);
    expect(drafts[1].location).toBe('Remote');
    expect(drafts[1].customFields).toEqual({ Location: 'Remote' });
  });

  it('respects per-row statusOverrides and handles unmapped core fields gracefully', () => {
    const headers = ['Company', 'Recruiter'];
    const rows = [['Vercel', 'Taylor']];
    const drafts = mapSpreadsheetRowsToDrafts({
      headers,
      rows,
      columnMapping: { company: 0, role: -1, jobUrl: -1, status: -1, dateApplied: -1 },
      sheetIndex: 2,
      statusOverrides: { 'sheet-2-0': 'Offer' },
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0].tempId).toBe('sheet-2-0');
    expect(drafts[0].role).toBe('Not listed');
    expect(drafts[0].status).toBe('Offer');
    expect(drafts[0].customFields).toEqual({ Recruiter: 'Taylor' });
  });
});

describe('appendOriginalStatusToNotes, parseFlexibleDateToIso & sanitizeCustomFields', () => {
  it('appends original status without duplicating an existing tag', () => {
    expect(appendOriginalStatusToNotes('', 'On Hold')).toBe('Original status: "On Hold"');
    const once = appendOriginalStatusToNotes('Referred by Sam', 'On Hold');
    expect(once).toBe('Referred by Sam | Original status: "On Hold"');
    expect(appendOriginalStatusToNotes(once, 'On Hold')).toBe(once);
  });

  it('parses Date objects, Excel serial numbers, YYYY-MM-DD, MM/DD/YY, and rejects invalid dates', () => {
    expect(parseFlexibleDateToIso(new Date('2026-05-01T00:00:00.000Z'))).toBe(
      '2026-05-01T00:00:00.000Z'
    );
    expect(parseFlexibleDateToIso('2026-10-15')).toContain('2026-10-15');
    expect(parseFlexibleDateToIso('10/15/26')).toContain('2026-10-15');
    expect(parseFlexibleDateToIso('N/A')).toBeNull();
    expect(parseFlexibleDateToIso('Not listed')).toBeNull();
    expect(parseFlexibleDateToIso(123)).toBeNull();
  });

  it('sanitizes customFields by stripping unsafe keys and empty values', () => {
    const clean = sanitizeCustomFields({
      '  Referral  ': '  Alex  ',
      Empty: '   ',
      constructor: 'bad',
      prototype: 'bad',
    });
    expect(clean).toEqual({ Referral: 'Alex' });
    expect(sanitizeCustomFields({})).toBeUndefined();
    expect(sanitizeCustomFields(null)).toBeUndefined();
  });
});
