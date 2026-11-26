import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  FileText,
  Loader2,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ApplicantProfile,
  EducationItem,
  ExperienceItem,
  ProjectItem,
} from '../types';
import { generateId, getSafeHttpUrl } from '../utils/storage';
import { postJsonApi } from '../utils/api';
import { CopyButton } from './CopyButton';

interface ProfileEditorProps {
  profile: ApplicantProfile;
  onSave: (updated: ApplicantProfile) => void;
  mode: 'onboarding' | 'profile';
  onSkipOnboarding?: () => void;
}

const WORK_AUTH_PRESETS = [
  'Authorized to work in the US (no sponsorship required)',
  'US Citizen',
  'Permanent Resident (Green Card)',
  'F-1 Student (CPT / OPT eligible)',
  'Requires visa sponsorship now or in the future',
];

export function ProfileEditor({
  profile,
  onSave,
  mode,
  onSkipOnboarding,
}: ProfileEditorProps) {
  const [draft, setDraft] = useState<ApplicantProfile>(profile);
  const [newSkill, setNewSkill] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parseSuccess, setParseSuccess] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  const updateField = <K extends keyof ApplicantProfile>(
    field: K,
    value: ApplicantProfile[K]
  ) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
  };

  const applyParsedResume = (data: {
    fullName?: string;
    email?: string;
    phone?: string;
    location?: string;
    graduationDate?: string;
    linkedinUrl?: string;
    githubUrl?: string;
    portfolioUrl?: string;
    extractedPlainText?: string;
    skills?: string[];
    education?: Array<Omit<EducationItem, 'id'>>;
    projects?: Array<Omit<ProjectItem, 'id'>>;
    experience?: Array<Omit<ExperienceItem, 'id'>>;
  }) => {
    setDraft((prev) => ({
      ...prev,
      fullName: data.fullName || prev.fullName,
      email: data.email || prev.email,
      phone: data.phone || prev.phone,
      location: data.location || prev.location,
      graduationDate: data.graduationDate || prev.graduationDate,
      linkedinUrl: data.linkedinUrl || prev.linkedinUrl,
      githubUrl: data.githubUrl || prev.githubUrl,
      portfolioUrl: data.portfolioUrl || prev.portfolioUrl,
      resumeRawText: data.extractedPlainText || prev.resumeRawText,
      skills: data.skills && data.skills.length > 0 ? data.skills : prev.skills,
      education:
        data.education && data.education.length > 0
          ? data.education.map((item) => ({ ...item, id: generateId() }))
          : prev.education,
      projects:
        data.projects && data.projects.length > 0
          ? data.projects.map((item) => ({
              ...item,
              technologies: Array.isArray(item.technologies) ? item.technologies : [],
              id: generateId(),
            }))
          : prev.projects,
      experience:
        data.experience && data.experience.length > 0
          ? data.experience.map((item) => ({
              ...item,
              highlights: Array.isArray(item.highlights) ? item.highlights : [],
              id: generateId(),
            }))
          : prev.experience,
    }));
  };

  const handleParseText = async () => {
    if (draft.resumeRawText.trim().length < 20) {
      setParseError('Paste at least a few lines of your resume before parsing.');
      return;
    }
    setParsing(true);
    setParseError(null);
    setParseSuccess(null);

    try {
      const data = await postJsonApi<Parameters<typeof applyParsedResume>[0]>(
        '/api/resume/parse',
        { resumeText: draft.resumeRawText },
        'Could not parse resume. Please try again.'
      );
      applyParsedResume(data);
      setParseSuccess(
        `Parsed ${data.skills?.length || 0} skills, ${data.education?.length || 0} education, ${data.projects?.length || 0} projects, and ${data.experience?.length || 0} experience entries. Review and edit below.`
      );
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Something went wrong while parsing your resume.'
      );
    } finally {
      setParsing(false);
    }
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setParseSuccess(null);

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isText =
      file.type.startsWith('text/') ||
      /\.(txt|md|markdown)$/i.test(file.name);

    if (!isPdf && !isText) {
      setParseError('Please upload a PDF (.pdf) or plain text (.txt, .md) resume file.');
      event.target.value = '';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setParseError('File must be smaller than 5 MB.');
      event.target.value = '';
      return;
    }

    setUploadedFileName(file.name);
    setParsing(true);

    try {
      if (isText) {
        const text = await file.text();
        updateField('resumeRawText', text);
        const data = await postJsonApi<Parameters<typeof applyParsedResume>[0]>(
          '/api/resume/parse',
          { resumeText: text },
          'Could not parse uploaded text resume. Please try again.'
        );
        applyParsedResume(data);
        setParseSuccess(`Imported and parsed "${file.name}". Review the extracted details below.`);
      } else {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        const fileBase64 = btoa(binary);

        const data = await postJsonApi<Parameters<typeof applyParsedResume>[0]>(
          '/api/resume/parse',
          { fileBase64, mimeType: 'application/pdf' },
          'Could not parse uploaded PDF resume. Please try again.'
        );
        applyParsedResume(data);
        setParseSuccess(`Imported and parsed "${file.name}". Review the extracted details below.`);
      }
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Could not read or parse the uploaded file.'
      );
    } finally {
      setParsing(false);
      event.target.value = '';
    }
  };

  const handleAddSkill = () => {
    const cleaned = newSkill.trim();
    if (!cleaned) return;
    const parts = cleaned
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    setDraft((prev) => {
      const existingLower = new Set(prev.skills.map((s) => s.toLowerCase()));
      const additions = parts.filter((p) => !existingLower.has(p.toLowerCase()));
      return { ...prev, skills: [...prev.skills, ...additions] };
    });
    setNewSkill('');
  };

  const handleRemoveSkill = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      skills: prev.skills.filter((_, idx) => idx !== index),
    }));
  };

  const addEducation = () => {
    setDraft((prev) => ({
      ...prev,
      education: [
        ...prev.education,
        { id: generateId(), school: '', degree: '', field: '', graduationDate: '', details: '' },
      ],
    }));
  };

  const updateEducation = (id: string, patch: Partial<EducationItem>) => {
    setDraft((prev) => ({
      ...prev,
      education: prev.education.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeEducation = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      education: prev.education.filter((item) => item.id !== id),
    }));
  };

  const addProject = () => {
    setDraft((prev) => ({
      ...prev,
      projects: [
        ...prev.projects,
        { id: generateId(), name: '', technologies: [], description: '' },
      ],
    }));
  };

  const updateProject = (id: string, patch: Partial<ProjectItem>) => {
    setDraft((prev) => ({
      ...prev,
      projects: prev.projects.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeProject = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      projects: prev.projects.filter((item) => item.id !== id),
    }));
  };

  const addExperience = () => {
    setDraft((prev) => ({
      ...prev,
      experience: [
        ...prev.experience,
        { id: generateId(), company: '', role: '', duration: '', highlights: [''] },
      ],
    }));
  };

  const updateExperience = (id: string, patch: Partial<ExperienceItem>) => {
    setDraft((prev) => ({
      ...prev,
      experience: prev.experience.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  };

  const removeExperience = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      experience: prev.experience.filter((item) => item.id !== id),
    }));
  };

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: ApplicantProfile = {
      ...draft,
      fullName: draft.fullName.trim(),
      email: draft.email.trim(),
      phone: draft.phone.trim(),
      location: draft.location.trim(),
      graduationDate: draft.graduationDate.trim(),
      workAuthorization: draft.workAuthorization.trim(),
      linkedinUrl: draft.linkedinUrl.trim(),
      githubUrl: draft.githubUrl.trim(),
      portfolioUrl: draft.portfolioUrl.trim(),
      education: draft.education.filter(
        (ed) => ed.school.trim() || ed.degree.trim() || ed.field.trim()
      ),
      projects: draft.projects.filter((p) => p.name.trim() || p.description.trim()),
      experience: draft.experience
        .map((ex) => ({
          ...ex,
          highlights: ex.highlights.map((h) => h.trim()).filter(Boolean),
        }))
        .filter((ex) => ex.company.trim() || ex.role.trim() || ex.highlights.length > 0),
      updatedAt: new Date().toISOString(),
    };
    setDraft(cleaned);
    onSave(cleaned);
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2400);
  };

  const reusableFields: Array<{
    key: keyof Pick<
      ApplicantProfile,
      | 'email'
      | 'phone'
      | 'location'
      | 'graduationDate'
      | 'workAuthorization'
      | 'linkedinUrl'
      | 'githubUrl'
      | 'portfolioUrl'
    >;
    label: string;
    placeholder: string;
    isUrl?: boolean;
  }> = [
    { key: 'email', label: 'Email', placeholder: 'e.g., jordan.patel@email.com' },
    { key: 'phone', label: 'Phone Number', placeholder: 'e.g., (512) 555-0194' },
    { key: 'location', label: 'Location', placeholder: 'e.g., Austin, TX (Open to relocate)' },
    { key: 'graduationDate', label: 'Graduation Date', placeholder: 'e.g., May 2027' },
    {
      key: 'workAuthorization',
      label: 'Work Authorization',
      placeholder: 'e.g., Authorized to work in the US (no sponsorship required)',
    },
    {
      key: 'linkedinUrl',
      label: 'LinkedIn URL',
      placeholder: 'https://linkedin.com/in/your-handle',
      isUrl: true,
    },
    {
      key: 'githubUrl',
      label: 'GitHub URL',
      placeholder: 'https://github.com/your-handle',
      isUrl: true,
    },
    {
      key: 'portfolioUrl',
      label: 'Portfolio URL',
      placeholder: 'https://your-portfolio.dev',
      isUrl: true,
    },
  ];

  const inputBaseClass =
    'rounded-lg border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500 transition-colors';

  return (
    <form onSubmit={handleSaveSubmit} className="space-y-8">
      {/* Section 1: Resume Paste & Upload */}
      <section className="rounded-xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-slate-900 transition-colors">
        <div className="flex flex-col gap-3 border-b border-slate-200/90 dark:border-slate-800 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              1. Resume Import &amp; Parsing
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Paste your resume text or upload a PDF/TXT file to automatically populate Skills, Education, Projects, and Experience.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.txt,.md,application/pdf,text/plain"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={parsing}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Upload className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <span>Upload PDF / TXT</span>
            </button>
          </div>
        </div>

        <div className="p-6 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="profile-full-name"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Full Name
              </label>
              <input
                id="profile-full-name"
                type="text"
                value={draft.fullName}
                onChange={(e) => updateField('fullName', e.target.value)}
                placeholder="e.g., Jordan Patel"
                className={`w-full h-10 px-3 ${inputBaseClass}`}
              />
            </div>
            {uploadedFileName && (
              <div className="flex items-end">
                <div className="flex h-10 w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">
                  <FileText className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span className="truncate">Last uploaded: {uploadedFileName}</span>
                </div>
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="resume-raw-text"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                Resume Text
              </label>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {draft.resumeRawText.length.toLocaleString()} chars
              </span>
            </div>
            <textarea
              id="resume-raw-text"
              rows={7}
              value={draft.resumeRawText}
              onChange={(e) => updateField('resumeRawText', e.target.value)}
              placeholder="Paste your plain-text resume here (skills, education, projects, work experience)..."
              className={`w-full px-3.5 py-2.5 leading-relaxed ${inputBaseClass}`}
            />
          </div>

          {parseError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
            >
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-600 dark:text-rose-400" />
              <span>{parseError}</span>
            </div>
          )}

          {parseSuccess && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
              <Check className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{parseSuccess}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Your resume and profile stay saved locally in this browser.
            </p>
            <button
              type="button"
              onClick={handleParseText}
              disabled={parsing || draft.resumeRawText.trim().length < 20}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {parsing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Parsing Resume...</span>
                </>
              ) : (
                <span>Parse Resume into Profile</span>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Section 2: Reusable Application Fields with One-Click Copy */}
      <section className="rounded-xl border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-slate-900 transition-colors">
        <div className="border-b border-slate-200/90 dark:border-slate-800 px-6 py-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            2. Reusable Application Details
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Store answers to common job application questions and copy any field in one click while applying.
          </p>
        </div>

        <div className="grid gap-5 p-6 md:grid-cols-2">
          {reusableFields.map((field) => {
            const safeUrl = field.isUrl ? getSafeHttpUrl(draft[field.key]) : null;
            return (
              <div key={field.key} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`field-${field.key}`}
                    className="text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    {field.label}
                  </label>
                  {safeUrl && (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 hover:underline"
                    >
                      <span>Open</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id={`field-${field.key}`}
                    type="text"
                    value={draft[field.key]}
                    onChange={(e) => updateField(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    className={`w-full h-10 px-3 ${inputBaseClass}`}
                  />
                  <CopyButton value={draft[field.key]} label="Copy" />
                </div>
                {field.key === 'workAuthorization' && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {WORK_AUTH_PRESETS.slice(0, 3).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => updateField('workAuthorization', preset)}
                        className="text-xs text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 underline underline-offset-2 transition-colors"
                      >
                        {preset.length > 36 ? `${preset.slice(0, 36)}…` : preset}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 3: Structured Skills, Education, Projects, Experience */}
      <section className="rounded-xl border border-slate-200/90 bg-white divide-y divide-slate-200/90 dark:border-slate-800 dark:bg-slate-900 dark:divide-slate-800 transition-colors">
        <div className="px-6 py-5">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            3. Structured Resume Profile
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Job match scores, matched/missing skills, and tailored bullet suggestions are strictly computed against what is listed here.
          </p>
        </div>

        {/* Skills */}
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Skills</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Add comma-separated skills or edit extracted skills.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {draft.skills.length} total
            </span>
          </div>

          <div className="flex gap-2 max-w-xl">
            <input
              type="text"
              value={newSkill}
              onChange={(e) => setNewSkill(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddSkill();
                }
              }}
              placeholder="Add skill (e.g., TypeScript, Python, SQL)"
              className={`w-full h-9 px-3 ${inputBaseClass}`}
            />
            <button
              type="button"
              onClick={handleAddSkill}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              <span>Add</span>
            </button>
          </div>

          {draft.skills.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No skills added yet. Parse your resume above or add skills manually.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {draft.skills.map((skill, idx) => (
                <span
                  key={`${skill}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
                >
                  <span>{skill}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveSkill(idx)}
                    aria-label={`Remove ${skill}`}
                    className="text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400 transition-colors"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Education */}
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Education</h3>
            <button
              type="button"
              onClick={addEducation}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Education</span>
            </button>
          </div>

          {draft.education.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No education entries added yet.
            </p>
          ) : (
            <div className="space-y-4">
              {draft.education.map((edu, index) => (
                <div
                  key={edu.id}
                  className={`space-y-3 ${
                    index > 0 ? 'border-t border-slate-100 dark:border-slate-800 pt-4' : ''
                  }`}
                >
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <input
                      type="text"
                      value={edu.school}
                      onChange={(e) => updateEducation(edu.id, { school: e.target.value })}
                      placeholder="School / University"
                      className={`h-9 px-3 ${inputBaseClass}`}
                    />
                    <input
                      type="text"
                      value={edu.degree}
                      onChange={(e) => updateEducation(edu.id, { degree: e.target.value })}
                      placeholder="Degree (e.g., B.S.)"
                      className={`h-9 px-3 ${inputBaseClass}`}
                    />
                    <input
                      type="text"
                      value={edu.field}
                      onChange={(e) => updateEducation(edu.id, { field: e.target.value })}
                      placeholder="Major / Field"
                      className={`h-9 px-3 ${inputBaseClass}`}
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={edu.graduationDate}
                        onChange={(e) =>
                          updateEducation(edu.id, { graduationDate: e.target.value })
                        }
                        placeholder="Grad Date"
                        className={`w-full h-9 px-3 ${inputBaseClass}`}
                      />
                      <button
                        type="button"
                        onClick={() => removeEducation(edu.id)}
                        aria-label="Remove education entry"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:text-slate-500 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 shrink-0 transition-colors"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    value={edu.details}
                    onChange={(e) => updateEducation(edu.id, { details: e.target.value })}
                    placeholder="Relevant coursework, GPA, or honors (optional)"
                    className={`w-full h-9 px-3 ${inputBaseClass}`}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Experience */}
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Experience</h3>
            <button
              type="button"
              onClick={addExperience}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Experience</span>
            </button>
          </div>

          {draft.experience.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No work or internship experience added yet.
            </p>
          ) : (
            <div className="space-y-5">
              {draft.experience.map((exp, index) => (
                <div
                  key={exp.id}
                  className={`space-y-3 ${
                    index > 0 ? 'border-t border-slate-100 dark:border-slate-800 pt-5' : ''
                  }`}
                >
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      value={exp.company}
                      onChange={(e) => updateExperience(exp.id, { company: e.target.value })}
                      placeholder="Company"
                      className={`h-9 px-3 ${inputBaseClass}`}
                    />
                    <input
                      type="text"
                      value={exp.role}
                      onChange={(e) => updateExperience(exp.id, { role: e.target.value })}
                      placeholder="Role / Title"
                      className={`h-9 px-3 ${inputBaseClass}`}
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={exp.duration}
                        onChange={(e) => updateExperience(exp.id, { duration: e.target.value })}
                        placeholder="Dates (e.g., May 2025 – Aug 2025)"
                        className={`w-full h-9 px-3 ${inputBaseClass}`}
                      />
                      <button
                        type="button"
                        onClick={() => removeExperience(exp.id)}
                        aria-label="Remove experience entry"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:text-slate-500 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 shrink-0 transition-colors"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    value={exp.highlights.join('\n')}
                    onChange={(e) =>
                      updateExperience(exp.id, {
                        highlights: e.target.value.split('\n'),
                      })
                    }
                    placeholder="Key accomplishments (one bullet per line)"
                    className={`w-full px-3 py-2 ${inputBaseClass}`}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Projects */}
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Projects</h3>
            <button
              type="button"
              onClick={addProject}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Project</span>
            </button>
          </div>

          {draft.projects.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">No projects added yet.</p>
          ) : (
            <div className="space-y-5">
              {draft.projects.map((proj, index) => (
                <div
                  key={proj.id}
                  className={`space-y-3 ${
                    index > 0 ? 'border-t border-slate-100 dark:border-slate-800 pt-5' : ''
                  }`}
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      value={proj.name}
                      onChange={(e) => updateProject(proj.id, { name: e.target.value })}
                      placeholder="Project Name"
                      className={`h-9 px-3 ${inputBaseClass}`}
                    />
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={proj.technologies.join(', ')}
                        onChange={(e) =>
                          updateProject(proj.id, {
                            technologies: e.target.value
                              .split(',')
                              .map((t) => t.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="Technologies (comma separated)"
                        className={`w-full h-9 px-3 ${inputBaseClass}`}
                      />
                      <button
                        type="button"
                        onClick={() => removeProject(proj.id)}
                        aria-label="Remove project entry"
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:text-slate-500 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 shrink-0 transition-colors"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={proj.description}
                    onChange={(e) => updateProject(proj.id, { description: e.target.value })}
                    placeholder="What you built and its impact"
                    className={`w-full px-3 py-2 ${inputBaseClass}`}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Form Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200/90 dark:border-slate-800 pt-5">
        <div>
          {mode === 'onboarding' && onSkipOnboarding && (
            <button
              type="button"
              onClick={onSkipOnboarding}
              className="text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white underline underline-offset-4 transition-colors"
            >
              Skip for now and explore tracker
            </button>
          )}
          {mode === 'profile' && savedNotice && (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
              <Check className="h-4 w-4" />
              Profile saved locally
            </span>
          )}
        </div>

        <button
          type="submit"
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
        >
          <span>
            {mode === 'onboarding' ? 'Save Profile & Open Tracker' : 'Save Profile Changes'}
          </span>
        </button>
      </div>
    </form>
  );
}
