import { ApplicantProfile, ExperienceLevel, JobSearchResultItem, WorkMode } from '../types';

export interface ExperienceLevelOption {
  value: ExperienceLevel;
  label: string;
  atsQueryClause: string;
}

export interface WorkModeOption {
  value: WorkMode;
  label: string;
}

export const WORK_MODE_OPTIONS: WorkModeOption[] = [
  { value: 'all', label: 'All' },
  { value: 'remote', label: 'Remote Only' },
  { value: 'onsite', label: 'On-site / Hybrid' },
];

export const EXPERIENCE_LEVEL_OPTIONS: ExperienceLevelOption[] = [
  { value: 'all', label: 'All Levels', atsQueryClause: '' },
  {
    value: 'internship',
    label: 'Internship',
    atsQueryClause: '("Intern" OR "Internship")',
  },
  {
    value: 'entry',
    label: 'Entry / New Grad',
    atsQueryClause: '("Entry Level" OR "New Grad" OR "Junior")',
  },
  {
    value: 'mid',
    label: 'Mid-Level',
    atsQueryClause: '("Mid-Level" OR "Mid Level" OR "II")',
  },
  {
    value: 'senior',
    label: 'Senior+',
    atsQueryClause: '("Senior" OR "Staff" OR "Lead")',
  },
];

const SENIOR_TITLE_PATTERN =
  /\b(senior|sr\.?|staff|principal|lead|tech\s+lead|team\s+lead|engineering\s+manager|manager|director|head\s+of|vp|vice\s+president|architect|distinguished|fellow|chief|iii|iv)\b/i;

// Explicit senior engineering titles required to classify a profile as Senior+ when student signals exist
const EXPLICIT_SENIOR_ENGINEERING_TITLE_PATTERN =
  /\b((?:senior|sr\.?|staff|principal|distinguished|fellow)\s+(?:software|frontend|front-end|backend|back-end|full[- ]?stack|systems|platform|cloud|devops|infrastructure|security|mobile|ml|ai|data|site\s+reliability|product)?\s*(?:engineer|developer|architect|scientist)|lead\s+(?:software|frontend|backend|full[- ]?stack|platform|systems|data|ml|ai)\s+(?:engineer|developer)|engineering\s+manager|head\s+of\s+engineering|vp\s+of\s+engineering)\b/i;

const EXECUTIVE_OR_STAFF_PATTERN =
  /\b(staff|principal|director|head\s+of|vp|vice\s+president|distinguished|fellow|chief)\b/i;

const INTERNSHIP_PATTERN =
  /\b(intern|internship|co-?op|student\s+worker|summer\s+20\d{2}\s+intern)\b/i;

const ENTRY_PATTERN =
  /\b(entry[- ]?level|new\s*grad|recent\s*grad|junior|jr\.?|associate|early\s*career|graduate\s+engineer|level\s*1)\b/i;

const MID_PATTERN = /\b(mid[- ]?level|mid\s+level|intermediate|engineer\s+ii|developer\s+ii)\b/i;

const HIGH_YEARS_REQUIRED_PATTERN =
  /\b([5-9]|1\d)\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:professional\s+|industry\s+|software\s+|work\s+)?experience\b/i;

const NON_TECH_ROLE_PATTERN =
  /\b(cashier|barista|retail|sales\s+associate|waiter|waitress|server|bartender|hostess|host|receptionist|warehouse|delivery|driver|courier|lifeguard|camp\s+counselor|tutor|teaching\s+assistant|resident\s+assistant|customer\s+service|store\s+clerk|crew\s+member|shift\s+supervisor|team\s+member|front\s+desk|valet|janitor|cook|chef|dishwasher)\b/i;

// US country, state names, state abbreviations (paired safely), and major US metro/tech cities
const EXPLICIT_USA_TERM_PATTERN = /\b(usa|u\.s\.a\.?|u\.s\.|united\s+states|us)\b/i;

const US_STATE_FULL_NAMES_PATTERN =
  /\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new\s+hampshire|new\s+jersey|new\s+mexico|new\s+york|north\s+carolina|north\s+dakota|ohio|oklahoma|oregon|pennsylvania|rhode\s+island|south\s+carolina|south\s+dakota|tennessee|texas|utah|vermont|virginia|washington|west\s+virginia|wisconsin|wyoming|district\s+of\s+columbia)\b/i;

// Require comma/slash/paren separator OR uppercase state code so common English words (in, or, me, hi, ok, de) never false-match
const US_STATE_ABBR_COMMA_PATTERN =
  /(?:,|\(|\/|-)\s*(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/i;

const US_STATE_ABBR_EXACT_UPPER_PATTERN =
  /\b(AL|AK|AZ|AR|CA|CO|CT|FL|GA|IA|ID|IL|KS|KY|MA|MD|MI|MN|MO|MS|MT|NC|ND|NE|NH|NJ|NM|NV|NY|OH|PA|RI|SC|SD|TN|TX|UT|VA|VT|WA|WI|WV|WY|DC)\b/;

const US_MAJOR_CITIES_PATTERN =
  /\b(nyc|new\s+york\s+city|manhattan|brooklyn|queens|bronx|staten\s+island|astoria|long\s+island\s+city|san\s+francisco|bay\s+area|silicon\s+valley|palo\s+alto|mountain\s+view|menlo\s+park|cupertino|sunnyvale|san\s+jose|san\s+diego|los\s+angeles|seattle|bellevue|redmond|boston|cambridge|austin|dallas|houston|chicago|atlanta|denver|boulder|miami|philadelphia|portland|minneapolis|raleigh|durham|charlotte|nashville|pittsburgh|phoenix|salt\s+lake\s+city|detroit|columbus|indianapolis|arlington|reston|hoboken|jersey\s+city|washington\s+d\.?c\.?)\b/i;

// Non-US countries & global/regional pools strictly excluded from USA-only remote results
const STRICT_NON_US_OR_GLOBAL_PATTERN =
  /\b(worldwide|anywhere|global|international|europe|european|emea|eu|uk|u\.k\.|united\s+kingdom|england|scotland|wales|london|portugal|lisbon|porto|germany|berlin|munich|france|paris|spain|madrid|barcelona|netherlands|amsterdam|poland|warsaw|ireland|dublin|italy|milan|sweden|stockholm|switzerland|zurich|austria|vienna|belgium|denmark|norway|finland|czech|romania|ukraine|latam|latin\s+america|south\s+america|central\s+america|brazil|mexico|argentina|colombia|chile|peru|apac|asia|australia|sydney|melbourne|new\s+zealand|india|bangalore|bengaluru|singapore|japan|tokyo|korea|china|philippines|vietnam|indonesia|africa|middle\s+east|israel|dubai|uae)\b/i;

const NON_US_EXPLICIT_SEARCH_PATTERN =
  /\b(uk|u\.k\.|united\s+kingdom|london|canada|toronto|vancouver|montreal|europe|germany|berlin|france|paris|portugal|spain|india|australia|singapore|japan|latam|apac|brazil|mexico|ireland|dublin|netherlands|amsterdam)\b/i;

const REMOTE_INDICATOR_PATTERN =
  /\b(remote|flexible\s*\/\s*remote|work\s+from\s+home|wfh|telecommute)\b/i;

// NYC neighborhoods/boroughs normalized to "New York, NY"
const NYC_METRO_LOCATION_PATTERN =
  /^(?:astoria|queens|brooklyn|the\s+bronx|bronx|manhattan|staten\s+island|long\s+island\s+city|lic|flushing|williamsburg|harlem|midtown|soho|tribeca|nyc|new\s+york(?:\s+city)?)(?:\s*,\s*(?:ny|new\s+york))?(?:\s*,\s*(?:usa|u\.s\.a\.?|us|united\s+states))?$/i;

const MAJOR_CITY_NORMALIZATIONS: Array<{ pattern: RegExp; normalized: string }> = [
  { pattern: NYC_METRO_LOCATION_PATTERN, normalized: 'New York, NY' },
  {
    pattern:
      /^(?:sf|san\s+francisco|san\s+francisco\s+bay\s+area|bay\s+area)(?:\s*,\s*(?:ca|california))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'San Francisco, CA',
  },
  {
    pattern:
      /^boston(?:\s*,\s*(?:ma|massachusetts))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Boston, MA',
  },
  {
    pattern:
      /^seattle(?:\s*,\s*(?:wa|washington))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Seattle, WA',
  },
  {
    pattern: /^austin(?:\s*,\s*(?:tx|texas))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Austin, TX',
  },
  {
    pattern:
      /^chicago(?:\s*,\s*(?:il|illinois))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Chicago, IL',
  },
  {
    pattern:
      /^(?:la|los\s+angeles)(?:\s*,\s*(?:ca|california))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Los Angeles, CA',
  },
  {
    pattern:
      /^(?:dc|washington\s*,?\s*d\.?c\.?)(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Washington, DC',
  },
  {
    pattern:
      /^atlanta(?:\s*,\s*(?:ga|georgia))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Atlanta, GA',
  },
  {
    pattern:
      /^denver(?:\s*,\s*(?:co|colorado))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Denver, CO',
  },
  {
    pattern: /^miami(?:\s*,\s*(?:fl|florida))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Miami, FL',
  },
  {
    pattern:
      /^(?:philly|philadelphia)(?:\s*,\s*(?:pa|pennsylvania))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Philadelphia, PA',
  },
  {
    pattern: /^dallas(?:\s*,\s*(?:tx|texas))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Dallas, TX',
  },
  {
    pattern: /^houston(?:\s*,\s*(?:tx|texas))?(?:\s*,\s*(?:usa|us|united\s+states))?$/i,
    normalized: 'Houston, TX',
  },
];

/**
 * Strips 5-digit ZIP codes and normalizes boroughs, neighborhoods, and shorthand city inputs
 * into clean searchable "City, ST" format (e.g., "Astoria, NY 11102" -> "New York, NY").
 */
export function normalizeLocationForSearch(rawLocation?: string | null): string {
  if (!rawLocation) return '';
  let cleaned = rawLocation
    .replace(/\b\d{5}(?:-\d{4})?\b/g, ' ')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/^[,\s-]+|[,\s-]+$/g, '')
    .trim();

  if (!cleaned) return '';

  // Also strip trailing ", USA" / ", US" / ", United States" when preceded by a city/state
  const withoutTrailingCountry = cleaned
    .replace(/,\s*(?:usa|u\.s\.a\.?|us|united\s+states)$/i, '')
    .trim();
  if (withoutTrailingCountry && withoutTrailingCountry.includes(',')) {
    cleaned = withoutTrailingCountry;
  }

  for (const rule of MAJOR_CITY_NORMALIZATIONS) {
    if (rule.pattern.test(cleaned)) {
      return rule.normalized;
    }
  }

  // Handle "Astoria, Queens, NY" or "Long Island City, Queens, NY"
  if (
    /\b(astoria|queens|brooklyn|bronx|manhattan|staten\s+island|long\s+island\s+city)\b/i.test(
      cleaned
    ) &&
    /(?:,\s*(?:ny|new\s+york)\b|^[^,]+$)/i.test(cleaned)
  ) {
    return 'New York, NY';
  }

  return cleaned;
}

/**
 * Returns true if a location string clearly refers to a United States location.
 */
export function isUsLocationText(locationText?: string | null): boolean {
  const raw = (locationText || '').trim();
  if (!raw) return false;
  if (
    EXPLICIT_USA_TERM_PATTERN.test(raw) ||
    US_STATE_FULL_NAMES_PATTERN.test(raw) ||
    US_STATE_ABBR_COMMA_PATTERN.test(raw) ||
    US_STATE_ABBR_EXACT_UPPER_PATTERN.test(raw) ||
    US_MAJOR_CITIES_PATTERN.test(raw)
  ) {
    return true;
  }
  return false;
}

/**
 * Determines whether strict USA-only remote filtering should be enforced:
 * True when the user entered a US city/state/country, OR when they didn't specify a foreign
 * location and their Applicant Profile is located in the US.
 */
export function shouldEnforceStrictUsaRemote(
  searchLocation?: string | null,
  profileLocation?: string | null
): boolean {
  const loc = (searchLocation || '').trim();
  if (loc) {
    if (isUsLocationText(loc)) return true;
    // If user explicitly searched a non-US country/city (e.g., "London, UK"), don't force USA-only
    if (NON_US_EXPLICIT_SEARCH_PATTERN.test(loc)) return false;
  }
  return isUsLocationText(profileLocation);
}

/**
 * Strict USA-only allowlist for remote job listings:
 * - Strictly excludes Worldwide, Anywhere, Europe, UK, Portugal, LATAM, APAC, etc.
 * - Strictly excludes North America or Canada-only unless USA/US/United States or a US state/city is explicitly present.
 * - Only keeps listings whose location/geo field explicitly names USA, US, United States, or a valid US state/city.
 */
export function isAllowedStrictUsaRemoteLocation(locationText?: string | null): boolean {
  const raw = (locationText || '').trim();
  if (!raw) return false;
  if (STRICT_NON_US_OR_GLOBAL_PATTERN.test(raw)) {
    return false;
  }
  return isUsLocationText(raw);
}

/**
 * Determines if a job search listing is a remote job.
 */
export function isRemoteListing(
  job: Pick<JobSearchResultItem, 'location' | 'title' | 'sourceBoard' | 'isRemote'>
): boolean {
  if (typeof job.isRemote === 'boolean') return job.isRemote;
  if (job.sourceBoard === 'Remotive' || job.sourceBoard === 'Jobicy') return true;
  return REMOTE_INDICATOR_PATTERN.test(`${job.location || ''} ${job.title || ''}`);
}

/**
 * Evaluates whether a job listing passes the selected WorkMode filter and strict USA-only remote allowlist.
 */
export function matchesWorkModeAndGeo(
  job: Pick<JobSearchResultItem, 'location' | 'title' | 'sourceBoard' | 'isRemote'>,
  workMode: WorkMode,
  strictUsaRemote: boolean
): boolean {
  const remote = isRemoteListing(job);

  if (workMode === 'onsite') {
    // Skip remote-only boards and remote-only listings
    if (job.sourceBoard === 'Remotive' || job.sourceBoard === 'Jobicy') return false;
    const locLower = (job.location || '').toLowerCase();
    const isHybrid = /\bhybrid\b/i.test(`${job.location || ''} ${job.title || ''}`);
    if (remote && !isHybrid && !/\bon-?site\b/i.test(locLower)) {
      return false;
    }
    return true;
  }

  if (workMode === 'remote') {
    if (!remote) return false;
    if (strictUsaRemote) {
      return isAllowedStrictUsaRemoteLocation(job.location);
    }
    return true;
  }

  // workMode === 'all'
  if (remote && strictUsaRemote) {
    return isAllowedStrictUsaRemoteLocation(job.location);
  }
  return true;
}

function extractMaxMentionedYears(text: string): number {
  let maxYears = 0;
  const regex =
    /\b(\d{1,2})\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:professional\s+|industry\s+|software\s+|engineering\s+|work\s+|hands-on\s+)?experience\b/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const yrs = Number(match[1]);
    if (Number.isFinite(yrs) && yrs > maxYears && yrs <= 40) {
      maxYears = yrs;
    }
  }
  return maxYears;
}

function estimateExperienceYearsFromRoles(
  profile: ApplicantProfile,
  referenceYear: number
): number {
  let totalYears = 0;
  for (const exp of profile.experience) {
    const role = (exp.role || '').trim();
    if (INTERNSHIP_PATTERN.test(role) || NON_TECH_ROLE_PATTERN.test(role)) continue;
    const duration = exp.duration || '';
    const years = duration.match(/\b(19\d{2}|20\d{2})\b/g);
    if (!years || years.length === 0) continue;
    const startYear = Number(years[0]);
    const endYear = /\b(present|current|now)\b/i.test(duration)
      ? referenceYear
      : years.length >= 2
        ? Number(years[years.length - 1])
        : startYear;
    if (endYear >= startYear && startYear >= 1980 && endYear <= referenceYear + 1) {
      totalYears += Math.max(0.5, endYear - startYear);
    }
  }
  return totalYears;
}

function extractEducationAndGradYears(profile: ApplicantProfile): number[] {
  const gradText = [
    profile.graduationDate,
    ...profile.education.map((e) => `${e.graduationDate} ${e.degree} ${e.field} ${e.details}`),
  ]
    .join(' ')
    .trim();

  const years: number[] = (gradText.match(/\b(20\d{2})\b/g) || []).map(Number);

  const resumeText = profile.resumeRawText || '';
  const contextualGradRegex =
    /(?:expected|class\s+of|graduat(?:ing|ion)|candidate|undergraduate|b\.?s\.?|b\.?a\.?|b\.?e\.?|m\.?s\.?|bachelor|university|college)[^.\n]{0,60}\b(20\d{2})\b/gi;
  let match: RegExpExecArray | null;
  while ((match = contextualGradRegex.exec(resumeText)) !== null) {
    const y = Number(match[1]);
    if (Number.isFinite(y)) years.push(y);
  }

  // Also detect any standalone future year (>= 2026) in resume text (such as "May 2027" in Education block)
  const standaloneYearRegex = /\b(20[2-3]\d)\b/g;
  while ((match = standaloneYearRegex.exec(resumeText)) !== null) {
    const y = Number(match[1]);
    if (Number.isFinite(y)) years.push(y);
  }

  return years;
}

/**
 * Infers a sensible default ExperienceLevel purely from the user's local ApplicantProfile
 * (resume text, graduation date, education, and experience) using zero AI quota.
 *
 * Priority rules:
 * 1. Explicit Senior Software Engineer / Staff Engineer / Principal Engineer title -> 'senior'
 * 2. Student / new-grad signals (future or current graduation year >= referenceYear,
 *    'Undergraduate', 'Student', or 'Intern') ALWAYS default to 'entry' (never 'senior'),
 *    regardless of older non-engineering work dates.
 * 3. Otherwise evaluate professional engineering years (5+ -> 'senior', 2-4 -> 'mid', else 'entry').
 */
export function inferExperienceLevelFromProfile(
  profile: ApplicantProfile,
  referenceYear = new Date().getFullYear()
): ExperienceLevel {
  const hasAnyProfileData = Boolean(
    profile.fullName.trim() ||
      profile.resumeRawText.trim() ||
      profile.skills.length > 0 ||
      profile.education.length > 0 ||
      profile.experience.length > 0 ||
      profile.projects.length > 0
  );

  if (!hasAnyProfileData) return 'all';

  const resumeText = profile.resumeRawText || '';
  const expRolesText = profile.experience.map((e) => e.role).filter(Boolean).join('\n');
  const eduText = [
    profile.graduationDate,
    ...profile.education.map((e) => `${e.school} ${e.degree} ${e.field} ${e.graduationDate} ${e.details}`),
  ]
    .join(' ')
    .trim();
  const combinedText = `${expRolesText}\n${eduText}\n${resumeText}`;

  // 1. Explicit Senior / Staff / Principal engineering role title takes precedence
  const hasExplicitSeniorEngineeringTitle =
    EXPLICIT_SENIOR_ENGINEERING_TITLE_PATTERN.test(expRolesText) ||
    EXPLICIT_SENIOR_ENGINEERING_TITLE_PATTERN.test(resumeText);

  if (hasExplicitSeniorEngineeringTitle) {
    return 'senior';
  }

  // 2. HIGHEST PRIORITY for students & new grads (before checking older work years)
  const gradYears = extractEducationAndGradYears(profile);
  const hasFutureOrCurrentGrad = gradYears.some(
    (y) => y >= referenceYear && y <= referenceYear + 10
  );
  const hasStudentOrInternSignal =
    /\b(undergraduate|student|intern|internship|co-?op|sophomore|junior\s+year|freshman|b\.?s\.?\s+candidate|b\.?e\.?\s+candidate|expected\s+(?:graduation\s+)?(?:[a-z]+\s+)?20\d{2}|new\s*grad)\b/i.test(
      combinedText
    );

  if (hasFutureOrCurrentGrad || hasStudentOrInternSignal) {
    return 'entry';
  }

  // 3. Experienced non-student professionals
  const mentionedYears = extractMaxMentionedYears(resumeText);
  const roleSpanYears = estimateExperienceYearsFromRoles(profile, referenceYear);
  const estimatedYears = Math.max(mentionedYears, roleSpanYears);

  if (estimatedYears >= 5) {
    return 'senior';
  }

  if (estimatedYears >= 2) {
    return 'mid';
  }

  const nonInternTechRoles = profile.experience.filter(
    (e) =>
      e.role &&
      !INTERNSHIP_PATTERN.test(e.role) &&
      !NON_TECH_ROLE_PATTERN.test(e.role)
  );
  if (nonInternTechRoles.length >= 2) {
    return 'mid';
  }

  return 'entry';
}

/**
 * Cleans an extracted role title into a simple searchable title (e.g., "Software Engineer"),
 * stripping parenthetical tags and seniority prefixes, and never prepending "Senior".
 */
export function cleanSearchableRoleTitle(rawTitle: string): string {
  if (!rawTitle) return '';
  let cleaned = rawTitle
    // Strip parenthetical tags like "(Full Stack)", "(Backend)", "(Remote)"
    .replace(/\([^)]*\)/g, ' ')
    // Strip bracketed tags like "[Summer 2027]"
    .replace(/\[[^\]]*\]/g, ' ')
    // Strip trailing qualifiers after em-dash, en-dash, pipe, or spaced hyphen
    .replace(/\s*(?:—|–|\|| - )\s*.*$/, '')
    // Strip seniority prefixes (level dropdown handles experience level separately)
    .replace(
      /^\s*(?:senior|sr\.?|staff|principal|lead|junior|jr\.?|entry[- ]?level|associate|new\s*grad)\s+/i,
      ''
    )
    // Strip trailing Roman numerals or level numbers (e.g. "II", "III", "I")
    .replace(/\s+(?:i{1,3}|iv|v|l[1-6])\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing punctuation
  cleaned = cleaned.replace(/[,;:\-/]+$/, '').trim();
  return cleaned;
}

/**
 * Infers a clean, simple searchable role title from the user's profile (e.g., "Software Engineer").
 * Never prepends "Senior" and strips parenthetical tags or non-engineering part-time titles.
 */
export function inferRoleFromProfile(
  profile: ApplicantProfile,
  level?: ExperienceLevel
): string {
  const effectiveLevel = level ?? inferExperienceLevelFromProfile(profile);
  const fieldText = profile.education.map((e) => `${e.degree} ${e.field}`).filter(Boolean).join(' ');

  // Prefer the most recent engineering/tech role rather than an unrelated part-time job
  const candidateRoles = profile.experience
    .map((e) => (e.role || '').trim())
    .filter((r) => Boolean(r) && !NON_TECH_ROLE_PATTERN.test(r));

  const rawRole = candidateRoles[0] || '';
  let cleaned = cleanSearchableRoleTitle(rawRole);

  if (cleaned) {
    if (effectiveLevel === 'internship') {
      return /\bintern\b/i.test(cleaned) ? cleaned : `${cleaned} Intern`;
    }
    // Remove "Intern" / "Internship" when searching for non-internship roles
    cleaned = cleaned.replace(/\b(?:summer\s+20\d{2}\s+)?intern(?:ship)?\b/gi, '').replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 3) {
      return cleaned;
    }
  }

  const baseRole = /data\s*scien|machine\s+learning|analytics/i.test(fieldText)
    ? 'Data Scientist'
    : /design|ux|ui/i.test(fieldText)
      ? 'Product Designer'
      : 'Software Engineer';

  if (effectiveLevel === 'internship') return `${baseRole} Intern`;
  return baseRole;
}

/**
 * Evaluates whether a job posting matches the selected ExperienceLevel filter
 * and returns a priority boost score for ranking.
 */
export function evaluateJobExperienceLevel(
  job: Pick<JobSearchResultItem, 'title' | 'snippet' | 'descriptionText' | 'levelTag'>,
  selectedLevel: ExperienceLevel
): { included: boolean; levelBoost: number } {
  if (selectedLevel === 'all') {
    return { included: true, levelBoost: 0 };
  }

  const title = (job.title || '').trim();
  const levelTag = (job.levelTag || '').trim();
  const body = `${job.snippet || ''} ${job.descriptionText || ''}`;
  const titleAndLevel = `${title} ${levelTag}`;

  const isSeniorTitle = SENIOR_TITLE_PATTERN.test(titleAndLevel);
  const isExecOrStaff = EXECUTIVE_OR_STAFF_PATTERN.test(titleAndLevel);
  const isInternTitle = INTERNSHIP_PATTERN.test(titleAndLevel);
  const isEntryTitle = ENTRY_PATTERN.test(titleAndLevel);
  const isMidTitle = MID_PATTERN.test(titleAndLevel);
  const requiresHighYears = HIGH_YEARS_REQUIRED_PATTERN.test(body);

  switch (selectedLevel) {
    case 'internship': {
      if (isSeniorTitle || requiresHighYears) {
        return { included: false, levelBoost: -100 };
      }
      if (isInternTitle) {
        return { included: true, levelBoost: 40 };
      }
      if (isEntryTitle) {
        return { included: true, levelBoost: 10 };
      }
      return { included: true, levelBoost: 0 };
    }
    case 'entry': {
      if (isSeniorTitle || requiresHighYears) {
        return { included: false, levelBoost: -100 };
      }
      if (isEntryTitle || isInternTitle) {
        return { included: true, levelBoost: 30 };
      }
      return { included: true, levelBoost: 5 };
    }
    case 'mid': {
      if (isInternTitle || isExecOrStaff) {
        return { included: false, levelBoost: -100 };
      }
      if (isMidTitle) {
        return { included: true, levelBoost: 25 };
      }
      if (!isSeniorTitle && !isEntryTitle) {
        return { included: true, levelBoost: 15 };
      }
      return { included: true, levelBoost: 0 };
    }
    case 'senior': {
      if (isInternTitle || /\b(entry[- ]?level|new\s*grad|junior|jr\.?)\b/i.test(titleAndLevel)) {
        return { included: false, levelBoost: -100 };
      }
      if (isSeniorTitle) {
        return { included: true, levelBoost: 40 };
      }
      if (requiresHighYears) {
        return { included: true, levelBoost: 20 };
      }
      return { included: true, levelBoost: 0 };
    }
  }
}

/**
 * Computes Levenshtein edit distance between two lowercase strings for basic typo tolerance.
 */
export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }

  return prev[b.length];
}

/**
 * Checks if a query token matches any target token directly or within a small edit distance
 * (e.g., "enginer" matches "engineer", "sofware" matches "software").
 */
export function tokenMatchesWithTypoTolerance(
  queryToken: string,
  targetTokens: string[]
): boolean {
  const q = queryToken.trim().toLowerCase();
  if (!q) return false;

  const maxEdits = q.length >= 7 ? 2 : q.length >= 4 ? 1 : 0;

  for (const rawTarget of targetTokens) {
    const t = rawTarget.toLowerCase();
    if (!t) continue;
    if (t === q || (q.length >= 3 && t.includes(q))) {
      return true;
    }
    if (maxEdits > 0 && Math.abs(t.length - q.length) <= maxEdits) {
      const dist = levenshteinDistance(q, t);
      if (dist <= 1) return true;
      if (dist <= maxEdits && q[0] === t[0]) return true;
    }
  }

  return false;
}

/**
 * Formats an ISO postedAt timestamp into both calendar date and relative age
 * (e.g., "Posted Nov 26, 2026 · Today", "Posted Nov 20, 2026 · 6d ago").
 * Returns "Date unlisted" when missing or invalid (never defaults to today).
 */
export function formatPostedDateAndAge(
  postedAt?: string | null,
  nowMs = Date.now()
): string {
  if (!postedAt || typeof postedAt !== 'string' || !postedAt.trim()) {
    return 'Date unlisted';
  }
  const dt = new Date(postedAt);
  if (Number.isNaN(dt.getTime())) {
    return 'Date unlisted';
  }

  const calendar = dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

  const diffDays = Math.floor((nowMs - dt.getTime()) / (1000 * 60 * 60 * 24));
  let relative: string;
  if (diffDays <= 0) {
    relative = 'Today';
  } else if (diffDays === 1) {
    relative = '1d ago';
  } else if (diffDays < 30) {
    relative = `${diffDays}d ago`;
  } else if (diffDays < 365) {
    const months = Math.max(1, Math.floor(diffDays / 30));
    relative = `${months}mo ago`;
  } else {
    const years = Math.max(1, Math.floor(diffDays / 365));
    relative = `${years}y ago`;
  }

  return `Posted ${calendar} · ${relative}`;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Checks whether a single skill appears in job text with boundary-safe case-insensitive matching.
 * Prevents false positives like "Java" matching "JavaScript", "Go" matching "Google", or "C" matching "React".
 */
export function jobTextContainsSkill(jobText: string, skill: string): boolean {
  const trimmed = skill.trim();
  if (!trimmed || !jobText) return false;

  const escaped = escapeRegExp(trimmed);
  const pattern = new RegExp(`(?<![A-Za-z0-9_+#])${escaped}(?![A-Za-z0-9_+#])`, 'i');
  return pattern.test(jobText);
}

/**
 * Locally scores a job posting against profile.skills (0 AI quota).
 * Returns deduplicated matched skill names preserving profile casing.
 */
export function matchJobToProfileSkills(
  job: Pick<JobSearchResultItem, 'title' | 'snippet' | 'descriptionText'>,
  profileSkills: string[]
): { matchCount: number; matchedSkills: string[] } {
  if (!Array.isArray(profileSkills) || profileSkills.length === 0) {
    return { matchCount: 0, matchedSkills: [] };
  }

  const haystack = `${job.title || ''} ${job.snippet || ''} ${job.descriptionText || ''}`;
  const seen = new Set<string>();
  const matchedSkills: string[] = [];

  for (const rawSkill of profileSkills) {
    const skill = rawSkill.trim();
    if (!skill) continue;
    const key = skill.toLowerCase();
    if (seen.has(key)) continue;

    if (jobTextContainsSkill(haystack, skill)) {
      seen.add(key);
      matchedSkills.push(skill);
    }
  }

  return {
    matchCount: matchedSkills.length,
    matchedSkills,
  };
}

/**
 * Builds a safe Google site-search URL targeting Greenhouse, Lever, Ashby, or Workday
 * with automatic Experience Level and Work Mode synchronization.
 */
export function buildAtsQuickSearchUrl(params: {
  site: string;
  role: string;
  location: string;
  keywords?: string;
  experienceLevel?: ExperienceLevel;
  workMode?: WorkMode;
}): string {
  const rolePart = params.role.trim() || 'Software Engineer';
  const rawLoc = normalizeLocationForSearch(params.location) || params.location.trim();
  const kwPart = (params.keywords || '').trim();
  const level = params.experienceLevel || 'all';
  const workMode = params.workMode || 'all';

  let levelClause = '';
  if (level === 'internship' && !/\bintern(ship)?\b/i.test(rolePart)) {
    levelClause = '("Intern" OR "Internship")';
  } else if (
    level === 'entry' &&
    !/\b(entry[- ]?level|new\s*grad|junior)\b/i.test(rolePart)
  ) {
    levelClause = '("Entry Level" OR "New Grad" OR "Junior")';
  } else if (level === 'mid' && !/\b(mid[- ]?level|mid\s+level)\b/i.test(rolePart)) {
    levelClause = '("Mid-Level" OR "Mid Level")';
  } else if (
    level === 'senior' &&
    !/\b(senior|sr\.?|staff|lead|principal)\b/i.test(rolePart)
  ) {
    levelClause = '("Senior" OR "Staff" OR "Lead")';
  }

  // Strip bare "remote" from location when Work Mode handles it explicitly
  const isBareRemoteLoc = /^remote$/i.test(rawLoc);
  const locPart = isBareRemoteLoc && workMode !== 'all' ? '' : rawLoc;

  let workModeClause = '';
  if (workMode === 'remote') {
    workModeClause = '"remote" ("USA" OR "United States")';
  } else if (workMode === 'onsite') {
    workModeClause = '-"remote"';
  }

  const queryParts = [
    `site:${params.site}`,
    `"${rolePart}"`,
    levelClause,
    locPart ? `"${locPart}"` : '',
    workModeClause,
    kwPart,
  ].filter(Boolean);

  return `https://www.google.com/search?q=${encodeURIComponent(queryParts.join(' '))}`;
}
