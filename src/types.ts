export type JobStatus =
  | 'Saved'
  | 'Applied'
  | 'OA / Assessment'
  | 'Interview'
  | 'Offer'
  | 'Rejected';

export const JOB_STATUSES: JobStatus[] = [
  'Saved',
  'Applied',
  'OA / Assessment',
  'Interview',
  'Offer',
  'Rejected',
];

export interface EducationItem {
  id: string;
  school: string;
  degree: string;
  field: string;
  graduationDate: string;
  details: string;
}

export interface ProjectItem {
  id: string;
  name: string;
  technologies: string[];
  description: string;
}

export interface ExperienceItem {
  id: string;
  company: string;
  role: string;
  duration: string;
  highlights: string[];
}

export interface ApplicantProfile {
  fullName: string;
  email: string;
  phone: string;
  resumeRawText: string;
  skills: string[];
  education: EducationItem[];
  projects: ProjectItem[];
  experience: ExperienceItem[];
  location: string;
  graduationDate: string;
  workAuthorization: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  updatedAt: string;
}

export interface JobRedFlags {
  noSalary: boolean;
  staffingAgency: boolean;
  staffingReason: string;
  scamSignals: boolean;
  scamReasons: string[];
}

export interface AnalyzedJobResult {
  company: string;
  role: string;
  location: string;
  salaryRange: string;
  applicationDeadline: string;
  requiredSkills: string[];
  jobUrl: string;
  matchScore: number;
  matchedSkills: string[];
  missingSkills: string[];
  tailoredBullets: string[];
  redFlags: JobRedFlags;
  profileWasEmpty?: boolean;
}

export interface JobApplication extends AnalyzedJobResult {
  id: string;
  status: JobStatus;
  rawDescription: string;
  dateAdded: string; // ISO date string
  dateApplied: string | null; // ISO date string or null if still Saved
  lastStatusChange: string; // ISO date string
  notes: string;
  customFields?: Record<string, string>;
}

export type RedFlagRuleMode = 'flag' | 'hide' | 'off';

export interface RedFlagSettings {
  noSalary: RedFlagRuleMode;
  staffingAgency: RedFlagRuleMode;
  scamSignals: RedFlagRuleMode;
}

export interface ActiveFlagBadge {
  key: 'noSalary' | 'staffingAgency' | 'scamSignals';
  label: string;
  detail: string;
  severity: 'amber' | 'orange' | 'red';
}

export interface DuplicateMatch {
  existingJob: JobApplication;
  reason: 'url' | 'company_role';
}

export interface ImportedJobDraft {
  tempId: string;
  company: string;
  role: string;
  jobUrl: string;
  status: JobStatus;
  dateApplied: string | null;
  location: string;
  salaryRange: string;
  notes: string;
  customFields?: Record<string, string>;
  originalStatusLabel?: string;
}

export interface ClassifiedImportRow {
  draft: ImportedJobDraft;
  duplicate:
    | {
        source: 'tracker';
        existingJob: JobApplication;
        reason: 'url' | 'company_role';
      }
    | {
        source: 'batch';
        firstRowIndex: number;
        reason: 'url' | 'company_role';
      }
    | null;
}

export type ExperienceLevel = 'all' | 'internship' | 'entry' | 'mid' | 'senior';

export type WorkMode = 'all' | 'remote' | 'onsite';

export interface JobSearchResultItem {
  id: string;
  company: string;
  title: string;
  location: string;
  url: string;
  sourceBoard: string;
  snippet: string;
  descriptionText?: string;
  postedAt?: string;
  publishedAt?: string;
  levelTag?: string;
  postedHint?: string;
  isRemote?: boolean;
}

export interface JobSearchGroundingSource {
  title: string;
  uri: string;
}

export interface JobSearchResponse {
  results: JobSearchResultItem[];
  sources: JobSearchGroundingSource[];
  querySummary: string;
}

export interface TailoredExperienceItem {
  company: string;
  role: string;
  location?: string;
  duration: string;
  bullets: string[];
}

export interface TailoredProjectItem {
  name: string;
  date?: string;
  technologies: string[];
  bullets: string[];
}

export interface TailoredEducationItem {
  school: string;
  location?: string;
  degree: string;
  field: string;
  gpa?: string;
  graduationDate: string;
  details: string;
}

export interface TailoredSkillCategory {
  category: string;
  items: string[];
}

export interface TailoredAdditionalEntry {
  title: string;
  subtitle: string;
  date: string;
  bullets: string[];
}

export interface TailoredAdditionalSection {
  id: string;
  title: string;
  style?: 'entries' | 'compact';
  entries: TailoredAdditionalEntry[];
}

export type ResumeSectionKey =
  | 'summary'
  | 'education'
  | 'experience'
  | 'projects'
  | 'skills';

export interface TailoredResumeResult {
  fullName: string;
  contactLine: string;
  contactItems?: string[];
  sectionOrder?: string[];
  summary: string;
  skillsSectionTitle?: string;
  skillCategories?: TailoredSkillCategory[];
  skills: string[];
  experience: TailoredExperienceItem[];
  projects: TailoredProjectItem[];
  education: TailoredEducationItem[];
  additionalSections?: TailoredAdditionalSection[];
  plainTextResume: string;
  changesMade: {
    keywordsAdded: string[];
    adjustments: string[];
    unfilledGaps: string[];
  };
}

export const EMPTY_PROFILE: ApplicantProfile = {
  fullName: '',
  email: '',
  phone: '',
  resumeRawText: '',
  skills: [],
  education: [],
  projects: [],
  experience: [],
  location: '',
  graduationDate: '',
  workAuthorization: '',
  linkedinUrl: '',
  githubUrl: '',
  portfolioUrl: '',
  updatedAt: '',
};

export const DEFAULT_RED_FLAG_SETTINGS: RedFlagSettings = {
  noSalary: 'flag',
  staffingAgency: 'flag',
  scamSignals: 'flag',
};
