import { describe, expect, it } from 'vitest';
import {
  calculateDynamicMatchProjection,
  dedupeSkillList,
  isSkillInProfile,
  mergeUniqueSkills,
  normalizeSkillKey,
  skillsMatchLoosely,
} from '../skillsAndMatch';

describe('normalizeSkillKey', () => {
  it('lowercases, preserves technical punctuation (+, #, .), and trims whitespace', () => {
    expect(normalizeSkillKey('  C++  ')).toBe('c++');
    expect(normalizeSkillKey('C#')).toBe('c#');
    expect(normalizeSkillKey('Node.js / Express')).toBe('node.js express');
    expect(normalizeSkillKey('  React (Hooks) ')).toBe('react hooks');
  });
});

describe('skillsMatchLoosely', () => {
  it('matches identical normalized keys and substring tokens >= 3 chars', () => {
    expect(skillsMatchLoosely('TypeScript', 'typescript')).toBe(true);
    expect(skillsMatchLoosely('React', 'React.js')).toBe(true);
    expect(skillsMatchLoosely('PostgreSQL', 'Postgres')).toBe(true);
    expect(skillsMatchLoosely('C++', 'c++')).toBe(true);
  });

  it('does not falsely match very short tokens (< 3 chars) via substring inclusion', () => {
    expect(skillsMatchLoosely('Go', 'Google Cloud')).toBe(false);
    expect(skillsMatchLoosely('C', 'C++')).toBe(false);
    expect(skillsMatchLoosely('R', 'React')).toBe(false);
    expect(skillsMatchLoosely('', 'Python')).toBe(false);
  });
});

describe('dedupeSkillList', () => {
  it('deduplicates case-insensitively and by normalized key while keeping first-seen casing', () => {
    expect(
      dedupeSkillList(['TypeScript', '  typescript ', 'React', 'REACT', 'C++', 'c++', '', '   '])
    ).toEqual(['TypeScript', 'React', 'C++']);
  });

  it('drops punctuation-only strings that normalize to empty keys', () => {
    expect(dedupeSkillList(['---', '!!!', 'Python'])).toEqual(['Python']);
  });
});

describe('mergeUniqueSkills', () => {
  it('merges only truly new skills case-insensitively and returns added subset', () => {
    const existing = ['Python', 'React', 'PostgreSQL'];
    const { merged, added } = mergeUniqueSkills(existing, [
      'python',
      '  Docker  ',
      'DOCKER',
      'GraphQL',
      '',
    ]);
    expect(added).toEqual(['Docker', 'GraphQL']);
    expect(merged).toEqual(['Python', 'React', 'PostgreSQL', 'Docker', 'GraphQL']);
  });

  it('returns the original array reference unchanged when all new skills already exist', () => {
    const existing = ['TypeScript', 'Node.js'];
    const { merged, added } = mergeUniqueSkills(existing, ['typescript', 'NODE.JS', '  ']);
    expect(added).toEqual([]);
    expect(merged).toBe(existing);
  });
});

describe('isSkillInProfile', () => {
  it('matches case-insensitively and via normalized skill keys', () => {
    const profileSkills = ['TypeScript', 'Node.js', 'C++', 'CI/CD'];
    expect(isSkillInProfile('typescript', profileSkills)).toBe(true);
    expect(isSkillInProfile('  ci cd ', profileSkills)).toBe(true);
    expect(isSkillInProfile('Rust', profileSkills)).toBe(false);
    expect(isSkillInProfile('   ', profileSkills)).toBe(false);
  });
});

describe('calculateDynamicMatchProjection', () => {
  const baseJob = {
    matchScore: 75,
    profileWasEmpty: false,
    matchedSkills: ['TypeScript', 'React', 'Node.js'],
    missingSkills: ['Docker', 'Kubernetes', 'GraphQL', 'Redis'],
    requiredSkills: ['TypeScript', 'React', 'Node.js', 'Docker', 'Kubernetes', 'GraphQL', 'Redis'],
  };

  it('returns base score with zero delta when no skills are selected', () => {
    const result = calculateDynamicMatchProjection({ job: baseJob });
    expect(result.baseScore).toBe(75);
    expect(result.projectedScore).toBe(75);
    expect(result.delta).toBe(0);
    expect(result.projectedMatchedCount).toBe(3);
    expect(result.totalRequiredCount).toBe(7);
    expect(result.remainingMissingNames).toEqual(['Docker', 'Kubernetes', 'GraphQL', 'Redis']);
  });

  it('smoothly projects score upward proportionally as missing skills are toggled on', () => {
    // 2 of 4 missing skills covered -> 75 + (100 - 75) * (2/4) = 87.5 -> 88 (+13%)
    const result = calculateDynamicMatchProjection({
      job: baseJob,
      activeSelectedSkills: ['Docker', 'GraphQL'],
    });
    expect(result.baseScore).toBe(75);
    expect(result.projectedScore).toBe(88);
    expect(result.delta).toBe(13);
    expect(result.coveredMissingCount).toBe(2);
    expect(result.remainingMissingNames).toEqual(['Kubernetes', 'Redis']);
    expect(result.nextMatchedSkills).toEqual([
      'TypeScript',
      'React',
      'Node.js',
      'Docker',
      'GraphQL',
    ]);
  });

  it('reaches 100% when all missing skills are covered and never exceeds 100%', () => {
    const result = calculateDynamicMatchProjection({
      job: baseJob,
      alreadyOwnedMissingSkills: ['Docker'],
      syncedSessionSkills: ['Kubernetes'],
      activeSelectedSkills: ['GraphQL', 'Redis', 'Terraform'],
    });
    expect(result.projectedScore).toBe(100);
    expect(result.delta).toBe(25);
    expect(result.remainingMissingNames).toEqual([]);
  });

  it('deduplicates overlapping skills across alreadyOwned, syncedSession, and activeSelected', () => {
    const result = calculateDynamicMatchProjection({
      job: baseJob,
      alreadyOwnedMissingSkills: ['Docker'],
      syncedSessionSkills: ['docker', 'DOCKER'],
      activeSelectedSkills: ['Docker'],
    });
    expect(result.coveredMissingCount).toBe(1);
    // 75 + 25 * (1/4) = 81.25 -> 81
    expect(result.projectedScore).toBe(81);
    expect(result.delta).toBe(6);
  });

  it('handles custom skills outside missingSkills without double-counting already matched skills', () => {
    const result = calculateDynamicMatchProjection({
      job: baseJob,
      activeSelectedSkills: ['React.js', 'Terraform'],
    });
    // React.js loosely matches already-matched React -> ignored; Terraform is 1 extra custom skill
    expect(result.coveredMissingCount).toBe(0);
    expect(result.extraCustomCount).toBe(1);
    expect(result.projectedScore).toBeGreaterThan(75);
    expect(result.nextRequiredSkills).toContain('Terraform');
    expect(result.nextMatchedSkills).toContain('Terraform');
  });

  it('forces baseScore to 0 when profileWasEmpty is true and clamps out-of-range scores', () => {
    const emptyProfileRes = calculateDynamicMatchProjection({
      job: { ...baseJob, matchScore: 60, profileWasEmpty: true },
      activeSelectedSkills: ['Docker', 'Kubernetes'],
    });
    expect(emptyProfileRes.baseScore).toBe(0);
    expect(emptyProfileRes.projectedScore).toBe(50);

    const overMax = calculateDynamicMatchProjection({
      job: { ...baseJob, matchScore: 140 },
    });
    expect(overMax.baseScore).toBe(100);
    expect(overMax.projectedScore).toBe(100);

    const underMin = calculateDynamicMatchProjection({
      job: { ...baseJob, matchScore: -15 },
    });
    expect(underMin.baseScore).toBe(0);
  });
});
