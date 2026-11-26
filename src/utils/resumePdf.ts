import { jsPDF } from 'jspdf';
import {
  JobApplication,
  TailoredAdditionalSection,
  TailoredResumeResult,
} from '../types';

const DEFAULT_SECTION_ORDER: string[] = [
  'summary',
  'education',
  'skills',
  'experience',
  'projects',
];

interface PdfDensityPreset {
  marginX: number;
  marginY: number;
  nameSize: number;
  contactSize: number;
  sectionSize: number;
  titleSize: number;
  bodySize: number;
  metaSize: number;
  lineHeight: number;
  metaLineHeight: number;
  sectionGapBefore: number;
  sectionRuleGap: number;
  entryGap: number;
  bulletGap: number;
  skillRowGap: number;
}

const DENSITY_PRESETS: PdfDensityPreset[] = [
  {
    marginX: 38,
    marginY: 34,
    nameSize: 16.5,
    contactSize: 8.6,
    sectionSize: 9.4,
    titleSize: 9.8,
    bodySize: 9.2,
    metaSize: 8.7,
    lineHeight: 12.6,
    metaLineHeight: 11.6,
    sectionGapBefore: 6.5,
    sectionRuleGap: 11.5,
    entryGap: 4.5,
    bulletGap: 1.8,
    skillRowGap: 2.2,
  },
  {
    marginX: 36,
    marginY: 30,
    nameSize: 15.8,
    contactSize: 8.3,
    sectionSize: 9.1,
    titleSize: 9.4,
    bodySize: 8.85,
    metaSize: 8.4,
    lineHeight: 11.8,
    metaLineHeight: 10.9,
    sectionGapBefore: 5.5,
    sectionRuleGap: 10.5,
    entryGap: 3.6,
    bulletGap: 1.3,
    skillRowGap: 1.8,
  },
  {
    marginX: 34,
    marginY: 27,
    nameSize: 15,
    contactSize: 8.0,
    sectionSize: 8.8,
    titleSize: 9.1,
    bodySize: 8.5,
    metaSize: 8.1,
    lineHeight: 11.1,
    metaLineHeight: 10.3,
    sectionGapBefore: 4.8,
    sectionRuleGap: 9.8,
    entryGap: 3.0,
    bulletGap: 1.0,
    skillRowGap: 1.4,
  },
  {
    marginX: 32,
    marginY: 25,
    nameSize: 14.5,
    contactSize: 7.8,
    sectionSize: 8.5,
    titleSize: 8.8,
    bodySize: 8.2,
    metaSize: 7.8,
    lineHeight: 10.5,
    metaLineHeight: 9.8,
    sectionGapBefore: 4.2,
    sectionRuleGap: 9.0,
    entryGap: 2.5,
    bulletGap: 0.7,
    skillRowGap: 1.1,
  },
  {
    marginX: 30,
    marginY: 23,
    nameSize: 14,
    contactSize: 7.6,
    sectionSize: 8.3,
    titleSize: 8.5,
    bodySize: 7.9,
    metaSize: 7.6,
    lineHeight: 9.9,
    metaLineHeight: 9.2,
    sectionGapBefore: 3.6,
    sectionRuleGap: 8.4,
    entryGap: 2.1,
    bulletGap: 0.5,
    skillRowGap: 0.9,
  },
  {
    marginX: 28,
    marginY: 21,
    nameSize: 13.5,
    contactSize: 7.4,
    sectionSize: 8.0,
    titleSize: 8.2,
    bodySize: 7.65,
    metaSize: 7.35,
    lineHeight: 9.4,
    metaLineHeight: 8.8,
    sectionGapBefore: 3.2,
    sectionRuleGap: 7.8,
    entryGap: 1.8,
    bulletGap: 0.35,
    skillRowGap: 0.7,
  },
];

function sanitizeFilenameSegment(raw: string, maxLen = 40): string {
  const cleaned = raw
    .trim()
    .replace(/&/g, 'And')
    .replace(/[^a-zA-Z0-9\s-]/g, '')
    .replace(/[\s-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return '';
  return cleaned.slice(0, maxLen).replace(/_+$/g, '');
}

/**
 * Normalizes any non-WinAnsi Unicode characters to clean Helvetica-safe equivalents
 * so jsPDF never outputs garbled glyphs while preserving real bullets (•), dashes (—), and tilde (~).
 */
function toPdfSafeText(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013/g, '-')
    .replace(/[\u223C\uFF5E]/g, '~')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts CGPA/GPA cleanly so Education always renders on a single line
 * with `CGPA: X.XX | Graduation Date` right-aligned on the exact same baseline.
 */
function resolveEducationGpaAndDetails(
  rawGpa?: string,
  rawDetails?: string
): { gpa: string; remainingDetails: string } {
  const gpaRegex = /\b(C?GPA)\s*[:\-]?\s*(\d(?:\.\d{1,2})?(?:\s*\/\s*\d(?:\.\d{1,2})?)?)/i;
  let gpa = (rawGpa || '').trim();
  let remainingDetails = (rawDetails || '').trim();

  if (gpa) {
    const m = gpa.match(gpaRegex);
    if (m) {
      gpa = `${m[1].toUpperCase()}: ${m[2].replace(/\s+/g, '')}`;
    } else if (/^\d(?:\.\d{1,2})?(?:\/\d(?:\.\d{1,2})?)?$/.test(gpa)) {
      gpa = `GPA: ${gpa}`;
    }
  }

  const detailMatch = remainingDetails.match(gpaRegex);
  if (detailMatch) {
    if (!gpa) {
      gpa = `${detailMatch[1].toUpperCase()}: ${detailMatch[2].replace(/\s+/g, '')}`;
    }
    remainingDetails = remainingDetails
      .replace(gpaRegex, '')
      .replace(/^\s*[|,;•·\-–—]+\s*|\s*[|,;•·\-–—]+\s*$/g, '')
      .replace(/\s*[|•·]\s*[|•·]\s*/g, ' | ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  return { gpa, remainingDetails };
}

/**
 * Generates a clean, sanitized PDF filename matching the company and job title:
 * e.g., CompanyName_JobTitle_Resume.pdf
 */
export function buildTailoredResumeFilename(
  job: Pick<JobApplication, 'company' | 'role'>
): string {
  const companySeg =
    job.company && job.company.toLowerCase() !== 'not listed'
      ? sanitizeFilenameSegment(job.company, 32)
      : '';
  const roleSeg =
    job.role && job.role.toLowerCase() !== 'not listed'
      ? sanitizeFilenameSegment(job.role, 42)
      : '';

  const parts = [companySeg, roleSeg, 'Resume'].filter(Boolean);
  return `${parts.join('_')}.pdf`;
}

/**
 * Renders the full resume into a jsPDF instance (or dry-run measures its exact vertical height).
 * Returns the ending Y position so the caller can auto-select the most comfortable 1-page scale.
 */
function renderResumeDocument(
  doc: jsPDF,
  result: TailoredResumeResult,
  preset: PdfDensityPreset,
  options: { dryRun: boolean; allowPageBreak: boolean }
): number {
  const pageWidth = doc.internal.pageSize.getWidth(); // 612pt
  const pageHeight = doc.internal.pageSize.getHeight(); // 792pt
  const { marginX, marginY } = preset;
  const contentWidth = pageWidth - marginX * 2;
  const { dryRun, allowPageBreak } = options;

  let y = marginY;

  const ensureSpace = (neededHeight: number) => {
    if (!allowPageBreak || dryRun) return;
    if (y + neededHeight > pageHeight - marginY) {
      doc.addPage();
      y = marginY;
    }
  };

  const writeSectionHeader = (title: string) => {
    ensureSpace(preset.sectionGapBefore + preset.sectionRuleGap + 12);
    y += preset.sectionGapBefore;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(preset.sectionSize);
    doc.setTextColor(15, 23, 42);
    if (!dryRun) {
      doc.text(toPdfSafeText(title).toUpperCase(), marginX, y);
    }
    y += 3;
    if (!dryRun) {
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.65);
      doc.line(marginX, y, pageWidth - marginX, y);
    }
    y += preset.sectionRuleGap;
  };

  const writeWrappedParagraph = (
    rawText: string,
    opts?: {
      fontSize?: number;
      fontStyle?: 'normal' | 'bold' | 'italic';
      color?: [number, number, number];
      indentX?: number;
      lineHeight?: number;
      gapAfter?: number;
      align?: 'left' | 'center';
    }
  ) => {
    const text = toPdfSafeText(rawText);
    if (!text) return;

    const fontSize = opts?.fontSize ?? preset.bodySize;
    const fontStyle = opts?.fontStyle ?? 'normal';
    const color = opts?.color ?? [30, 41, 59];
    const indentX = opts?.indentX ?? 0;
    const lineHeight = opts?.lineHeight ?? preset.lineHeight;
    const gapAfter = opts?.gapAfter ?? 2.5;
    const align = opts?.align ?? 'left';

    doc.setFont('helvetica', fontStyle);
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);

    const lines = doc.splitTextToSize(text, contentWidth - indentX) as string[];
    for (const line of lines) {
      ensureSpace(lineHeight);
      if (!dryRun) {
        if (align === 'center') {
          doc.text(line, pageWidth / 2, y, { align: 'center' });
        } else {
          doc.text(line, marginX + indentX, y);
        }
      }
      y += lineHeight;
    }
    y += gapAfter;
  };

  /**
   * Renders a bold category label followed inline by comma-separated skills,
   * wrapping continuation lines cleanly with zero overlap.
   */
  const writeCategorizedSkillRow = (rawCategory: string, rawItems: string[]) => {
    const category = toPdfSafeText(rawCategory);
    const items = rawItems.map(toPdfSafeText).filter(Boolean);
    if (!category || items.length === 0) return;

    const labelText = `${category}: `;
    const valueText = items.join(', ');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(preset.bodySize);
    const labelWidth = doc.getTextWidth(labelText);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(preset.bodySize);

    // Split valueText word-by-word so line 1 starts right after the bold category label
    const words = valueText.split(' ');
    let firstLine = '';
    let idx = 0;
    const firstLineMaxWidth = Math.max(80, contentWidth - labelWidth);

    while (idx < words.length) {
      const candidate = firstLine ? `${firstLine} ${words[idx]}` : words[idx];
      if (doc.getTextWidth(candidate) <= firstLineMaxWidth || !firstLine) {
        firstLine = candidate;
        idx += 1;
      } else {
        break;
      }
    }

    const remainingText = words.slice(idx).join(' ');
    const remainingLines = remainingText
      ? (doc.splitTextToSize(remainingText, contentWidth) as string[])
      : [];

    ensureSpace(preset.lineHeight);
    if (!dryRun) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(preset.bodySize);
      doc.setTextColor(15, 23, 42);
      doc.text(labelText, marginX, y);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(preset.bodySize);
      doc.setTextColor(30, 41, 59);
      doc.text(firstLine, marginX + labelWidth, y);
    }
    y += preset.lineHeight;

    for (const extraLine of remainingLines) {
      ensureSpace(preset.lineHeight);
      if (!dryRun) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(preset.bodySize);
        doc.setTextColor(30, 41, 59);
        doc.text(extraLine, marginX, y);
      }
      y += preset.lineHeight;
    }

    y += preset.skillRowGap;
  };

  /**
   * Draws a real bullet symbol (•) with a true hanging indent for wrapped lines.
   */
  const writeBullet = (rawBullet: string) => {
    const bulletText = toPdfSafeText(rawBullet.replace(/^[•\-*]\s*/, ''));
    if (!bulletText) return;

    const bulletX = marginX + 4;
    const textIndentX = 13.5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(preset.bodySize);
    doc.setTextColor(30, 41, 59);

    const lines = doc.splitTextToSize(bulletText, contentWidth - textIndentX) as string[];
    lines.forEach((line, index) => {
      ensureSpace(preset.lineHeight);
      if (!dryRun) {
        if (index === 0) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(preset.bodySize + 0.5);
          doc.text('\u2022', bulletX, y);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(preset.bodySize);
        }
        doc.text(line, marginX + textIndentX, y);
      }
      y += preset.lineHeight;
    });
    y += preset.bulletGap;
  };

  /**
   * Draws a left-aligned title and a right-aligned date on the EXACT same baseline (y).
   * If the optional subtitle fits inline alongside the date, renders on line 1;
   * otherwise renders the subtitle cleanly on line 2 while keeping the date right-aligned on line 1.
   */
  const writeHeaderRowWithRightDate = (
    rawPrimary: string,
    rawSecondary: string,
    rawDate: string,
    optionsRow?: { separator?: string; secondaryItalic?: boolean }
  ) => {
    const primary = toPdfSafeText(rawPrimary);
    const secondary = toPdfSafeText(rawSecondary);
    const dateText = toPdfSafeText(rawDate);
    const separator = optionsRow?.separator ?? ' — ';
    const secondaryStyle = optionsRow?.secondaryItalic ? 'italic' : 'normal';

    ensureSpace(preset.lineHeight * 1.8);

    let dateWidth = 0;
    if (dateText) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(preset.metaSize);
      dateWidth = doc.getTextWidth(dateText);
    }
    const maxLeftWidth = dateWidth > 0 ? contentWidth - dateWidth - 14 : contentWidth;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(preset.titleSize);
    const primaryWidth = doc.getTextWidth(primary);

    doc.setFont('helvetica', secondaryStyle);
    doc.setFontSize(preset.bodySize);
    const combinedSecondary = secondary ? `${separator}${secondary}` : '';
    const secondaryWidth = combinedSecondary ? doc.getTextWidth(combinedSecondary) : 0;

    const baselineY = y;

    if (secondary && primaryWidth + secondaryWidth <= maxLeftWidth) {
      if (!dryRun) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(preset.titleSize);
        doc.setTextColor(15, 23, 42);
        doc.text(primary, marginX, baselineY);

        doc.setFont('helvetica', secondaryStyle);
        doc.setFontSize(preset.bodySize);
        doc.setTextColor(51, 65, 85);
        doc.text(combinedSecondary, marginX + primaryWidth, baselineY);

        if (dateText) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(preset.metaSize);
          doc.setTextColor(71, 85, 105);
          doc.text(dateText, pageWidth - marginX, baselineY, { align: 'right' });
        }
      }
      y += preset.lineHeight;
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(preset.titleSize);
      const primaryLines = doc.splitTextToSize(
        primary,
        Math.max(130, maxLeftWidth)
      ) as string[];

      primaryLines.forEach((line, idx) => {
        ensureSpace(preset.lineHeight);
        const rowY = y;
        if (!dryRun) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(preset.titleSize);
          doc.setTextColor(15, 23, 42);
          doc.text(line, marginX, rowY);

          if (idx === 0 && dateText) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(preset.metaSize);
            doc.setTextColor(71, 85, 105);
            doc.text(dateText, pageWidth - marginX, rowY, { align: 'right' });
          }
        }
        y += preset.lineHeight;
      });

      if (secondary) {
        writeWrappedParagraph(secondary, {
          fontSize: preset.metaSize,
          fontStyle: 'italic',
          color: [51, 65, 85],
          lineHeight: preset.metaLineHeight,
          gapAfter: 1.2,
        });
      }
    }
  };

  /**
   * Renders Education on a single crisp line:
   * Left: School (bold) — Degree in Field (normal)
   * Right (exact same y): CGPA: X.XX | Graduation Date
   * Dynamically nudges font size slightly (up to 1.2pt) if needed to prevent unnecessary wrapping.
   */
  const writeSingleLineEducationRow = (
    rawSchool: string,
    rawDegree: string,
    rawRightMeta: string
  ) => {
    const school = toPdfSafeText(rawSchool);
    const degree = toPdfSafeText(rawDegree);
    const rightMeta = toPdfSafeText(rawRightMeta);
    const degreePart = degree ? ` — ${degree}` : '';

    ensureSpace(preset.lineHeight + 2);

    let titleSize = preset.titleSize;
    let bodySize = preset.bodySize;
    let metaSize = preset.metaSize;

    const measureTotal = (tSize: number, bSize: number, mSize: number) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(tSize);
      const wSchool = doc.getTextWidth(school);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(bSize);
      const wDegree = degreePart ? doc.getTextWidth(degreePart) : 0;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(mSize);
      const wRight = rightMeta ? doc.getTextWidth(rightMeta) : 0;

      return { wSchool, wDegree, wRight, total: wSchool + wDegree + (wRight > 0 ? wRight + 12 : 0) };
    };

    let dims = measureTotal(titleSize, bodySize, metaSize);
    while (dims.total > contentWidth && titleSize > Math.max(7.2, preset.titleSize - 1.4)) {
      titleSize -= 0.2;
      bodySize -= 0.2;
      metaSize -= 0.15;
      dims = measureTotal(titleSize, bodySize, metaSize);
    }

    if (dims.total <= contentWidth) {
      if (!dryRun) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(titleSize);
        doc.setTextColor(15, 23, 42);
        doc.text(school, marginX, y);

        if (degreePart) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(bodySize);
          doc.setTextColor(51, 65, 85);
          doc.text(degreePart, marginX + dims.wSchool, y);
        }

        if (rightMeta) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(metaSize);
          doc.setTextColor(71, 85, 105);
          doc.text(rightMeta, pageWidth - marginX, y, { align: 'right' });
        }
      }
      y += preset.lineHeight;
    } else {
      // Extreme length fallback: keep rightMeta right-aligned on line 1 with school
      writeHeaderRowWithRightDate(school, degree, rightMeta, { separator: ' — ' });
    }
  };

  // --- Complete Centered Header with | Dividers ---
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(preset.nameSize);
  doc.setTextColor(15, 23, 42);
  if (!dryRun) {
    doc.text(toPdfSafeText(result.fullName || 'Applicant'), pageWidth / 2, y, {
      align: 'center',
    });
  }
  y += preset.nameSize * 0.85;

  const headerLine =
    result.contactItems && result.contactItems.length > 0
      ? result.contactItems.map(toPdfSafeText).filter(Boolean).join(' | ')
      : toPdfSafeText((result.contactLine || '').replace(/\s*[•·]\s*/g, ' | '));

  if (headerLine) {
    writeWrappedParagraph(headerLine, {
      fontSize: preset.contactSize,
      color: [51, 65, 85],
      lineHeight: preset.metaLineHeight,
      gapAfter: 3,
      align: 'center',
    });
  } else {
    y += 3;
  }

  if (!dryRun) {
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(1.0);
    doc.line(marginX, y, pageWidth - marginX, y);
  }
  y += 6;

  // Map additional sections by ID
  const additionalMap = new Map<string, TailoredAdditionalSection>();
  for (const sec of result.additionalSections ?? []) {
    if (sec.id && sec.title && sec.entries.length > 0) {
      additionalMap.set(sec.id, sec);
    }
  }

  const orderedSections: string[] = [];
  const rawOrder =
    result.sectionOrder && result.sectionOrder.length > 0
      ? result.sectionOrder
      : [
          ...DEFAULT_SECTION_ORDER,
          ...(result.additionalSections ?? []).map((s) => s.id),
        ];
  for (const key of [
    ...rawOrder,
    ...DEFAULT_SECTION_ORDER,
    ...(result.additionalSections ?? []).map((s) => s.id),
  ]) {
    if (!orderedSections.includes(key)) orderedSections.push(key);
  }

  const skillCategories = (result.skillCategories ?? []).filter(
    (c) => c.category && c.items.length > 0
  );

  for (const section of orderedSections) {
    if (section === 'summary' && result.summary) {
      writeSectionHeader('Summary');
      writeWrappedParagraph(result.summary, {
        fontSize: preset.bodySize,
        lineHeight: preset.lineHeight,
        gapAfter: 2.5,
      });
    } else if (
      section === 'skills' &&
      (skillCategories.length > 0 || result.skills.length > 0)
    ) {
      writeSectionHeader(result.skillsSectionTitle || 'Technical Skills');
      if (skillCategories.length > 0) {
        for (const cat of skillCategories) {
          writeCategorizedSkillRow(cat.category, cat.items);
        }
      } else {
        writeWrappedParagraph(result.skills.join(', '), {
          fontSize: preset.bodySize,
          lineHeight: preset.lineHeight,
          gapAfter: 2.5,
        });
      }
    } else if (section === 'experience' && result.experience.length > 0) {
      writeSectionHeader('Experience');
      for (const exp of result.experience) {
        const companyPart = [exp.company, exp.location].filter(Boolean).join(', ');
        writeHeaderRowWithRightDate(exp.role, companyPart, exp.duration, {
          separator: ' — ',
        });
        for (const bullet of exp.bullets) {
          writeBullet(bullet);
        }
        y += preset.entryGap;
      }
    } else if (section === 'projects' && result.projects.length > 0) {
      writeSectionHeader('Projects');
      for (const proj of result.projects) {
        const techList = proj.technologies.map(toPdfSafeText).filter(Boolean).join(', ');
        writeHeaderRowWithRightDate(proj.name, techList, proj.date || '', {
          separator: '  |  ',
          secondaryItalic: true,
        });
        for (const bullet of proj.bullets) {
          writeBullet(bullet);
        }
        y += preset.entryGap;
      }
    } else if (section === 'education' && result.education.length > 0) {
      writeSectionHeader('Education');
      for (const edu of result.education) {
        const degreeLine = [edu.degree, edu.field].filter(Boolean).join(' in ');
        const { gpa, remainingDetails } = resolveEducationGpaAndDetails(
          edu.gpa,
          edu.details
        );
        const rightMeta = [gpa, edu.graduationDate].filter(Boolean).join(' | ');
        writeSingleLineEducationRow(edu.school, degreeLine, rightMeta);
        if (remainingDetails) {
          writeWrappedParagraph(remainingDetails, {
            fontSize: preset.metaSize,
            color: [71, 85, 105],
            lineHeight: preset.metaLineHeight,
            gapAfter: preset.entryGap,
          });
        } else {
          y += preset.entryGap;
        }
      }
    } else {
      const extra = additionalMap.get(section);
      if (extra && extra.entries.length > 0) {
        writeSectionHeader(extra.title);
        const isCompact =
          extra.style === 'compact' || /honor|award|certif/i.test(extra.title);

        if (isCompact) {
          for (const entry of extra.entries.slice(0, 2)) {
            const label = entry.title.replace(/:\s*$/, '').trim();
            const itemsText = entry.subtitle.trim();
            if (label && itemsText) {
              writeCategorizedSkillRow(label, [itemsText]);
            } else {
              writeWrappedParagraph(label || itemsText, {
                fontSize: preset.bodySize,
                lineHeight: preset.lineHeight,
                gapAfter: preset.skillRowGap,
              });
            }
          }
          y += preset.entryGap * 0.5;
        } else {
          for (const entry of extra.entries) {
            writeHeaderRowWithRightDate(entry.title, entry.subtitle, entry.date, {
              separator: ' — ',
            });
            for (const bullet of entry.bullets) {
              writeBullet(bullet);
            }
            y += entry.bullets.length > 0 ? preset.entryGap : preset.skillRowGap;
          }
        }
      }
    }
  }

  return y;
}

/**
 * Builds a clean, selectable-text 1-page ATS-friendly PDF using jsPDF and triggers download.
 * - Complete centered header with email, phone, location, and links separated by | dividers
 * - Preserves full resume structure, categorized Technical Skills, Professional Development,
 *   Honors & Certifications, and exact original section order
 * - Adaptive 1-page density auto-fit so full-depth resumes land cleanly on 1 US Letter page
 * - Real bullet symbols (•) with true hanging indents and same-line right-aligned dates
 */
export function downloadTailoredResumePdf(
  result: TailoredResumeResult,
  job: Pick<JobApplication, 'company' | 'role'>
): string {
  const probeDoc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'letter',
  });
  const pageHeight = probeDoc.internal.pageSize.getHeight(); // 792pt

  let chosenPreset = DENSITY_PRESETS[DENSITY_PRESETS.length - 1];
  let fitsOnePage = false;

  for (const preset of DENSITY_PRESETS) {
    const endY = renderResumeDocument(probeDoc, result, preset, {
      dryRun: true,
      allowPageBreak: false,
    });
    if (endY <= pageHeight - preset.marginY) {
      chosenPreset = preset;
      fitsOnePage = true;
      break;
    }
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'letter',
  });

  renderResumeDocument(doc, result, chosenPreset, {
    dryRun: false,
    allowPageBreak: !fitsOnePage,
  });

  const filename = buildTailoredResumeFilename(job);
  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);

  return filename;
}
