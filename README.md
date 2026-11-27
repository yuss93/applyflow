# ApplyFlow — AI Job Application Tracker & Resume Tailor

**Live Demo:** [[https://YOUR-NEW-URL.ai.studio](https://YOUR-NEW-URL.ai.studio)](https://applyflow-app.ai.studio/)

A full-stack, local-first web application for discovering tech roles, tracking internship and full-time applications, catching duplicate submissions and red flags, and generating tailored 1-page PDF resumes matched against your profile.

## Key Features

### Application Tracker & Local Analytics
- **KPI Summary Dashboard**: Track total applications, average resume match score, active interviews, OA/Assessments, and offers with color-coded status stages (`Saved`, `Applied`, `OA / Assessment`, `Interview`, `Offer`, `Rejected`) and Light/Dark mode.
- **Top Missing Skills Card**: Locally aggregates missing skills across all tracked roles (e.g., `Docker (4 jobs)`) with one-click filtering—using zero AI quota.
- **Stale Application Nudges**: Automatically flags applications in `Applied` status for more than 14 days with a `Follow up?` badge and a one-click button that copies a pre-filled recruiter follow-up message to your clipboard.
- **Red-Flag Scanner**: Flags or hides postings with missing salary ranges, third-party staffing agency signals, or scam indicators, with configurable per-rule controls.

### Zero-Quota Live Job Discovery (`Find Jobs`)
- **Free Public Job Feeds**: Queries The Muse (pages 1–2 with city normalization and automatic level-free fallback), 30-minute cached **SimplifyJobs** New Grad and Summer 2027 Internship feeds, Remotive, and Jobicy—without using any AI API quota.
- **Adaptive Profile Auto-Fill**: Automatically detects your experience level (`Internship`, `Entry / New Grad`, `Mid-Level`, `Senior+`), cleans your target role title, strips ZIP codes, and normalizes neighborhoods/boroughs into searchable metro locations (e.g., `Brooklyn, NY 11201` → `New York, NY`).
- **Work Mode & Strict USA-Only Remote Filtering**: Toggle between `All`, `Remote Only`, and `On-site / Hybrid`. On-site/Hybrid skips remote-only boards, while Remote Only enforces a strict USA allowlist (excluding `Worldwide`, `Anywhere`, `LATAM`, `EMEA`, `APAC`, and non-US regions when searching from the US).
- **Local Skill Ranking & Feed Polish**: Ranks results locally against your saved `profile.skills`, applies Levenshtein typo tolerance on role/keyword tokens, deduplicates listings across all sources by normalized company and title, and shows both calendar date and relative age (or `Date unlisted`).
- **Synced ATS Quick-Search**: One-click Google search links for **Greenhouse**, **Lever**, **Ashby**, and **Workday**, automatically synced with your selected role, location, experience level, and work mode.

### Job Analysis, Resume Tailoring & PDF Export
- **URL Fetch with Graceful ATS Fallback**: Extracts structured job data from public job URLs; if an ATS blocks automated reading (e.g., LinkedIn, Workday, Indeed), the UI cleanly switches to a highlighted **Paste Job Description** input.
- **Dynamic Match Score & Profile Sync**: Toggle missing skills you already know to preview live match-score gains and sync newly confirmed skills directly to your Applicant Profile.
- **Side-by-Side Resume Diff**: Toggle **Show Diff** in the tailored resume modal to compare your original resume against the tailored version with newly integrated keywords highlighted in green before exporting.
- **1-Page PDF Export**: Generates a clean, ATS-friendly single-page PDF resume client-side via `jsPDF`.

### Dynamic Import, Backup & Duplicate Guard
- **Interactive `.xlsx` / `.csv` & Notes Importer**: Auto-maps spreadsheet headers via fuzzy matching with dropdown overrides, normalizes common status labels while preserving originals in notes, retains unmapped columns (e.g., Referral, Recruiter, Salary) in `customFields`, and supports pasting unstructured notes.
- **Global Duplicate Guard**: Detects duplicates by normalized URL (stripping query parameters) or normalized company + title both during bulk import and when pasting a new job link.
- **Backup, Export & Demo Mode**: Export/restore your entire workspace as a single `.json` file, export your tracker to `.csv`, catch `localStorage` quota limits safely, or try the app immediately with one-click **Demo Mode**.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, Lucide Icons, `xlsx`, `jsPDF`
- **Backend**: Node.js, Express, `tsx`, Cheerio, `@google/genai` (Gemini API for resume parsing, job analysis, notes extraction, and resume tailoring)
- **Testing**: Vitest, React Testing Library, `@testing-library/jest-dom`, `jsdom`

---

## Getting Started

### Prerequisites
- Node.js 20+
- npm
- A [Google Gemini API key](https://aistudio.google.com/apikey) (only required for AI-powered features: resume parsing, job analysis, resume tailoring, and pasted notes extraction; `Find Jobs`, tracker analytics, spreadsheet import, and Demo Mode work without using AI quota)

### Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/yuss93/applyflow.git
   cd applyflow
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Set your key in `.env`:
   ```env
   GEMINI_API_KEY="your_gemini_api_key_here"
   ```

4. **Start the development server**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Starts the Express backend with Vite dev middleware on port `3000` |
| `npm run build` | Builds the production frontend bundle into `dist/` |
| `npm start` | Runs the production server (`node server.ts`) |
| `npm run lint` | Runs TypeScript type checking (`tsc --noEmit`) |
| `npm test` | Runs the Vitest + React Testing Library test suite (`vitest run`) |

---

## Backend API Endpoints

AI-powered routes include an in-memory per-IP rate limiter (`25` requests/hour per IP) to protect API quota.

| Endpoint | AI Quota | Purpose |
| --- | --- | --- |
| `POST /api/resume/parse` | Yes | Extracts structured profile fields and skills from uploaded/pasted resume text |
| `POST /api/jobs/fetch-url` | No | Safely fetches public job posting HTML/JSON-LD with SSRF protection and ATS fallback detection |
| `POST /api/jobs/analyze` | Yes | Extracts role metadata, red flags, tailored bullets, and deterministic skill match score |
| `POST /api/resume/tailor` | Yes | Generates a tailored 1-page resume structure strictly grounded in the user's profile |
| `POST /api/jobs/parse-notes` | Yes | Parses unstructured pasted job tracker notes into structured entries |
| `POST /api/jobs/search` | No | Searches live public feeds (The Muse, SimplifyJobs, Remotive, Jobicy) with caching, typo tolerance, and deduplication |

---

## Project Structure

```text
.
├── server.ts                          # Express API server, SSRF-safe URL fetcher, public job feed aggregator, Gemini helpers
├── src/
│   ├── App.tsx                        # Workspace shell, navigation, dark mode, .json backup/restore, Demo Mode
│   ├── types.ts                       # Shared TypeScript interfaces for profiles, jobs, search results, and tailored resumes
│   ├── components/
│   │   ├── TrackerDashboard.tsx       # KPI row, Top Missing Skills card, stale Follow up? nudges, sortable tracker table
│   │   ├── FindJobsView.tsx           # Zero-quota live job search, auto-fill, work mode toggle, ATS quick-search links
│   │   ├── AddJobModal.tsx            # URL fetch with ATS fallback, duplicate warning, and job analysis flow
│   │   ├── JobDetailDrawer.tsx        # Job details, notes, custom imported fields, skill gap view, tailor trigger
│   │   ├── TailoredResumeModal.tsx    # Live match score projection, Show Diff side-by-side preview, 1-page PDF export
│   │   ├── ImportTrackerModal.tsx     # Interactive .xlsx/.csv column mapper and raw notes importer
│   │   ├── ProfileEditor.tsx          # Applicant profile editor & resume parser
│   │   └── OnboardingView.tsx         # First-run onboarding with Demo Mode & workspace restore
│   ├── utils/
│   │   ├── dashboardAnalytics.ts      # Top Missing Skills, stale application detection, follow-up template, resume diff tokenizer
│   │   ├── jobSearchHelpers.ts        # Profile level/role inference, city/borough normalization, USA remote allowlist, typo matching
│   │   ├── skillsAndMatch.ts          # Skill deduplication and deterministic weighted match-score calculator
│   │   ├── spreadsheetMapper.ts       # Fuzzy column auto-mapper and status normalizer
│   │   ├── resumePdf.ts               # Client-side 1-page jsPDF generator
│   │   ├── redFlagScanner.ts          # Staffing agency, missing salary, and scam signal rules
│   │   ├── storage.ts                 # localStorage persistence, quota guard, CSV/JSON export & duplicate checker
│   │   └── demoData.ts                # Realistic sample profile & 6-stage demo applications
│   └── test/                          # Integration & UI tests (Vitest + React Testing Library)
└── vitest.config.ts                   # Vitest jsdom test configuration
```

---

## Testing

The repository includes 55 unit and integration tests covering duplicate URL/title detection, weighted match-score calculation, spreadsheet column/status mapping, `localStorage` persistence and `.json` backup integrity, Demo Mode, ATS URL-scrape fallback, strict USA-only remote filtering, student auto-fill priority, Top Missing Skills aggregation, stale follow-up nudges, and side-by-side resume diff highlighting.

```bash
npm test
```

## Privacy & Local-First Design

Your Applicant Profile, resume text, and tracked applications are stored locally in your browser's `localStorage`—no external database account is required. You can export a full `.json` backup or `.csv` spreadsheet at any time.
