import { JobApplication } from '../types';

export interface DynamicMatchProjection {
  baseScore: number;
  projectedScore: number;
  delta: number;
  baseMatchedCount: number;
  projectedMatchedCount: number;
  totalRequiredCount: number;
  coveredMissingCount: number;
  extraCustomCount: number;
  nextMatchedSkills: string[];
  remainingMissingNames: string[];
  nextRequiredSkills: string[];
}

/**
 * Normalizes a skill label for loose/case-insensitive comparison while preserving
 * meaningful technical punctuation (+, #, .).
 */
export function normalizeSkillKey(skill: string): string {
  return skill
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether two skill labels match either identically (normalized)
 * or via substring containment for tokens of length >= 3 (e.g. "React" vs "React.js").
 */
export function skillsMatchLoosely(a: string, b: string): boolean {
  const keyA = normalizeSkillKey(a);
  const keyB = normalizeSkillKey(b);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;
  if (keyA.length >= 3 && keyB.length >= 3) {
    if (keyA.includes(keyB) || keyB.includes(keyA)) return true;
  }
  return false;
}

/**
 * Deduplicates a skill list using normalized skill keys while preserving first-seen casing and order.
 */
export function dedupeSkillList(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const key = normalizeSkillKey(cleaned);
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

/**
 * Merges new skills into an existing Applicant Profile skills array case-insensitively
 * without duplicating existing entries, returning both the merged list and newly added items.
 */
export function mergeUniqueSkills(
  existingSkills: string[],
  newSkills: string[]
): { merged: string[]; added: string[] } {
  const existingLower = new Set(existingSkills.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const added: string[] = [];

  for (const raw of newSkills) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (!existingLower.has(lower)) {
      existingLower.add(lower);
      added.push(cleaned);
    }
  }

  return {
    merged: added.length > 0 ? [...existingSkills, ...added] : existingSkills,
    added,
  };
}

/**
 * Checks whether a skill already exists in profile.skills (case-insensitive or normalized-key match).
 */
export function isSkillInProfile(skill: string, profileSkills: string[]): boolean {
  const trimmed = skill.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  const normKey = normalizeSkillKey(trimmed);

  for (const ps of profileSkills) {
    const pTrim = ps.trim();
    if (!pTrim) continue;
    if (pTrim.toLowerCase() === lower) return true;
    const pKey = normalizeSkillKey(pTrim);
    if (normKey && pKey === normKey) return true;
  }
  return false;
}

/**
 * Calculates the live dynamic projected match score for the Tailor Resume modal
 * based on base score, matched/missing/required skills, already-owned profile skills,
 * session-synced skills, and actively selected missing or custom skills.
 */
export function calculateDynamicMatchProjection(params: {
  job: Pick<
    JobApplication,
    'matchScore' | 'profileWasEmpty' | 'matchedSkills' | 'missingSkills' | 'requiredSkills'
  >;
  alreadyOwnedMissingSkills?: string[];
  syncedSessionSkills?: string[];
  activeSelectedSkills?: string[];
}): DynamicMatchProjection {
  const {
    job,
    alreadyOwnedMissingSkills = [],
    syncedSessionSkills = [],
    activeSelectedSkills = [],
  } = params;

  const baseScore = job.profileWasEmpty
    ? 0
    : Math.min(100, Math.max(0, Math.round(job.matchScore)));
  const baseMatchedCount = job.matchedSkills.length;
  const missingList = job.missingSkills;
  const totalRequiredCount = Math.max(
    job.requiredSkills.length,
    baseMatchedCount + missingList.length
  );

  const effectiveAddedSkills = dedupeSkillList([
    ...alreadyOwnedMissingSkills,
    ...syncedSessionSkills,
    ...activeSelectedSkills,
  ]);

  const coveredMissingIndices = new Set<number>();
  const extraCustomSkills: string[] = [];

  for (const selected of effectiveAddedSkills) {
    let matchedAnyMissing = false;
    missingList.forEach((missingSkill, idx) => {
      if (skillsMatchLoosely(selected, missingSkill)) {
        coveredMissingIndices.add(idx);
        matchedAnyMissing = true;
      }
    });

    if (!matchedAnyMissing) {
      const alreadyInBaseMatched = job.matchedSkills.some((m) =>
        skillsMatchLoosely(selected, m)
      );
      if (!alreadyInBaseMatched) {
        extraCustomSkills.push(selected);
      }
    }
  }

  const coveredMissingCount = coveredMissingIndices.size;
  const extraCustomCount = extraCustomSkills.length;

  let projectedScore = baseScore;
  if (coveredMissingCount > 0 || extraCustomCount > 0) {
    let rawAfterMissing = baseScore;
    if (missingList.length > 0 && coveredMissingCount > 0) {
      rawAfterMissing =
        baseScore + (100 - baseScore) * (coveredMissingCount / missingList.length);
    }

    let rawFinal = rawAfterMissing;
    if (extraCustomCount > 0 && rawAfterMissing < 100) {
      const effectiveDenom = Math.max(4, totalRequiredCount) + extraCustomCount;
      rawFinal =
        rawAfterMissing + (100 - rawAfterMissing) * (extraCustomCount / effectiveDenom);
    }

    projectedScore = Math.min(100, Math.max(baseScore, Math.round(rawFinal)));
  }

  const delta = projectedScore - baseScore;
  const coveredMissingNames = missingList.filter((_, idx) => coveredMissingIndices.has(idx));
  const remainingMissingNames = missingList.filter((_, idx) => !coveredMissingIndices.has(idx));
  const nextMatchedSkills = dedupeSkillList([
    ...job.matchedSkills,
    ...coveredMissingNames,
    ...extraCustomSkills,
  ]);
  const nextRequiredSkills = dedupeSkillList([
    ...job.requiredSkills,
    ...extraCustomSkills,
  ]);

  return {
    baseScore,
    projectedScore,
    delta,
    baseMatchedCount,
    projectedMatchedCount: baseMatchedCount + coveredMissingCount + extraCustomCount,
    totalRequiredCount: totalRequiredCount + extraCustomCount,
    coveredMissingCount,
    extraCustomCount,
    nextMatchedSkills,
    remainingMissingNames,
    nextRequiredSkills,
  };
}
