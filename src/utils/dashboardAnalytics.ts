import { ApplicantProfile, JobApplication, TailoredResumeResult } from '../types';
import { jobTextContainsSkill } from './jobSearchHelpers';
import { normalizeSkillKey } from './skillsAndMatch';
import { formatShortDate, getDaysSince } from './storage';

export interface TopMissingSkillItem {
  skill: string;
  count: number;
}

export const STALE_APPLIED_DAYS_THRESHOLD = 14;

/**
 * Aggregates missingSkills across all tracked jobs locally (zero AI quota)
 * and returns the top N most-requested missing skills.
 */
export function computeTopMissingSkills(
  jobs: JobApplication[],
  limit = 5
): TopMissingSkillItem[] {
  const counts = new Map<string, { label: string; count: number }>();

  for (const job of jobs) {
    if (!Array.isArray(job.missingSkills) || job.missingSkills.length === 0) continue;
    const seenInJob = new Set<string>();
    for (const rawSkill of job.missingSkills) {
      const label = rawSkill.trim();
      if (!label) continue;
      const key = normalizeSkillKey(label) || label.toLowerCase();
      if (seenInJob.has(key)) continue;
      seenInJob.add(key);

      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { label, count: 1 });
      }
    }
  }

  return Array.from(counts.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    })
    .slice(0, limit)
    .map(({ label, count }) => ({ skill: label, count }));
}

/**
 * Returns true if a job has been in "Applied" status for strictly more than 14 days.
 */
export function isStaleAppliedJob(job: JobApplication, nowMs = Date.now()): boolean {
  if (job.status !== 'Applied') return false;
  const referenceIso = job.dateApplied || job.lastStatusChange;
  if (!referenceIso) return false;
  const dt = new Date(referenceIso);
  if (Number.isNaN(dt.getTime())) return false;
  const elapsedDays = Math.floor((nowMs - dt.getTime()) / (1000 * 60 * 60 * 24));
  return elapsedDays > STALE_APPLIED_DAYS_THRESHOLD;
}

/**
 * Builds a concise, polite recruiter follow-up message for a stale application.
 */
export function buildFollowUpMessage(
  job: JobApplication,
  profile: ApplicantProfile
): string {
  const applicantName = profile.fullName.trim() || '[Your Name]';
  const appliedDateStr = job.dateApplied ? formatShortDate(job.dateApplied) : '';
  const days = getDaysSince(job.dateApplied || job.lastStatusChange);
  const timingPhrase = appliedDateStr
    ? `on ${appliedDateStr}`
    : days !== null && days > 0
      ? `about ${days} days ago`
      : 'recently';

  return [
    `Hi ${job.company} Recruiting Team,`,
    '',
    `I hope you're doing well! I applied for the ${job.role} position ${timingPhrase} and wanted to briefly follow up to reiterate my strong interest in joining ${job.company}.`,
    '',
    `I would welcome the opportunity to share more about my background and how I can contribute to the team. Please let me know if there is any additional information I can provide.`,
    '',
    'Best regards,',
    applicantName,
  ].join('\n');
}

/**
 * Extracts newly tailored or added keywords/skills that should be highlighted in green
 * in the side-by-side Resume Diff view.
 */
export function extractDiffHighlightTerms(
  originalResumeText: string,
  tailored: TailoredResumeResult
): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];

  const addTerm = (raw: string, requireMissingFromOriginal: boolean) => {
    const cleaned = raw.trim();
    if (cleaned.length < 2) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    if (requireMissingFromOriginal && originalResumeText.trim()) {
      if (jobTextContainsSkill(originalResumeText, cleaned)) {
        return;
      }
    }
    seen.add(key);
    terms.push(cleaned);
  };

  // Always highlight keywords explicitly reported as added/mirrored by the tailoring engine
  for (const kw of tailored.changesMade?.keywordsAdded ?? []) {
    addTerm(kw, false);
  }

  // Also detect any skill appearing in the tailored skills section that was not in the original resume text
  const allTailoredSkills = [
    ...(tailored.skills ?? []),
    ...(tailored.skillCategories ?? []).flatMap((cat) => cat.items ?? []),
  ];
  for (const skill of allTailoredSkills) {
    addTerm(skill, true);
  }

  // Longest terms first so multi-word phrases highlight intact before shorter substrings
  return terms.sort((a, b) => b.length - a.length);
}

export interface DiffTextSegment {
  text: string;
  highlighted: boolean;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Splits a plain string into highlighted vs. normal segments using boundary-safe matching
 * so React can render <mark> elements safely without dangerouslySetInnerHTML.
 */
export function splitTextWithHighlights(
  text: string,
  highlightTerms: string[]
): DiffTextSegment[] {
  if (!text || highlightTerms.length === 0) {
    return [{ text, highlighted: false }];
  }

  const validTerms = highlightTerms.map((t) => t.trim()).filter((t) => t.length >= 2);
  if (validTerms.length === 0) {
    return [{ text, highlighted: false }];
  }

  const alternation = validTerms.map(escapeRegExp).join('|');
  const regex = new RegExp(
    `(?<![A-Za-z0-9_+#])(?:${alternation})(?![A-Za-z0-9_+#])`,
    'gi'
  );

  const segments: DiffTextSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        text: text.slice(lastIndex, match.index),
        highlighted: false,
      });
    }
    segments.push({
      text: match[0],
      highlighted: true,
    });
    lastIndex = match.index + match[0].length;
    if (match[0].length === 0) {
      regex.lastIndex += 1;
    }
  }

  if (lastIndex < text.length) {
    segments.push({
      text: text.slice(lastIndex),
      highlighted: false,
    });
  }

  return segments.length > 0 ? segments : [{ text, highlighted: false }];
}
