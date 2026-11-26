import { RedFlagSettings } from '../types';

export type RedFlagCategoryKey = 'noSalary' | 'staffingAgency' | 'scamSignals';

export interface RedFlagKeywordRule {
  category: RedFlagCategoryKey;
  label: string;
  reason: string;
  severity: 'amber' | 'orange' | 'red';
  pattern: RegExp;
}

export interface RedFlagKeywordMatch {
  start: number;
  end: number;
  text: string;
  category: RedFlagCategoryKey;
  label: string;
  reason: string;
  severity: 'amber' | 'orange' | 'red';
}

export interface DescriptionHighlightSegment {
  text: string;
  match: RedFlagKeywordMatch | null;
}

export interface UniqueFlaggedTerm {
  text: string;
  category: RedFlagCategoryKey;
  label: string;
  reason: string;
  severity: 'amber' | 'orange' | 'red';
  count: number;
}

export interface DescriptionScanResult {
  matches: RedFlagKeywordMatch[];
  segments: DescriptionHighlightSegment[];
  countsByCategory: Record<RedFlagCategoryKey, number>;
  uniqueTerms: UniqueFlaggedTerm[];
  activeRuleCategories: RedFlagCategoryKey[];
}

const RED_FLAG_RULES: RedFlagKeywordRule[] = [
  // 1. Scam / Fake Posting Signals (Red — highest priority)
  {
    category: 'scamSignals',
    label: 'Scam signal',
    reason: 'Personal or free email domain used instead of a company domain',
    severity: 'red',
    pattern:
      /\b[a-z0-9._%+-]+@(?:gmail|yahoo|outlook|hotmail|protonmail|proton|aol|icloud|gmx|mail)\.(?:com|net|org|me)\b/gi,
  },
  {
    category: 'scamSignals',
    label: 'Scam signal',
    reason: 'Requests upfront payment, equipment purchase, or financial/sensitive info',
    severity: 'red',
    pattern:
      /\b(?:upfront fee|registration fee|training fee|application fee|equipment fee|purchase equipment|buy your own equipment|wire transfer|cashier'?s check|check deposit|mobile deposit|bank account|routing number|social security|ssn|credit card info|cryptocurrency|bitcoin|gift cards?|zelle|venmo|cash\s?app)\b/gi,
  },
  {
    category: 'scamSignals',
    label: 'Scam signal',
    reason: 'Unofficial chat-only application or interview channel',
    severity: 'red',
    pattern:
      /\b(?:whatsapp|telegram|signal app|google hangouts|text to apply|dm to apply|chat interview only|text-only interview)\b/gi,
  },
  {
    category: 'scamSignals',
    label: 'Scam signal',
    reason: 'Unrealistic pay promise or high-pressure hiring language',
    severity: 'red',
    pattern:
      /\b(?:no experience (?:required|needed|necessary)|guaranteed income|make money fast|easy money|hiring immediately no interview|urgent hire today|immediate start today|kindly (?:reply|send|forward))\b/gi,
  },

  // 2. Third-Party Staffing / Recruiting Agency Signals (Orange)
  {
    category: 'staffingAgency',
    label: 'Staffing agency',
    reason: 'Indicates third-party recruiting on behalf of an undisclosed client',
    severity: 'orange',
    pattern:
      /\b(?:on behalf of (?:our|a) client|confidential client|undisclosed client|our (?:direct |end |fortune \d+ )?client|direct client|end client|staffing (?:agency|firm)|recruiting (?:agency|firm)|recruitment (?:agency|firm)|placement agency|third[- ]party recruiter|talent acquisition partner)\b/gi,
  },
  {
    category: 'staffingAgency',
    label: 'Staffing agency',
    reason: 'Known third-party staffing or placement agency name',
    severity: 'orange',
    pattern:
      /\b(?:robert half|insight global|teksystems|randstad|cybercoders|apex systems|actalent|kforce|kelly services|adecco|manpowergroup|manpower|beacon hill|motion recruitment|revature|jobot|aerotek|aston carter|collabera)\b/gi,
  },
  {
    category: 'staffingAgency',
    label: 'Staffing agency',
    reason: 'Common agency contract placement terminology',
    severity: 'orange',
    pattern: /\b(?:corp[- ]to[- ]corp|c2c|w-?2 contract|contract[- ]to[- ]hire)\b/gi,
  },

  // 3. Missing / Withheld Compensation Signals (Amber)
  {
    category: 'noSalary',
    label: 'Compensation vagueness',
    reason: 'Vague or withheld pay language instead of a transparent salary range',
    severity: 'amber',
    pattern:
      /\b(?:competitive (?:salary|compensation|pay|package)|commensurate with experience|salary commensurate|depends on experience|salary negotiable|pay negotiable|compensation negotiable|salary:?\s*tbd|compensation:?\s*tbd|salary not disclosed|to be discussed|unpaid(?: internship| position| role)?|volunteer basis|equity[- ]only|commission[- ]only)\b/gi,
  },
  {
    category: 'noSalary',
    label: 'Compensation vagueness',
    reason: 'DOE ("Depends on Experience") used instead of a transparent salary range',
    severity: 'amber',
    pattern: /\bDOE\b/g,
  },
];

const SEVERITY_RANK: Record<'red' | 'orange' | 'amber', number> = {
  red: 3,
  orange: 2,
  amber: 1,
};

/**
 * Scans a raw job description against active RedFlagSettings and returns
 * non-overlapping keyword matches and safe React highlight segments.
 */
export function scanJobDescriptionRedFlags(
  rawDescription: string,
  settings: RedFlagSettings
): DescriptionScanResult {
  const activeRuleCategories: RedFlagCategoryKey[] = [];
  if (settings.scamSignals !== 'off') activeRuleCategories.push('scamSignals');
  if (settings.staffingAgency !== 'off') activeRuleCategories.push('staffingAgency');
  if (settings.noSalary !== 'off') activeRuleCategories.push('noSalary');

  const countsByCategory: Record<RedFlagCategoryKey, number> = {
    noSalary: 0,
    staffingAgency: 0,
    scamSignals: 0,
  };

  if (!rawDescription || activeRuleCategories.length === 0) {
    return {
      matches: [],
      segments: rawDescription ? [{ text: rawDescription, match: null }] : [],
      countsByCategory,
      uniqueTerms: [],
      activeRuleCategories,
    };
  }

  const activeSet = new Set<RedFlagCategoryKey>(activeRuleCategories);
  const rawMatches: RedFlagKeywordMatch[] = [];

  for (const rule of RED_FLAG_RULES) {
    if (!activeSet.has(rule.category)) continue;
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
    let execResult: RegExpExecArray | null;
    while ((execResult = regex.exec(rawDescription)) !== null) {
      const matchedText = execResult[0];
      if (!matchedText) {
        regex.lastIndex += 1;
        continue;
      }
      rawMatches.push({
        start: execResult.index,
        end: execResult.index + matchedText.length,
        text: matchedText,
        category: rule.category,
        label: rule.label,
        reason: rule.reason,
        severity: rule.severity,
      });
    }
  }

  if (rawMatches.length === 0) {
    return {
      matches: [],
      segments: [{ text: rawDescription, match: null }],
      countsByCategory,
      uniqueTerms: [],
      activeRuleCategories,
    };
  }

  // Sort by start position ascending, then higher severity, then longer match
  rawMatches.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    return b.end - b.start - (a.end - a.start);
  });

  // Resolve non-overlapping matches greedily
  const resolved: RedFlagKeywordMatch[] = [];
  let cursorEnd = 0;
  for (const candidate of rawMatches) {
    if (candidate.start >= cursorEnd) {
      resolved.push(candidate);
      cursorEnd = candidate.end;
    }
  }

  // Build safe React segments & aggregate summary stats
  const segments: DescriptionHighlightSegment[] = [];
  const termMap = new Map<string, UniqueFlaggedTerm>();
  let lastIndex = 0;

  for (const match of resolved) {
    if (match.start > lastIndex) {
      segments.push({
        text: rawDescription.slice(lastIndex, match.start),
        match: null,
      });
    }
    segments.push({
      text: match.text,
      match,
    });
    lastIndex = match.end;

    countsByCategory[match.category] += 1;
    const termKey = `${match.category}:${match.text.toLowerCase()}`;
    const existing = termMap.get(termKey);
    if (existing) {
      existing.count += 1;
    } else {
      termMap.set(termKey, {
        text: match.text,
        category: match.category,
        label: match.label,
        reason: match.reason,
        severity: match.severity,
        count: 1,
      });
    }
  }

  if (lastIndex < rawDescription.length) {
    segments.push({
      text: rawDescription.slice(lastIndex),
      match: null,
    });
  }

  const uniqueTerms = Array.from(termMap.values()).sort((a, b) => {
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    return b.count - a.count;
  });

  return {
    matches: resolved,
    segments,
    countsByCategory,
    uniqueTerms,
    activeRuleCategories,
  };
}
