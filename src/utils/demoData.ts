import { ApplicantProfile, JobApplication } from '../types';

function daysAgoIso(days: number): string {
  const d = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return d.toISOString();
}

export function createDemoWorkspace(): {
  profile: ApplicantProfile;
  jobs: JobApplication[];
} {
  const nowIso = new Date().toISOString();

  const profile: ApplicantProfile = {
    fullName: 'Alex Rivera',
    email: 'alex.rivera.dev@example.com',
    phone: '(212) 555-0148',
    location: 'New York, NY',
    graduationDate: 'May 2027',
    workAuthorization: 'Authorized to work in the US without sponsorship',
    linkedinUrl: 'https://linkedin.com/in/alexrivera-swe',
    githubUrl: 'https://github.com/alexrivera-dev',
    portfolioUrl: 'https://alexrivera.dev',
    skills: [
      'TypeScript',
      'JavaScript',
      'Python',
      'Java',
      'SQL',
      'React',
      'Next.js',
      'Tailwind CSS',
      'Node.js',
      'Express',
      'PostgreSQL',
      'Redis',
      'REST APIs',
      'Docker',
      'Git',
      'CI/CD',
      'Jest',
    ],
    education: [
      {
        id: 'demo-edu-1',
        school: 'New York University — Tandon School of Engineering',
        degree: 'B.S.',
        field: 'Computer Science',
        graduationDate: 'May 2027',
        details: 'CGPA: 3.86 | Dean’s List | Data Structures, Algorithms, Operating Systems, Databases',
      },
    ],
    projects: [
      {
        id: 'demo-proj-1',
        name: 'PulseQueue',
        technologies: ['TypeScript', 'Node.js', 'Express', 'Redis', 'PostgreSQL', 'React'],
        description:
          'Built a distributed background job queue and live metrics dashboard handling 12,000+ tasks/min with dead-letter retries, exponential backoff, and sub-50ms WebSocket updates.',
      },
      {
        id: 'demo-proj-2',
        name: 'CourseAtlas',
        technologies: ['Next.js', 'TypeScript', 'Tailwind CSS', 'PostgreSQL', 'Docker'],
        description:
          'Engineered a degree-planning web app used by 650+ students featuring prerequisite graph validation, semester conflict detection, and ~3x faster query latency via composite indexing.',
      },
    ],
    experience: [
      {
        id: 'demo-exp-1',
        company: 'Northstar FinTech',
        role: 'Software Engineering Intern',
        duration: 'Jun 2026 – Aug 2026',
        highlights: [
          'Built React and TypeScript analytics modules for the merchant payouts portal, reducing manual reconciliation time by 34% across 180+ business accounts.',
          'Refactored Node.js/Express settlement endpoints and introduced Redis read-through caching, cutting P95 API latency from 420ms to 135ms.',
          'Authored 45+ automated integration tests in Jest and GitHub Actions CI, raising backend coverage from 62% to 88%.',
        ],
      },
      {
        id: 'demo-exp-2',
        company: 'NYU Systems & Networking Lab',
        role: 'Undergraduate Research Assistant',
        duration: 'Jan 2026 – May 2026',
        highlights: [
          'Implemented Python benchmarking pipelines to evaluate containerized microservice throughput across 16 Docker worker nodes.',
          'Automated SQL telemetry aggregation scripts that surfaced tail-latency bottlenecks in real time.',
        ],
      },
    ],
    resumeRawText: `ALEX RIVERA
New York, NY | alex.rivera.dev@example.com | (212) 555-0148 | linkedin.com/in/alexrivera-swe | github.com/alexrivera-dev

EDUCATION
New York University — Tandon School of Engineering — B.S. in Computer Science | CGPA: 3.86 | May 2027
Relevant Coursework: Data Structures & Algorithms, Operating Systems, Database Systems, Distributed Systems

TECHNICAL SKILLS
Languages: TypeScript, JavaScript, Python, Java, SQL
Front End: React, Next.js, Tailwind CSS, HTML/CSS
Back End: Node.js, Express, PostgreSQL, Redis, REST APIs
Tools & Testing: Docker, Git, GitHub Actions CI/CD, Jest

EXPERIENCE
Software Engineering Intern — Northstar FinTech, New York, NY | Jun 2026 – Aug 2026
• Built React and TypeScript analytics modules for the merchant payouts portal, reducing manual reconciliation time by 34% across 180+ business accounts.
• Refactored Node.js/Express settlement endpoints and introduced Redis read-through caching, cutting P95 API latency from 420ms to 135ms.
• Authored 45+ automated integration tests in Jest and GitHub Actions CI, raising backend coverage from 62% to 88%.

Undergraduate Research Assistant — NYU Systems & Networking Lab, New York, NY | Jan 2026 – May 2026
• Implemented Python benchmarking pipelines to evaluate containerized microservice throughput across 16 Docker worker nodes.
• Automated SQL telemetry aggregation scripts that surfaced tail-latency bottlenecks in real time.

PROJECTS
PulseQueue | TypeScript, Node.js, Express, Redis, PostgreSQL, React
• Built a distributed background job queue and live metrics dashboard handling 12,000+ tasks/min with dead-letter retries and exponential backoff.
• Designed real-time worker health streams with sub-50ms dashboard refresh latency.

CourseAtlas | Next.js, TypeScript, Tailwind CSS, PostgreSQL, Docker
• Engineered a degree-planning web app used by 650+ students featuring prerequisite graph validation and conflict detection.
• Optimized PostgreSQL queries with composite indexes, achieving ~3x faster schedule search responses.

HONORS & CERTIFICATIONS
Honors: NYU Tandon Dean’s List (2024–2026), HackNYU Best Developer Tool Finalist
Certifications: AWS Certified Cloud Practitioner`,
    updatedAt: nowIso,
  };

  const jobs: JobApplication[] = [
    {
      id: 'demo-job-stripe',
      company: 'Stripe',
      role: 'Software Engineer Intern (Full Stack)',
      location: 'San Francisco, CA / Hybrid',
      salaryRange: '$58/hr + $2,500/mo housing',
      applicationDeadline: 'Dec 15, 2026',
      requiredSkills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'REST APIs', 'GraphQL', 'Ruby'],
      jobUrl: 'https://boards.greenhouse.io/stripe/jobs/7182940',
      matchScore: 84,
      matchedSkills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'REST APIs'],
      missingSkills: ['GraphQL', 'Ruby'],
      tailoredBullets: [
        'Architected React and TypeScript merchant payout analytics workflows at Northstar FinTech, cutting manual reconciliation time by 34% across 180+ accounts.',
        'Engineered high-throughput Node.js and PostgreSQL services backed by Redis caching, lowering P95 API latency from 420ms to 135ms.',
      ],
      redFlags: {
        noSalary: false,
        staffingAgency: false,
        staffingReason: '',
        scamSignals: false,
        scamReasons: [],
      },
      profileWasEmpty: false,
      status: 'Offer',
      rawDescription:
        'Stripe is hiring Full Stack Software Engineer Interns to build high-reliability merchant dashboards and payment APIs. You will collaborate with product engineers using TypeScript, React, Node.js, Ruby, GraphQL, PostgreSQL, and REST APIs. Compensation is $58/hr plus a $2,500/month housing stipend.',
      dateAdded: daysAgoIso(24),
      dateApplied: daysAgoIso(24),
      lastStatusChange: daysAgoIso(2),
      notes: 'Verbal offer received after final architecture & pairing rounds. Deadline to decide in 2 weeks.',
      customFields: {
        Referral: 'Maya Lin (Payments Infra)',
        Recruiter: 'Elena Brooks',
        Team: 'Billing & Revenue Recognition',
      },
    },
    {
      id: 'demo-job-datadog',
      company: 'Datadog',
      role: 'Software Engineer Intern — Observability UI',
      location: 'New York, NY',
      salaryRange: '$55/hr',
      applicationDeadline: 'Not listed',
      requiredSkills: ['TypeScript', 'React', 'Next.js', 'Tailwind CSS', 'WebSockets', 'Go'],
      jobUrl: 'https://careers.datadoghq.com/detail/6401928',
      matchScore: 88,
      matchedSkills: ['TypeScript', 'React', 'Next.js', 'Tailwind CSS'],
      missingSkills: ['WebSockets', 'Go'],
      tailoredBullets: [
        'Built PulseQueue live observability dashboard in React and TypeScript streaming 12,000+ background jobs/min with sub-50ms updates.',
        'Increased automated test coverage to 88% across production TypeScript services using Jest and CI/CD pipelines.',
      ],
      redFlags: {
        noSalary: false,
        staffingAgency: false,
        staffingReason: '',
        scamSignals: false,
        scamReasons: [],
      },
      profileWasEmpty: false,
      status: 'Interview',
      rawDescription:
        'Join Datadog in NYC to build real-time telemetry visualizations and high-scale dashboards. Tech stack includes TypeScript, React, Next.js, Tailwind CSS, WebSockets, and Go backend APIs. Hourly rate: $55/hr.',
      dateAdded: daysAgoIso(16),
      dateApplied: daysAgoIso(16),
      lastStatusChange: daysAgoIso(3),
      notes: 'Final round virtual onsite scheduled for Thursday 2:00 PM EST (frontend system design + coding).',
      customFields: {
        Recruiter: 'Marcus Grant',
        'Interview Loop': '2x 45m technical + HM chat',
      },
    },
    {
      id: 'demo-job-figma',
      company: 'Figma',
      role: 'Product Engineering Intern',
      location: 'New York, NY / San Francisco, CA',
      salaryRange: '$56/hr',
      applicationDeadline: 'Nov 30, 2026',
      requiredSkills: ['TypeScript', 'React', 'Node.js', 'C++', 'WebGL', 'CI/CD'],
      jobUrl: 'https://boards.greenhouse.io/figma/jobs/5920143',
      matchScore: 72,
      matchedSkills: ['TypeScript', 'React', 'Node.js', 'CI/CD'],
      missingSkills: ['C++', 'WebGL'],
      tailoredBullets: [
        'Delivered responsive TypeScript and React interfaces for CourseAtlas serving 650+ active student planners with graph-based prerequisite validation.',
      ],
      redFlags: {
        noSalary: false,
        staffingAgency: false,
        staffingReason: '',
        scamSignals: false,
        scamReasons: [],
      },
      profileWasEmpty: false,
      status: 'OA / Assessment',
      rawDescription:
        'Figma Product Engineering Interns ship collaborative design tools used by millions. Required skills: TypeScript, React, Node.js, CI/CD, and familiarity with C++ or WebGL rendering pipelines. Compensation: $56/hr.',
      dateAdded: daysAgoIso(11),
      dateApplied: daysAgoIso(11),
      lastStatusChange: daysAgoIso(4),
      notes: 'CodeSignal 70-minute OA due this Sunday night.',
      customFields: {
        Platform: 'CodeSignal General Coding',
      },
    },
    {
      id: 'demo-job-vercel',
      company: 'Vercel',
      role: 'Full Stack Engineering Intern (DX)',
      location: 'Remote (US)',
      salaryRange: '$52/hr',
      applicationDeadline: 'Not listed',
      requiredSkills: ['TypeScript', 'Next.js', 'React', 'Node.js', 'Docker', 'Kubernetes', 'Terraform'],
      jobUrl: 'https://boards.greenhouse.io/vercel/jobs/4810293',
      matchScore: 79,
      matchedSkills: ['TypeScript', 'Next.js', 'React', 'Node.js', 'Docker'],
      missingSkills: ['Kubernetes', 'Terraform'],
      tailoredBullets: [
        'Built CourseAtlas in Next.js, TypeScript, and Docker with composite PostgreSQL indexes cutting query latency by ~3x.',
        'Automated containerized microservice benchmarking pipelines across 16 Docker worker nodes.',
      ],
      redFlags: {
        noSalary: false,
        staffingAgency: false,
        staffingReason: '',
        scamSignals: false,
        scamReasons: [],
      },
      profileWasEmpty: false,
      status: 'Applied',
      rawDescription:
        'Work on developer experience tooling and cloud deployments at Vercel. Stack: TypeScript, Next.js, React, Node.js, Docker, Kubernetes, and Terraform. Remote US — $52/hr.',
      dateAdded: daysAgoIso(7),
      dateApplied: daysAgoIso(7),
      lastStatusChange: daysAgoIso(7),
      notes: 'Applied directly on Greenhouse with tailored resume.',
      customFields: {
        Referral: 'Devon Patel',
      },
    },
    {
      id: 'demo-job-anthropic',
      company: 'Ramp',
      role: 'Backend Software Engineer Intern',
      location: 'New York, NY',
      salaryRange: '$60/hr',
      applicationDeadline: 'Jan 10, 2027',
      requiredSkills: ['Python', 'PostgreSQL', 'Redis', 'Docker', 'AWS', 'Kafka'],
      jobUrl: 'https://jobs.ashbyhq.com/ramp/a4f8b921-demo',
      matchScore: 75,
      matchedSkills: ['Python', 'PostgreSQL', 'Redis', 'Docker'],
      missingSkills: ['AWS', 'Kafka'],
      tailoredBullets: [
        'Cut settlement API P95 latency by 68% using Redis read-through caching and optimized PostgreSQL queries at Northstar FinTech.',
        'Designed PulseQueue distributed job runner handling 12,000+ tasks/min with dead-letter retry queues.',
      ],
      redFlags: {
        noSalary: false,
        staffingAgency: false,
        staffingReason: '',
        scamSignals: false,
        scamReasons: [],
      },
      profileWasEmpty: false,
      status: 'Interview',
      rawDescription:
        'Ramp is looking for Backend Software Engineer Interns in NYC to scale financial infrastructure. Skills: Python, PostgreSQL, Redis, Docker, AWS, and Kafka event streams. Pay: $60/hr.',
      dateAdded: daysAgoIso(14),
      dateApplied: daysAgoIso(14),
      lastStatusChange: daysAgoIso(5),
      notes: 'Passed technical phone screen; hiring manager call booked for Monday.',
      customFields: {
        Team: 'Core Ledger & Risk',
      },
    },
    {
      id: 'demo-job-linear',
      company: 'Linear',
      role: 'Frontend Software Engineer Intern',
      location: 'Remote (US / EU)',
      salaryRange: 'Not listed',
      applicationDeadline: 'Not listed',
      requiredSkills: ['TypeScript', 'React', 'GraphQL', 'IndexedDB', 'CSS'],
      jobUrl: 'https://jobs.ashbyhq.com/linear/demo-frontend-intern',
      matchScore: 68,
      matchedSkills: ['TypeScript', 'React'],
      missingSkills: ['GraphQL', 'IndexedDB'],
      tailoredBullets: [
        'Engineered responsive React and TypeScript workspaces with optimistic UI state and sub-50ms real-time updates.',
      ],
      redFlags: {
        noSalary: true,
        staffingAgency: false,
        staffingReason: '',
        scamSignals: false,
        scamReasons: [],
      },
      profileWasEmpty: false,
      status: 'Saved',
      rawDescription:
        'Linear builds fast, keyboard-first project management software. We are looking for a Frontend Software Engineer Intern proficient in TypeScript, React, GraphQL, IndexedDB, and modern CSS. Competitive compensation.',
      dateAdded: daysAgoIso(2),
      dateApplied: null,
      lastStatusChange: daysAgoIso(2),
      notes: 'Want to tailor resume with GraphQL & offline-sync details before submitting.',
      customFields: {
        Priority: 'High',
      },
    },
  ];

  return { profile, jobs };
}
