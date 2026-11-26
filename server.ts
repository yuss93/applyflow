import 'dotenv/config';
import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import type { GenerateContentParameters, GenerateContentResponse } from '@google/genai';
import * as cheerio from 'cheerio';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const PRIMARY_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_GEMINI_MODEL = 'gemini-4-hydrogen';
const PRIMARY_RETRY_DELAYS_MS = [1000, 2000];

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getErrorStatusCode(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as Record<string, unknown>;
  const candidates = [
    e.status,
    e.statusCode,
    e.code,
    (e.error as Record<string, unknown> | undefined)?.code,
    (e.error as Record<string, unknown> | undefined)?.status,
    (e.cause as Record<string, unknown> | undefined)?.status,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) {
      return candidate;
    }
    if (typeof candidate === 'string' && /^\d{3}$/.test(candidate.trim())) {
      return Number(candidate.trim());
    }
  }
  const msg = typeof e.message === 'string' ? e.message : '';
  const match = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

function isTransientGeminiError(err: unknown): boolean {
  const status = getErrorStatusCode(err);
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const message =
    err instanceof Error
      ? err.message.toLowerCase()
      : typeof err === 'string'
        ? err.toLowerCase()
        : '';
  return (
    message.includes('503') ||
    message.includes('502') ||
    message.includes('504') ||
    message.includes('500') ||
    message.includes('unavailable') ||
    message.includes('overloaded') ||
    message.includes('high demand') ||
    message.includes('internal') ||
    message.includes('deadline_exceeded') ||
    message.includes('timed out') ||
    message.includes('timeout') ||
    message.includes('econnreset') ||
    message.includes('etimedout') ||
    message.includes('eai_again') ||
    message.includes('socket hang up') ||
    message.includes('fetch failed')
  );
}

function formatGeminiErrorResponse(
  err: unknown,
  fallbackMessage: string
): { status: number; message: string } {
  const status = getErrorStatusCode(err);
  const rawMessage = err instanceof Error ? err.message : '';
  const lower = rawMessage.toLowerCase();

  if (rawMessage.includes('GEMINI_API_KEY is not configured')) {
    return {
      status: 500,
      message:
        'The server AI key is not configured. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (
    status === 401 ||
    status === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid')
  ) {
    return {
      status: status || 403,
      message:
        'The AI service rejected the API key. Please check your key in Settings > Secrets.',
    };
  }
  if (status === 429 || lower.includes('resource_exhausted')) {
    return {
      status: 429,
      message:
        'AI rate limit reached. Please wait a moment and try again.',
    };
  }
  if (isTransientGeminiError(err)) {
    return {
      status: 503,
      message:
        'The AI service is temporarily busy (503) even after automatic retries and fallback. Please try again in a few seconds.',
    };
  }

  return {
    status: status && status >= 400 && status < 600 ? status : 500,
    message:
      rawMessage && !rawMessage.trim().startsWith('{')
        ? rawMessage
        : fallbackMessage,
  };
}

function buildModelConfig(
  model: string,
  config?: GenerateContentParameters['config']
): GenerateContentParameters['config'] | undefined {
  if (!config) return undefined;
  // Gemini 4 models reject deprecated sampling parameters like temperature
  if (model.startsWith('gemini-4-')) {
    const { temperature: _t, topP: _p, topK: _k, candidateCount: _c, ...rest } = config;
    return rest;
  }
  return config;
}

/**
 * Shared Gemini call helper:
 * 1. Tries PRIMARY_GEMINI_MODEL (gemini-3.5-flash-lite).
 * 2. On 503 or transient server errors, retries twice (waiting 1s, then 2s).
 * 3. If it still fails, falls back to FALLBACK_GEMINI_MODEL (gemini-4-hydrogen).
 */
async function generateContentWithFallback(params: {
  contents: GenerateContentParameters['contents'];
  config?: GenerateContentParameters['config'];
}): Promise<GenerateContentResponse> {
  const ai = getGeminiClient();
  let lastError: unknown;

  // Attempt 0 (initial) + 2 retries (waiting 1s, then 2s) on primary model
  for (let attempt = 0; attempt <= PRIMARY_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await ai.models.generateContent({
        model: PRIMARY_GEMINI_MODEL,
        contents: params.contents,
        config: buildModelConfig(PRIMARY_GEMINI_MODEL, params.config),
      });
    } catch (err) {
      lastError = err;
      if (!isTransientGeminiError(err)) {
        throw err;
      }

      if (attempt < PRIMARY_RETRY_DELAYS_MS.length) {
        const delayMs = PRIMARY_RETRY_DELAYS_MS[attempt];
        console.warn(
          `[Gemini] ${PRIMARY_GEMINI_MODEL} transient error on attempt ${attempt + 1}; retrying in ${delayMs}ms...`
        );
        await sleep(delayMs);
      }
    }
  }

  // Primary model failed after all retries -> fall back to gemini-4-hydrogen
  console.warn(
    `[Gemini] ${PRIMARY_GEMINI_MODEL} failed after ${PRIMARY_RETRY_DELAYS_MS.length} retries; falling back to ${FALLBACK_GEMINI_MODEL}.`
  );
  try {
    return await ai.models.generateContent({
      model: FALLBACK_GEMINI_MODEL,
      contents: params.contents,
      config: buildModelConfig(FALLBACK_GEMINI_MODEL, params.config),
    });
  } catch (fallbackErr) {
    console.error(`[Gemini] Fallback model ${FALLBACK_GEMINI_MODEL} also failed:`, fallbackErr);
    throw fallbackErr || lastError;
  }
}

function normalizeSkillKey(skill: string): string {
  return skill
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic weighted Match Score formula:
 * - Core required skills carry weight 2.0
 * - Preferred / nice-to-have skills carry weight 1.0
 * Every extracted skill is cleanly partitioned into matchedSkills or missingSkills
 * so scores stay reproducible and consistent across runs.
 */
function computeWeightedSkillMatch(params: {
  requiredSkills: string[];
  preferredSkills: string[];
  modelMatchedSkills: string[];
  profileSkills: string[];
  profileHasData: boolean;
}): {
  matchScore: number;
  allRequiredSkills: string[];
  matchedSkills: string[];
  missingSkills: string[];
} {
  const coreRequired = dedupeStrings(params.requiredSkills);
  const coreKeySet = new Set(coreRequired.map(normalizeSkillKey));
  const preferredOnly = dedupeStrings(params.preferredSkills).filter(
    (skill) => !coreKeySet.has(normalizeSkillKey(skill))
  );
  const allRequiredSkills = [...coreRequired, ...preferredOnly];

  if (!params.profileHasData) {
    return {
      matchScore: 0,
      allRequiredSkills,
      matchedSkills: [],
      missingSkills: allRequiredSkills,
    };
  }

  const matchedKeySet = new Set<string>();
  const matchedLowerSet = new Set<string>();
  for (const s of dedupeStrings(params.modelMatchedSkills)) {
    const key = normalizeSkillKey(s);
    if (key) matchedKeySet.add(key);
    matchedLowerSet.add(s.toLowerCase());
  }
  for (const s of dedupeStrings(params.profileSkills)) {
    const key = normalizeSkillKey(s);
    if (key) matchedKeySet.add(key);
    matchedLowerSet.add(s.toLowerCase());
  }

  const isMatched = (skill: string): boolean =>
    matchedLowerSet.has(skill.toLowerCase()) ||
    matchedKeySet.has(normalizeSkillKey(skill));

  const matchedRequired: string[] = [];
  const missingRequired: string[] = [];
  for (const skill of coreRequired) {
    if (isMatched(skill)) {
      matchedRequired.push(skill);
    } else {
      missingRequired.push(skill);
    }
  }

  const matchedPreferred: string[] = [];
  const missingPreferred: string[] = [];
  for (const skill of preferredOnly) {
    if (isMatched(skill)) {
      matchedPreferred.push(skill);
    } else {
      missingPreferred.push(skill);
    }
  }

  const REQUIRED_WEIGHT = 2;
  const PREFERRED_WEIGHT = 1;
  const totalWeight =
    coreRequired.length * REQUIRED_WEIGHT + preferredOnly.length * PREFERRED_WEIGHT;
  const matchedWeight =
    matchedRequired.length * REQUIRED_WEIGHT + matchedPreferred.length * PREFERRED_WEIGHT;

  const matchScore =
    totalWeight > 0
      ? Math.max(0, Math.min(100, Math.round((matchedWeight / totalWeight) * 100)))
      : 0;

  return {
    matchScore,
    allRequiredSkills,
    matchedSkills: [...matchedRequired, ...matchedPreferred],
    missingSkills: [...missingRequired, ...missingPreferred],
  };
}

// --- SSRF Protection Helpers ---

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((octet) => Number(octet));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 192 && b === 0 && parts[2] === 2) return true;
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (net.isIPv4(normalized)) {
    return isPrivateOrReservedIpv4(normalized);
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (/^fe[89ab]/i.test(normalized)) return true; // link-local fe80::/10
    if (normalized.startsWith('ff')) return true; // multicast
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice(7);
      if (net.isIPv4(mapped)) {
        return isPrivateOrReservedIpv4(mapped);
      }
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    const trimmed = rawUrl.trim();
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    parsed = new URL(withProtocol);
  } catch {
    throw new Error('Please enter a valid web URL starting with https:// or http://.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not allowed.');
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('Non-standard URL ports are not permitted.');
  }

  const host = parsed.hostname.toLowerCase();
  const unbracketedHost = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (net.isIP(unbracketedHost)) {
    if (isPrivateOrReservedIp(unbracketedHost)) {
      throw new Error('Private or reserved IP addresses cannot be fetched.');
    }
    return parsed;
  }

  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    !host.includes('.')
  ) {
    throw new Error('Private, local, or internal network URLs cannot be fetched.');
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Could not resolve that domain name. Please check the URL or paste the job description text instead.');
  }

  if (!records || records.length === 0) {
    throw new Error('Could not resolve that domain name.');
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error('That URL resolves to a private or restricted network address and cannot be fetched.');
    }
  }

  return parsed;
}

async function fetchHtmlSafely(initialUrl: string): Promise<{
  ok: true;
  finalUrl: string;
  html: string;
  contentType: string;
} | {
  ok: false;
  reason: 'blocked' | 'login_wall' | 'unreadable';
  message: string;
}> {
  let currentUrl = initialUrl;
  const maxRedirects = 3;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let validated: URL;
    try {
      validated = await assertSafePublicUrl(currentUrl);
    } catch (err) {
      return {
        ok: false,
        reason: 'unreadable',
        message: err instanceof Error ? err.message : 'Invalid URL.',
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);

    let response: globalThis.Response;
    try {
      response = await fetch(validated.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
    } catch (err) {
      clearTimeout(timeout);
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        ok: false,
        reason: 'blocked',
        message: isAbort
          ? 'The job site timed out while loading. Please paste the raw job description text instead.'
          : 'Could not reach the job posting page. Please paste the raw job description text instead.',
      };
    } finally {
      clearTimeout(timeout);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        return {
          ok: false,
          reason: 'unreadable',
          message: 'The job URL redirected to an empty location. Please paste the raw job description text instead.',
        };
      }
      const nextUrl = new URL(location, validated).toString();
      if (/\/(login|signin|sign-in|authwall|checkpoint|uas\/login)/i.test(nextUrl)) {
        return {
          ok: false,
          reason: 'login_wall',
          message: 'This job page redirects to a login wall and cannot be read automatically. Please copy and paste the raw job description text below.',
        };
      }
      currentUrl = nextUrl;
      continue;
    }

    if (
      response.status === 401 ||
      response.status === 403 ||
      response.status === 429 ||
      response.status === 999
    ) {
      return {
        ok: false,
        reason: 'blocked',
        message:
          'This site blocked automated reading—paste the job description below to analyze it anyway.',
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        reason: 'unreadable',
        message: `The job page returned an error (HTTP ${response.status}). Please check the link or paste the raw job description text below.`,
      };
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain') && !contentType.includes('application/xhtml')) {
      return {
        ok: false,
        reason: 'unreadable',
        message: 'This URL did not return a readable web page. Please copy and paste the job description text instead.',
      };
    }

    const reader = response.body?.getReader();
    if (!reader) {
      return {
        ok: false,
        reason: 'unreadable',
        message: 'No readable content was returned by this page. Please paste the job description text instead.',
      };
    }

    const maxBytes = 2 * 1024 * 1024;
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          chunks.push(value.subarray(0, value.byteLength - (totalBytes - maxBytes)));
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }

    const html = Buffer.concat(chunks).toString('utf-8');
    return { ok: true, finalUrl: validated.toString(), html, contentType };
  }

  return {
    ok: false,
    reason: 'blocked',
    message: 'Too many redirects while trying to read this URL. Please paste the raw job description text instead.',
  };
}

function extractReadableJobText(html: string): {
  text: string;
  title: string;
  isBlockedOrLoginWall: boolean;
  blockReason?: string;
} {
  const $ = cheerio.load(html);
  const title = $('title').first().text().trim();

  // Check for structured Schema.org JobPosting JSON-LD (used by Greenhouse, Lever, Ashby, etc.)
  const structuredParts: string[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text().trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      const items = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed['@graph'])
          ? parsed['@graph']
          : [parsed];

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const typeVal = item['@type'];
        const isJob =
          typeVal === 'JobPosting' ||
          (Array.isArray(typeVal) && typeVal.includes('JobPosting'));
        if (isJob) {
          const lines: string[] = ['--- Structured Job Posting Data ---'];
          if (item.title) lines.push(`Role: ${String(item.title)}`);
          if (item.hiringOrganization?.name) {
            lines.push(`Company: ${String(item.hiringOrganization.name)}`);
          }
          if (item.jobLocation) {
            const locs = Array.isArray(item.jobLocation) ? item.jobLocation : [item.jobLocation];
            const locText = locs
              .map((l: Record<string, unknown>) => {
                const addr = (l?.address || {}) as Record<string, unknown>;
                return [addr.addressLocality, addr.addressRegion, addr.addressCountry]
                  .filter(Boolean)
                  .join(', ');
              })
              .filter(Boolean)
              .join(' / ');
            if (locText) lines.push(`Location: ${locText}`);
          }
          if (item.jobLocationType) {
            lines.push(`Location Type: ${String(item.jobLocationType)}`);
          }
          if (item.baseSalary) {
            const salary = item.baseSalary;
            const currency = salary.currency || '';
            const val = salary.value;
            if (val && typeof val === 'object') {
              const min = val.minValue ?? '';
              const max = val.maxValue ?? '';
              const unit = val.unitText ? ` / ${val.unitText}` : '';
              if (min || max) {
                lines.push(`Salary: ${currency} ${min}${min && max ? ' - ' : ''}${max}${unit}`.trim());
              }
            }
          }
          if (item.validThrough) {
            lines.push(`Application Deadline: ${String(item.validThrough)}`);
          }
          if (item.description && typeof item.description === 'string') {
            const desc$ = cheerio.load(item.description);
            lines.push(`Description:\n${desc$.text().replace(/\s+/g, ' ').trim()}`);
          }
          structuredParts.push(lines.join('\n'));
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  // Remove noisy non-content elements
  $('script, style, noscript, svg, iframe, header nav, footer').remove();

  const mainCandidate = $('main, article, [role="main"], .job-description, #job-description').first();
  const rawBodyText = (mainCandidate.length > 0 ? mainCandidate.text() : $('body').text())
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const combinedText = [
    title ? `Page Title: ${title}` : '',
    structuredParts.join('\n\n'),
    rawBodyText,
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 28000);

  const lower = combinedText.toLowerCase();
  const lowerTitle = title.toLowerCase();

  // Detect Cloudflare / bot challenge / login walls
  const botChallenge =
    lowerTitle.includes('just a moment') ||
    lowerTitle.includes('attention required') ||
    lowerTitle.includes('access denied') ||
    lower.includes('verify you are human') ||
    lower.includes('enable javascript and cookies to continue') ||
    lower.includes('checking your browser before accessing') ||
    lower.includes('please complete the security check');

  if (botChallenge) {
    return {
      text: combinedText,
      title,
      isBlockedOrLoginWall: true,
      blockReason:
        'This site is protected by a bot check or CAPTCHA and blocked automatic reading. Please copy and paste the raw job description text below.',
    };
  }

  const loginWallSignals =
    (lowerTitle.includes('sign in') ||
      lowerTitle.includes('log in') ||
      lowerTitle.includes('linkedin login') ||
      lower.includes('join linkedin') ||
      lower.includes('sign in to view') ||
      lower.includes('sign in to continue')) &&
    structuredParts.length === 0 &&
    rawBodyText.length < 1800;

  if (loginWallSignals) {
    return {
      text: combinedText,
      title,
      isBlockedOrLoginWall: true,
      blockReason:
        'This job posting appears to be behind a login wall. Please copy and paste the raw job description text below instead.',
    };
  }

  if (combinedText.length < 220) {
    return {
      text: combinedText,
      title,
      isBlockedOrLoginWall: true,
      blockReason:
        'This page did not expose enough readable job description text (it may load dynamically behind JavaScript or require sign-in). Please copy and paste the raw job description text below.',
    };
  }

  return {
    text: combinedText,
    title,
    isBlockedOrLoginWall: false,
  };
}

function normalizeRequiredField(value: unknown): string {
  if (typeof value !== 'string') return 'Not listed';
  const cleaned = value.trim();
  if (!cleaned) return 'Not listed';
  const lower = cleaned.toLowerCase();
  if (
    lower === 'not listed' ||
    lower === 'n/a' ||
    lower === 'none' ||
    lower === 'unknown' ||
    lower === 'not specified' ||
    lower === 'not mentioned' ||
    lower === 'not provided' ||
    lower === 'unspecified' ||
    lower === 'null' ||
    lower === '-'
  ) {
    return 'Not listed';
  }
  return cleaned;
}

function dedupeStrings(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

const AI_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const AI_RATE_LIMIT_MAX_REQUESTS = 25;
const AI_RATE_LIMIT_MAX_TRACKED_IPS = 10_000;

interface IpRateRecord {
  count: number;
  resetAt: number;
}

function getClientIp(req: Request): string {
  const ip = (req.ip || req.socket?.remoteAddress || 'unknown').trim();
  return ip.slice(0, 128) || 'unknown';
}

function createPerIpRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const store = new Map<string, IpRateRecord>();

  // Periodically prune expired IP records so memory usage stays bounded
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (now >= entry.resetAt) {
        store.delete(key);
      }
    }
  }, 10 * 60 * 1000);
  cleanupTimer.unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientIp = getClientIp(req);
    const existing = store.get(clientIp);

    if (!existing || now >= existing.resetAt) {
      if (store.size >= AI_RATE_LIMIT_MAX_TRACKED_IPS && !store.has(clientIp)) {
        // Evict the oldest entry to keep map strictly bounded
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) store.delete(oldestKey);
      }
      const resetAt = now + options.windowMs;
      store.set(clientIp, { count: 1, resetAt });
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - 1)));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(resetAt / 1000)));
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      const waitMinutes = Math.max(1, Math.ceil(retryAfterSec / 60));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(existing.resetAt / 1000)));
      res.status(429).json({
        error: `You've reached the limit of ${options.maxRequests} AI requests per hour. Please wait about ${waitMinutes} ${
          waitMinutes === 1 ? 'minute' : 'minutes'
        } and try again.`,
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    existing.count += 1;
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, options.maxRequests - existing.count))
    );
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(existing.resetAt / 1000)));
    next();
  };
}

async function startServer() {
  const app = express();
  // Trust the immediate reverse proxy (e.g. Cloud Run) so req.ip reflects the real visitor IP
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));

  const aiRateLimiter = createPerIpRateLimiter({
    windowMs: AI_RATE_LIMIT_WINDOW_MS,
    maxRequests: AI_RATE_LIMIT_MAX_REQUESTS,
  });

  // 1. Parse Resume (Text or PDF)
  app.post('/api/resume/parse', aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { resumeText, fileBase64, mimeType } = req.body as {
        resumeText?: string;
        fileBase64?: string;
        mimeType?: string;
      };

      const hasText = typeof resumeText === 'string' && resumeText.trim().length >= 20;
      const hasPdf =
        typeof fileBase64 === 'string' &&
        fileBase64.length > 0 &&
        mimeType === 'application/pdf';

      if (!hasText && !hasPdf) {
        res.status(400).json({
          error: 'Please paste at least a short resume or upload a valid PDF or text file.',
        });
        return;
      }

      if (hasText && resumeText!.length > 100000) {
        res.status(400).json({ error: 'Resume text exceeds maximum allowed length.' });
        return;
      }

      if (hasPdf && fileBase64!.length > 7_000_000) {
        res.status(400).json({ error: 'PDF file is too large (maximum 5 MB).' });
        return;
      }

      const prompt = `Extract structured applicant profile information strictly from the provided resume.
RULES:
- Only extract facts explicitly present in the resume. Never invent skills, degrees, dates, URLs, emails, phone numbers, or accomplishments.
- If a contact/profile field (fullName, email, phone, location, graduationDate, linkedinUrl, githubUrl, portfolioUrl) is not present in the resume, return an empty string "".
- Also return a complete, faithful plain-text transcription in "extractedPlainText" if the input is a PDF (or return the cleaned input text). Preserve EVERY section heading, categorized skills (e.g., Languages, Front End, Back End, AI & Data, Tools), dates, Professional Development, Honors & Certifications, Leadership, and bullet points verbatim so nothing is lost.
- Keep skills concise (e.g., "TypeScript", "React", "Python", "SQL", "AWS").`;

      const contents = hasPdf
        ? {
            parts: [
              {
                inlineData: {
                  mimeType: 'application/pdf',
                  data: fileBase64!,
                },
              },
              { text: prompt },
            ],
          }
        : `${prompt}\n\nRESUME TEXT:\n${resumeText!.trim()}`;

      const response = await generateContentWithFallback({
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              fullName: { type: Type.STRING },
              email: { type: Type.STRING },
              phone: { type: Type.STRING },
              location: { type: Type.STRING },
              graduationDate: { type: Type.STRING },
              linkedinUrl: { type: Type.STRING },
              githubUrl: { type: Type.STRING },
              portfolioUrl: { type: Type.STRING },
              extractedPlainText: { type: Type.STRING },
              skills: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              education: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    school: { type: Type.STRING },
                    degree: { type: Type.STRING },
                    field: { type: Type.STRING },
                    graduationDate: { type: Type.STRING },
                    details: { type: Type.STRING },
                  },
                  required: ['school', 'degree', 'field', 'graduationDate', 'details'],
                },
              },
              projects: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    technologies: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    description: { type: Type.STRING },
                  },
                  required: ['name', 'technologies', 'description'],
                },
              },
              experience: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    company: { type: Type.STRING },
                    role: { type: Type.STRING },
                    duration: { type: Type.STRING },
                    highlights: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['company', 'role', 'duration', 'highlights'],
                },
              },
            },
            required: [
              'fullName',
              'email',
              'phone',
              'location',
              'graduationDate',
              'linkedinUrl',
              'githubUrl',
              'portfolioUrl',
              'extractedPlainText',
              'skills',
              'education',
              'projects',
              'experience',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({
        fullName: typeof parsed.fullName === 'string' ? parsed.fullName.trim() : '',
        email: typeof parsed.email === 'string' ? parsed.email.trim() : '',
        phone: typeof parsed.phone === 'string' ? parsed.phone.trim() : '',
        location: typeof parsed.location === 'string' ? parsed.location.trim() : '',
        graduationDate:
          typeof parsed.graduationDate === 'string' ? parsed.graduationDate.trim() : '',
        linkedinUrl: typeof parsed.linkedinUrl === 'string' ? parsed.linkedinUrl.trim() : '',
        githubUrl: typeof parsed.githubUrl === 'string' ? parsed.githubUrl.trim() : '',
        portfolioUrl:
          typeof parsed.portfolioUrl === 'string' ? parsed.portfolioUrl.trim() : '',
        extractedPlainText:
          typeof parsed.extractedPlainText === 'string' && parsed.extractedPlainText.trim()
            ? parsed.extractedPlainText.trim()
            : hasText
              ? resumeText!.trim()
              : '',
        skills: dedupeStrings(parsed.skills),
        education: Array.isArray(parsed.education) ? parsed.education : [],
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        experience: Array.isArray(parsed.experience) ? parsed.experience : [],
      });
    } catch (err) {
      console.error('Resume parse error:', err);
      const { status, message } = formatGeminiErrorResponse(
        err,
        'Failed to parse resume with AI. Please try again.'
      );
      res.status(status).json({ error: message });
    }
  });

  // 2. Fetch Job Posting URL (SSRF-hardened with login-wall / block detection)
  app.post('/api/jobs/fetch-url', async (req: Request, res: Response) => {
    try {
      const { url } = req.body as { url?: string };
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({ ok: false, reason: 'unreadable', message: 'Please enter a job posting URL.' });
        return;
      }

      const fetchResult = await fetchHtmlSafely(url.trim());
      if (!fetchResult.ok) {
        res.json(fetchResult);
        return;
      }

      const extracted = extractReadableJobText(fetchResult.html);
      if (extracted.isBlockedOrLoginWall) {
        res.json({
          ok: false,
          reason: 'login_wall',
          finalUrl: fetchResult.finalUrl,
          message:
            extracted.blockReason ||
            'This job posting could not be read automatically. Please copy and paste the raw job description text below.',
        });
        return;
      }

      res.json({
        ok: true,
        finalUrl: fetchResult.finalUrl,
        title: extracted.title,
        extractedText: extracted.text,
      });
    } catch (err) {
      console.error('URL fetch error:', err);
      res.json({
        ok: false,
        reason: 'unreadable',
        message:
          'Unable to fetch this URL automatically. Please copy and paste the raw job description text below instead.',
      });
    }
  });

  // 3. Extract Job Details, Match Against Resume Profile, and Detect Red Flags
  app.post('/api/jobs/analyze', aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { rawText, jobUrl, applicantProfile } = req.body as {
        rawText?: string;
        jobUrl?: string;
        applicantProfile?: Record<string, unknown>;
      };

      if (typeof rawText !== 'string' || rawText.trim().length < 30) {
        res.status(400).json({
          error: 'Please provide the job description text (at least a few sentences) so details can be extracted accurately.',
        });
        return;
      }

      if (rawText.length > 100000) {
        res.status(400).json({ error: 'Job description text is too long.' });
        return;
      }

      const profileSummary = applicantProfile || {};
      const profileHasData = Boolean(
        (Array.isArray(profileSummary.skills) && profileSummary.skills.length > 0) ||
          (Array.isArray(profileSummary.experience) && profileSummary.experience.length > 0) ||
          (Array.isArray(profileSummary.projects) && profileSummary.projects.length > 0) ||
          (Array.isArray(profileSummary.education) && profileSummary.education.length > 0) ||
          (typeof profileSummary.resumeRawText === 'string' &&
            profileSummary.resumeRawText.trim().length > 0)
      );

      const systemInstruction = `You are a strict, high-precision job posting analyzer and resume matcher.

STRICT ACCURACY RULES (NON-NEGOTIABLE):
1. Extract Company, Role, Location, Salary Range, Application Deadline, Required Skills, Preferred Skills, and Job URL strictly from the provided job posting text.
2. If ANY field (especially salaryRange, applicationDeadline, location, company, or role) is NOT explicitly stated in the provided job posting text, you MUST return the exact string "Not listed". NEVER estimate, guess, infer from company headquarters, or fabricate missing values.
3. For salaryRange, only include actual compensation numbers/ranges explicitly stated in the posting (e.g., "$35 - $42/hr", "$110,000 - $135,000/yr"). If no compensation figure is explicitly stated, return "Not listed".
4. For applicationDeadline, only include an explicit date or deadline mentioned in the posting. If none is stated, return "Not listed".

RESUME MATCHING RULES:
5. requiredSkills: Extract concise, atomic must-have / required technical and role skills explicitly required by the posting (e.g., "TypeScript", "React", "SQL", "Python").
6. preferredSkills: Extract concise, atomic nice-to-have / preferred / bonus skills explicitly mentioned as optional/preferred (return [] if none are distinguished). Do not repeat items already in requiredSkills.
7. matchedSkills: Compare requiredSkills and preferredSkills strictly against the skills, education, projects, and experience in the Applicant Profile JSON. Return ONLY exact skill strings copied verbatim from your requiredSkills or preferredSkills arrays that are genuinely evidenced in the Applicant Profile (including standard equivalents like "Postgres" matching "PostgreSQL" or "React.js" matching "React"). If the Applicant Profile is empty, return [].
8. tailoredBullets: Provide 2 to 3 actionable, tailored resume bullet suggestions that reframe the applicant's ACTUAL existing projects or experience from their profile to align with this role. NEVER invent fake employers, fake metrics, or technologies the applicant does not have. If the profile is empty, return [].

RED-FLAG & QUALITY ANALYSIS RULES:
9. staffingAgency: Set true ONLY if there is clear evidence the posting is from a third-party staffing, recruiting, or placement agency (e.g., "our client is looking for", "confidential client", known staffing agencies like Robert Half, Insight Global, TekSystems, Randstad, CyberCoders, Apex Systems, Actalent, etc.). Explain specifically why in staffingReason (or "" if false).
10. scamSignals: Set true if the posting shows potential fake/scam indicators such as:
    - Requests for upfront payment, equipment purchase fees, wire transfers, or personal financial info (SSN, bank account) during application
    - Non-company personal email domains for applications (e.g., @gmail.com, @yahoo.com, @outlook.com, @hotmail.com, @protonmail.com) or WhatsApp/Telegram-only hiring
    - Unrealistically high pay for minimal/no experience (e.g., "$65/hr data entry no experience needed")
    - Extremely vague role details with missing company identity and urgent pressure language
    List concise, plain-English explanations in scamReasons (or [] if false).`;

      const contents = `JOB POSTING URL (if provided): ${jobUrl?.trim() || 'Not listed'}

APPLICANT PROFILE (JSON):
${JSON.stringify(
  {
    skills: profileSummary.skills || [],
    education: profileSummary.education || [],
    projects: profileSummary.projects || [],
    experience: profileSummary.experience || [],
    location: profileSummary.location || '',
    graduationDate: profileSummary.graduationDate || '',
  },
  null,
  2
)}

JOB POSTING TEXT:
${rawText.trim().slice(0, 32000)}`;

      const response = await generateContentWithFallback({
        contents,
        config: {
          temperature: 0.1,
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              company: { type: Type.STRING },
              role: { type: Type.STRING },
              location: { type: Type.STRING },
              salaryRange: { type: Type.STRING },
              applicationDeadline: { type: Type.STRING },
              requiredSkills: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              preferredSkills: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              matchedSkills: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              tailoredBullets: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              staffingAgency: { type: Type.BOOLEAN },
              staffingReason: { type: Type.STRING },
              scamSignals: { type: Type.BOOLEAN },
              scamReasons: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              'company',
              'role',
              'location',
              'salaryRange',
              'applicationDeadline',
              'requiredSkills',
              'preferredSkills',
              'matchedSkills',
              'tailoredBullets',
              'staffingAgency',
              'staffingReason',
              'scamSignals',
              'scamReasons',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());

      const salaryRange = normalizeRequiredField(parsed.salaryRange);
      const location = normalizeRequiredField(parsed.location);
      const applicationDeadline = normalizeRequiredField(parsed.applicationDeadline);
      const company = normalizeRequiredField(parsed.company);
      const role = normalizeRequiredField(parsed.role);

      const weightedMatch = computeWeightedSkillMatch({
        requiredSkills: Array.isArray(parsed.requiredSkills) ? parsed.requiredSkills : [],
        preferredSkills: Array.isArray(parsed.preferredSkills) ? parsed.preferredSkills : [],
        modelMatchedSkills: Array.isArray(parsed.matchedSkills) ? parsed.matchedSkills : [],
        profileSkills: Array.isArray(profileSummary.skills)
          ? (profileSummary.skills as string[])
          : [],
        profileHasData,
      });

      const scamReasons = dedupeStrings(parsed.scamReasons);
      const staffingAgency = Boolean(parsed.staffingAgency);
      const staffingReason =
        staffingAgency && typeof parsed.staffingReason === 'string'
          ? parsed.staffingReason.trim()
          : '';

      res.json({
        company,
        role,
        location,
        salaryRange,
        applicationDeadline,
        requiredSkills: weightedMatch.allRequiredSkills,
        jobUrl: typeof jobUrl === 'string' && jobUrl.trim() ? jobUrl.trim() : 'Not listed',
        matchScore: weightedMatch.matchScore,
        matchedSkills: weightedMatch.matchedSkills,
        missingSkills: weightedMatch.missingSkills,
        tailoredBullets: profileHasData ? dedupeStrings(parsed.tailoredBullets).slice(0, 3) : [],
        profileWasEmpty: !profileHasData,
        redFlags: {
          noSalary: salaryRange === 'Not listed',
          staffingAgency,
          staffingReason,
          scamSignals: Boolean(parsed.scamSignals) && scamReasons.length > 0,
          scamReasons,
        },
      });
    } catch (err) {
      console.error('Job analysis error:', err);
      const { status, message } = formatGeminiErrorResponse(
        err,
        'Failed to analyze job posting. Please try again.'
      );
      res.status(status).json({ error: message });
    }
  });

  // 4. Tailor Resume for a Specific Job Posting
  app.post('/api/resume/tailor', aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { applicantProfile, job, includedMissingSkills } = req.body as {
        applicantProfile?: {
          fullName?: string;
          email?: string;
          phone?: string;
          resumeRawText?: string;
          skills?: string[];
          education?: Array<{
            school?: string;
            degree?: string;
            field?: string;
            graduationDate?: string;
            details?: string;
          }>;
          projects?: Array<{
            name?: string;
            technologies?: string[];
            description?: string;
          }>;
          experience?: Array<{
            company?: string;
            role?: string;
            duration?: string;
            highlights?: string[];
          }>;
          location?: string;
          graduationDate?: string;
          linkedinUrl?: string;
          githubUrl?: string;
          portfolioUrl?: string;
        };
        job?: {
          company?: string;
          role?: string;
          location?: string;
          requiredSkills?: string[];
          matchedSkills?: string[];
          missingSkills?: string[];
          rawDescription?: string;
        };
        includedMissingSkills?: string[];
      };

      const userSelectedSkills = dedupeStrings(includedMissingSkills).slice(0, 30);

      const profile = applicantProfile || {};
      const profileHasData = Boolean(
        (Array.isArray(profile.skills) && profile.skills.length > 0) ||
          (Array.isArray(profile.experience) && profile.experience.length > 0) ||
          (Array.isArray(profile.projects) && profile.projects.length > 0) ||
          (Array.isArray(profile.education) && profile.education.length > 0) ||
          (typeof profile.resumeRawText === 'string' && profile.resumeRawText.trim().length > 20)
      );

      if (!profileHasData) {
        res.status(400).json({
          error:
            'Your Applicant Profile is empty. Add your resume in the Profile tab before tailoring a resume.',
        });
        return;
      }

      const jobDesc = typeof job?.rawDescription === 'string' ? job.rawDescription.trim() : '';
      const jobRole = typeof job?.role === 'string' ? job.role.trim() : 'Target Role';
      const jobCompany = typeof job?.company === 'string' ? job.company.trim() : 'Target Company';

      if (!jobDesc && (!Array.isArray(job?.requiredSkills) || job.requiredSkills.length === 0)) {
        res.status(400).json({
          error: 'No job description is available for this entry to tailor against.',
        });
        return;
      }

      const profileSkills = dedupeStrings(profile.skills);
      const rawResumeStr = typeof profile.resumeRawText === 'string' ? profile.resumeRawText : '';
      const rawResumeLower = rawResumeStr.toLowerCase();
      const jobDescLower = jobDesc.toLowerCase();
      const jobRequiredList = dedupeStrings([
        ...(Array.isArray(job?.requiredSkills) ? job.requiredSkills : []),
        ...(Array.isArray(job?.missingSkills) ? job.missingSkills : []),
      ]);
      const jobRequiredKeySet = new Set(jobRequiredList.map(normalizeSkillKey));

      const escapeRegex = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const appearsInText = (skill: string, haystackLower: string): boolean => {
        const cleaned = skill.trim().toLowerCase();
        if (!cleaned || !haystackLower) return false;
        if (/^[a-z0-9]+$/i.test(cleaned)) {
          return new RegExp(`\\b${escapeRegex(cleaned)}\\b`, 'i').test(haystackLower);
        }
        return haystackLower.includes(cleaned);
      };

      // Skills present in profile.skills (single source of truth) that this job asks for,
      // even if they weren't written in the original raw resume text yet
      const profileSkillsRelevantToJob = profileSkills.filter(
        (s) =>
          jobRequiredKeySet.has(normalizeSkillKey(s)) ||
          appearsInText(s, jobDescLower)
      );
      const profileSkillsMissingFromRawResume = profileSkillsRelevantToJob.filter(
        (s) => !appearsInText(s, rawResumeLower)
      );

      // Combined skills that MUST be integrated into the tailored resume
      const mustIntegrateSkills = dedupeStrings([
        ...userSelectedSkills,
        ...profileSkillsMissingFromRawResume,
      ]);

      const allOwnedSkills = dedupeStrings([...profileSkills, ...userSelectedSkills]);
      const allOwnedSkillKeys = new Set(allOwnedSkills.map(normalizeSkillKey));
      const allOwnedSkillLower = new Set(allOwnedSkills.map((s) => s.toLowerCase()));

      const ownedSkillRule =
        mustIntegrateSkills.length > 0
          ? `- SINGLE SOURCE OF TRUTH (profile.skills + selected skills): The applicant's verified Applicant Profile skills include [${allOwnedSkills.join(', ')}]. In particular, these job-relevant verified skills MUST be included even if they do not appear in the original raw resume text: [${mustIntegrateSkills.join(', ')}]. Place every concrete tool/language/framework inside its single best-fitting technical category of "skillCategories" (e.g., Languages, Front End, Back End, AI & Data, Testing & Tools), and place broad conceptual skills (e.g., Data Structures, Algorithms, Computer Science Fundamentals) under a separate "Core Concepts" category (or weave them into "summary"). Optionally reference the highest-priority ones naturally in "summary". STRICT GROUNDING: NEVER inject a specific tool, database, framework, or API (like Postgres, Anthropic, or ChatGPT) into an existing project's technologies or any project/job bullet if that project or job did NOT originally use it—list it ONLY in Technical Skills (and optionally Summary). NEVER invent fake employers, fake job titles, fake employment dates, fake degrees, or fake metrics.`
          : `- SINGLE SOURCE OF TRUTH (profile.skills): Treat the applicant's full "profile.skills" array as verified skills alongside the raw resume text. NEVER invent or add skills that are NOT present in either "profile.skills" or the raw resume text. If a required skill is genuinely missing from both, leave it out of the resume and list it honestly in "unfilledGaps".`;

      const systemInstruction = `You are a senior technical resume editor tailoring a candidate's real resume for a specific job posting so it stays cleanly formatted on 1 single page while preserving the candidate's full resume depth, categorized skills, and high-impact sections.

ABSOLUTE TRUTHFULNESS, STRICT GROUNDING & EXACT SPELLING RULES (NON-NEGOTIABLE):
- NEVER invent, fabricate, or assume ANY employer, job title, employment date, degree, university, GPA, certification, award, fellowship, or fake numerical metric that is NOT present in the Applicant Profile or raw resume text.
- NEVER FABRICATE PROJECT OR JOB TECH STACKS (CRITICAL): When integrating selected missing skills or skills from profile.skills, NEVER inject a specific tool, database, library, framework, or API (such as Postgres, Anthropic, ChatGPT, Docker, etc.) into an existing project's technologies list or into an existing project/experience bullet if that project or job did NOT originally use it in the raw resume text or Applicant Profile. If a verified skill does not naturally and truthfully fit an existing project or role, list it ONLY in the Technical Skills section (and optionally the Summary)—never force it into a project or job description.
- NO TACKED-ON KEYWORD FILLER (CRITICAL): NEVER append generic keyword-stuffing tails or empty participial/prepositional phrases to the ends of existing bullets just to include a keyword (for example, NEVER append ", utilizing efficient algorithms", ", leveraging GenAI tools", ", applying core computer science fundamentals", or similar filler). Keep every bullet concise, specific, and grounded strictly in actual engineering work and outcomes.
- Write concise, punchy, authentic engineering and impact bullets (1-2 lines each) starting with strong action verbs (e.g., "Built", "Engineered", "Implemented", "Optimized", "Designed", "Automated").
- STRICT ANTI-HEDGING RULE: NEVER use awkward hedging, comparative, or meta-commentary phrases such as "analogous to X", "matching X standards", "comparable to X", "similar to X", "aligned with X requirements", "transferable to X", "equivalent to X", or "meeting X specifications". State concrete engineering work and technologies directly and naturally.
- EXACT SPELLING & IDENTIFIER PRESERVATION RULE: Preserve exact spelling, casing, spacing, and symbols of all project names, brand names, code identifiers, libraries, and approximate metrics verbatim from the raw resume. For example: keep "CourseTrek" as "CourseTrek" (never "Course Trek"), keep "useEffect" as "useEffect" (never "use Effect"), and keep "~3x" as "~3x" (never "-3x").
${ownedSkillRule}

FULL STRUCTURE PRESERVATION & 1-PAGE DEPTH INSTRUCTIONS:
1. SINGLE-LINE EDUCATION (CRITICAL):
   - Preserve each real school, optional location, degree, field, and graduationDate.
   - Put GPA/CGPA strictly in the "gpa" field formatted cleanly to match the resume (e.g., "CGPA: 3.84" or "GPA: 3.84", or "" if none is listed). It will be rendered right-aligned on the exact same line as "CGPA: 3.84 | May 2027".
   - NEVER repeat GPA/CGPA inside "details". Leave "details" as "" unless there is genuine separate coursework that does not duplicate Honors & Certifications.
2. COMPACT HONORS & CERTIFICATIONS (NO DUPLICATES, NO FILLER):
   - Preserve "Honors & Certifications" (and any similar honors/awards/certificates section) inside "additionalSections" with style: "compact".
   - Keep it to AT MOST 2 concise single-line entries total:
     * Entry 1 (if honors exist): title: "Honors", subtitle: "<comma-separated list of honors/awards verbatim>", date: "", bullets: []
     * Entry 2 (if certificates exist): title: "Certificates", subtitle: "<comma-separated list of certificates verbatim>", date: "", bullets: []
   - NEVER format Honors & Certifications as experience-style blocks with subtitles and bullet descriptions!
   - NEVER repeat the same honors or certificates on a second line, and NEVER write filler sentences like "Earned industry certifications in..." or "Recognized for academic excellence...".
3. PRESERVE ALL OTHER HIGH-IMPACT SECTIONS (DO NOT DROP SECTIONS):
   - Preserve "Professional Development", "Leadership & Activities", "Publications", etc. in "additionalSections" with style: "entries", clean lowercase snake_case "id" (e.g., "professional_development"), exact original heading as "title", and faithful "entries" (title, subtitle, date, bullets).
   - If the original resume has no extra sections beyond the 5 core sections, return [] for "additionalSections".
4. sectionOrder:
   - Inspect RAW RESUME TEXT and return the exact vertical order of ALL sections using canonical keys ("summary", "education", "skills", "experience", "projects") AND every additional section's exact "id" from "additionalSections".
5. summary:
   - Write a razor-sharp 1-2 sentence tailored summary (max 35 words) highlighting the candidate's core strengths (and optionally relevant verified skills or broad CS concepts) for this specific role so the complete resume stays cleanly on 1 page.
6. SMART CATEGORIZED TECHNICAL SKILLS (DO NOT FLATTEN):
   - skillsSectionTitle: Preserve the original heading (default to "Technical Skills" if categorized, or "Skills").
   - skillCategories: NEVER flatten categorized skills into one unstructured comma list! Preserve the original technical categories from the raw resume (e.g., "Languages", "Front End", "Back End", "AI & Data", "Testing & Tools"). Reorder skills inside each category so job-relevant skills lead.
   - CONCRETE VS. CONCEPTUAL SEPARATION (CRITICAL): Place concrete tools, programming languages, databases, APIs, and frameworks strictly in their proper technical categories (Languages, Front End, Back End, AI & Data, Testing & Tools). Place broad conceptual skills (e.g., "Data Structures", "Algorithms", "Computer Science Fundamentals", "Object-Oriented Design", "System Design") under a separate "Core Concepts" category line—or weave them into the Summary—rather than mixing them into tool categories like "AI & Data" or "Front End".
   - skills: Also return the flat deduplicated list of all skills across all categories in priority order.
7. experience:
   - Preserve ALL of the applicant's real employers, job titles, optional locations, exact durations, and technical depth. Refine bullets to be crisp, concrete, and 1-page friendly without injecting tools/databases/APIs that the role never used and without appending tacked-on keyword filler phrases.
8. projects:
   - Preserve ALL of the applicant's real projects, exact project names (never splitting camelCase/PascalCase names), optional dates, original verified tech stacks, and impact depth. NEVER add an unverified tool, database, or API to a project's "technologies" or bullets if that project did not originally use it, and NEVER tack generic keyword phrases onto bullet endings.
9. changesMade:
   - keywordsAdded: Exact keywords/skills from the job description naturally incorporated into the tailored resume.
   - adjustments: 3-5 concise plain-English bullet points summarizing what was customized, how original sections were preserved, and where skills were placed (noting when a skill was placed in Technical Skills / Core Concepts / Summary to avoid altering a project's true tech stack).
   - unfilledGaps: Important requirements or skills from the job description still NOT present in profile.skills or user-selected skills (NEVER list any skill that already exists in profile.skills or user-selected skills).`;

      const contents = `TARGET JOB:
Company: ${jobCompany}
Role: ${jobRole}
Location: ${job?.location || 'Not listed'}
Required Job Skills: ${jobRequiredList.join(', ') || 'None'}
Known Matched Skills: ${(job?.matchedSkills || []).join(', ') || 'None'}
Known Missing Skills: ${(job?.missingSkills || []).join(', ') || 'None'}
FULL APPLICANT PROFILE SKILLS (SINGLE SOURCE OF TRUTH): ${allOwnedSkills.join(', ') || 'None'}
PROFILE SKILLS RELEVANT TO THIS JOB NOT IN RAW RESUME TEXT (AUTO-INTEGRATE): ${profileSkillsMissingFromRawResume.join(', ') || 'None'}
USER-SELECTED SKILLS TO INTEGRATE: ${userSelectedSkills.length > 0 ? userSelectedSkills.join(', ') : 'None'}

JOB DESCRIPTION:
${jobDesc.slice(0, 24000)}

APPLICANT PROFILE (STRUCTURED):
${JSON.stringify(
  {
    fullName: profile.fullName || '',
    email: profile.email || '',
    phone: profile.phone || '',
    location: profile.location || '',
    graduationDate: profile.graduationDate || '',
    linkedinUrl: profile.linkedinUrl || '',
    githubUrl: profile.githubUrl || '',
    portfolioUrl: profile.portfolioUrl || '',
    skills: allOwnedSkills,
    education: profile.education || [],
    experience: profile.experience || [],
    projects: profile.projects || [],
  },
  null,
  2
)}

RAW RESUME TEXT (PRESERVE ORIGINAL STRUCTURE, EXACT IDENTIFIER SPELLING, CATEGORIZED SKILLS, AND ALL SECTIONS INCLUDING PROFESSIONAL DEVELOPMENT & COMPACT HONORS/CERTIFICATIONS):
${rawResumeStr.trim().slice(0, 22000)}`;

      const response = await generateContentWithFallback({
        contents,
        config: {
          temperature: 0.2,
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sectionOrder: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              summary: { type: Type.STRING },
              skillsSectionTitle: { type: Type.STRING },
              skillCategories: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    category: { type: Type.STRING },
                    items: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['category', 'items'],
                },
              },
              skills: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              experience: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    company: { type: Type.STRING },
                    role: { type: Type.STRING },
                    location: { type: Type.STRING },
                    duration: { type: Type.STRING },
                    bullets: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['company', 'role', 'location', 'duration', 'bullets'],
                },
              },
              projects: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    date: { type: Type.STRING },
                    technologies: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    bullets: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['name', 'date', 'technologies', 'bullets'],
                },
              },
              education: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    school: { type: Type.STRING },
                    location: { type: Type.STRING },
                    degree: { type: Type.STRING },
                    field: { type: Type.STRING },
                    gpa: { type: Type.STRING },
                    graduationDate: { type: Type.STRING },
                    details: { type: Type.STRING },
                  },
                  required: [
                    'school',
                    'location',
                    'degree',
                    'field',
                    'gpa',
                    'graduationDate',
                    'details',
                  ],
                },
              },
              additionalSections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    title: { type: Type.STRING },
                    style: { type: Type.STRING },
                    entries: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          title: { type: Type.STRING },
                          subtitle: { type: Type.STRING },
                          date: { type: Type.STRING },
                          bullets: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING },
                          },
                        },
                        required: ['title', 'subtitle', 'date', 'bullets'],
                      },
                    },
                  },
                  required: ['id', 'title', 'style', 'entries'],
                },
              },
              changesMade: {
                type: Type.OBJECT,
                properties: {
                  keywordsAdded: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  adjustments: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  unfilledGaps: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ['keywordsAdded', 'adjustments', 'unfilledGaps'],
              },
            },
            required: [
              'sectionOrder',
              'summary',
              'skillsSectionTitle',
              'skillCategories',
              'skills',
              'experience',
              'projects',
              'education',
              'additionalSections',
              'changesMade',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());

      const fullName =
        typeof profile.fullName === 'string' && profile.fullName.trim()
          ? profile.fullName.trim()
          : 'Applicant';

      // Always include email & phone from Applicant Profile (falling back to raw resume text if present)
      const detectedEmail =
        (typeof profile.email === 'string' && profile.email.trim()) ||
        rawResumeStr.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)?.[0] ||
        '';
      const detectedPhone =
        (typeof profile.phone === 'string' && profile.phone.trim()) ||
        rawResumeStr.match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/)?.[0] ||
        '';

      const contactItems = dedupeStrings([
        detectedEmail,
        detectedPhone,
        profile.location,
        profile.linkedinUrl,
        profile.githubUrl,
        profile.portfolioUrl,
      ]);
      const contactLine = contactItems.join(' | ');

      const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
      const skillsSectionTitle =
        typeof parsed.skillsSectionTitle === 'string' && parsed.skillsSectionTitle.trim()
          ? parsed.skillsSectionTitle.trim()
          : 'Technical Skills';

      // Normalize categorized skills with smart concrete-tool vs. Core Concepts separation
      const isConceptualSkill = (skill: string): boolean =>
        /^(data structures?(?:\s*(?:&|and)\s*algorithms?)?|algorithms?(?:\s*(?:&|and)\s*data structures?)?|computer science(?: fundamentals| concepts)?|cs fundamentals|software engineering(?: fundamentals| principles| concepts)?|object[- ]oriented (?:programming|design)|oop|system design|distributed systems|operating systems|computer architecture|computer networks|networking fundamentals|problem solving|agile(?: methodology| methodologies)?|scrum|sdlc|software development lifecycle|complexity analysis|discrete math(?:ematics)?|debugging & troubleshooting|design patterns)$/i.test(
          skill.trim()
        );

      const isConceptualCategory = (catName: string): boolean =>
        /concept|fundamental|theory|coursework|principles/i.test(catName);

      const parsedCategories: Array<{ category: string; items: string[] }> = Array.isArray(
        parsed.skillCategories
      )
        ? parsed.skillCategories
            .map((cat: Record<string, unknown>) => ({
              category: typeof cat?.category === 'string' ? cat.category.trim() : '',
              items: dedupeStrings(cat?.items),
            }))
            .filter(
              (cat: { category: string; items: string[] }) => cat.category && cat.items.length > 0
            )
        : [];

      // Move any broad conceptual skills accidentally mixed into concrete tool categories into "Core Concepts"
      const extractedConcepts: string[] = [];
      for (const cat of parsedCategories) {
        if (isConceptualCategory(cat.category)) continue;
        const kept: string[] = [];
        for (const item of cat.items) {
          if (isConceptualSkill(item)) {
            extractedConcepts.push(item);
          } else {
            kept.push(item);
          }
        }
        cat.items = kept;
      }

      // Drop any category that became empty after extracting concepts
      for (let i = parsedCategories.length - 1; i >= 0; i--) {
        if (parsedCategories[i].items.length === 0) {
          parsedCategories.splice(i, 1);
        }
      }

      const addToCoreConcepts = (concepts: string[]) => {
        if (concepts.length === 0) return;
        const existingConceptCat = parsedCategories.find((c) => isConceptualCategory(c.category));
        if (existingConceptCat) {
          existingConceptCat.items = dedupeStrings([...existingConceptCat.items, ...concepts]);
        } else {
          parsedCategories.push({
            category: 'Core Concepts',
            items: dedupeStrings(concepts),
          });
        }
      };

      addToCoreConcepts(extractedConcepts);

      const categoryItemKeys = new Set<string>();
      for (const cat of parsedCategories) {
        for (const item of cat.items) {
          categoryItemKeys.add(normalizeSkillKey(item));
        }
      }

      const classifyTargetCategory = (skill: string): RegExp => {
        const s = skill.trim();
        if (
          /^(python|java|c\+\+|c#|c|javascript|typescript|go|golang|rust|ruby|php|swift|kotlin|scala|sql|r|bash|shell|matlab|dart|verilog|vhdl|html|css)$/i.test(
            s
          )
        ) {
          return /language/i;
        }
        if (
          /react|next\.?js|vue|angular|svelte|tailwind|html|css|sass|scss|redux|vite|webpack|frontend|front[- ]end|ui|figma|bootstrap/i.test(
            s
          )
        ) {
          return /front\s*end|web|ui/i;
        }
        if (
          /node\.?js|express|django|flask|fastapi|spring|rails|graphql|rest|api|postgres|postgresql|mysql|mongodb|redis|sqlite|firebase|supabase|prisma|drizzle|backend|back[- ]end|microservices|kafka/i.test(
            s
          )
        ) {
          return /back\s*end|server|database|cloud/i;
        }
        if (
          /ai|ml|machine learning|deep learning|llm|genai|generative ai|openai|chatgpt|anthropic|claude|gemini|langchain|rag|pytorch|tensorflow|scikit|pandas|numpy|huggingface|nlp|computer vision|data|spark|airflow|dbt|tableau/i.test(
            s
          )
        ) {
          return /ai|data|ml/i;
        }
        return /test|tool|devops|cloud|infra|other|additional/i;
      };

      const missingFromCategories = mustIntegrateSkills.filter(
        (s) => !categoryItemKeys.has(normalizeSkillKey(s))
      );
      if (missingFromCategories.length > 0) {
        const missingConcepts = missingFromCategories.filter(isConceptualSkill);
        const missingTechnical = missingFromCategories.filter((s) => !isConceptualSkill(s));

        addToCoreConcepts(missingConcepts);

        for (const techSkill of missingTechnical) {
          const matcher = classifyTargetCategory(techSkill);
          const targetCat =
            parsedCategories.find((c) => !isConceptualCategory(c.category) && matcher.test(c.category)) ||
            parsedCategories.find((c) => /test|tool|other|additional/i.test(c.category)) ||
            parsedCategories.find((c) => !isConceptualCategory(c.category));

          if (targetCat) {
            targetCat.items = dedupeStrings([...targetCat.items, techSkill]);
          } else {
            parsedCategories.unshift({
              category: 'Testing & Tools',
              items: [techSkill],
            });
          }
        }
      }

      const flattenedCategorySkills = parsedCategories.flatMap((c) => c.items);
      const rawSkills = dedupeStrings([
        ...flattenedCategorySkills,
        ...(Array.isArray(parsed.skills) ? parsed.skills : []),
      ]);
      const existingReturnedKeys = new Set(rawSkills.map(normalizeSkillKey));
      const missingMustSkills = mustIntegrateSkills.filter(
        (s) => !existingReturnedKeys.has(normalizeSkillKey(s))
      );
      const skills = dedupeStrings([...missingMustSkills, ...rawSkills]);

      const experience = Array.isArray(parsed.experience)
        ? parsed.experience
            .map((item: Record<string, unknown>) => ({
              company: typeof item?.company === 'string' ? item.company.trim() : '',
              role: typeof item?.role === 'string' ? item.role.trim() : '',
              location: typeof item?.location === 'string' ? item.location.trim() : '',
              duration: typeof item?.duration === 'string' ? item.duration.trim() : '',
              bullets: dedupeStrings(item?.bullets),
            }))
            .filter(
              (item: { company: string; role: string; bullets: string[] }) =>
                item.company || item.role || item.bullets.length > 0
            )
        : [];

      const projects = Array.isArray(parsed.projects)
        ? parsed.projects
            .map((item: Record<string, unknown>) => ({
              name: typeof item?.name === 'string' ? item.name.trim() : '',
              date: typeof item?.date === 'string' ? item.date.trim() : '',
              technologies: dedupeStrings(item?.technologies),
              bullets: dedupeStrings(item?.bullets),
            }))
            .filter(
              (item: { name: string; bullets: string[] }) =>
                item.name || item.bullets.length > 0
            )
        : [];

      // Normalize education: guarantee GPA/CGPA lives in `gpa` (single-line right-aligned with graduationDate), never repeated on a separate details line
      const extractGpa = (
        rawGpa: string,
        rawDetails: string
      ): { gpa: string; cleanedDetails: string } => {
        const gpaRegex = /\b(C?GPA)\s*[:\-]?\s*(\d(?:\.\d{1,2})?(?:\s*\/\s*\d(?:\.\d{1,2})?)?)/i;
        let gpa = rawGpa.trim();
        let cleanedDetails = rawDetails.trim();

        if (gpa) {
          const m = gpa.match(gpaRegex);
          if (m) {
            gpa = `${m[1].toUpperCase()}: ${m[2].replace(/\s+/g, '')}`;
          } else if (/^\d(?:\.\d{1,2})?(?:\/\d(?:\.\d{1,2})?)?$/.test(gpa)) {
            gpa = `GPA: ${gpa}`;
          }
        }

        const detailMatch = cleanedDetails.match(gpaRegex);
        if (detailMatch) {
          if (!gpa) {
            gpa = `${detailMatch[1].toUpperCase()}: ${detailMatch[2].replace(/\s+/g, '')}`;
          }
          cleanedDetails = cleanedDetails
            .replace(gpaRegex, '')
            .replace(/^\s*[|,;•·\-–—]+\s*|\s*[|,;•·\-–—]+\s*$/g, '')
            .replace(/\s*[|•·]\s*[|•·]\s*/g, ' | ')
            .replace(/\s{2,}/g, ' ')
            .trim();
        }

        return { gpa, cleanedDetails };
      };

      const education = Array.isArray(parsed.education)
        ? parsed.education
            .map((item: Record<string, unknown>) => {
              const rawGpa = typeof item?.gpa === 'string' ? item.gpa : '';
              const rawDetails = typeof item?.details === 'string' ? item.details : '';
              const { gpa, cleanedDetails } = extractGpa(rawGpa, rawDetails);
              return {
                school: typeof item?.school === 'string' ? item.school.trim() : '',
                location: typeof item?.location === 'string' ? item.location.trim() : '',
                degree: typeof item?.degree === 'string' ? item.degree.trim() : '',
                field: typeof item?.field === 'string' ? item.field.trim() : '',
                gpa,
                graduationDate:
                  typeof item?.graduationDate === 'string' ? item.graduationDate.trim() : '',
                details: cleanedDetails,
              };
            })
            .filter(
              (item: { school: string; degree: string; field: string }) =>
                item.school || item.degree || item.field
            )
        : [];

      // Normalize additional high-impact sections (Professional Development, compact Honors & Certifications, etc.)
      const canonicalSections = ['summary', 'education', 'skills', 'experience', 'projects'] as const;
      const canonicalSet = new Set<string>(canonicalSections);
      const usedSectionIds = new Set<string>(canonicalSections);

      const additionalSections: Array<{
        id: string;
        title: string;
        style: 'entries' | 'compact';
        entries: Array<{ title: string; subtitle: string; date: string; bullets: string[] }>;
      }> = Array.isArray(parsed.additionalSections)
        ? parsed.additionalSections
            .map((sec: Record<string, unknown>, idx: number) => {
              const title = typeof sec?.title === 'string' ? sec.title.trim() : '';
              const rawId =
                typeof sec?.id === 'string' && sec.id.trim()
                  ? sec.id.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
                  : title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
              let id = rawId || `section_${idx + 1}`;
              if (usedSectionIds.has(id)) {
                id = `${id}_${idx + 1}`;
              }
              usedSectionIds.add(id);

              const isCompactSection =
                sec?.style === 'compact' ||
                /honor|award|certif/i.test(title) ||
                /honor|award|certif/i.test(id);
              const style: 'entries' | 'compact' = isCompactSection ? 'compact' : 'entries';

              let entries: Array<{
                title: string;
                subtitle: string;
                date: string;
                bullets: string[];
              }> = Array.isArray(sec?.entries)
                ? sec.entries
                    .map((entry: Record<string, unknown>) => ({
                      title: typeof entry?.title === 'string' ? entry.title.trim() : '',
                      subtitle: typeof entry?.subtitle === 'string' ? entry.subtitle.trim() : '',
                      date: typeof entry?.date === 'string' ? entry.date.trim() : '',
                      bullets: dedupeStrings(entry?.bullets),
                    }))
                    .filter(
                      (entry: { title: string; subtitle: string; bullets: string[] }) =>
                        entry.title || entry.subtitle || entry.bullets.length > 0
                    )
                : [];

              // Enforce clean, duplicate-free compact lines (at most 2 lines: Honors & Certificates) with zero filler bullets
              if (style === 'compact' && entries.length > 0) {
                const seenCompactLines = new Set<string>();
                const groupedByLabel = new Map<string, string[]>();

                for (const entry of entries) {
                  const cleanTitle = entry.title.replace(/:\s*$/, '').trim();
                  const cleanSubtitle = entry.subtitle.trim();
                  const isLabelTitle = /^(honors?|awards?|honors?\s*&\s*awards?|certificates?|certifications?|licenses?)$/i.test(
                    cleanTitle
                  );

                  if (isLabelTitle) {
                    const canonicalLabel = /certif|licens/i.test(cleanTitle)
                      ? 'Certificates'
                      : 'Honors';
                    const rawItems = [
                      ...(cleanSubtitle ? cleanSubtitle.split(/[,;|]+/) : []),
                      ...entry.bullets.filter(
                        (b) => !/^(earned|completed|awarded|obtained|recognized)\b/i.test(b.trim())
                      ),
                    ]
                      .map((s) => s.trim())
                      .filter(Boolean);
                    const existing = groupedByLabel.get(canonicalLabel) ?? [];
                    groupedByLabel.set(canonicalLabel, dedupeStrings([...existing, ...rawItems]));
                  } else {
                    const targetLabel = /certif|aws|google|meta|azure|comptia|coursera|ibm|oracle/i.test(
                      `${cleanTitle} ${cleanSubtitle}`
                    )
                      ? 'Certificates'
                      : 'Honors';
                    const itemText = [cleanTitle, cleanSubtitle]
                      .filter((part, pIdx, arr) => {
                        if (!part) return false;
                        if (pIdx === 1 && part.toLowerCase() === arr[0].toLowerCase()) return false;
                        if (
                          pIdx === 1 &&
                          /^(earned|completed|awarded|obtained|recognized)\b/i.test(part)
                        ) {
                          return false;
                        }
                        return true;
                      })
                      .join(' — ');
                    if (itemText) {
                      const norm = itemText.toLowerCase();
                      if (!seenCompactLines.has(norm)) {
                        seenCompactLines.add(norm);
                        const existing = groupedByLabel.get(targetLabel) ?? [];
                        groupedByLabel.set(targetLabel, dedupeStrings([...existing, itemText]));
                      }
                    }
                  }
                }

                const compactEntries: typeof entries = [];
                for (const label of ['Honors', 'Certificates']) {
                  const items = groupedByLabel.get(label);
                  if (items && items.length > 0) {
                    compactEntries.push({
                      title: label,
                      subtitle: items.join(', '),
                      date: '',
                      bullets: [],
                    });
                  }
                }
                if (compactEntries.length > 0) {
                  entries = compactEntries.slice(0, 2);
                }
              }

              return { id, title, style, entries };
            })
            .filter(
              (sec: { title: string; entries: unknown[] }) =>
                sec.title.length > 0 && sec.entries.length > 0
            )
        : [];

      const additionalIdMap = new Map<string, (typeof additionalSections)[number]>();
      for (const sec of additionalSections) {
        additionalIdMap.set(sec.id, sec);
      }

      // Validate & normalize sectionOrder including all additionalSections
      const parsedOrder = Array.isArray(parsed.sectionOrder)
        ? parsed.sectionOrder
            .map((s: unknown) =>
              typeof s === 'string'
                ? s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
                : ''
            )
            .filter((s: string) => canonicalSet.has(s) || additionalIdMap.has(s))
        : [];

      const sectionOrder: string[] = [];
      for (const s of [
        ...parsedOrder,
        ...canonicalSections,
        ...additionalSections.map((sec) => sec.id),
      ]) {
        if (!sectionOrder.includes(s)) sectionOrder.push(s);
      }

      const changesObj = (parsed.changesMade || {}) as Record<string, unknown>;
      const changesMade = {
        keywordsAdded: dedupeStrings([
          ...mustIntegrateSkills,
          ...(Array.isArray(changesObj.keywordsAdded) ? changesObj.keywordsAdded : []),
        ]),
        adjustments: dedupeStrings(changesObj.adjustments),
        // Never report any skill already in profile.skills or userSelectedSkills as an unfilled gap
        unfilledGaps: dedupeStrings(changesObj.unfilledGaps).filter(
          (gap) =>
            !allOwnedSkillLower.has(gap.toLowerCase()) &&
            !allOwnedSkillKeys.has(normalizeSkillKey(gap))
        ),
      };

      // Assemble clean plain-text version following preserved sectionOrder
      const textBlocks: string[] = [];
      textBlocks.push(fullName.toUpperCase());
      if (contactLine) textBlocks.push(contactLine);

      for (const section of sectionOrder) {
        if (section === 'summary' && summary) {
          textBlocks.push('', 'SUMMARY', summary);
        } else if (section === 'skills' && (parsedCategories.length > 0 || skills.length > 0)) {
          textBlocks.push('', skillsSectionTitle.toUpperCase());
          if (parsedCategories.length > 0) {
            for (const cat of parsedCategories) {
              textBlocks.push(`${cat.category}: ${cat.items.join(', ')}`);
            }
          } else {
            textBlocks.push(skills.join(', '));
          }
        } else if (section === 'experience' && experience.length > 0) {
          textBlocks.push('', 'EXPERIENCE');
          for (const exp of experience) {
            const locPart = exp.location ? ` | ${exp.location}` : '';
            const header = [exp.role, exp.company].filter(Boolean).join(' — ') + locPart;
            textBlocks.push(exp.duration ? `${header} (${exp.duration})` : header);
            for (const bullet of exp.bullets) {
              textBlocks.push(`• ${bullet}`);
            }
            textBlocks.push('');
          }
        } else if (section === 'projects' && projects.length > 0) {
          textBlocks.push('', 'PROJECTS');
          for (const proj of projects) {
            const techStr =
              proj.technologies.length > 0 ? ` | ${proj.technologies.join(', ')}` : '';
            const dateStr = proj.date ? ` (${proj.date})` : '';
            textBlocks.push(`${proj.name}${techStr}${dateStr}`);
            for (const bullet of proj.bullets) {
              textBlocks.push(`• ${bullet}`);
            }
            textBlocks.push('');
          }
        } else if (section === 'education' && education.length > 0) {
          textBlocks.push('', 'EDUCATION');
          for (const edu of education) {
            const degreeLine = [edu.degree, edu.field].filter(Boolean).join(' in ');
            const leftSide = [edu.school, degreeLine].filter(Boolean).join(' — ');
            const rightSide = [edu.gpa, edu.graduationDate].filter(Boolean).join(' | ');
            textBlocks.push(rightSide ? `${leftSide} | ${rightSide}` : leftSide);
            if (edu.details) {
              textBlocks.push(edu.details);
            }
          }
        } else {
          const extra = additionalIdMap.get(section);
          if (extra && extra.entries.length > 0) {
            textBlocks.push('', extra.title.toUpperCase());
            if (extra.style === 'compact') {
              for (const entry of extra.entries) {
                textBlocks.push(
                  entry.subtitle ? `${entry.title}: ${entry.subtitle}` : entry.title
                );
              }
            } else {
              for (const entry of extra.entries) {
                const header = [entry.title, entry.subtitle].filter(Boolean).join(' — ');
                textBlocks.push(entry.date ? `${header} (${entry.date})` : header);
                for (const bullet of entry.bullets) {
                  textBlocks.push(`• ${bullet}`);
                }
              }
            }
          }
        }
      }

      const plainTextResume = textBlocks.join('\n').replace(/\n{3,}/g, '\n\n').trim();

      res.json({
        fullName,
        contactLine,
        contactItems,
        sectionOrder,
        summary,
        skillsSectionTitle,
        skillCategories: parsedCategories,
        skills,
        experience,
        projects,
        education,
        additionalSections,
        plainTextResume,
        changesMade,
      });
    } catch (err) {
      console.error('Resume tailor error:', err);
      const { status, message } = formatGeminiErrorResponse(
        err,
        'Failed to tailor your resume. Please try again.'
      );
      res.status(status).json({ error: message });
    }
  });

  // ---------------------------------------------------------------------------
  // 5. POST /api/jobs/parse-notes
  // Extracts structured job application entries from raw pasted notes / lists.
  // ---------------------------------------------------------------------------
  app.post('/api/jobs/parse-notes', aiRateLimiter, async (req: Request, res: Response) => {
    try {
      const { rawNotes } = (req.body || {}) as { rawNotes?: unknown };
      if (typeof rawNotes !== 'string' || rawNotes.trim().length < 5) {
        res.status(400).json({
          error: 'Please paste your job notes or application list (at least a few words).',
        });
        return;
      }

      const trimmedNotes = rawNotes.trim().slice(0, 60000);
      const todayIso = new Date().toISOString().slice(0, 10);

      const systemInstruction = `You extract structured job application tracker rows from messy raw user notes, bullet lists, spreadsheets pasted as text, Notion/Docs dumps, or emails.

RULES:
- Extract EVERY distinct job or internship application mentioned in the notes.
- NEVER invent companies, roles, URLs, salaries, locations, or dates that are not present in the notes.
- For missing fields:
  - company: use "Not listed" only if truly unnamed.
  - role: use "Not listed" only if truly unnamed.
  - jobUrl: return exact http/https URL if present in the notes, otherwise "".
  - location: return location if stated, otherwise "Not listed".
  - salaryRange: return salary/pay if stated, otherwise "Not listed".
  - dateApplied: normalize any mentioned application date to YYYY-MM-DD (assume current year ${todayIso.slice(0, 4)} if only month/day is given, e.g. "10/12" or "Oct 12"), or "" if no date is mentioned.
  - status: map strictly to one of: "Saved", "Applied", "OA / Assessment", "Interview", "Offer", "Rejected". If notes indicate the user applied/submitted without further stage info, use "Applied". If it looks like a saved link or wishlist item not applied to yet, use "Saved".
  - notes: put any extra context (recruiter name, referral, interview round, deadline, follow-up reminders) concisely here, or "" if none.`;

      const response = await generateContentWithFallback({
        contents: `TODAY'S DATE: ${todayIso}\n\nRAW APPLICATION NOTES:\n${trimmedNotes}`,
        config: {
          temperature: 0.1,
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              jobs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    company: { type: Type.STRING },
                    role: { type: Type.STRING },
                    jobUrl: { type: Type.STRING },
                    status: { type: Type.STRING },
                    dateApplied: { type: Type.STRING },
                    location: { type: Type.STRING },
                    salaryRange: { type: Type.STRING },
                    notes: { type: Type.STRING },
                  },
                  required: [
                    'company',
                    'role',
                    'jobUrl',
                    'status',
                    'dateApplied',
                    'location',
                    'salaryRange',
                    'notes',
                  ],
                },
              },
            },
            required: ['jobs'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{"jobs":[]}').trim()) as {
        jobs?: Array<Record<string, unknown>>;
      };

      const validStatuses = new Set([
        'Saved',
        'Applied',
        'OA / Assessment',
        'Interview',
        'Offer',
        'Rejected',
      ]);

      const sanitizeUrl = (raw: unknown): string => {
        if (typeof raw !== 'string') return '';
        const t = raw.trim();
        if (!t || t.toLowerCase() === 'not listed') return '';
        try {
          const withProto = /^https?:\/\//i.test(t) ? t : `https://${t}`;
          const parsedUrl = new URL(withProto);
          if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return '';
          if (!parsedUrl.hostname || !parsedUrl.hostname.includes('.')) return '';
          return parsedUrl.toString();
        } catch {
          return '';
        }
      };

      const rawList = Array.isArray(parsed.jobs) ? parsed.jobs : [];
      const cleanedJobs = rawList
        .slice(0, 300)
        .map((item) => {
          const company =
            typeof item?.company === 'string' && item.company.trim()
              ? item.company.trim()
              : 'Not listed';
          const role =
            typeof item?.role === 'string' && item.role.trim()
              ? item.role.trim()
              : 'Not listed';
          const jobUrl = sanitizeUrl(item?.jobUrl);
          const rawStatus = typeof item?.status === 'string' ? item.status.trim() : 'Applied';
          const status = validStatuses.has(rawStatus) ? rawStatus : 'Applied';
          const dateApplied =
            typeof item?.dateApplied === 'string' && item.dateApplied.trim()
              ? item.dateApplied.trim()
              : '';
          const location =
            typeof item?.location === 'string' && item.location.trim()
              ? item.location.trim()
              : 'Not listed';
          const salaryRange =
            typeof item?.salaryRange === 'string' && item.salaryRange.trim()
              ? item.salaryRange.trim()
              : 'Not listed';
          const notes =
            typeof item?.notes === 'string' && item.notes.trim() ? item.notes.trim() : '';

          return {
            company,
            role,
            jobUrl,
            status,
            dateApplied,
            location,
            salaryRange,
            notes,
          };
        })
        .filter(
          (entry) =>
            entry.company !== 'Not listed' ||
            entry.role !== 'Not listed' ||
            entry.jobUrl.length > 0
        );

      res.json({ jobs: cleanedJobs });
    } catch (err) {
      console.error('Parse notes error:', err);
      const { status, message } = formatGeminiErrorResponse(
        err,
        'Could not parse your notes into job entries. Please try again.'
      );
      res.status(status).json({ error: message });
    }
  });

  // ---------------------------------------------------------------------------
  // 6. POST /api/jobs/search
  // 100% free live job search using public no-API-key feeds
  // (The Muse, SimplifyJobs GitHub feeds, Remotive, and Jobicy) with zero Gemini quota usage.
  // ---------------------------------------------------------------------------
  const SIMPLIFY_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
  const SIMPLIFY_FEED_URLS = {
    new_grad:
      'https://raw.githubusercontent.com/SimplifyJobs/New-Grad-Positions/dev/.github/scripts/listings.json',
    internship:
      'https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json',
  } as const;

  interface SimplifyListing {
    id?: string;
    company_name?: string;
    title?: string;
    active?: boolean;
    is_visible?: boolean;
    date_posted?: number;
    date_updated?: number;
    url?: string;
    locations?: string[];
    category?: string;
    sponsorship?: string;
    degrees?: string[];
  }

  type SimplifyFeedKey = keyof typeof SIMPLIFY_FEED_URLS;
  const simplifyFeedCache = new Map<
    SimplifyFeedKey,
    { fetchedAt: number; listings: SimplifyListing[] }
  >();

  const fetchSimplifyFeedCached = async (
    feedKey: SimplifyFeedKey
  ): Promise<SimplifyListing[]> => {
    const cached = simplifyFeedCache.get(feedKey);
    if (cached && Date.now() - cached.fetchedAt < SIMPLIFY_CACHE_TTL_MS) {
      return cached.listings;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(SIMPLIFY_FEED_URLS[feedKey], {
        method: 'GET',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'JobApplicationTracker/1.0',
        },
      });
      if (!response.ok) {
        return cached?.listings ?? [];
      }
      const raw = (await response.json()) as unknown;
      if (!Array.isArray(raw)) {
        return cached?.listings ?? [];
      }
      // Keep only active, visible listings in memory to keep cache compact and fast
      const activeListings: SimplifyListing[] = [];
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as SimplifyListing;
        if (rec.active !== true || rec.is_visible === false) continue;
        activeListings.push({
          id: typeof rec.id === 'string' ? rec.id : undefined,
          company_name: typeof rec.company_name === 'string' ? rec.company_name : undefined,
          title: typeof rec.title === 'string' ? rec.title : undefined,
          active: true,
          is_visible: true,
          date_posted: typeof rec.date_posted === 'number' ? rec.date_posted : undefined,
          date_updated: typeof rec.date_updated === 'number' ? rec.date_updated : undefined,
          url: typeof rec.url === 'string' ? rec.url : undefined,
          locations: Array.isArray(rec.locations)
            ? rec.locations.filter((l): l is string => typeof l === 'string')
            : [],
          category: typeof rec.category === 'string' ? rec.category : undefined,
          sponsorship: typeof rec.sponsorship === 'string' ? rec.sponsorship : undefined,
          degrees: Array.isArray(rec.degrees)
            ? rec.degrees.filter((d): d is string => typeof d === 'string')
            : [],
        });
      }
      simplifyFeedCache.set(feedKey, {
        fetchedAt: Date.now(),
        listings: activeListings,
      });
      return activeListings;
    } catch {
      return cached?.listings ?? [];
    } finally {
      clearTimeout(timer);
    }
  };

  app.post('/api/jobs/search', async (req: Request, res: Response) => {
    try {
      const { role, location, keywords, experienceLevel, workMode, profileLocation } =
        (req.body || {}) as {
          role?: unknown;
          location?: unknown;
          keywords?: unknown;
          experienceLevel?: unknown;
          workMode?: unknown;
          profileLocation?: unknown;
        };

      const roleStr = typeof role === 'string' ? role.trim().slice(0, 120) : '';
      const locationStr = typeof location === 'string' ? location.trim().slice(0, 120) : '';
      const profileLocationStr =
        typeof profileLocation === 'string' ? profileLocation.trim().slice(0, 120) : '';
      const keywordsStr = typeof keywords === 'string' ? keywords.trim().slice(0, 240) : '';
      const allowedLevels = new Set(['all', 'internship', 'entry', 'mid', 'senior']);
      const selectedLevel =
        typeof experienceLevel === 'string' && allowedLevels.has(experienceLevel)
          ? (experienceLevel as 'all' | 'internship' | 'entry' | 'mid' | 'senior')
          : 'all';
      const allowedWorkModes = new Set(['all', 'remote', 'onsite']);
      const selectedWorkMode =
        typeof workMode === 'string' && allowedWorkModes.has(workMode)
          ? (workMode as 'all' | 'remote' | 'onsite')
          : 'all';

      if (roleStr.length < 2) {
        res.status(400).json({
          error: 'Please enter a target role or job title (at least 2 characters).',
        });
        return;
      }

      // Normalize city/borough/ZIP inputs into exact "City, ST" format for The Muse & location matching
      const normalizeSearchLocation = (rawLoc: string): string => {
        let cleaned = rawLoc
          .replace(/\b\d{5}(?:-\d{4})?\b/g, ' ')
          .replace(/\s*,\s*,+/g, ', ')
          .replace(/\s+/g, ' ')
          .replace(/^[,\s-]+|[,\s-]+$/g, '')
          .trim();
        if (!cleaned) return '';

        const withoutCountry = cleaned
          .replace(/,\s*(?:usa|u\.s\.a\.?|us|united\s+states)$/i, '')
          .trim();
        if (withoutCountry && withoutCountry.includes(',')) {
          cleaned = withoutCountry;
        }

        const cityRules: Array<{ pattern: RegExp; value: string }> = [
          {
            pattern:
              /^(?:astoria|queens|brooklyn|the\s+bronx|bronx|manhattan|staten\s+island|long\s+island\s+city|lic|flushing|williamsburg|harlem|midtown|soho|tribeca|nyc|new\s+york(?:\s+city)?)(?:\s*,\s*(?:ny|new\s+york))?$/i,
            value: 'New York, NY',
          },
          {
            pattern:
              /^(?:sf|san\s+francisco|san\s+francisco\s+bay\s+area|bay\s+area)(?:\s*,\s*(?:ca|california))?$/i,
            value: 'San Francisco, CA',
          },
          { pattern: /^boston(?:\s*,\s*(?:ma|massachusetts))?$/i, value: 'Boston, MA' },
          { pattern: /^seattle(?:\s*,\s*(?:wa|washington))?$/i, value: 'Seattle, WA' },
          { pattern: /^austin(?:\s*,\s*(?:tx|texas))?$/i, value: 'Austin, TX' },
          { pattern: /^chicago(?:\s*,\s*(?:il|illinois))?$/i, value: 'Chicago, IL' },
          {
            pattern: /^(?:la|los\s+angeles)(?:\s*,\s*(?:ca|california))?$/i,
            value: 'Los Angeles, CA',
          },
          { pattern: /^(?:dc|washington\s*,?\s*d\.?c\.?)$/i, value: 'Washington, DC' },
          { pattern: /^atlanta(?:\s*,\s*(?:ga|georgia))?$/i, value: 'Atlanta, GA' },
          { pattern: /^denver(?:\s*,\s*(?:co|colorado))?$/i, value: 'Denver, CO' },
          { pattern: /^miami(?:\s*,\s*(?:fl|florida))?$/i, value: 'Miami, FL' },
          {
            pattern: /^(?:philly|philadelphia)(?:\s*,\s*(?:pa|pennsylvania))?$/i,
            value: 'Philadelphia, PA',
          },
        ];

        for (const rule of cityRules) {
          if (rule.pattern.test(cleaned)) return rule.value;
        }

        if (
          /\b(astoria|queens|brooklyn|bronx|manhattan|staten\s+island|long\s+island\s+city)\b/i.test(
            cleaned
          ) &&
          /(?:,\s*(?:ny|new\s+york)\b|^[^,]+$)/i.test(cleaned)
        ) {
          return 'New York, NY';
        }

        return cleaned;
      };

      const normalizedInputLocation = normalizeSearchLocation(locationStr);
      const normalizedProfileLocation = normalizeSearchLocation(profileLocationStr);

      // Strict USA location & remote allowlist helpers
      const explicitUsaRe = /\b(usa|u\.s\.a\.?|u\.s\.|united\s+states|us)\b/i;
      const usStateFullNamesRe =
        /\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new\s+hampshire|new\s+jersey|new\s+mexico|new\s+york|north\s+carolina|north\s+dakota|ohio|oklahoma|oregon|pennsylvania|rhode\s+island|south\s+carolina|south\s+dakota|tennessee|texas|utah|vermont|virginia|washington|west\s+virginia|wisconsin|wyoming|district\s+of\s+columbia)\b/i;
      const usStateAbbrCommaRe =
        /(?:,|\(|\/|-)\s*(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/i;
      const usStateAbbrUpperRe =
        /\b(AL|AK|AZ|AR|CA|CO|CT|FL|GA|IA|ID|IL|KS|KY|MA|MD|MI|MN|MO|MS|MT|NC|ND|NE|NH|NJ|NM|NV|NY|OH|PA|RI|SC|SD|TN|TX|UT|VA|VT|WA|WI|WV|WY|DC)\b/;
      const usMajorCitiesRe =
        /\b(nyc|new\s+york\s+city|manhattan|brooklyn|queens|bronx|staten\s+island|astoria|long\s+island\s+city|san\s+francisco|bay\s+area|silicon\s+valley|palo\s+alto|mountain\s+view|menlo\s+park|cupertino|sunnyvale|san\s+jose|san\s+diego|los\s+angeles|seattle|bellevue|redmond|boston|cambridge|austin|dallas|houston|chicago|atlanta|denver|boulder|miami|philadelphia|portland|minneapolis|raleigh|durham|charlotte|nashville|pittsburgh|phoenix|salt\s+lake\s+city|detroit|columbus|indianapolis|arlington|reston|hoboken|jersey\s+city|washington\s+d\.?c\.?)\b/i;
      const strictNonUsOrGlobalRe =
        /\b(worldwide|anywhere|global|international|europe|european|emea|eu|uk|u\.k\.|united\s+kingdom|england|scotland|wales|london|portugal|lisbon|porto|germany|berlin|munich|france|paris|spain|madrid|barcelona|netherlands|amsterdam|poland|warsaw|ireland|dublin|italy|milan|sweden|stockholm|switzerland|zurich|austria|vienna|belgium|denmark|norway|finland|czech|romania|ukraine|latam|latin\s+america|south\s+america|central\s+america|brazil|mexico|argentina|colombia|chile|peru|apac|asia|australia|sydney|melbourne|new\s+zealand|india|bangalore|bengaluru|singapore|japan|tokyo|korea|china|philippines|vietnam|indonesia|africa|middle\s+east|israel|dubai|uae)\b/i;
      const nonUsExplicitSearchRe =
        /\b(uk|u\.k\.|united\s+kingdom|london|canada|toronto|vancouver|montreal|europe|germany|berlin|france|paris|portugal|spain|india|australia|singapore|japan|latam|apac|brazil|mexico|ireland|dublin|netherlands|amsterdam)\b/i;
      const remoteIndicatorRe =
        /\b(remote|flexible\s*\/\s*remote|work\s+from\s+home|wfh|telecommute)\b/i;

      const isUsLocation = (rawLoc: string): boolean => {
        const s = rawLoc.trim();
        if (!s) return false;
        return (
          explicitUsaRe.test(s) ||
          usStateFullNamesRe.test(s) ||
          usStateAbbrCommaRe.test(s) ||
          usStateAbbrUpperRe.test(s) ||
          usMajorCitiesRe.test(s)
        );
      };

      const strictUsaRemote = (() => {
        if (normalizedInputLocation) {
          if (isUsLocation(normalizedInputLocation)) return true;
          if (nonUsExplicitSearchRe.test(normalizedInputLocation)) return false;
        }
        return isUsLocation(normalizedProfileLocation);
      })();

      const isAllowedStrictUsaRemote = (rawGeoOrLocation: string): boolean => {
        const s = rawGeoOrLocation.trim();
        if (!s) return false;
        if (strictNonUsOrGlobalRe.test(s)) return false;
        return isUsLocation(s);
      };

      const sanitizeHttpUrl = (raw: unknown): string => {
        if (typeof raw !== 'string') return '';
        const t = raw.trim();
        if (!t) return '';
        try {
          const withProto = /^https?:\/\//i.test(t) ? t : `https://${t}`;
          const parsedUrl = new URL(withProto);
          if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return '';
          if (!parsedUrl.hostname || !parsedUrl.hostname.includes('.')) return '';
          return parsedUrl.toString();
        } catch {
          return '';
        }
      };

      const stripHtmlToPlainText = (html: unknown, maxLen: number): string => {
        if (typeof html !== 'string' || !html.trim()) return '';
        try {
          const $ = cheerio.load(html);
          const text = $.text().replace(/\s+/g, ' ').trim();
          return text.length > maxLen ? `${text.slice(0, maxLen - 3).trimEnd()}...` : text;
        } catch {
          const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          return text.length > maxLen ? `${text.slice(0, maxLen - 3).trimEnd()}...` : text;
        }
      };

      const parsePostedAtIso = (rawDate: unknown): string => {
        if (typeof rawDate === 'number' && Number.isFinite(rawDate) && rawDate > 0) {
          // Handle Unix seconds (e.g. SimplifyJobs 1790921742) vs milliseconds
          const ms = rawDate < 1e12 ? rawDate * 1000 : rawDate;
          const dt = new Date(ms);
          return Number.isNaN(dt.getTime()) ? '' : dt.toISOString();
        }
        if (typeof rawDate !== 'string' || !rawDate.trim()) return '';
        const dt = new Date(rawDate);
        if (Number.isNaN(dt.getTime())) return '';
        return dt.toISOString();
      };

      const formatPostedDateLabel = (isoDate: string): string => {
        if (!isoDate) return 'Date unlisted';
        const dt = new Date(isoDate);
        if (Number.isNaN(dt.getTime())) return 'Date unlisted';
        const calendar = dt.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        });
        const diffDays = Math.floor((Date.now() - dt.getTime()) / (1000 * 60 * 60 * 24));
        const age =
          diffDays <= 0
            ? 'Today'
            : diffDays === 1
              ? '1d ago'
              : diffDays < 30
                ? `${diffDays}d ago`
                : diffDays < 365
                  ? `${Math.max(1, Math.floor(diffDays / 30))}mo ago`
                  : `${Math.max(1, Math.floor(diffDays / 365))}y ago`;
        return `Posted ${calendar} · ${age}`;
      };

      const fetchJsonWithTimeout = async <T,>(url: string, timeoutMs = 8000): Promise<T | null> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const r = await fetch(url, {
            method: 'GET',
            signal: controller.signal,
            headers: {
              Accept: 'application/json',
              'User-Agent': 'JobApplicationTracker/1.0',
            },
          });
          if (!r.ok) return null;
          return (await r.json()) as T;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };

      const roleLower = roleStr.toLowerCase();
      const effectiveLocation =
        normalizedInputLocation ||
        (selectedWorkMode === 'onsite' ? normalizedProfileLocation : '');
      const locationLower = effectiveLocation.toLowerCase();

      // Basic Levenshtein typo tolerance helper for individual token matching
      const levenshtein = (a: string, b: string): number => {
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
      };

      const stopWords = new Set([
        'and',
        'or',
        'the',
        'for',
        'of',
        'in',
        'at',
        'to',
        'a',
        'an',
        'with',
      ]);

      const tokenize = (s: string): string[] =>
        s
          .toLowerCase()
          .replace(/[^a-z0-9+#.\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 2 && !stopWords.has(w));

      const tokenMatchesFuzzy = (queryToken: string, targetTokens: string[]): boolean => {
        const q = queryToken.toLowerCase();
        const maxEdits = q.length >= 7 ? 2 : q.length >= 4 ? 1 : 0;
        for (const t of targetTokens) {
          if (t === q || (q.length >= 3 && t.includes(q))) return true;
          if (maxEdits > 0 && Math.abs(t.length - q.length) <= maxEdits) {
            const dist = levenshtein(q, t);
            if (dist <= 1) return true;
            if (dist <= maxEdits && q[0] === t[0]) return true;
          }
        }
        return false;
      };

      const roleTokens = tokenize(roleStr);
      // Map tech queries (including typos like "enginer", "sofware") to category=Software Engineering
      const techAnchorWords = [
        'software',
        'engineer',
        'engineering',
        'developer',
        'swe',
        'frontend',
        'backend',
        'fullstack',
        'web',
        'mobile',
        'ios',
        'android',
        'devops',
        'sre',
        'cloud',
        'security',
        'systems',
        'embedded',
        'firmware',
        'platform',
        'infrastructure',
        'qa',
      ];
      const isTechRoleQuery =
        roleTokens.some((tok) => tokenMatchesFuzzy(tok, techAnchorWords)) ||
        /\b(software|engineer|developer|swe|front-?end|back-?end|full-?stack)\b/i.test(roleLower);

      const museCategories: string[] = [];
      if (isTechRoleQuery) {
        museCategories.push('Software Engineering');
      }
      if (/\b(data|machine\s+learning|ml|ai|analytics|scientist|analyst)\b/i.test(roleLower)) {
        museCategories.push('Data Science', 'Data and Analytics');
      }
      if (/\b(product|pm|program\s+manager|project\s+manager)\b/i.test(roleLower)) {
        museCategories.push('Product');
      }
      if (/\b(design|ux|ui|graphic|visual)\b/i.test(roleLower)) {
        museCategories.push('Design and UX');
      }
      if (/\b(it|support|network|sysadmin)\b/i.test(roleLower)) {
        museCategories.push('IT');
      }
      if (museCategories.length === 0) {
        museCategories.push('Software Engineering');
      }

      const museLevel =
        selectedLevel === 'internship'
          ? 'Internship'
          : selectedLevel === 'entry'
            ? 'Entry Level'
            : selectedLevel === 'mid'
              ? 'Mid Level'
              : selectedLevel === 'senior'
                ? 'Senior Level'
                : /\bintern(ship)?\b/i.test(roleLower)
                  ? 'Internship'
                  : /\b(entry|junior|new\s*grad|associate)\b/i.test(roleLower)
                    ? 'Entry Level'
                    : '';

      interface MuseJob {
        id?: number;
        name?: string;
        contents?: string;
        publication_date?: string;
        locations?: Array<{ name?: string }>;
        categories?: Array<{ name?: string }>;
        levels?: Array<{ name?: string }>;
        company?: { name?: string };
        refs?: { landing_page?: string };
      }

      interface MuseResponse {
        results?: MuseJob[];
      }

      interface RemotiveJob {
        id?: number;
        url?: string;
        title?: string;
        company_name?: string;
        candidate_required_location?: string;
        publication_date?: string;
        description?: string;
        tags?: string[];
      }

      interface RemotiveResponse {
        jobs?: RemotiveJob[];
      }

      interface JobicyJob {
        id?: number;
        url?: string;
        jobTitle?: string;
        companyName?: string;
        jobGeo?: string;
        jobLevel?: string;
        jobExcerpt?: string;
        jobDescription?: string;
        pubDate?: string;
      }

      interface JobicyResponse {
        jobs?: JobicyJob[];
      }

      const hasSpecificMuseLocation =
        Boolean(effectiveLocation) &&
        !/^(remote|anywhere|any|us|usa|united\s+states)$/i.test(effectiveLocation);

      const buildMuseUrl = (
        page: number,
        includeLocation: boolean,
        includeLevel: boolean
      ): string => {
        const params = new URLSearchParams();
        params.set('page', String(page));
        for (const cat of museCategories) {
          params.append('category', cat);
        }
        if (includeLevel && museLevel) {
          params.append('level', museLevel);
        }
        if (includeLocation && hasSpecificMuseLocation) {
          params.append('location', effectiveLocation);
        } else if (selectedWorkMode === 'remote') {
          params.append('location', 'Flexible / Remote');
        }
        return `https://www.themuse.com/api/public/jobs?${params.toString()}`;
      };

      // Fetch The Muse page=1 and page=2; if level filter yields 0 results, retry without level automatically
      const fetchMuseResults = async (): Promise<MuseJob[]> => {
        const useLoc = hasSpecificMuseLocation;
        const useLevel = Boolean(museLevel);
        const primaryResponses = await Promise.all([
          fetchJsonWithTimeout<MuseResponse>(buildMuseUrl(1, useLoc, useLevel), 8000),
          fetchJsonWithTimeout<MuseResponse>(buildMuseUrl(2, useLoc, useLevel), 8000),
        ]);
        const primaryJobs = primaryResponses.flatMap((r) =>
          r && Array.isArray(r.results) ? r.results : []
        );

        if (primaryJobs.length > 0 || !useLevel) {
          return primaryJobs;
        }

        // Automatic retry without the level parameter so local matches still appear
        const fallbackResponses = await Promise.all([
          fetchJsonWithTimeout<MuseResponse>(buildMuseUrl(1, useLoc, false), 8000),
          fetchJsonWithTimeout<MuseResponse>(buildMuseUrl(2, useLoc, false), 8000),
        ]);
        return fallbackResponses.flatMap((r) =>
          r && Array.isArray(r.results) ? r.results : []
        );
      };

      // When On-site / Hybrid is selected, skip remote-only APIs (Jobicy and Remotive) completely
      const includeRemoteApis = selectedWorkMode !== 'onsite';
      const simplifyFeedKey: SimplifyFeedKey | null =
        selectedLevel === 'entry'
          ? 'new_grad'
          : selectedLevel === 'internship'
            ? 'internship'
            : null;

      const remotiveParams = new URLSearchParams();
      remotiveParams.set('search', roleStr);
      remotiveParams.set('limit', '50');
      const remotiveUrl = `https://remotive.com/api/remote-jobs?${remotiveParams.toString()}`;

      const jobicyParams = new URLSearchParams();
      jobicyParams.set('count', '50');
      if (strictUsaRemote) {
        jobicyParams.set('geo', 'usa');
      }
      const primaryTag = roleStr
        .split(/\s+/)
        .map((w) => w.replace(/[^a-z0-9+#-]/gi, ''))
        .find((w) => w.length >= 3);
      if (primaryTag) {
        jobicyParams.set('tag', primaryTag.toLowerCase());
      }
      const jobicyUrl = `https://jobicy.com/api/v2/remote-jobs?${jobicyParams.toString()}`;

      const [museJobs, simplifyListings, remotiveResponse, jobicyResponse] = await Promise.all([
        fetchMuseResults(),
        simplifyFeedKey
          ? fetchSimplifyFeedCached(simplifyFeedKey)
          : Promise.resolve<SimplifyListing[]>([]),
        includeRemoteApis
          ? fetchJsonWithTimeout<RemotiveResponse>(remotiveUrl, 7000)
          : Promise.resolve<RemotiveResponse | null>(null),
        includeRemoteApis
          ? fetchJsonWithTimeout<JobicyResponse>(jobicyUrl, 7000)
          : Promise.resolve<JobicyResponse | null>(null),
      ]);

      interface RawNormalizedJob {
        id: string;
        company: string;
        title: string;
        location: string;
        url: string;
        sourceBoard: string;
        snippet: string;
        descriptionText: string;
        postedAt: string;
        levelTag: string;
        postedHint: string;
        isRemote: boolean;
        titleTokens: string[];
        blobTokens: string[];
        searchBlob: string;
      }

      const normalizeCompanyTitleDedupKey = (company: string, title: string): string => {
        const norm = (v: string) =>
          v
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
        return `${norm(company)}||${norm(title)}`;
      };

      // Deduplicate across ALL sources by normalized company + title (keep newer or richer entry)
      const candidateByKey = new Map<string, RawNormalizedJob>();

      const pushCandidate = (entry: RawNormalizedJob) => {
        const key = normalizeCompanyTitleDedupKey(entry.company, entry.title);
        if (!key || key === '||') return;
        const existing = candidateByKey.get(key);
        if (!existing) {
          candidateByKey.set(key, entry);
          return;
        }
        // Prefer entry with a valid newer postedAt, or longer description
        const existingMs = existing.postedAt ? new Date(existing.postedAt).getTime() : 0;
        const incomingMs = entry.postedAt ? new Date(entry.postedAt).getTime() : 0;
        if (
          incomingMs > existingMs ||
          (incomingMs === existingMs && entry.descriptionText.length > existing.descriptionText.length)
        ) {
          candidateByKey.set(key, entry);
        }
      };

      let museCount = 0;
      for (const item of museJobs) {
        const url = sanitizeHttpUrl(item.refs?.landing_page);
        const company = (item.company?.name || '').trim().slice(0, 120);
        const title = (item.name || '').trim().slice(0, 160);
        if (!url || !company || !title) continue;

        const locNames = Array.isArray(item.locations)
          ? item.locations.map((l) => (l?.name || '').trim()).filter(Boolean)
          : [];
        const fullLocJoined = locNames.join(' / ');
        const isOnlyFlexibleRemote =
          locNames.length > 0 && locNames.every((n) => remoteIndicatorRe.test(n));
        const hasPhysicalLoc = locNames.some((n) => !remoteIndicatorRe.test(n));
        const isRemote = remoteIndicatorRe.test(`${fullLocJoined} ${title}`);
        const isHybrid = /\bhybrid\b/i.test(`${fullLocJoined} ${title}`);

        // Enforce Work Mode on The Muse results
        if (selectedWorkMode === 'remote' && !isRemote) continue;
        if (selectedWorkMode === 'onsite') {
          if (isOnlyFlexibleRemote) continue;
          if (isRemote && !isHybrid && !hasPhysicalLoc) continue;
        }

        // Enforce strict USA-only allowlist on remote Muse listings
        if (isRemote && strictUsaRemote && !isAllowedStrictUsaRemote(fullLocJoined)) {
          continue;
        }

        const locationText =
          locNames.length > 0 ? locNames.slice(0, 2).join(' / ').slice(0, 120) : 'Not listed';
        const levelText = Array.isArray(item.levels)
          ? item.levels.map((l) => l?.name || '').filter(Boolean).join(', ')
          : '';
        const snippet = stripHtmlToPlainText(item.contents, 210);
        const descriptionText = stripHtmlToPlainText(item.contents, 2400);
        const postedAt = parsePostedAtIso(item.publication_date);
        const searchBlob =
          `${title} ${company} ${locationText} ${levelText} ${descriptionText}`.toLowerCase();

        museCount += 1;
        pushCandidate({
          id: `muse-${item.id ?? museCount}-${Date.now()}`,
          company,
          title,
          location: locationText,
          url,
          sourceBoard: 'The Muse',
          snippet,
          descriptionText,
          postedAt,
          levelTag: levelText,
          postedHint: formatPostedDateLabel(postedAt),
          isRemote,
          titleTokens: tokenize(title),
          blobTokens: tokenize(`${title} ${company} ${locationText} ${levelText}`),
          searchBlob,
        });
      }

      // Filter and normalize SimplifyJobs New Grad / Internship listings
      let simplifyCount = 0;
      if (simplifyFeedKey && simplifyListings.length > 0) {
        const simplifyBoardLabel =
          simplifyFeedKey === 'internship'
            ? 'SimplifyJobs (Internships)'
            : 'SimplifyJobs (New Grad)';
        const simplifyLevelTag =
          simplifyFeedKey === 'internship' ? 'Internship' : 'Entry Level / New Grad';

        for (const item of simplifyListings) {
          const url = sanitizeHttpUrl(item.url);
          const company = (item.company_name || '').trim().slice(0, 120);
          const title = (item.title || '').trim().slice(0, 160);
          if (!url || !company || !title) continue;

          const locs = Array.isArray(item.locations)
            ? item.locations.map((l) => l.trim()).filter(Boolean)
            : [];
          const fullLocJoined = locs.join(' / ');
          const hasRemoteLoc = locs.some((l) => remoteIndicatorRe.test(l));
          const hasPhysicalLoc = locs.some((l) => !remoteIndicatorRe.test(l));
          const isRemoteOnly = locs.length > 0 && hasRemoteLoc && !hasPhysicalLoc;
          const isRemote = hasRemoteLoc || remoteIndicatorRe.test(title);

          // Work Mode filtering
          if (selectedWorkMode === 'onsite' && (isRemoteOnly || !hasPhysicalLoc)) {
            continue;
          }
          if (selectedWorkMode === 'remote' && !isRemote) {
            continue;
          }

          // Strict USA-only remote allowlist on SimplifyJobs remote listings
          if (isRemote && strictUsaRemote && !isAllowedStrictUsaRemote(fullLocJoined)) {
            if (selectedWorkMode === 'remote' || isRemoteOnly) {
              continue;
            }
          }

          // When strict US context is active in On-site/All mode, exclude purely foreign listings
          if (strictUsaRemote && !isRemote && locs.length > 0) {
            const anyUsLoc = locs.some((l) => isUsLocation(l));
            if (!anyUsLoc) continue;
          }

          const locationText =
            locs.length > 0
              ? locs.slice(0, 3).join(' · ').slice(0, 120)
              : 'United States';
          const categoryText = (item.category || '').trim();
          const degreesText =
            Array.isArray(item.degrees) && item.degrees.length > 0
              ? item.degrees.join(', ')
              : '';
          const sponsorshipText =
            item.sponsorship && item.sponsorship !== 'Other' ? item.sponsorship : '';

          const snippetParts = [
            categoryText ? `Category: ${categoryText}` : '',
            degreesText ? `Degrees: ${degreesText}` : '',
            sponsorshipText ? `Sponsorship: ${sponsorshipText}` : '',
            locs.length > 3 ? `+${locs.length - 3} more locations` : '',
          ].filter(Boolean);
          const snippet =
            snippetParts.join(' · ') ||
            `${simplifyLevelTag} tech role curated on SimplifyJobs.`;
          const descriptionText = `${title} at ${company}. ${snippet} Locations: ${fullLocJoined}.`;
          const postedAt = parsePostedAtIso(item.date_posted);
          const searchBlob =
            `${title} ${company} ${locationText} ${categoryText} ${simplifyLevelTag} ${fullLocJoined}`.toLowerCase();

          simplifyCount += 1;
          pushCandidate({
            id: `simplify-${item.id ?? simplifyCount}`,
            company,
            title,
            location: locationText,
            url,
            sourceBoard: simplifyBoardLabel,
            snippet,
            descriptionText,
            postedAt,
            levelTag: simplifyLevelTag,
            postedHint: formatPostedDateLabel(postedAt),
            isRemote: isRemoteOnly || (selectedWorkMode === 'remote' && isRemote),
            titleTokens: tokenize(title),
            blobTokens: tokenize(`${title} ${company} ${categoryText} ${fullLocJoined}`),
            searchBlob,
          });
        }
      }

      let remotiveCount = 0;
      if (includeRemoteApis && remotiveResponse && Array.isArray(remotiveResponse.jobs)) {
        for (const item of remotiveResponse.jobs) {
          const url = sanitizeHttpUrl(item.url);
          const company = (item.company_name || '').trim().slice(0, 120);
          const title = (item.title || '').trim().slice(0, 160);
          if (!url || !company || !title) continue;

          const locRaw = (item.candidate_required_location || '').trim();
          if (strictUsaRemote && !isAllowedStrictUsaRemote(locRaw)) {
            continue;
          }

          const locationText = locRaw ? `Remote (${locRaw})`.slice(0, 120) : 'Remote';
          const tagsText = Array.isArray(item.tags) ? item.tags.join(', ') : '';
          const snippet = stripHtmlToPlainText(item.description, 210);
          const plainDesc = stripHtmlToPlainText(item.description, 2200);
          const descriptionText = tagsText ? `${plainDesc} ${tagsText}`.trim() : plainDesc;
          const postedAt = parsePostedAtIso(item.publication_date);
          const searchBlob = `${title} ${company} ${locationText} ${descriptionText}`.toLowerCase();

          remotiveCount += 1;
          pushCandidate({
            id: `remotive-${item.id ?? remotiveCount}-${Date.now()}`,
            company,
            title,
            location: locationText,
            url,
            sourceBoard: 'Remotive',
            snippet,
            descriptionText,
            postedAt,
            levelTag: '',
            postedHint: formatPostedDateLabel(postedAt),
            isRemote: true,
            titleTokens: tokenize(title),
            blobTokens: tokenize(`${title} ${company} ${locationText} ${tagsText}`),
            searchBlob,
          });
        }
      }

      let jobicyCount = 0;
      if (includeRemoteApis && jobicyResponse && Array.isArray(jobicyResponse.jobs)) {
        for (const item of jobicyResponse.jobs) {
          const url = sanitizeHttpUrl(item.url);
          const company = (item.companyName || '').trim().slice(0, 120);
          const title = (item.jobTitle || '').trim().slice(0, 160);
          if (!url || !company || !title) continue;

          const geoRaw = (item.jobGeo || '').trim();
          if (strictUsaRemote && !isAllowedStrictUsaRemote(geoRaw)) {
            continue;
          }

          const locationText = geoRaw ? `Remote (${geoRaw})`.slice(0, 120) : 'Remote';
          const levelText = (item.jobLevel || '').trim();
          const snippet = stripHtmlToPlainText(item.jobExcerpt || item.jobDescription, 210);
          const descriptionText = stripHtmlToPlainText(
            item.jobDescription || item.jobExcerpt,
            2400
          );
          const postedAt = parsePostedAtIso(item.pubDate);
          const searchBlob =
            `${title} ${company} ${locationText} ${levelText} ${descriptionText}`.toLowerCase();

          jobicyCount += 1;
          pushCandidate({
            id: `jobicy-${item.id ?? jobicyCount}-${Date.now()}`,
            company,
            title,
            location: locationText,
            url,
            sourceBoard: 'Jobicy',
            snippet,
            descriptionText,
            postedAt,
            levelTag: levelText,
            postedHint: formatPostedDateLabel(postedAt),
            isRemote: true,
            titleTokens: tokenize(title),
            blobTokens: tokenize(`${title} ${company} ${locationText} ${levelText}`),
            searchBlob,
          });
        }
      }

      const candidates = Array.from(candidateByKey.values());

      // Experience-level filtering & prioritization
      const seniorTitleRe =
        /\b(senior|sr\.?|staff|principal|lead|tech\s+lead|team\s+lead|engineering\s+manager|manager|director|head\s+of|vp|vice\s+president|architect|distinguished|fellow|chief|iii|iv)\b/i;
      const execOrStaffRe =
        /\b(staff|principal|director|head\s+of|vp|vice\s+president|distinguished|fellow|chief)\b/i;
      const internTitleRe = /\b(intern|internship|co-?op|student\s+worker)\b/i;
      const entryTitleRe =
        /\b(entry[- ]?level|new\s*grad|recent\s*grad|junior|jr\.?|associate|early\s*career|graduate\s+engineer|level\s*1)\b/i;
      const midTitleRe = /\b(mid[- ]?level|mid\s+level|intermediate|engineer\s+ii|developer\s+ii)\b/i;
      const highYearsReqRe =
        /\b([5-9]|1\d)\s*\+?\s*(?:years?|yrs?)\s+(?:of\s+)?(?:professional\s+|industry\s+|software\s+|work\s+)?experience\b/i;

      const evaluateLevel = (job: RawNormalizedJob): { included: boolean; boost: number } => {
        if (selectedLevel === 'all') return { included: true, boost: 0 };
        const titleAndLevel = `${job.title} ${job.levelTag}`;
        const isSenior = seniorTitleRe.test(titleAndLevel);
        const isExecOrStaff = execOrStaffRe.test(titleAndLevel);
        const isIntern = internTitleRe.test(titleAndLevel);
        const isEntry = entryTitleRe.test(titleAndLevel);
        const isMid = midTitleRe.test(titleAndLevel);
        const highYears = highYearsReqRe.test(job.descriptionText);

        if (selectedLevel === 'internship') {
          if (isSenior || highYears) return { included: false, boost: -100 };
          if (isIntern) return { included: true, boost: 45 };
          if (isEntry) return { included: true, boost: 12 };
          return { included: true, boost: 0 };
        }
        if (selectedLevel === 'entry') {
          if (isSenior || highYears) return { included: false, boost: -100 };
          if (isEntry || isIntern) return { included: true, boost: 35 };
          return { included: true, boost: 5 };
        }
        if (selectedLevel === 'mid') {
          if (isIntern || isExecOrStaff) return { included: false, boost: -100 };
          if (isMid) return { included: true, boost: 28 };
          if (!isSenior && !isEntry) return { included: true, boost: 15 };
          return { included: true, boost: 0 };
        }
        if (isIntern || /\b(entry[- ]?level|new\s*grad|junior|jr\.?)\b/i.test(titleAndLevel)) {
          return { included: false, boost: -100 };
        }
        if (isSenior) return { included: true, boost: 45 };
        if (highYears) return { included: true, boost: 20 };
        return { included: true, boost: 0 };
      };

      const locationTokens = tokenize(effectiveLocation);
      const keywordTokens = tokenize(keywordsStr);

      const expandedLocHints = new Set<string>(locationTokens);
      if (/\b(nyc|new\s+york)\b/i.test(locationLower)) {
        expandedLocHints.add('new');
        expandedLocHints.add('york');
        expandedLocHints.add('nyc');
      }
      if (/\b(sf|san\s+francisco)\b/i.test(locationLower)) {
        expandedLocHints.add('san');
        expandedLocHints.add('francisco');
      }
      if (/\bremote\b/i.test(locationLower) || selectedWorkMode === 'remote') {
        expandedLocHints.add('remote');
        expandedLocHints.add('flexible');
      }

      const levelFilteredCandidates = candidates
        .map((job) => ({ job, levelEval: evaluateLevel(job) }))
        .filter((entry) => entry.levelEval.included);

      const nowMs = Date.now();
      const scored = levelFilteredCandidates.map(({ job, levelEval }) => {
        const titleLower = job.title.toLowerCase();
        const locLower = job.location.toLowerCase();
        let score = levelEval.boost;

        // Exact phrase bonus + typo-tolerant individual token matching
        if (titleLower.includes(roleLower)) {
          score += 50;
        }
        let roleHitsInTitle = 0;
        let roleHitsInBlob = 0;
        for (const tok of roleTokens) {
          if (tokenMatchesFuzzy(tok, job.titleTokens)) {
            roleHitsInTitle += 1;
            score += 20;
          } else if (
            job.searchBlob.includes(tok) ||
            tokenMatchesFuzzy(tok, job.blobTokens)
          ) {
            roleHitsInBlob += 1;
            score += 6;
          }
        }

        // Exact city string bonus + location token matching
        let locationMatched = expandedLocHints.size === 0;
        if (expandedLocHints.size > 0) {
          if (effectiveLocation && locLower.includes(locationLower)) {
            locationMatched = true;
            score += 36;
          }
          let locTokenHits = 0;
          for (const locTok of expandedLocHints) {
            if (locLower.includes(locTok)) {
              locTokenHits += 1;
              score += 12;
            }
          }
          if (locTokenHits > 0) {
            locationMatched = true;
          }
          if (
            (locationLower.includes('remote') || selectedWorkMode === 'remote') &&
            (locLower.includes('remote') || locLower.includes('flexible'))
          ) {
            locationMatched = true;
            score += 20;
          }
          if (selectedWorkMode !== 'onsite' && job.isRemote && strictUsaRemote) {
            locationMatched = true;
            score += 10;
          }
        }

        // Typo-tolerant keyword hits
        for (const kw of keywordTokens) {
          if (job.searchBlob.includes(kw) || tokenMatchesFuzzy(kw, job.blobTokens)) {
            score += 8;
          }
        }

        // Freshness tie-breaker boost (newer postings float higher)
        const postedMs = job.postedAt ? new Date(job.postedAt).getTime() : 0;
        if (postedMs > 0) {
          const ageDays = Math.max(0, (nowMs - postedMs) / (1000 * 60 * 60 * 24));
          if (ageDays <= 7) score += 12;
          else if (ageDays <= 30) score += 6;
        }

        return {
          job,
          score,
          postedMs,
          roleMatched: roleHitsInTitle > 0 || roleHitsInBlob > 0,
          locationMatched,
        };
      });

      // Prefer jobs matching both role and location; gracefully widen if strict intersection is sparse
      let filtered = scored.filter((s) => s.roleMatched && s.locationMatched);
      if (filtered.length < 5) {
        filtered = scored.filter(
          (s) => s.roleMatched || (expandedLocHints.size > 0 && s.locationMatched)
        );
      }
      if (filtered.length === 0) {
        filtered = scored;
      }

      filtered.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return b.postedMs - a.postedMs;
      });

      const finalResults = filtered.slice(0, 30).map(({ job }) => ({
        id: job.id,
        company: job.company,
        title: job.title,
        location: job.location,
        url: job.url,
        sourceBoard: job.sourceBoard,
        snippet: job.snippet,
        descriptionText: job.descriptionText,
        postedAt: job.postedAt || undefined,
        publishedAt: job.postedAt || undefined,
        levelTag: job.levelTag || undefined,
        postedHint: job.postedHint,
        isRemote: job.isRemote,
      }));

      const sources: Array<{ title: string; uri: string }> = [];
      if (museCount > 0) {
        sources.push({
          title: 'The Muse Public Jobs API',
          uri: 'https://www.themuse.com/jobs',
        });
      }
      if (simplifyCount > 0 && simplifyFeedKey) {
        sources.push({
          title:
            simplifyFeedKey === 'internship'
              ? 'SimplifyJobs Summer 2027 Internships Feed'
              : 'SimplifyJobs New Grad Positions Feed',
          uri:
            simplifyFeedKey === 'internship'
              ? 'https://github.com/SimplifyJobs/Summer2027-Internships'
              : 'https://github.com/SimplifyJobs/New-Grad-Positions',
        });
      }
      if (remotiveCount > 0) {
        sources.push({
          title: 'Remotive Public Remote Jobs API',
          uri: 'https://remotive.com',
        });
      }
      if (jobicyCount > 0) {
        sources.push({
          title: 'Jobicy Public Remote Jobs API',
          uri: 'https://jobicy.com',
        });
      }

      const levelLabels: Record<typeof selectedLevel, string> = {
        all: 'All Levels',
        internship: 'Internship',
        entry: 'Entry / New Grad',
        mid: 'Mid-Level',
        senior: 'Senior+',
      };

      const workModeLabels: Record<typeof selectedWorkMode, string> = {
        all: 'All Work Modes',
        remote: 'Remote Only',
        onsite: 'On-site / Hybrid',
      };

      const usaTag = strictUsaRemote && selectedWorkMode !== 'onsite' ? ' · USA-Only Remote' : '';

      const querySummary =
        finalResults.length > 0
          ? `Showing ${finalResults.length} live postings for "${roleStr}"${
              selectedLevel !== 'all' ? ` · ${levelLabels[selectedLevel]}` : ''
            }${selectedWorkMode !== 'all' ? ` · ${workModeLabels[selectedWorkMode]}` : ''}${
              effectiveLocation ? ` · ${effectiveLocation}` : ''
            }${usaTag} (0 AI quota used).`
          : selectedWorkMode === 'onsite'
            ? `No direct On-site / Hybrid public API postings returned right now for "${roleStr}"${
                effectiveLocation ? ` in ${effectiveLocation}` : ''
              }. Use the Greenhouse, Lever, Ashby, and Workday Quick-Search buttons above (set to exclude remote-only listings) for fresh local openings.`
            : `No matching ${selectedLevel !== 'all' ? `${levelLabels[selectedLevel]} ` : ''}${
                strictUsaRemote ? 'USA ' : ''
              }postings returned right now for "${roleStr}"${
                effectiveLocation ? ` in ${effectiveLocation}` : ''
              }. Try switching Work Mode or Level, or use the Greenhouse, Lever, Ashby, and Workday Quick-Search links above.`;

      res.json({
        results: finalResults,
        sources,
        querySummary,
      });
    } catch (err) {
      console.error('Public job search error:', err);
      res.status(502).json({
        error:
          'Could not reach the public job boards right now. Use the Greenhouse, Lever, Ashby, or Workday Quick-Search links above or try again in a moment.',
      });
    }
  });

  const httpServer = http.createServer(app);

  // Mount Vite dev middleware in development or static dist in production
  let viteServer: { close: () => Promise<void> } | null = null;
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        watch: disableHmr ? null : {},
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });

  const shutdown = async () => {
    httpServer.close();
    if (viteServer) {
      try {
        await viteServer.close();
      } catch {
        // Ignore shutdown errors
      }
    }
    process.exit(0);
  };

  process.once('SIGTERM', () => {
    void shutdown();
  });
  process.once('SIGINT', () => {
    void shutdown();
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
