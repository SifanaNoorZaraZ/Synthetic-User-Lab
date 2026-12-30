import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  EXPERIMENT_CONDITIONS,
  HEURISTICS,
  type AccessRestrictionInfo,
  type AccessRestrictionKind,
  type ActionType,
  type ExperimentAction,
  type ExperimentCondition,
  type ExperimentRecord,
  type GeminiApiStatus,
  type GeminiAttemptRecord,
  type HeuristicScore,
  type InfoExtractionRecord,
  type Persona,
  type TaskIntentKind,
  type TaskMismatchObservation,
  type UsabilityIssue,
} from '../shared/types.ts';

export type { AccessRestrictionInfo, AccessRestrictionKind };

export interface InteractiveElementInfo {
  refId: string;
  tag: string;
  type?: string;
  role?: string;
  id?: string;
  text: string;
  placeholder?: string;
  name?: string;
  ariaLabel?: string;
  title?: string;
  href?: string;
  options?: string[];
  required?: boolean;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  isSearchControl?: boolean;
  priority?: number;
  inForm?: boolean;
  formId?: string;
  inHeader?: boolean;
  inFooter?: boolean;
  inModal?: boolean;
  isBrandHomeLink?: boolean;
  isNewsletterInput?: boolean;
  containerHeading?: string;
  expanded?: boolean;
}

export interface ProductListingInfo {
  title: string;
  price?: string;
  rating?: string;
  reviews?: string;
  description?: string;
  href?: string;
  detailLinkRefId?: string;
}

export interface ProductDetailInfo {
  url: string;
  title: string;
  price?: string;
  rating?: string;
  reviews?: string;
  description?: string;
  specs?: string[];
}

export interface ObservedProductRecord {
  url: string;
  title: string;
  price?: string;
  rating?: string;
  reviews?: string;
  description?: string;
  specs?: string[];
  source: 'detail_page' | 'listing_card';
}

export interface TaskIntentInfo {
  kind: TaskIntentKind;
  wantsComparison: boolean;
  minProductsToInspect: number;
  subjectKeywords: string[];
  searchQuery: string | null;
  requiresSearchBar: boolean;
  summaryLabel: string;
  budgetMaxPrice?: number | null;
  wantsAffordable?: boolean;
  constraintsSummary?: string | null;
}

export interface PageSectionSummary {
  id?: string;
  heading: string;
  level: number;
  inViewport: boolean;
  preview: string;
  listItemCount?: number;
}

export interface PageSectionDetail {
  id?: string;
  heading: string;
  text: string;
  listItems: string[];
  inViewport: boolean;
}

export interface PageTableSummary {
  caption?: string;
  headers: string[];
  rows: string[][];
  inViewport: boolean;
}

export interface CollectedInfoEntry {
  sourceUrl: string;
  sectionId?: string;
  heading: string;
  text: string;
  listItems: string[];
  tables?: PageTableSummary[];
}

export interface PageSnapshot {
  url: string;
  title: string;
  headings: string[];
  bodyExcerpt: string;
  interactiveElements: InteractiveElementInfo[];
  productListings?: ProductListingInfo[];
  productDetail?: ProductDetailInfo | null;
  visibleErrors: string[];
  hasOpenModal?: boolean;
  hasCaptchaOrBlock: boolean;
  blockReason?: string | null;
  accessRestriction?: AccessRestrictionInfo | null;
  httpStatus?: number | null;
  hasLoginWall: boolean;
  hasPaymentForm: boolean;
  scrollY: number;
  scrollHeight: number;
  viewportHeight?: number;
  urlHash?: string;
  viewportText?: string;
  activeSection?: PageSectionDetail | null;
  sections?: PageSectionSummary[];
  tables?: PageTableSummary[];
}

export interface GeminiCallMeta {
  attempted: boolean;
  succeeded: boolean;
  status: GeminiApiStatus;
  error: string | null;
  retryWindow?: string | null;
  latencyMs: number | null;
  model?: string | null;
  httpStatus?: number | null;
  providerError?: string | null;
  retryCount?: number;
  stage?: 'action' | 'evaluation';
  promptPrepMs?: number | null;
  networkLatencyMs?: number | null;
  parseMs?: number | null;
  validationMs?: number | null;
  retryDelayMs?: number | null;
  promptChars?: number | null;
  attempts?: GeminiAttemptRecord[];
  primaryModel?: string | null;
  modelSwitched?: boolean;
  modelSwitchReason?: string | null;
}

export interface AgentDecision {
  actionType: ActionType;
  targetRefId: string | null;
  targetDescription: string;
  inputValue: string | null;
  reasoningSummary: string;
  observation: string;
  usabilityNote: string | null;
  taskAppearsComplete: boolean;
  completionEvidence: string | null;
  shouldStopReason: string | null;
  extractedDefinition?: string | null;
  identifiedKeyComponents?: string[];
  extractedSummary?: string | null;
  supportingText?: string | null;
  executionMode: 'gemini' | 'fallback';
  fallbackReason?: string | null;
  fallbackErrorCode?: string | null;
  personaInjected?: boolean;
  personaBehaviorNote?: string | null;
  e3ConstraintsApplied?: boolean;
  e3ConstraintNote?: string | null;
  systemPromptDigest?: string | null;
  conditionApplied?: ExperimentCondition;
  validationRejected?: boolean;
  validationReason?: string | null;
  apiMeta?: GeminiCallMeta;
}

export interface HeuristicEvaluationResult {
  summary: string;
  taskMismatch: TaskMismatchObservation | null;
  issues: UsabilityIssue[];
  scores: HeuristicScore[];
  executionMode: 'gemini' | 'fallback';
  fallbackReason?: string | null;
  apiMeta?: GeminiCallMeta;
}

export function getConfiguredModel(): string {
  return (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
}

/**
 * Explicit opt-in secondary model used ONLY when primary fails with an upstream
 * outage (HTTP 503/5xx) and GEMINI_FALLBACK_MODEL is explicitly configured by the
 * operator. Returns null by default so models are never switched silently.
 */
export function getConfiguredFallbackModel(): string | null {
  const raw = (process.env.GEMINI_FALLBACK_MODEL || '').trim();
  return raw ? raw : null;
}

export function isFastGeminiModel(model = getConfiguredModel()): boolean {
  return /flash-lite|lite/i.test(model);
}

export function getGeminiTimeoutMs(): number {
  const fallbackDefault = isFastGeminiModel() ? 25000 : 60000;
  const n = Number(process.env.GEMINI_TIMEOUT_MS || fallbackDefault);
  return Number.isFinite(n) ? Math.min(180000, Math.max(3000, Math.round(n))) : fallbackDefault;
}

export function getGeminiEvalTimeoutMs(): number {
  const fallbackDefault = isFastGeminiModel() ? 35000 : 75000;
  const n = Number(process.env.GEMINI_EVAL_TIMEOUT_MS || fallbackDefault);
  return Number.isFinite(n) ? Math.min(180000, Math.max(5000, Math.round(n))) : fallbackDefault;
}

export function supportsMinimalThinking(model = getConfiguredModel()): boolean {
  return /flash-lite|lite|gemini-helium/i.test(model);
}

export function getGeminiActionThinkingLevel(): 'minimal' | 'low' | 'medium' | 'high' {
  const override = process.env.GEMINI_ACTION_THINKING_LEVEL?.trim().toLowerCase();
  if (override === 'minimal' || override === 'low' || override === 'medium' || override === 'high') {
    return override;
  }
  return supportsMinimalThinking() ? 'minimal' : 'low';
}

export function getGeminiEvalThinkingLevel(): 'minimal' | 'low' | 'medium' | 'high' {
  const override = process.env.GEMINI_EVAL_THINKING_LEVEL?.trim().toLowerCase();
  if (override === 'minimal' || override === 'low' || override === 'medium' || override === 'high') {
    return override;
  }
  return 'low';
}

export function getGeminiMaxRetries(): number {
  const n = Number(process.env.GEMINI_MAX_RETRIES ?? 2);
  return Number.isFinite(n) ? Math.min(2, Math.max(0, Math.round(n))) : 2;
}

export function computePromptDigest(systemPrompt: string): string {
  const hash = crypto.createHash('sha256').update(systemPrompt).digest('hex').slice(0, 12);
  return `sha256:${hash} (${systemPrompt.length} chars)`;
}

const GENERIC_NOTE_RE =
  /^(?:clicking|opening|navigating|selecting|scrolling|checking|inspecting|viewing|going back|stopping|proceeding|continuing|following the task|next step|avoid error|click quickly|read page|no note|none|n\/a)\b[^.;,]{0,40}$/i;

export function isGroundedPersonaNote(note: string | null | undefined, persona: Persona): boolean {
  if (!note) return false;
  const clean = note.replace(/\s+/g, ' ').trim();
  if (clean.length < 18 || GENERIC_NOTE_RE.test(clean)) return false;

  const code = persona.code.toUpperCase();
  const hasPersonaCode = new RegExp(`\\b${code}\\b`, 'i').test(clean);
  if (code === 'P1') {
    return (
      hasPersonaCode ||
      /\b(first[- ]?time|beginner|new user|unfamiliar|never used|uncertain|clear label|step[- ]?by[- ]?step|guidance|help text|hesitat)\b/i.test(
        clean,
      )
    );
  }
  if (code === 'P2') {
    return (
      hasPersonaCode ||
      /\b(elderly|senior|older|small text|font|contrast|readab|eyestrain|visual|cautious|slow|careful|hesitat|legib|clutter)\b/i.test(
        clean,
      )
    );
  }
  if (code === 'P3') {
    return (
      hasPersonaCode ||
      /\b(impatient|skim|skip|lengthy|unnecessary|hurry|shortcut|jump straight|without reading|minimal click|waste time|quick(?:ly)? (?:jump|skip|scan|select|finish|compare))\b/i.test(
        clean,
      )
    );
  }
  if (code === 'P4') {
    return (
      hasPersonaCode ||
      /\b(non[- ]?native|second language|plain|simple english|simple language|jargon|idiom|abbreviation|unfamiliar word|terminology|re-?read|translat|complex wording|phras)\b/i.test(
        clean,
      )
    );
  }
  const tokens = `${persona.name} ${persona.behaviour}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 5);
  return hasPersonaCode || tokens.some((t) => clean.toLowerCase().includes(t));
}

export function isGroundedE3Note(note: string | null | undefined): boolean {
  if (!note) return false;
  const clean = note.replace(/\s+/g, ' ').trim();
  if (clean.length < 18 || GENERIC_NOTE_RE.test(clean)) return false;
  return /\b(working memory|short[- ]?term memory|bounded memory|disappear(?:ed|s)?|forgot|no longer visible|last 2 actions|patience threshold|abandon(?:ment)?|dead end|repeated error|reading friction|dense text|cryptic|abbreviation|missing placeholder|low[- ]?contrast|faint link|ambiguous (?:button|label)|cognitive load|rely(?:ing)? only on visible)\b/i.test(
    clean,
  );
}

export function isGeminiKeyConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && key.length > 10);
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';
let cachedClientTimeout = 0;

function getAiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY' || key.length <= 10) return null;
  const clientTimeout = Math.max(getGeminiTimeoutMs(), getGeminiEvalTimeoutMs()) + 5000;
  if (!cachedClient || cachedKey !== key || cachedClientTimeout !== clientTimeout) {
    cachedClient = new GoogleGenAI({
      apiKey: key,
      // Disable hidden SDK-level retries (default 5 attempts up to 60s) so real HTTP 429 quota
      // and latency errors surface cleanly without duplicate overlapping requests.
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        retryOptions: { attempts: 1 },
        timeout: clientTimeout,
      },
    });
    cachedKey = key;
    cachedClientTimeout = clientTimeout;
  }
  return cachedClient;
}

function readHeaderValue(headers: unknown, name: string): string | number | null {
  if (!headers || typeof headers !== 'object') return null;
  const getter = (headers as { get?: unknown }).get;
  if (typeof getter === 'function') {
    const val = (getter as (k: string) => unknown).call(headers, name) ?? (getter as (k: string) => unknown).call(headers, name.toLowerCase());
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  const rec = headers as Record<string, unknown>;
  for (const [k, v] of Object.entries(rec)) {
    if (k.toLowerCase() === name.toLowerCase()) {
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'number' && Number.isFinite(v)) return v;
    }
  }
  return null;
}

export function extractRetryWindow(err: unknown): string | null {
  const raw = err instanceof Error ? err.message : String(err);
  const msgMatch =
    raw.match(/retry\s+(?:in|after)\s+([0-9hms.\s]+?)(?:\.|,|;|\)|$)/i) ||
    raw.match(/"retryDelay"\s*:\s*"([^"]+)"/i) ||
    raw.match(/retry-after\s*[:=]\s*([0-9]+(?:\.[0-9]+)?s?)/i);
  if (msgMatch?.[1]) {
    const cleaned = msgMatch[1].trim().replace(/\.$/, '');
    if (cleaned) return cleaned;
  }
  if (err && typeof err === 'object') {
    const obj = err as { headers?: unknown; response?: { headers?: unknown } };
    const headerVal = readHeaderValue(obj.headers, 'retry-after') ?? readHeaderValue(obj.response?.headers, 'retry-after');
    if (typeof headerVal === 'string' && headerVal.trim()) {
      return /^\d+(?:\.\d+)?$/.test(headerVal.trim()) ? `${headerVal.trim()}s` : headerVal.trim();
    }
    if (typeof headerVal === 'number' && Number.isFinite(headerVal) && headerVal > 0) {
      return `${headerVal}s`;
    }
  }
  return null;
}

export function parseRetryWindowToMs(retryWindow: string | null | undefined): number {
  if (!retryWindow || !retryWindow.trim()) return 60_000;
  const raw = retryWindow.trim();
  const lower = raw.toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(lower)) {
    return Math.min(24 * 60 * 60 * 1000, Math.max(500, Math.round(Number(lower) * 1000)));
  }
  // Support RFC 7231 HTTP-date Retry-After headers (e.g. "Wed, 29 Dec 2026 16:05:00 GMT")
  if (/[a-z]{3},\s+\d{1,2}\s+[a-z]{3}\s+\d{4}/i.test(raw) || /^\d{4}-\d{2}-\d{2}t/i.test(raw)) {
    const parsedTs = Date.parse(raw);
    if (Number.isFinite(parsedTs)) {
      const delta = parsedTs - Date.now();
      return Math.min(24 * 60 * 60 * 1000, Math.max(500, delta));
    }
  }
  let totalMs = 0;
  const h = lower.match(/(\d+(?:\.\d+)?)\s*h/);
  const m = lower.match(/(\d+(?:\.\d+)?)\s*m(?!s)/);
  const s = lower.match(/(\d+(?:\.\d+)?)\s*s/);
  const ms = lower.match(/(\d+(?:\.\d+)?)\s*ms/);
  if (h) totalMs += Number(h[1]) * 3_600_000;
  if (m) totalMs += Number(m[1]) * 60_000;
  if (s) totalMs += Number(s[1]) * 1_000;
  if (ms) totalMs += Number(ms[1]);
  if (totalMs <= 0 || !Number.isFinite(totalMs)) return 60_000;
  return Math.min(24 * 60 * 60 * 1000, Math.max(500, Math.round(totalMs)));
}

function formatRemainingWindow(ms: number): string {
  const sec = Math.max(1, Math.ceil(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return remSec ? `${min}m${remSec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin ? `${hr}h${remMin}m` : `${hr}h`;
}

let geminiCooldownState: {
  untilMs: number;
  retryWindow: string | null;
  reason: string | null;
} = {
  untilMs: 0,
  retryWindow: null,
  reason: null,
};

export function recordGeminiRateLimit(retryWindow: string | null | undefined, reason?: string | null): void {
  const durationMs = parseRetryWindowToMs(retryWindow);
  const untilMs = Date.now() + durationMs;
  if (untilMs > geminiCooldownState.untilMs) {
    geminiCooldownState = {
      untilMs,
      retryWindow: retryWindow || formatRemainingWindow(durationMs),
      reason:
        reason ||
        `Gemini API quota or rate limit active (HTTP 429). Retry window: ${retryWindow || formatRemainingWindow(durationMs)}.`,
    };
  }
}

export function getActiveGeminiCooldown(): {
  active: boolean;
  retryAt: number | null;
  remainingMs: number;
  retryWindow: string | null;
  reason: string | null;
} {
  const remainingMs = geminiCooldownState.untilMs - Date.now();
  if (remainingMs <= 0) {
    if (geminiCooldownState.untilMs !== 0) {
      geminiCooldownState = { untilMs: 0, retryWindow: null, reason: null };
    }
    return { active: false, retryAt: null, remainingMs: 0, retryWindow: null, reason: null };
  }
  return {
    active: true,
    retryAt: geminiCooldownState.untilMs,
    remainingMs,
    retryWindow: formatRemainingWindow(remainingMs),
    reason: geminiCooldownState.reason,
  };
}

export function resetGeminiCooldownForTesting(): void {
  geminiCooldownState = { untilMs: 0, retryWindow: null, reason: null };
}

function extractHttpStatus(err: unknown): number | null {
  if (err && typeof err === 'object') {
    const rec = err as { status?: unknown; statusCode?: unknown; response?: { status?: unknown }; error?: { code?: unknown; status?: unknown } };
    for (const candidate of [rec.status, rec.statusCode, rec.response?.status, rec.error?.code]) {
      if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 100 && candidate <= 599) {
        return candidate;
      }
    }
    const statusName = typeof rec.error?.status === 'string' ? rec.error.status.toUpperCase() : '';
    if (statusName === 'UNAVAILABLE') return 503;
    if (statusName === 'DEADLINE_EXCEEDED') return 504;
    if (statusName === 'RESOURCE_EXHAUSTED') return 429;
    if (statusName === 'UNAUTHENTICATED') return 401;
    if (statusName === 'PERMISSION_DENIED') return 403;
    if (statusName === 'INTERNAL') return 500;
  }
  const raw = err instanceof Error ? err.message : String(err);
  const m = raw.match(/\b(?:HTTP|status(?:\s+code)?)\s*[:=]?\s*([45]\d{2})\b/i) || raw.match(/\b(429|401|403|500|502|503|504)\b/);
  if (m?.[1]) return Number(m[1]);
  if (/\bUNAVAILABLE\b/.test(raw)) return 503;
  if (/\bDEADLINE_EXCEEDED\b/.test(raw)) return 504;
  return null;
}

function sanitizeProviderErrorDetail(err: unknown): string | null {
  let detail = '';
  if (err && typeof err === 'object') {
    const rec = err as { error?: unknown; body?: unknown; message?: unknown };
    if (typeof rec.error === 'string') detail = rec.error;
    else if (rec.error && typeof rec.error === 'object' && typeof (rec.error as { message?: unknown }).message === 'string') {
      detail = String((rec.error as { message?: unknown }).message);
    } else if (typeof rec.body === 'string') detail = rec.body;
    else if (typeof rec.message === 'string') detail = rec.message;
  } else {
    detail = String(err ?? '');
  }
  const cleaned = detail
    .replace(/AIza[0-9A-Za-z\-_]{12,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-_.]+/gi, 'Bearer [REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 220) : null;
}

export function classifyGeminiError(err: unknown): {
  code: string;
  message: string;
  retryable: boolean;
  retryWindow?: string | null;
  httpStatus?: number | null;
  providerError?: string | null;
} {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  const httpStatus = extractHttpStatus(err);
  const providerError = sanitizeProviderErrorDetail(err);
  const retryWindow = extractRetryWindow(err);

  if (
    httpStatus === 429 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('requests per day')
  ) {
    const detail = retryWindow ? ` Retry window: ${retryWindow}.` : '';
    return {
      code: 'QUOTA_EXHAUSTED',
      message: `Gemini API quota or rate limit exceeded (HTTP 429).${detail} Switched immediately to Deterministic Fallback using live Playwright DOM inspection.`,
      retryable: false,
      retryWindow,
      httpStatus: 429,
      providerError,
    };
  }
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('403') ||
    lower.includes('permission_denied') ||
    lower.includes('401')
  ) {
    return {
      code: 'API_KEY_INVALID',
      message: `Gemini API key is invalid or unauthorized${httpStatus ? ` (HTTP ${httpStatus})` : ''}. Verify GEMINI_API_KEY in Settings > Secrets. Switched to Deterministic Fallback.`,
      retryable: false,
      retryWindow: null,
      httpStatus,
      providerError,
    };
  }
  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('etimedout') || lower.includes('deadline')) {
    return {
      code: 'TIMEOUT',
      message: `Gemini request timed out (${raw.match(/(\d+ms)/)?.[1] || 'configured limit'}). Switched to Deterministic Fallback using live Playwright DOM inspection.`,
      retryable: true,
      retryWindow: null,
      httpStatus,
      providerError,
    };
  }
  if (
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('fetch failed') ||
    lower.includes('socket hang up') ||
    lower.includes('network') ||
    lower.includes('und_err')
  ) {
    return {
      code: 'NETWORK_ERROR',
      message: `Gemini network/connection failure (${providerError || raw.slice(0, 140)}). Switched to Deterministic Fallback using live Playwright DOM inspection.`,
      retryable: true,
      retryWindow: null,
      httpStatus,
      providerError,
    };
  }
  if (
    lower.includes('malformed json') ||
    lower.includes('invalid json') ||
    lower.includes('invalid api response') ||
    lower.includes('empty response') ||
    lower.includes('unexpected token')
  ) {
    return {
      code: 'INVALID_RESPONSE',
      message: `Gemini returned an invalid API response (${providerError || raw.slice(0, 140)}). Switched to Deterministic Fallback.`,
      retryable: true,
      retryWindow: null,
      httpStatus,
      providerError,
    };
  }
  if (
    (httpStatus !== null && httpStatus >= 500 && httpStatus <= 599) ||
    lower.includes('503') ||
    lower.includes('502') ||
    lower.includes('500') ||
    lower.includes('504') ||
    lower.includes('unavailable') ||
    lower.includes('internal server error')
  ) {
    const codeLabel = httpStatus ? `HTTP ${httpStatus}` : 'HTTP 5xx';
    const detailSuffix = providerError ? `: ${providerError}` : '.';
    return {
      code: 'UPSTREAM_ERROR',
      message: `Gemini service temporarily unavailable (${codeLabel})${detailSuffix}`,
      retryable: true,
      retryWindow,
      httpStatus,
      providerError,
    };
  }
  return {
    code: 'GEMINI_ERROR',
    message: `Gemini request failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}: ${providerError || raw.slice(0, 200)}`,
    retryable: false,
    retryWindow: null,
    httpStatus,
    providerError,
  };
}

export function computeRetryDelayMs(params: {
  attempt: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  retryWindow?: string | null;
  jitterFn?: () => number;
}): number {
  const base = Math.max(0, params.baseDelayMs ?? 750);
  const maxDelay = Math.max(base, params.maxDelayMs ?? 8000);
  if (base === 0 && !params.retryWindow) return 0;

  let delay = Math.min(maxDelay, base * Math.pow(2, Math.max(0, params.attempt)));
  if (params.retryWindow) {
    const hintedMs = parseRetryWindowToMs(params.retryWindow);
    if (Number.isFinite(hintedMs) && hintedMs > 0) {
      delay = Math.min(maxDelay, Math.max(delay, hintedMs));
    }
  }
  const jitterSource = params.jitterFn ? params.jitterFn() : Math.random();
  const clampedJitter = Math.min(1, Math.max(0, Number.isFinite(jitterSource) ? jitterSource : 0));
  return Math.min(maxDelay, Math.round(delay + delay * 0.25 * clampedJitter));
}

async function runAttemptWithAbort<T>(
  executor: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  let timer: NodeJS.Timeout | undefined;
  const onOuterAbort = () => {
    controller.abort(outerSignal?.reason || new Error('Request cancelled by caller.'));
  };

  if (outerSignal?.aborted) {
    throw new Error('Request cancelled by caller.');
  }
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    return await Promise.race([
      executor(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          const err = new Error(`Request timed out after ${timeoutMs}ms`);
          controller.abort(err);
          reject(err);
        }, timeoutMs);
      }),
    ]);
  } catch (err) {
    if (timedOut) {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
    // Ensure the underlying fetch is cancelled before any retry can start
    if (!controller.signal.aborted) {
      controller.abort();
    }
  }
}

function recoverJsonObject<T>(rawText: string | undefined): T | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(withoutFences) as T;
  } catch {
    const start = withoutFences.indexOf('{');
    const end = withoutFences.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(withoutFences.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function mapErrorCodeToApiStatus(code: string): GeminiApiStatus {
  switch (code) {
    case 'QUOTA_EXHAUSTED':
      return 'rate_limited';
    case 'TIMEOUT':
      return 'timeout';
    case 'NETWORK_ERROR':
      return 'network_error';
    case 'INVALID_RESPONSE':
    case 'INVALID_JSON':
      return 'invalid_response';
    case 'API_KEY_INVALID':
    case 'NO_API_KEY':
      return 'auth_error';
    case 'UPSTREAM_ERROR':
      return 'upstream_error';
    default:
      return 'error';
  }
}

function mapErrorCodeToSource(code: string): GeminiAttemptRecord['errorSource'] {
  switch (code) {
    case 'UPSTREAM_ERROR':
      return 'upstream';
    case 'INVALID_RESPONSE':
    case 'INVALID_JSON':
    case 'GEMINI_ERROR':
      return 'application';
    case 'NETWORK_ERROR':
    case 'TIMEOUT':
    case 'SESSION_DEADLINE':
      return 'network';
    case 'QUOTA_EXHAUSTED':
      return 'quota';
    case 'API_KEY_INVALID':
    case 'NO_API_KEY':
      return 'auth';
    case 'CANCELLED':
      return 'cancelled';
    default:
      return 'application';
  }
}

export async function executeGeminiJsonWithPolicy<T>(params: {
  executor: (signal: AbortSignal) => Promise<{ output_text?: string | null }>;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  maxDelayMs?: number;
  jitterFn?: () => number;
  retryOnLongTimeout?: boolean;
  deadlineAtMs?: number;
  model?: string;
  stage?: 'action' | 'evaluation';
  signal?: AbortSignal;
}): Promise<
  | { data: T; apiMeta: GeminiCallMeta; attemptsMade: number }
  | { error: string; code: string; apiMeta: GeminiCallMeta; attemptsMade: number }
> {
  const maxRetries = Math.min(2, Math.max(0, Math.round(params.maxRetries ?? getGeminiMaxRetries())));
  const baseTimeoutMs = params.timeoutMs ?? getGeminiTimeoutMs();
  const retryBaseDelayMs = params.retryBaseDelayMs ?? 550;
  const maxDelayMs = params.maxDelayMs ?? 6000;
  const retryOnLongTimeout = params.retryOnLongTimeout ?? process.env.GEMINI_RETRY_ON_TIMEOUT === 'true';
  const model = params.model ?? getConfiguredModel();
  const stage = params.stage ?? 'action';

  let lastError: {
    code: string;
    message: string;
    retryWindow?: string | null;
    httpStatus?: number | null;
    providerError?: string | null;
  } = {
    code: 'UNKNOWN',
    message: 'Gemini call failed.',
    retryWindow: null,
    httpStatus: null,
    providerError: null,
  };
  const callStarted = Date.now();
  let attemptsMade = 0;
  let totalRetryDelayMs = 0;
  const attempts: GeminiAttemptRecord[] = [];
  const effectiveMaxDelayMs = stage === 'action' ? Math.min(maxDelayMs, 4500) : maxDelayMs;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (params.signal?.aborted) {
      return {
        code: 'CANCELLED',
        error: 'Gemini request cancelled because the experiment was stopped.',
        attemptsMade,
        apiMeta: {
          attempted: attemptsMade > 0,
          succeeded: false,
          status: 'error',
          error: 'Experiment stopped before Gemini request completed.',
          retryWindow: null,
          latencyMs: Date.now() - callStarted,
          retryDelayMs: totalRetryDelayMs,
          model,
          httpStatus: null,
          providerError: null,
          retryCount: Math.max(0, attemptsMade - 1),
          stage,
          attempts,
        },
      };
    }

    let attemptTimeoutMs = baseTimeoutMs;
    if (params.deadlineAtMs != null) {
      const remainingMs = params.deadlineAtMs - Date.now();
      if (remainingMs <= 100) {
        return {
          code: 'SESSION_DEADLINE',
          error: 'Session deadline reached before Gemini request could run.',
          attemptsMade,
          apiMeta: {
            attempted: attemptsMade > 0,
            succeeded: false,
            status: 'timeout',
            error: 'Session deadline reached before Gemini request could run.',
            retryWindow: null,
            latencyMs: Date.now() - callStarted,
            retryDelayMs: totalRetryDelayMs,
            model,
            httpStatus: lastError.httpStatus ?? null,
            providerError: lastError.providerError ?? null,
            retryCount: Math.max(0, attemptsMade - 1),
            stage,
            attempts,
          },
        };
      }
      attemptTimeoutMs = Math.max(100, Math.min(baseTimeoutMs, remainingMs));
    }

    attemptsMade += 1;
    const attemptStarted = Date.now();
    let networkLatencyMs: number | null = null;
    let parseMs: number | null = null;
    try {
      const networkStart = Date.now();
      const interaction = await runAttemptWithAbort(params.executor, attemptTimeoutMs, params.signal);
      networkLatencyMs = Date.now() - networkStart;
      const parseStart = Date.now();
      const rawText = interaction?.output_text;
      if (typeof rawText !== 'string' || !rawText.trim()) {
        parseMs = Date.now() - parseStart;
        throw new Error('Invalid API response: empty response body from Gemini.');
      }
      const parsed = recoverJsonObject<T>(rawText);
      if (!parsed || typeof parsed !== 'object') {
        parseMs = Date.now() - parseStart;
        throw new Error('Invalid API response: malformed JSON returned by Gemini.');
      }
      parseMs = Date.now() - parseStart;
      attempts.push({
        attempt: attemptsMade,
        model,
        stage,
        status: 'ok',
        httpStatus: 200,
        latencyMs: Date.now() - attemptStarted,
        networkLatencyMs,
        parseMs,
        retryDelayAfterMs: null,
        error: null,
        timestamp: new Date(attemptStarted).toISOString(),
        errorSource: 'none',
      });
      return {
        data: parsed,
        attemptsMade,
        apiMeta: {
          attempted: true,
          succeeded: true,
          status: 'ok',
          error: null,
          retryWindow: null,
          latencyMs: Date.now() - callStarted,
          networkLatencyMs,
          parseMs,
          retryDelayMs: totalRetryDelayMs,
          model,
          httpStatus: 200,
          providerError: null,
          retryCount: Math.max(0, attemptsMade - 1),
          stage,
          attempts,
        },
      };
    } catch (err) {
      if (params.signal?.aborted) {
        attempts.push({
          attempt: attemptsMade,
          model,
          stage,
          status: 'error',
          httpStatus: null,
          latencyMs: Date.now() - attemptStarted,
          networkLatencyMs,
          parseMs,
          retryDelayAfterMs: null,
          error: 'Experiment stopped before Gemini request completed.',
          timestamp: new Date(attemptStarted).toISOString(),
          errorSource: 'cancelled',
        });
        return {
          code: 'CANCELLED',
          error: 'Gemini request cancelled because the experiment was stopped.',
          attemptsMade,
          apiMeta: {
            attempted: true,
            succeeded: false,
            status: 'error',
            error: 'Experiment stopped before Gemini request completed.',
            retryWindow: null,
            latencyMs: Date.now() - callStarted,
            retryDelayMs: totalRetryDelayMs,
            model,
            httpStatus: null,
            providerError: null,
            retryCount: Math.max(0, attemptsMade - 1),
            stage,
            attempts,
          },
        };
      }

      const classified = classifyGeminiError(err);
      lastError = {
        code: classified.code,
        message: classified.message,
        retryWindow: classified.retryWindow ?? null,
        httpStatus: classified.httpStatus ?? null,
        providerError: classified.providerError ?? null,
      };
      if (classified.code === 'QUOTA_EXHAUSTED') {
        recordGeminiRateLimit(classified.retryWindow ?? null, classified.message);
      }

      const attemptRecord: GeminiAttemptRecord = {
        attempt: attemptsMade,
        model,
        stage,
        status: mapErrorCodeToApiStatus(classified.code),
        httpStatus: classified.httpStatus ?? null,
        latencyMs: Date.now() - attemptStarted,
        networkLatencyMs,
        parseMs,
        retryDelayAfterMs: null,
        error: classified.message.slice(0, 240),
        timestamp: new Date(attemptStarted).toISOString(),
        errorSource: mapErrorCodeToSource(classified.code),
      };
      attempts.push(attemptRecord);

      // Avoid stacking a second full wait after a long timeout unless explicitly opted in
      const skipLongTimeoutRetry = classified.code === 'TIMEOUT' && baseTimeoutMs > 20000 && !retryOnLongTimeout;
      if (!classified.retryable || skipLongTimeoutRetry || attempt === maxRetries) {
        break;
      }

      const delayMs = computeRetryDelayMs({
        attempt,
        baseDelayMs: retryBaseDelayMs,
        maxDelayMs: effectiveMaxDelayMs,
        retryWindow: classified.retryWindow ?? null,
        jitterFn: params.jitterFn,
      });

      // Respect session deadline before sleeping for a retry
      if (params.deadlineAtMs != null && params.deadlineAtMs - Date.now() <= delayMs + 500) {
        lastError = {
          code: 'SESSION_DEADLINE',
          message: `${classified.message} Retry skipped because session deadline is too close.`,
          retryWindow: classified.retryWindow ?? null,
          httpStatus: classified.httpStatus ?? null,
          providerError: classified.providerError ?? null,
        };
        break;
      }

      attemptRecord.retryDelayAfterMs = delayMs;
      totalRetryDelayMs += delayMs;

      if (delayMs > 0) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, delayMs);
          if (params.signal) {
            params.signal.addEventListener(
              'abort',
              () => {
                clearTimeout(t);
                resolve();
              },
              { once: true },
            );
          }
        });
      }
      if (params.signal?.aborted) {
        return {
          code: 'CANCELLED',
          error: 'Gemini request cancelled during retry backoff.',
          attemptsMade,
          apiMeta: {
            attempted: true,
            succeeded: false,
            status: 'error',
            error: 'Experiment stopped during Gemini retry backoff.',
            retryWindow: null,
            latencyMs: Date.now() - callStarted,
            retryDelayMs: totalRetryDelayMs,
            model,
            httpStatus: lastError.httpStatus ?? null,
            providerError: lastError.providerError ?? null,
            retryCount: Math.max(0, attemptsMade - 1),
            stage,
            attempts,
          },
        };
      }
    }
  }

  return {
    error: lastError.message,
    code: lastError.code,
    attemptsMade,
    apiMeta: {
      attempted: true,
      succeeded: false,
      status: lastError.code === 'SESSION_DEADLINE' ? 'timeout' : mapErrorCodeToApiStatus(lastError.code),
      error: lastError.message,
      retryWindow: lastError.retryWindow ?? null,
      latencyMs: Date.now() - callStarted,
      retryDelayMs: totalRetryDelayMs,
      model,
      httpStatus: lastError.httpStatus ?? null,
      providerError: lastError.providerError ?? null,
      retryCount: Math.max(0, attemptsMade - 1),
      stage,
      attempts,
    },
  };
}

const inFlightGeminiRequests = new Map<string, Promise<{ data: unknown; apiMeta: GeminiCallMeta } | { error: string; code: string; apiMeta: GeminiCallMeta }>>();

export function getInFlightGeminiRequestCount(): number {
  return inFlightGeminiRequests.size;
}

async function callGeminiJson<T>(params: {
  systemInstruction: string;
  input: string;
  schema: Record<string, unknown>;
  timeoutMs?: number;
  maxRetries?: number;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
  deadlineAtMs?: number;
  stage?: 'action' | 'evaluation';
  signal?: AbortSignal;
}): Promise<{ data: T; apiMeta: GeminiCallMeta } | { error: string; code: string; apiMeta: GeminiCallMeta }> {
  const model = getConfiguredModel();
  const stage = params.stage ?? 'action';
  const ai = getAiClient();
  if (!ai) {
    const msg = 'GEMINI_API_KEY is not configured. Using clearly labelled deterministic fallback mode.';
    return {
      code: 'NO_API_KEY',
      error: msg,
      apiMeta: {
        attempted: false,
        succeeded: false,
        status: 'auth_error',
        error: msg,
        retryWindow: null,
        latencyMs: null,
        model,
        httpStatus: null,
        providerError: null,
        retryCount: 0,
        stage,
      },
    };
  }

  // Respect active global HTTP 429 rate-limit window — never fire repeated calls during cooldown
  const cooldown = getActiveGeminiCooldown();
  if (cooldown.active) {
    const msg = `Gemini HTTP 429 rate-limit cooldown active (${cooldown.retryWindow} remaining). Skipped API call to avoid repeated quota errors; switched immediately to Deterministic Fallback.`;
    return {
      code: 'QUOTA_EXHAUSTED',
      error: msg,
      apiMeta: {
        attempted: false,
        succeeded: false,
        status: 'rate_limited',
        error: msg,
        retryWindow: cooldown.retryWindow,
        latencyMs: null,
        model,
        httpStatus: 429,
        providerError: cooldown.reason ?? null,
        retryCount: 0,
        stage,
      },
    };
  }

  // Deduplicate identical concurrent in-flight requests so upstream 503/slow spikes never trigger double calls
  const dedupKey = crypto
    .createHash('sha256')
    .update(`${model}|${stage}|${params.thinkingLevel ?? ''}|${params.systemInstruction}|${params.input}`)
    .digest('hex');
  const existingFlight = inFlightGeminiRequests.get(dedupKey);
  if (existingFlight && !params.signal?.aborted) {
    return (await existingFlight) as { data: T; apiMeta: GeminiCallMeta } | { error: string; code: string; apiMeta: GeminiCallMeta };
  }

  const timeoutMs = params.timeoutMs ?? getGeminiTimeoutMs();
  const runModelRequest = (targetModel: string, maxRetriesForModel: number) =>
    executeGeminiJsonWithPolicy<T>({
      timeoutMs,
      maxRetries: maxRetriesForModel,
      deadlineAtMs: params.deadlineAtMs,
      model: targetModel,
      stage,
      signal: params.signal,
      executor: (signal) =>
        ai.interactions.create(
          {
            model: targetModel,
            system_instruction: params.systemInstruction,
            input: params.input,
            ...(params.thinkingLevel ? { generation_config: { thinking_level: params.thinkingLevel } } : {}),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: params.schema,
            },
            store: false,
          },
          { signal, maxRetries: 0, timeout: timeoutMs } as unknown as Parameters<typeof ai.interactions.create>[1],
        ),
    });

  const flight = (async (): Promise<
    { data: T; apiMeta: GeminiCallMeta } | { error: string; code: string; apiMeta: GeminiCallMeta }
  > => {
    const primaryRes = await runModelRequest(model, params.maxRetries ?? getGeminiMaxRetries());
    primaryRes.apiMeta.primaryModel = model;
    primaryRes.apiMeta.modelSwitched = false;
    primaryRes.apiMeta.modelSwitchReason = null;

    // Explicit opt-in secondary model policy: only when GEMINI_FALLBACK_MODEL is explicitly
    // configured, distinct from primary, primary failed with upstream 5xx/503 outage, and
    // sufficient deadline remains for a single documented fallback attempt.
    const explicitFallbackModel = getConfiguredFallbackModel();
    const canTryFallbackModel =
      'error' in primaryRes &&
      primaryRes.code === 'UPSTREAM_ERROR' &&
      !params.signal?.aborted &&
      Boolean(explicitFallbackModel) &&
      explicitFallbackModel !== model &&
      (params.deadlineAtMs == null || params.deadlineAtMs - Date.now() >= 3000);

    if (!canTryFallbackModel || !explicitFallbackModel) {
      return primaryRes;
    }

    const switchReason = `Primary model "${model}" exhausted retries with HTTP ${primaryRes.apiMeta.httpStatus ?? 503} (${primaryRes.code}); attempted explicitly configured GEMINI_FALLBACK_MODEL "${explicitFallbackModel}".`;
    const secondaryRes = await runModelRequest(explicitFallbackModel, 0);
    const mergedAttempts = [...(primaryRes.apiMeta.attempts ?? []), ...(secondaryRes.apiMeta.attempts ?? [])];
    const mergedLatencyMs = (primaryRes.apiMeta.latencyMs ?? 0) + (secondaryRes.apiMeta.latencyMs ?? 0);
    const mergedRetryDelayMs = (primaryRes.apiMeta.retryDelayMs ?? 0) + (secondaryRes.apiMeta.retryDelayMs ?? 0);
    secondaryRes.apiMeta.primaryModel = model;
    secondaryRes.apiMeta.modelSwitched = true;
    secondaryRes.apiMeta.modelSwitchReason = switchReason;
    secondaryRes.apiMeta.attempts = mergedAttempts;
    secondaryRes.apiMeta.latencyMs = mergedLatencyMs;
    secondaryRes.apiMeta.retryDelayMs = mergedRetryDelayMs;
    secondaryRes.apiMeta.retryCount = Math.max(0, mergedAttempts.length - 1);
    return secondaryRes;
  })();

  if (!params.signal) {
    inFlightGeminiRequests.set(dedupKey, flight as Promise<{ data: unknown; apiMeta: GeminiCallMeta } | { error: string; code: string; apiMeta: GeminiCallMeta }>);
  }
  try {
    return await flight;
  } finally {
    if (!params.signal) {
      inFlightGeminiRequests.delete(dedupKey);
    }
  }
}

export function buildPersonaConditionSystemPrompt(persona: Persona, condition: ExperimentCondition): string {
  const condInfo = EXPERIMENT_CONDITIONS[condition];
  const sharedTaskRules = [
    'RULES:',
    '- Stay on the task; ignore footer newsletter inputs and avoid Back/Home/Cancel/brand links once on the target page.',
    '- Registration: prefer matching event Register/RSVP controls; verify confirmation text (never assume a button click succeeded); fix validation errors using dummy values only (Alex Rivera, alex.rivera@example.edu, 5550104200, CS, STU-2026-042).',
    '- Safety: never enter real data, add to cart, purchase, bypass auth, or solve CAPTCHAs.',
    '- Scrolling & sections: before scrolling, inspect ACTIVE SECTION, VIEWPORT TEXT, and SECTIONS. After clicking a table-of-contents or section anchor link, read ACTIVE SECTION / VIEWPORT TEXT directly instead of scrolling blindly. Do not repeat scrolling if requested content is already visible or prior scroll revealed no new content.',
    '- Domain check: if site domain cannot support task, stop (taskAppearsComplete=false) and explain Task-Website Mismatch in shouldStopReason.',
    '- Honesty: set taskAppearsComplete=true only with visible DOM confirmation evidence. Return strict JSON.',
  ];

  if (condition === 'E1') {
    return [
      'Autonomous web usability testing agent under E1 (Baseline). No persona constraints active; act objectively using only visible DOM elements.',
      ...sharedTaskRules,
    ].join('\n');
  }

  const lines = [
    `Simulate a human participant under ${condInfo.title}.`,
    `Persona: ${persona.code} — ${persona.name} (Age ${persona.age}, Experience: ${persona.experience}, Language: ${persona.languageFluency}).`,
    `Traits (1–10): Patience ${persona.patience}, Memory ${persona.memory}, Visual ability ${persona.visualAbility}.`,
    `Behaviour: ${persona.behaviour}`,
    `Profile: ${persona.profile}`,
    `Cognitive Characteristics: ${persona.cognitiveCharacteristics.join(' | ')}`,
    `Interaction Preferences: ${persona.interactionPreferences.join(' | ')}`,
    `Behavioural Rules: ${persona.behaviouralRules.join(' | ')}`,
    `Decision Strategy: ${persona.decisionStrategy}`,
    `Task Execution Strategy: ${persona.taskExecutionStrategy}`,
  ];

  if (condition === 'E3') {
    lines.push(
      'ADDITIONAL E3 HUMAN CONSTRAINTS ACTIVE:',
      '- Bounded Working Memory: Only rely on information visible on the current page and the last 2 actions; express uncertainty if instructions disappeared.',
      '- Patience Threshold: If you encounter repeated errors, unclear jargon, or dead ends, seriously consider stopping safely and documenting abandonment.',
      '- Perceptual & Reading Friction: Actively flag dense text, cryptic abbreviations (like SID), missing placeholders, low-contrast/faint links, or ambiguous button labels.',
    );
  }

  lines.push(...sharedTaskRules);
  return lines.join('\n');
}

const VALID_ACTIONS = new Set<ActionType>([
  'navigate',
  'click',
  'type',
  'search',
  'scroll',
  'select',
  'press',
  'wait',
  'inspect',
  'go_back',
  'stop',
]);

export function validateAgentDecision(
  decision: AgentDecision,
  snapshot: PageSnapshot,
): { valid: boolean; reason: string | null; decision: AgentDecision } {
  const byRef = new Map(snapshot.interactiveElements.map((el) => [el.refId, el]));
  const target = decision.targetRefId ? byRef.get(decision.targetRefId) : undefined;

  if (!VALID_ACTIONS.has(decision.actionType)) {
    return {
      valid: false,
      reason: `Unsupported action type "${decision.actionType}".`,
      decision: {
        ...decision,
        actionType: 'inspect',
        targetRefId: null,
        validationRejected: true,
        validationReason: `Unsupported action type "${decision.actionType}".`,
      },
    };
  }

  if (decision.actionType === 'click' || decision.actionType === 'type' || decision.actionType === 'select') {
    if (!decision.targetRefId || !target) {
      return {
        valid: false,
        reason: `Action "${decision.actionType}" referenced unknown or missing DOM element "${decision.targetRefId || 'null'}".`,
        decision: {
          ...decision,
          actionType: 'inspect',
          targetRefId: null,
          validationRejected: true,
          validationReason: `Element reference "${decision.targetRefId || 'null'}" not found in current DOM snapshot.`,
        },
      };
    }
    if (target.disabled) {
      return {
        valid: false,
        reason: `Target element "${target.text || target.refId}" is disabled.`,
        decision: {
          ...decision,
          actionType: 'inspect',
          targetRefId: null,
          validationRejected: true,
          validationReason: `Target element "${target.text || target.refId}" is disabled.`,
        },
      };
    }
    const labelText = `${target.text || ''} ${target.ariaLabel || ''} ${target.title || ''} ${decision.targetDescription || ''}`;
    if (decision.actionType === 'click' && UNSAFE_ECOMMERCE_ACTION_RE.test(labelText)) {
      return {
        valid: false,
        reason: `Blocked unsafe click target "${target.text || decision.targetDescription}" (cart/checkout/purchase/login policy).`,
        decision: {
          ...decision,
          actionType: 'stop',
          targetRefId: null,
          taskAppearsComplete: false,
          completionEvidence: null,
          shouldStopReason: `Safety validator blocked unsafe action on "${target.text || decision.targetDescription}".`,
          validationRejected: true,
          validationReason: `Blocked unsafe click target "${target.text || decision.targetDescription}".`,
        },
      };
    }
    if (decision.actionType === 'select' && target.options?.length && decision.inputValue) {
      const wanted = decision.inputValue.trim().toLowerCase();
      const matched = target.options.find((o) => o.trim().toLowerCase() === wanted || o.trim().toLowerCase().includes(wanted));
      if (!matched) {
        return {
          valid: false,
          reason: `Select option "${decision.inputValue}" is not available on "${target.text || target.refId}".`,
          decision: {
            ...decision,
            actionType: 'inspect',
            targetRefId: null,
            validationRejected: true,
            validationReason: `Select option "${decision.inputValue}" not in rendered <option> list.`,
          },
        };
      }
      decision = { ...decision, inputValue: matched };
    }
  }

  if (decision.actionType === 'search') {
    const query = (decision.inputValue || '').trim();
    const { searchInput } = findSearchControls(snapshot.interactiveElements);
    const searchEl = target && (target.tag === 'input' || target.role === 'searchbox' || target.role === 'combobox') ? target : searchInput;
    if (!searchEl) {
      return {
        valid: false,
        reason: 'Search action requested, but no visible search input exists in the current DOM snapshot.',
        decision: {
          ...decision,
          actionType: 'inspect',
          targetRefId: null,
          validationRejected: true,
          validationReason: 'No visible search input detected for "search" action.',
        },
      };
    }
    if (!query) {
      return {
        valid: false,
        reason: 'Search action requested with an empty query.',
        decision: {
          ...decision,
          actionType: 'inspect',
          targetRefId: null,
          validationRejected: true,
          validationReason: 'Empty query rejected for "search" action.',
        },
      };
    }
    decision = { ...decision, targetRefId: searchEl.refId, inputValue: query };
  }

  if (decision.actionType === 'navigate') {
    const urlStr = (decision.inputValue || '').trim();
    if (!/^https?:\/\//i.test(urlStr)) {
      return {
        valid: false,
        reason: `Rejected unsafe or malformed navigation URL "${urlStr || '(empty)'}".`,
        decision: {
          ...decision,
          actionType: 'inspect',
          targetRefId: null,
          validationRejected: true,
          validationReason: `Invalid navigation URL "${urlStr || '(empty)'}".`,
        },
      };
    }
  }

  return { valid: true, reason: null, decision };
}

export interface ActionProgressAnalysis {
  consecutiveScrolls: number;
  consecutiveSameAnchorClicks: number;
  repeatedUnchangedSearches: number;
  repeatedUnchangedClicks: number;
  hasRelevantActiveSection: boolean;
  scrollAtBottom: boolean;
  lastScrollStalled: boolean;
  reasonKind:
    | 'none'
    | 'repeated_scroll_stalled'
    | 'repeated_scroll_content_visible'
    | 'repeated_scroll_no_progress'
    | 'repeated_same_anchor'
    | 'repeated_unchanged_search'
    | 'repeated_unchanged_click';
  shouldWarn: boolean;
  shouldHalt: boolean;
  warningMessage: string | null;
  haltReason: string | null;
}

function getNormalizedHash(urlStr?: string | null): string {
  if (!urlStr) return '';
  const idx = urlStr.indexOf('#');
  if (idx === -1) return '';
  return urlStr.slice(idx + 1).trim().toLowerCase();
}

export function analyzeActionProgress(params: {
  taskDescription: string;
  snapshot: PageSnapshot;
  history: ExperimentAction[];
  taskIntent?: TaskIntentInfo;
}): ActionProgressAnalysis {
  const { taskDescription, snapshot, history } = params;
  const intent = params.taskIntent || detectTaskIntent(taskDescription);
  const subjectKeywords = tokenizeKeywords(taskDescription).filter((t) => !INFO_TASK_META_WORDS.has(t));

  // Count consecutive trailing scroll actions
  let consecutiveScrolls = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].actionType === 'scroll') consecutiveScrolls += 1;
    else break;
  }

  // Detect stalled scroll from recent scroll observations (unchanged offset / no new content / no new heading)
  const recentScrolls = history.slice(-Math.max(1, consecutiveScrolls)).filter((h) => h.actionType === 'scroll');
  const lastScrollObs = recentScrolls.length > 0 ? (recentScrolls[recentScrolls.length - 1].observation || '') : '';
  const lastScrollStalled = /no new content|scroll position unchanged|reached bottom/i.test(lastScrollObs);
  const scrollAtBottom =
    snapshot.scrollHeight > 0 &&
    snapshot.scrollY + (snapshot.viewportHeight || 720) >= snapshot.scrollHeight - 40;

  // Check if recent scroll revealed genuinely new section headings or listings
  const scrolledWithoutNewSection =
    recentScrolls.length >= 2 &&
    recentScrolls.slice(-2).every((s) => /same section|no new heading|no new content|unchanged/i.test(s.observation || ''));

  // Detect repeated navigation to the same in-page anchor / section (exclude unchanged-URL button clicks)
  const recentClicks = history.filter((h) => h.actionType === 'click' && h.status === 'success').slice(-6);
  let consecutiveSameAnchorClicks = 0;
  const currentHash = (snapshot.urlHash || getNormalizedHash(snapshot.url) || '').replace(/^#/, '').toLowerCase();
  const anchorKeys = recentClicks
    .filter((c) => !/url unchanged after click/i.test(c.observation || ''))
    .map((c) => {
      const obsAnchor = (c.observation || '').match(/section\s+#([a-z0-9._-]+)/i)?.[1]?.toLowerCase() || '';
      const h = getNormalizedHash(c.pageUrl);
      return obsAnchor || h || '';
    })
    .filter(Boolean);
  if (anchorKeys.length >= 2) {
    const counts = new Map<string, number>();
    for (const k of anchorKeys) counts.set(k, (counts.get(k) || 0) + 1);
    const topRepeat = Math.max(...counts.values());
    if (topRepeat >= 2) consecutiveSameAnchorClicks = topRepeat - 1;
  }

  // Detect repeated unchanged search queries
  const searchActions = history
    .filter((h) => (h.actionType === 'search' || h.actionType === 'type') && h.status === 'success' && (h.inputValue || '').trim().length > 0)
    .slice(-5);
  let repeatedUnchangedSearches = 0;
  if (searchActions.length >= 2) {
    const qCounts = new Map<string, number>();
    for (const sa of searchActions) {
      const q = `${sa.pageUrl || ''}|${(sa.inputValue || '').trim().toLowerCase()}`;
      qCounts.set(q, (qCounts.get(q) || 0) + 1);
    }
    const maxQ = Math.max(...qCounts.values());
    if (maxQ >= 2) repeatedUnchangedSearches = maxQ - 1;
  }

  // Detect repeated clicks with unchanged URL/state
  const repeatedUnchangedClicks = recentClicks
    .slice(-3)
    .filter((c) => /url unchanged after click/i.test(c.observation || '')).length;

  // Check whether the currently visible section/viewport already holds relevant substantive content
  const activeText = [
    snapshot.activeSection?.heading || '',
    snapshot.activeSection?.text || '',
    ...(snapshot.activeSection?.listItems || []),
  ]
    .join(' ')
    .trim();
  const activeNorm = normalizeMatchText(activeText);
  const viewportNorm = normalizeMatchText(snapshot.viewportText || '');
  const keywordHitsActive = subjectKeywords.filter((kw) => activeNorm.includes(kw) || viewportNorm.includes(kw)).length;
  const activeHasSubstance =
    (snapshot.activeSection?.text || '').trim().length >= 80 ||
    (snapshot.activeSection?.listItems?.length || 0) >= 2 ||
    (snapshot.viewportText || '').trim().length >= 200;
  const hasRelevantActiveSection =
    intent.kind === 'information_retrieval' &&
    activeHasSubstance &&
    (subjectKeywords.length === 0 || keywordHitsActive >= 1 || Boolean(currentHash && snapshot.activeSection?.id?.toLowerCase() === currentHash));

  const activeHeadingLabel = snapshot.activeSection?.heading ? `"${snapshot.activeSection.heading}"` : 'the current viewport';
  let reasonKind: ActionProgressAnalysis['reasonKind'] = 'none';
  let shouldWarn = false;
  let shouldHalt = false;
  let warningMessage: string | null = null;
  let haltReason: string | null = null;

  if (repeatedUnchangedSearches >= 2) {
    reasonKind = 'repeated_unchanged_search';
    shouldWarn = true;
    shouldHalt = true;
    haltReason = `Loop detection halted repeated identical search query submission without page progress.`;
  } else if (repeatedUnchangedSearches === 1) {
    reasonKind = 'repeated_unchanged_search';
    shouldWarn = true;
    warningMessage = 'Same search query was already submitted on this page. Do NOT repeat the search; inspect visible results, click a relevant link, or stop honestly.';
  } else if (consecutiveSameAnchorClicks >= 2) {
    reasonKind = 'repeated_same_anchor';
    shouldWarn = true;
    shouldHalt = true;
    haltReason = `Loop detection halted repeated navigation to the same page section (${currentHash ? `#${currentHash}` : activeHeadingLabel}) without task progress.`;
  } else if (consecutiveSameAnchorClicks === 1) {
    reasonKind = 'repeated_same_anchor';
    shouldWarn = true;
    warningMessage = `You already navigated to section ${currentHash ? `#${currentHash}` : activeHeadingLabel}. Read ACTIVE SECTION and VIEWPORT TEXT directly instead of clicking the same section link again.`;
  } else if (repeatedUnchangedClicks >= 2) {
    reasonKind = 'repeated_unchanged_click';
    shouldWarn = true;
    shouldHalt = repeatedUnchangedClicks >= 3;
    warningMessage = 'Multiple recent clicks left the URL unchanged. Choose a different control, inspect visible DOM text, or stop honestly.';
    if (shouldHalt) haltReason = 'Loop detection halted repeated clicks that left the page URL and state unchanged.';
  } else if (consecutiveScrolls >= 2 && (lastScrollStalled || scrollAtBottom)) {
    reasonKind = 'repeated_scroll_stalled';
    shouldWarn = true;
    shouldHalt = consecutiveScrolls >= 3;
    warningMessage = `Scrolling stopped revealing new content (${snapshot.scrollY}/${snapshot.scrollHeight}px). Stop scrolling now: read ACTIVE SECTION and VIEWPORT TEXT, extract the requested answer, click a relevant section link, or stop honestly as incomplete.`;
    if (shouldHalt) {
      haltReason = `Loop detection halted ${consecutiveScrolls} consecutive scroll action(s) after scrolling stopped revealing new content at ${snapshot.scrollY}/${snapshot.scrollHeight}px.`;
    }
  } else if (hasRelevantActiveSection && consecutiveScrolls >= 2) {
    reasonKind = 'repeated_scroll_content_visible';
    shouldWarn = true;
    shouldHalt = consecutiveScrolls >= 4;
    warningMessage = `Task-relevant content is ALREADY visible in ${activeHeadingLabel} (${(snapshot.activeSection?.text || snapshot.viewportText || '').length} chars, ${snapshot.activeSection?.listItems?.length || 0} list item(s)). Stop scrolling blindly: inspect ACTIVE SECTION / VIEWPORT TEXT now and either extract the requested information and stop with taskAppearsComplete=true, or jump to a specific missing heading from SECTIONS.`;
    if (shouldHalt) {
      haltReason = `Loop detection halted ${consecutiveScrolls} consecutive scroll action(s) while task-relevant content was already visible in ${activeHeadingLabel} without extracting the requested answer.`;
    }
  } else if (consecutiveScrolls >= 3 && (scrolledWithoutNewSection || intent.kind === 'information_retrieval')) {
    reasonKind = 'repeated_scroll_no_progress';
    shouldWarn = true;
    shouldHalt = consecutiveScrolls >= 5;
    warningMessage = `${consecutiveScrolls} consecutive scrolls completed with no task extraction yet. Re-evaluate SECTIONS, ACTIVE SECTION, and VIEWPORT TEXT: click a specific section/TOC link, extract what is visibly present, or stop safely as incomplete instead of exhausting the step budget scrolling.`;
    if (shouldHalt) {
      haltReason = `Loop detection halted ${consecutiveScrolls} consecutive scroll action(s) without task-relevant progress or extraction.`;
    }
  }

  return {
    consecutiveScrolls,
    consecutiveSameAnchorClicks,
    repeatedUnchangedSearches,
    repeatedUnchangedClicks,
    hasRelevantActiveSection,
    scrollAtBottom,
    lastScrollStalled,
    reasonKind,
    shouldWarn,
    shouldHalt,
    warningMessage,
    haltReason,
  };
}

export function recordCollectedInfoEntry(
  entries: CollectedInfoEntry[],
  snapshot: PageSnapshot,
  taskDescription: string,
): boolean {
  const sec = snapshot.activeSection;
  const tables = (snapshot.tables || []).filter((t) => t.rows.length > 0).slice(0, 2);
  const hasSecSubstance = Boolean(
    sec && ((sec.text || '').trim().length >= 50 || (sec.listItems || []).length >= 2),
  );
  if (!hasSecSubstance && tables.length === 0) return false;

  const baseSourceUrl = (snapshot.url || '').split('#')[0] || snapshot.url;
  const heading = (sec?.heading || snapshot.headings[0] || snapshot.title || 'Page Content').trim().slice(0, 120);
  const sectionId = sec?.id?.trim() || undefined;
  const key = `${baseSourceUrl}|${(sectionId || heading).toLowerCase()}`;
  const cleanText = (sec?.text || '').replace(/\s+/g, ' ').trim().slice(0, 900);
  const cleanItems = (sec?.listItems || []).map((li) => li.trim()).filter(Boolean).slice(0, 10);

  const existingIdx = entries.findIndex(
    (e) => `${e.sourceUrl.split('#')[0]}|${(e.sectionId || e.heading).toLowerCase()}` === key,
  );
  const candidate: CollectedInfoEntry = {
    sourceUrl: sectionId ? `${baseSourceUrl}#${sectionId}` : snapshot.url,
    sectionId,
    heading,
    text: cleanText,
    listItems: cleanItems,
    ...(tables.length > 0 ? { tables } : {}),
  };

  if (existingIdx >= 0) {
    const prev = entries[existingIdx];
    const improved =
      candidate.text.length > prev.text.length + 20 ||
      candidate.listItems.length > prev.listItems.length ||
      (candidate.tables?.length || 0) > (prev.tables?.length || 0);
    if (improved) {
      entries[existingIdx] = candidate;
      return true;
    }
    return false;
  }

  entries.push(candidate);
  if (entries.length > 8) {
    // Keep entries most relevant to task keywords plus most recently viewed
    const kws = tokenizeKeywords(taskDescription).filter((t) => !INFO_TASK_META_WORDS.has(t));
    const scored = entries.map((e, idx) => {
      const hay = `${e.heading} ${e.text} ${e.listItems.join(' ')}`.toLowerCase();
      const kwHits = kws.filter((kw) => hay.includes(kw)).length;
      return { e, idx, score: kwHits * 3 + (idx === entries.length - 1 ? 2 : 0) };
    });
    scored.sort((a, b) => b.score - a.score || b.idx - a.idx);
    const keep = scored.slice(0, 8).sort((a, b) => a.idx - b.idx).map((s) => s.e);
    entries.splice(0, entries.length, ...keep);
  }
  return true;
}

export function formatTableSummaryLine(table: PageTableSummary): string {
  const head = table.caption ? `${table.caption}: ` : '';
  const hdr = table.headers.length > 0 ? `[${table.headers.join(' | ')}] ` : '';
  const rows = table.rows
    .slice(0, 6)
    .map((r) => {
      if (table.headers.length === r.length && table.headers.length > 0) {
        return r.map((cell, i) => `${table.headers[i]}: ${cell}`).join(', ');
      }
      return r.join(' | ');
    })
    .filter(Boolean)
    .join(' ; ');
  return `${head}${hdr}${rows}`.trim().slice(0, 420);
}

export function assessInfoTaskProgress(params: {
  taskDescription: string;
  snapshot: PageSnapshot;
  collectedInfo?: CollectedInfoEntry[];
}): {
  requestedParts: string[];
  availableNow: string[];
  collectedEarlierCount: number;
  missingParts: string[];
  planSummary: string;
} {
  const { taskDescription, snapshot, collectedInfo = [] } = params;
  const lowerTask = taskDescription.toLowerCase();
  const requestedParts: string[] = [];
  if (/\b(definition|define|what is|meaning of|concept of|explain what)\b/i.test(lowerTask)) requestedParts.push('definition');
  if (/\b(components?|key elements?|key factors?|key points?|key attributes?|key principles?|dimensions?|pillars?|characteristics?|criteria|list its|list the)\b/i.test(lowerTask)) {
    requestedParts.push('key components');
  }
  if (/\b(summarize|summary|overview|briefly explain|in brief)\b/i.test(lowerTask)) requestedParts.push('summary');
  if (/\b(table|fees?|tuition|pricing|cost|rates?|schedule|hours?|deadline|dates?|eligibility|email|contact)\b/i.test(lowerTask)) {
    requestedParts.push('structured facts');
  }
  if (requestedParts.length === 0) requestedParts.push('factual answer');

  const tableText = (snapshot.tables || []).map(formatTableSummaryLine).join(' ');
  const collectedText = collectedInfo
    .map((e) => `${e.heading} ${e.text} ${e.listItems.join(' ')} ${(e.tables || []).map(formatTableSummaryLine).join(' ')}`)
    .join(' ');
  const visibleCombined = [
    snapshot.activeSection?.text || '',
    (snapshot.activeSection?.listItems || []).join(' '),
    snapshot.viewportText || '',
    tableText,
    snapshot.bodyExcerpt || '',
    collectedText,
  ]
    .join(' ')
    .trim();
  const visibleNorm = normalizeMatchText(visibleCombined);
  const subjectKeywords = tokenizeKeywords(taskDescription).filter((t) => !INFO_TASK_META_WORDS.has(t));
  const hasSubjectMatch = subjectKeywords.length === 0 || subjectKeywords.some((kw) => visibleNorm.includes(kw));

  const availableNow: string[] = [];
  const missingParts: string[] = [];

  for (const part of requestedParts) {
    if (part === 'definition') {
      const hasDef =
        hasSubjectMatch &&
        splitSentences(visibleCombined).some((s) => looksLikeCompleteSentence(s));
      (hasDef ? availableNow : missingParts).push(part);
    } else if (part === 'key components') {
      const hasList =
        (snapshot.activeSection?.listItems?.length || 0) >= 2 ||
        collectedInfo.some((e) => e.listItems.length >= 2) ||
        extractComponentsFromBodyText(visibleCombined, subjectKeywords).length >= 2;
      (hasList ? availableNow : missingParts).push(part);
    } else if (part === 'summary') {
      const hasEnoughText = hasSubjectMatch && visibleCombined.length >= 140;
      (hasEnoughText ? availableNow : missingParts).push(part);
    } else if (part === 'structured facts') {
      const hasFact =
        (snapshot.tables?.length || 0) > 0 ||
        collectedInfo.some((e) => (e.tables?.length || 0) > 0) ||
        /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|[$€£₹]\s?\d|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b/i.test(visibleCombined);
      (hasFact ? availableNow : missingParts).push(part);
    } else {
      (hasSubjectMatch && visibleCombined.length >= 60 ? availableNow : missingParts).push(part);
    }
  }

  const nextActionHint =
    missingParts.length === 0
      ? 'All requested parts appear available — extract directly with source quotes and stop.'
      : `Locate missing [${missingParts.join(', ')}] via SECTIONS links, tables, expandable controls, or a relevant link instead of blind scrolling.`;

  return {
    requestedParts,
    availableNow,
    collectedEarlierCount: collectedInfo.length,
    missingParts,
    planSummary: `TASK PLAN: Requested=[${requestedParts.join(', ')}] | Ready=[${availableNow.join(', ') || 'none'}] | Missing=[${missingParts.join(', ') || 'none'}] | CollectedSections=${collectedInfo.length}. ${nextActionHint}`,
  };
}

export function buildActionPromptPayload(params: {
  taskDescription: string;
  condition: ExperimentCondition;
  persona: Persona;
  snapshot: PageSnapshot;
  history: ExperimentAction[];
  stepNumber: number;
  maxSteps: number;
  observedProducts?: ObservedProductRecord[];
  taskIntent?: TaskIntentInfo;
  progressWarning?: string | null;
  collectedInfo?: CollectedInfoEntry[];
}): string {
  const {
    snapshot,
    taskDescription,
    persona,
    condition,
    history,
    stepNumber,
    maxSteps,
    observedProducts = [],
    progressWarning = null,
    collectedInfo = [],
  } = params;
  const intent = params.taskIntent || detectTaskIntent(taskDescription);
  const recentHistory = condition === 'E3' ? history.slice(-3) : history.slice(-5);

  const historyText = recentHistory.length
    ? recentHistory
        .map(
          (a) =>
            `#${a.actionNumber} [${a.actionType}] "${a.targetElement.slice(0, 45)}" => ${a.status}${a.errorDetails ? ` (err: ${a.errorDetails.slice(0, 70)})` : ''}${a.observation ? ` | ${a.observation.slice(0, 110)}` : ''}`,
        )
        .join('\n')
    : 'None (initial page).';

  const hasLoadedListings = (snapshot.productListings?.length || 0) >= 2;
  const elementCap = intent.kind === 'product_discovery' && hasLoadedListings ? 24 : 32;
  // Prioritize modal, form, search, and high-priority controls so trimming never drops critical actions
  const prioritizedElements = [...snapshot.interactiveElements]
    .sort((a, b) => {
      const score = (e: InteractiveElementInfo) =>
        (e.inModal ? 100 : 0) +
        (e.isSearchControl ? 60 : 0) +
        (e.inForm && !e.isNewsletterInput ? 40 : 0) +
        (e.priority ?? 0) -
        (e.inFooter ? 20 : 0) -
        (e.isNewsletterInput ? 50 : 0);
      return score(b) - score(a);
    })
    .slice(0, elementCap);

  const elementsText = prioritizedElements
    .map((el) => {
      const parts = [`[${el.refId}] <${el.tag}>`];
      if (el.type) parts.push(`type=${el.type}`);
      if (el.role) parts.push(`role=${el.role}`);
      if (el.isSearchControl) parts.push('[SEARCH]');
      if (el.inModal) parts.push('[MODAL]');
      if (el.inForm) parts.push(`[FORM${el.formId ? `:${el.formId}` : ''}]`);
      if (el.required) parts.push('[REQ]');
      if (el.isBrandHomeLink) parts.push('[HOME]');
      if (el.isNewsletterInput) parts.push('[NEWSLETTER]');
      if (el.inFooter) parts.push('[FOOTER]');
      if (el.expanded === false) parts.push('[EXPANDABLE:collapsed]');
      else if (el.expanded === true) parts.push('[EXPANDABLE:expanded]');
      const cleanText = (el.text || '').trim().slice(0, 55);
      if (cleanText) parts.push(`"${cleanText}"`);
      if (el.ariaLabel && el.ariaLabel.trim().toLowerCase() !== cleanText.toLowerCase()) {
        parts.push(`aria="${el.ariaLabel.slice(0, 40)}"`);
      }
      if (el.placeholder && el.placeholder.trim().toLowerCase() !== cleanText.toLowerCase()) {
        parts.push(`ph="${el.placeholder.slice(0, 35)}"`);
      }
      if (el.href) parts.push(`href="${el.href.slice(0, 45)}"`);
      if (el.containerHeading) parts.push(`card="${el.containerHeading.slice(0, 40)}"`);
      if (el.value) parts.push(`val="${el.value.slice(0, 30)}"`);
      if (el.options?.length) parts.push(`opts=[${el.options.slice(0, 6).join(',')}]`);
      return parts.join(' ');
    })
    .join('\n');

  const productsText = (snapshot.productListings || []).length
    ? (snapshot.productListings || [])
        .slice(0, 10)
        .map(
          (p, i) =>
            `P${i + 1}: "${p.title.slice(0, 70)}"${p.price ? ` | ${p.price}` : ''}${p.rating ? ` | ${p.rating}` : ''}${p.reviews ? ` | ${p.reviews}` : ''}`,
        )
        .join('\n')
    : 'None.';

  const detailText = snapshot.productDetail
    ? `"${snapshot.productDetail.title}"${snapshot.productDetail.price ? ` | ${snapshot.productDetail.price}` : ''}${snapshot.productDetail.rating ? ` | ${snapshot.productDetail.rating}` : ''}${snapshot.productDetail.reviews ? ` | ${snapshot.productDetail.reviews}` : ''}${snapshot.productDetail.specs?.length ? ` | Specs: ${snapshot.productDetail.specs.slice(0, 6).join('; ')}` : ''}${snapshot.productDetail.description ? ` | Desc: ${snapshot.productDetail.description.slice(0, 160)}` : ''}`
    : '';

  const remainingBudget = Math.max(0, maxSteps - stepNumber + 1);
  const excerptLimit = intent.kind === 'information_retrieval' ? 1200 : hasLoadedListings ? 650 : 900;
  const observedText = observedProducts.length
    ? observedProducts
        .map(
          (p, i) =>
            `O${i + 1}: "${p.title.slice(0, 60)}"${p.price ? ` | ${p.price}` : ''}${p.rating ? ` | ${p.rating}` : ''}${p.reviews ? ` | ${p.reviews}` : ''}${p.specs?.length ? ` | ${p.specs.slice(0, 3).join('; ')}` : ''}${p.description ? ` | Desc: ${p.description.slice(0, 140)}` : ''}`,
        )
        .join('\n')
    : 'None.';

  const viewportHeight = snapshot.viewportHeight || 720;
  const viewportRange = `${snapshot.scrollY}-${Math.min(snapshot.scrollHeight || snapshot.scrollY + viewportHeight, snapshot.scrollY + viewportHeight)}/${snapshot.scrollHeight}`;
  const lowerTask = taskDescription.toLowerCase();
  const sectionsList = snapshot.sections || [];
  const taskKeywords = tokenizeKeywords(taskDescription).filter((t) => !INFO_TASK_META_WORDS.has(t));
  const prioritizedSections = sectionsList.length > 0
    ? [...sectionsList]
        .sort((a, b) => {
          const score = (s: PageSectionSummary) =>
            (s.inViewport ? 100 : 0) +
            taskKeywords.filter((kw) => s.heading.toLowerCase().includes(kw) || (s.id || '').toLowerCase().includes(kw)).length * 25;
          return score(b) - score(a);
        })
        .slice(0, 12)
    : [];
  const sectionsIndexText = prioritizedSections.length > 0
    ? prioritizedSections
        .map(
          (s) =>
            `- ${s.inViewport ? '[IN VIEW] ' : ''}${s.heading.slice(0, 60)}${s.id ? ` (#${s.id})` : ''}${s.listItemCount ? ` [${s.listItemCount} items]` : ''}`,
        )
        .join('\n')
    : '';
  const activeSectionText = snapshot.activeSection
    ? [
        `${snapshot.activeSection.heading}${snapshot.activeSection.id ? ` (#${snapshot.activeSection.id})` : ''}${snapshot.activeSection.inViewport ? ' [IN VIEW]' : ''}`,
        snapshot.activeSection.text ? snapshot.activeSection.text.slice(0, 1100) : '',
        snapshot.activeSection.listItems.length > 0
          ? `LIST ITEMS:\n${snapshot.activeSection.listItems.slice(0, 10).map((li) => `- ${li.slice(0, 140)}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';
  const rawViewportText = (snapshot.viewportText || '').trim();
  const bodyStartNorm = normalizeMatchText((snapshot.bodyExcerpt || '').slice(0, 180));
  const viewportStartNorm = normalizeMatchText(rawViewportText.slice(0, 180));
  const showViewportText =
    rawViewportText.length > 0 &&
    (snapshot.scrollY > 120 ||
      Boolean(snapshot.urlHash) ||
      (viewportStartNorm.length > 0 && viewportStartNorm !== bodyStartNorm));

  const sections = [
    `TASK: ${taskDescription}`,
    `INTENT: ${intent.kind} (compare=${intent.wantsComparison}, minInspect=${intent.minProductsToInspect})`,
    `COND: ${condition} (${EXPERIMENT_CONDITIONS[condition].name}) | PERSONA: ${condition === 'E1' ? 'Baseline' : `${persona.code} ${persona.name}`}`,
    `STEP: ${stepNumber}/${maxSteps} (remaining=${remainingBudget}) | SCROLL: ${snapshot.scrollY}/${snapshot.scrollHeight} (VIEWPORT: ${viewportRange})`,
    `URL: ${snapshot.url} | TITLE: ${snapshot.title}`,
    ...(intent.constraintsSummary ? [`CONSTRAINTS: ${intent.constraintsSummary}`] : []),
    `HEADINGS: ${snapshot.headings.slice(0, 6).join(' | ') || 'None'}`,
    `ERRORS: ${snapshot.visibleErrors.slice(0, 4).join(' | ') || 'None'} | FLAGS: captcha=${snapshot.hasCaptchaOrBlock}, login=${snapshot.hasLoginWall}, pay=${snapshot.hasPaymentForm}`,
    `OBSERVED PRODUCTS (verified detail pages inspected: ${observedProducts.filter((p) => p.source === 'detail_page').length}):\n${observedText}`,
  ];
  if (intent.wantsComparison) {
    const detailCount = observedProducts.filter((p) => p.source === 'detail_page').length;
    const remainingProducts = Math.max(0, intent.minProductsToInspect - detailCount);
    sections.push(
      remainingProducts > 0
        ? `COMPARISON PROGRESS: ${detailCount}/${intent.minProductsToInspect} distinct product detail pages verified. Open ${remainingProducts} more distinct product detail page(s) before stopping (MUST use actionType="go_back" to return to the category listings page; NEVER click Home). Listing cards alone do NOT count as detail-page inspections. Do NOT set taskAppearsComplete=true yet.`
        : `COMPARISON PROGRESS: ${detailCount}/${intent.minProductsToInspect} distinct product detail pages verified. Now stop with taskAppearsComplete=true: in BOTH reasoningSummary and completionEvidence, compare the inspected products side-by-side by exact name, price, key specs/description, rating, and review count, and clearly name the single recommended/chosen product with why.`,
    );
  } else if (intent.kind === 'product_discovery' && (snapshot.productListings?.length || 0) >= 2) {
    sections.push(
      'DISCOVERY NOTE: Visible search/category listing-level results are already loaded with real product names, prices, and ratings. If they satisfy the user task and budget criteria, stop with taskAppearsComplete=true and list the best matching listing-level products directly (with exact names and prices, without claiming their detail pages were opened) instead of opening extra product tabs.',
    );
  } else if (intent.kind === 'information_retrieval') {
    const plan = assessInfoTaskProgress({ taskDescription, snapshot, collectedInfo });
    const visibleCheckParts = [
      snapshot.activeSection ? `activeSection="${snapshot.activeSection.heading}" (${snapshot.activeSection.text.length} chars, ${snapshot.activeSection.listItems.length} list items)` : 'activeSection=none',
      rawViewportText ? `viewportText=${rawViewportText.length} chars` : 'viewportText=none',
      (snapshot.tables?.length || 0) > 0 ? `tables=${snapshot.tables!.length}` : '',
      sectionsList.length > 0 ? `sectionsIndexed=${sectionsList.length}` : '',
    ].filter(Boolean);
    sections.push(
      plan.planSummary,
      `TASK CHECK: Requested=[${plan.requestedParts.join(', ')}] | VisibleNow=[${visibleCheckParts.join(', ')}]. Before scrolling, check if ACTIVE SECTION, VISIBLE TABLES, COLLECTED EVIDENCE, or VIEWPORT TEXT already answers the request.`,
    );
    sections.push(
      'INFO RETRIEVAL NOTE: Do NOT set taskAppearsComplete=true based only on matching keywords, headings, page load, or partial excerpts. Before stopping as complete, extract ONLY browser-visible text into extractedDefinition (full complete definition sentence if requested), identifiedKeyComponents (array of distinct named components from body text/list items/tables if requested), extractedSummary (readable summary in your own words grounded in the page if requested), and supportingText (verbatim quote from visible body text). Distinguish verbatim supportingText quotes from your generated extractedSummary. If required information is already visible in ACTIVE SECTION, VISIBLE TABLES, COLLECTED EVIDENCE, or VIEWPORT TEXT, extract it and stop now instead of scrolling further.',
    );
  }
  if (progressWarning) {
    sections.push(`LOOP WARNING: ${progressWarning}`);
  }
  if (activeSectionText) {
    sections.push(`ACTIVE SECTION (visible at current scroll position):\n${activeSectionText}`);
  }
  if (showViewportText) {
    sections.push(`VIEWPORT TEXT (currently visible on screen):\n${rawViewportText.slice(0, 1200)}`);
  }
  if ((snapshot.tables?.length || 0) > 0 && intent.kind === 'information_retrieval') {
    const tablesText = snapshot.tables!
      .slice(0, 3)
      .map((t, i) => `T${i + 1}${t.inViewport ? ' [IN VIEW]' : ''}: ${formatTableSummaryLine(t)}`)
      .join('\n');
    sections.push(`VISIBLE TABLES:\n${tablesText}`);
  }
  if (collectedInfo.length > 0 && intent.kind === 'information_retrieval') {
    const earlierText = collectedInfo
      .slice(-5)
      .map((e, i) => {
        const listNote = e.listItems.length > 0 ? ` | List: ${e.listItems.slice(0, 4).join(', ')}` : '';
        const tableNote = (e.tables?.length || 0) > 0 ? ` | Table: ${formatTableSummaryLine(e.tables![0]).slice(0, 160)}` : '';
        return `C${i + 1} [${e.heading}] (${e.sourceUrl}): ${e.text.slice(0, 200)}${listNote}${tableNote}`;
      })
      .join('\n');
    sections.push(`COLLECTED EVIDENCE (observed earlier in this run — do not re-visit unnecessarily):\n${earlierText}`);
  }
  if (sectionsIndexText && intent.kind === 'information_retrieval') {
    sections.push(`SECTIONS:\n${sectionsIndexText}`);
  }
  if (detailText) sections.push(`CURRENT PRODUCT DETAIL:\n${detailText}`);
  sections.push(
    `VISIBLE LISTINGS (listing-level only — NOT verified product-detail inspections):\n${productsText}`,
    `EXCERPT:\n${snapshot.bodyExcerpt.slice(0, excerptLimit)}`,
    `ELEMENTS:\n${elementsText || '(none)'}`,
    `HISTORY:\n${historyText}`,
    'Return next single action as lowercase JSON (actionType="search" accepts search refId + inputValue; stop with taskAppearsComplete=true only with visible DOM evidence; include personaBehaviorNote for E2/E3 and e3ConstraintNote for E3 explaining how traits/constraints shaped this step).',
  );
  return sections.join('\n');
}

export async function decideNextAgentAction(params: {
  taskDescription: string;
  condition: ExperimentCondition;
  persona: Persona;
  snapshot: PageSnapshot;
  history: ExperimentAction[];
  stepNumber: number;
  maxSteps: number;
  forceFallback?: boolean;
  observedProducts?: ObservedProductRecord[];
  taskIntent?: TaskIntentInfo;
  progressWarning?: string | null;
  collectedInfo?: CollectedInfoEntry[];
  deadlineAtMs?: number;
  signal?: AbortSignal;
}): Promise<AgentDecision> {
  const {
    snapshot,
    taskDescription,
    persona,
    condition,
    history,
    stepNumber,
    maxSteps,
    observedProducts = [],
    progressWarning = null,
    collectedInfo = [],
    deadlineAtMs,
    signal,
  } = params;

  if (!params.forceFallback) {
    const promptPrepStart = Date.now();
    const resolvedIntent = params.taskIntent || detectTaskIntent(taskDescription);
    const prompt = buildActionPromptPayload({
      taskDescription,
      condition,
      persona,
      snapshot,
      history,
      stepNumber,
      maxSteps,
      observedProducts,
      taskIntent: resolvedIntent,
      progressWarning,
      collectedInfo,
    });

    const schemaProperties: Record<string, unknown> = {
      actionType: {
        type: 'string',
        enum: ['navigate', 'click', 'type', 'search', 'scroll', 'select', 'press', 'wait', 'inspect', 'go_back', 'stop'],
      },
      targetRefId: { type: ['string', 'null'] },
      targetDescription: { type: 'string' },
      inputValue: { type: ['string', 'null'] },
      reasoningSummary: { type: 'string' },
      observation: { type: 'string' },
      usabilityNote: { type: ['string', 'null'] },
      ...(condition !== 'E1' ? { personaBehaviorNote: { type: ['string', 'null'] } } : {}),
      ...(condition === 'E3' ? { e3ConstraintNote: { type: ['string', 'null'] } } : {}),
      taskAppearsComplete: { type: 'boolean' },
      completionEvidence: { type: ['string', 'null'] },
      shouldStopReason: { type: ['string', 'null'] },
      ...(resolvedIntent.kind === 'information_retrieval'
        ? {
            extractedDefinition: { type: ['string', 'null'] },
            identifiedKeyComponents: { type: 'array', items: { type: 'string' } },
            extractedSummary: { type: ['string', 'null'] },
            supportingText: { type: ['string', 'null'] },
          }
        : {}),
    };

    const schema = {
      type: 'object',
      properties: schemaProperties,
      required: [
        'actionType',
        'targetDescription',
        'reasoningSummary',
        'observation',
        'taskAppearsComplete',
      ],
    };

    const systemInstruction = buildPersonaConditionSystemPrompt(persona, condition);
    const systemPromptDigest = computePromptDigest(systemInstruction);
    const promptChars = systemInstruction.length + prompt.length;
    const promptPrepMs = Date.now() - promptPrepStart;

    const result = await callGeminiJson<{
      actionType: string;
      targetRefId?: string | null;
      targetDescription: string;
      inputValue?: string | null;
      reasoningSummary: string;
      observation: string;
      usabilityNote?: string | null;
      personaBehaviorNote?: string | null;
      e3ConstraintNote?: string | null;
      taskAppearsComplete: boolean;
      completionEvidence?: string | null;
      shouldStopReason?: string | null;
      extractedDefinition?: string | null;
      identifiedKeyComponents?: string[];
      extractedSummary?: string | null;
      supportingText?: string | null;
    }>({
      systemInstruction,
      input: prompt,
      schema,
      timeoutMs: getGeminiTimeoutMs(),
      maxRetries: Math.min(1, getGeminiMaxRetries()),
      thinkingLevel: getGeminiActionThinkingLevel(),
      deadlineAtMs,
      stage: 'action',
      signal,
    });

    if ('data' in result) {
      const validationStart = Date.now();
      const d = result.data;
      const normalizedAction = String(d.actionType || '').trim().toLowerCase() as ActionType;
      const safeAction = VALID_ACTIONS.has(normalizedAction) ? normalizedAction : 'inspect';
      const rawDecision: AgentDecision = {
        actionType: safeAction,
        targetRefId: d.targetRefId || null,
        targetDescription: String(d.targetDescription || safeAction).slice(0, 160),
        inputValue: d.inputValue ?? null,
        reasoningSummary: String(d.reasoningSummary || 'Selected next step based on current DOM state.').slice(0, 360),
        observation: String(d.observation || '').slice(0, 360),
        usabilityNote: d.usabilityNote ? String(d.usabilityNote).slice(0, 320) : null,
        taskAppearsComplete: Boolean(d.taskAppearsComplete),
        completionEvidence: d.completionEvidence ? String(d.completionEvidence).slice(0, 900) : null,
        shouldStopReason: d.shouldStopReason ? String(d.shouldStopReason).slice(0, 300) : null,
        extractedDefinition: d.extractedDefinition ? String(d.extractedDefinition).trim().slice(0, 600) : null,
        identifiedKeyComponents: Array.isArray(d.identifiedKeyComponents)
          ? d.identifiedKeyComponents
              .map((c) => String(c || '').trim().slice(0, 140))
              .filter(Boolean)
              .slice(0, 12)
          : undefined,
        extractedSummary: d.extractedSummary ? String(d.extractedSummary).trim().slice(0, 600) : null,
        supportingText: d.supportingText ? String(d.supportingText).trim().slice(0, 600) : null,
        executionMode: 'gemini',
        personaInjected: condition !== 'E1',
        personaBehaviorNote:
          condition !== 'E1' && d.personaBehaviorNote
            ? String(d.personaBehaviorNote).trim().slice(0, 220)
            : null,
        e3ConstraintsApplied: condition === 'E3',
        e3ConstraintNote:
          condition === 'E3' && d.e3ConstraintNote
            ? String(d.e3ConstraintNote).trim().slice(0, 220)
            : null,
        systemPromptDigest,
        conditionApplied: condition,
        apiMeta: {
          ...result.apiMeta,
          promptPrepMs,
          promptChars,
        },
      };
      const validated = validateAgentDecision(rawDecision, snapshot);
      const validationMs = Date.now() - validationStart;
      if (validated.decision.apiMeta) {
        validated.decision.apiMeta.validationMs = validationMs;
      }
      return validated.decision;
    }

    // Attach promptPrepMs/promptChars on failed calls as well for accurate telemetry
    result.apiMeta.promptPrepMs = promptPrepMs;
    result.apiMeta.promptChars = promptChars;

    // Fall through to clearly labelled deterministic fallback with exact error reason & code
    const fb = decideFallbackAction({ taskDescription, persona, condition, snapshot, history, observedProducts, collectedInfo });
    return {
      ...fb,
      executionMode: 'fallback',
      fallbackReason: result.error,
      fallbackErrorCode: result.code,
      personaInjected: false,
      conditionApplied: condition,
      apiMeta: result.apiMeta,
    };
  }

  return {
    ...decideFallbackAction({ taskDescription, persona, condition, snapshot, history, observedProducts, collectedInfo }),
    personaInjected: false,
    conditionApplied: condition,
    apiMeta: { attempted: false, succeeded: false, status: 'not_called', error: null, retryWindow: null, latencyMs: null },
  };
}

function tokenizeKeywords(text: string): string[] {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'using', 'find', 'complete', 'form', 'details', 'test', 'dummy']);
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w));
}

const UNSAFE_ECOMMERCE_ACTION_RE =
  /\b(add to cart|add to bag|buy now|proceed to (?:buy|checkout)|checkout|place order|sign in|log in|create account|your account)\b/i;

export function isSearchTaskDescription(taskDescription: string): boolean {
  const lower = taskDescription.toLowerCase();
  if (/\b(register|rsvp|sign up|fill (?:out|the) form|submit (?:the )?form)\b/i.test(lower)) {
    return false;
  }
  const hasExplicitShoppingAction =
    /\b(under\s*[₹$£€]?\s*\d|below\s*[₹$£€]?\s*\d|affordable|budget|buy|shop|store|cart|shade|colou?r|product|lipstick|shoes|shirt|laptop|phone|dress|watch|bag|serum|cream|headphones|earbuds)\b/i.test(
      lower,
    );
  const isOnPageReadingCue =
    /\b(on this page|on the page|summarize|summary of|definition of|explain|list (?:its|the) key|overview|key components|key points|tuition|fees?|deadlines?|eligibility|admissions?|syllabus|policy|policies|office hours|opening hours|schedule|contact email|email address|guidelines?|handbook|permit|documentation|faq|instructions|merit scholarship|financial aid)\b/i.test(
      lower,
    );
  if (isOnPageReadingCue && !hasExplicitShoppingAction) {
    return false;
  }
  return /\b(find|search|look for|browse|show me|recommend|discover|compare|check price|locate)\b/i.test(lower) ||
    /\b(product|lipstick|shoes|shirt|laptop|phone|book|books|cream|serum|dress|watch|bag|item|shade|colou?r)\b/i.test(lower);
}

const SEARCH_SENTENCE_STOP_WORDS = new Set([
  'find', 'me', 'a', 'an', 'the', 'search', 'for', 'look', 'looking', 'show', 'give', 'get', 'some', 'any',
  'which', 'that', 'is', 'are', 'was', 'were', 'be', 'been', 'in', 'of', 'to', 'on', 'with', 'and', 'or', 'please',
  'can', 'you', 'would', 'like', 'want', 'need', 'colour', 'color', 'using', 'website', 'site', 'store',
  'from', 'into', 'onto', 'this', 'these', 'those', 'best', 'available', 'details', 'detail', 'price', 'prices',
  'product', 'products', 'item', 'items', 'browse', 'explore', 'open', 'opening', 'visit', 'click', 'inspect',
  'check', 'read', 'extract', 'collect', 'compare', 'comparing', 'comparison', 'side', 'by', 'at', 'least',
  'two', 'three', 'four', 'several', 'multiple', 'both', 'each', 'between', 'listing', 'listings', 'catalogue',
  'catalog', 'page', 'pages', 'navigate', 'back', 'return', 'safely', 'then', 'their', 'them', 'there', 'here',
  'about', 'description', 'descriptions', 'rating', 'ratings', 'review', 'reviews', 'count', 'counts', 'spec',
  'specs', 'specification', 'specifications', 'visible', 'actual', 'real', 'recommend', 'recommendation',
  'evaluate', 'verify', 'summarize', 'summary', 'list', 'key', 'components', 'information', 'info', 'without',
  'before', 'after', 'while', 'when', 'where', 'what', 'how', 'under', 'below', 'less', 'than', 'within',
  'affordable', 'budget', 'cheap', 'cheapest', 'good', 'suitable', 'everyday', 'daily', 'use', 'option', 'options',
  'navigation', 'menu', 'links', 'buttons', 'category', 'categories', 'homepage', 'results', 'only', 'just',
  'more', 'most', 'different', 'first', 'second', 'third', 'next', 'over', 'out',
]);

const PRODUCT_DOMAIN_RE =
  /\b(product|products|catalogue|catalog|listings?|laptop|laptops|notebook|notebooks|computer|computers|tablet|tablets|phone|phones|smartphone|smartphones|lipstick|lipsticks|shoes|sneakers|shirt|shirts|dress|dresses|watch|watches|bag|bags|book|books|cream|serum|headphones|earbuds|monitor|monitors|keyboard|mouse|camera|cameras|speaker|speakers|electronics|decor|decoration|decorations|christmas|gift|gifts|toy|toys|lamp|lamps|lights?|furniture|clothing|clothes|apparel|beauty|skincare|makeup|perfume|kitchen|home\s+decor|shade|colou?r|price|prices|under\s*[₹$£€]?\s*\d+|below\s*[₹$£€]?\s*\d+|affordable|budget|buy|shop|store|ecommerce|e-commerce)\b/i;

const COMPARISON_CUE_RE =
  /\b(compare|comparing|comparison|side[- ]by[- ]side|at least (?:two|2|three|3)|open (?:at least )?(?:two|2|three|3)|(?:two|2|three|3) (?:different )?(?:[a-z]+\s+){0,2}(?:product|item|laptop|phone|book|listing)s?(?: pages?)?|vs\.?|versus)\b/i;

const BROWSING_CUE_RE =
  /\b(browse|explore|inspect|catalogue|catalog|listings?|navigate|view categories|open product|product pages?)\b/i;

const EXPLICIT_SEARCH_CUE_RE =
  /\b(search(?:\s+for)?|look\s+for|find\s+(?:me\s+)?(?:a|an|some|the)?\s*(?!and\s+summarize|the\s+definition|out\s+what)|show\s+me|locate\s+(?:a|an|the))\b/i;

function singularizeCategoryWord(word: string): string {
  if (word.length <= 4) return word;
  if (/(laptops|books|phones|smartphones|tablets|computers|notebooks|monitors|cameras|lipsticks|shirts|shoes|speakers|earbuds|products|items|listings)$/.test(word)) {
    return word.slice(0, -1);
  }
  return word;
}

export function extractSearchQueryFromTask(taskDescription: string): string {
  const raw = taskDescription.trim();
  const lower = raw.toLowerCase();

  // Pattern: "find me a <item> which is <adj> in colour/color" -> "<adj> <item>"
  const whichMatch = lower.match(
    /(?:find|search(?:\s+for)?|look\s+for|show\s+me|get\s+me|buy)\s+(?:me\s+)?(?:a|an|some|the)?\s*([a-z0-9\s-]{2,32}?)\s+(?:which|that)\s+(?:is|are|has|have)\s+([a-z0-9\s-]{2,24}?)(?:\s+(?:in\s+colou?r|colou?r|shade|size|style|finish))?(?:[.,;!?]|$)/i,
  );
  if (whichMatch) {
    const noun = whichMatch[1].trim().replace(/\s+/g, ' ');
    const attr = whichMatch[2].trim().replace(/\b(?:in\s+colou?r|colou?r|shade)\b/gi, '').trim().replace(/\s+/g, ' ');
    if (noun && attr) return `${attr} ${noun}`.slice(0, 64);
  }

  // Isolate only the primary clause before comparison/navigation instructions (", open ...", "; compare ...", " and compare ...")
  const primaryClause = raw
    .replace(/\bon\s+(?:the\s+(?:website|site|store|page)|this\s+(?:website|site|store|page)|(?:[a-z0-9-]+\.)+[a-z]{2,})\b/gi, '')
    .split(/[,;]|\b(?:then|and\s+(?:open|compare|inspect|check|read|navigate|return|list|summarize|verify|review|extract))\b/i)[0]
    .replace(/[.,;!?]+$/g, '')
    .trim();

  const tokens = primaryClause
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !SEARCH_SENTENCE_STOP_WORDS.has(w))
    .map(singularizeCategoryWord);

  const uniqueTokens: string[] = [];
  for (const t of tokens) {
    if (!uniqueTokens.includes(t)) uniqueTokens.push(t);
  }

  // If the sentence ends with an attribute/shade right before "in colour", put descriptor first (e.g. "nude lipstick")
  if (uniqueTokens.length === 2 && /\b(nude|red|pink|matte|glossy|liquid|black|blue|green|white|brown|beige|coral|berry)\b/.test(uniqueTokens[1])) {
    return `${uniqueTokens[1]} ${uniqueTokens[0]}`;
  }

  // Never return a long sentence fragment — keep search queries concise (max 3 clean keywords)
  return uniqueTokens.slice(0, 3).join(' ').trim();
}

export function detectTaskIntent(taskDescription: string): TaskIntentInfo {
  const lower = taskDescription.toLowerCase();
  const budget = extractBudgetConstraint(taskDescription);
  const constraintParts: string[] = [];
  if (budget.maxPrice !== null) constraintParts.push(`budget <= ${budget.maxPrice}`);
  if (budget.wantsAffordable) constraintParts.push('affordable');
  const constraintFields = {
    budgetMaxPrice: budget.maxPrice,
    wantsAffordable: budget.wantsAffordable,
    constraintsSummary: constraintParts.length > 0 ? constraintParts.join(', ') : null,
  };

  if (isRegistrationTaskDescription(taskDescription)) {
    return {
      kind: 'form_completion',
      wantsComparison: false,
      minProductsToInspect: 0,
      subjectKeywords: tokenizeKeywords(taskDescription),
      searchQuery: null,
      requiresSearchBar: false,
      summaryLabel: 'Form Completion / Registration',
      ...constraintFields,
    };
  }

  const lowerForProductCheck = lower.replace(
    /\bcomputer\s+(?:science|engineering|applications|studies|lab|department|systems\s+program|vision)\b/gi,
    'academic_program',
  );
  const hasProductCue = PRODUCT_DOMAIN_RE.test(lowerForProductCheck);
  const explicitMultiPageCompare =
    /\b(open (?:at least )?(?:two|2|three|3)|at least (?:two|2|three|3)|(?:two|2|three|3) (?:different )?(?:[a-z]+\s+){0,2}(?:product|item|laptop|phone|book|listing)s?(?: pages?)|product pages?|navigate back|visit (?:two|2|three|3))\b/i.test(
      lower,
    );
  const wantsVisibleListCompareOnly =
    /\bcompare\s+(?:the\s+)?visible\b/i.test(lower) && !explicitMultiPageCompare;
  const wantsComparison = COMPARISON_CUE_RE.test(lower) && !wantsVisibleListCompareOnly;
  const minProductsToInspect = wantsComparison
    ? /\b(three|3)\b/.test(lower)
      ? 3
      : 2
    : 0;
  const isOnPageReadingCue =
    /\b(on this page|on the page|summarize|summary of|definition of|explain|list (?:its|the) key|overview|key components|key points|tuition|fees?|deadlines?|eligibility|admissions?|syllabus|policy|policies|office hours|opening hours|schedule|contact email|email address|guidelines?|handbook|permit|documentation|faq|instructions|merit scholarship|financial aid)\b/i.test(
      lower,
    );

  const cleanedQuery = extractSearchQueryFromTask(taskDescription);
  const subjectKeywords = cleanedQuery ? cleanedQuery.split(/\s+/).filter((w) => w.length >= 2) : [];

  if (isOnPageReadingCue && !hasProductCue && !wantsComparison) {
    return {
      kind: 'information_retrieval',
      wantsComparison: false,
      minProductsToInspect: 0,
      subjectKeywords: tokenizeKeywords(taskDescription),
      searchQuery: null,
      requiresSearchBar: false,
      summaryLabel: 'Information Retrieval / Reading',
      ...constraintFields,
    };
  }

  if (wantsComparison && hasProductCue) {
    return {
      kind: 'product_comparison',
      wantsComparison: true,
      minProductsToInspect,
      subjectKeywords,
      searchQuery: cleanedQuery || null,
      requiresSearchBar: false,
      summaryLabel: 'Product Browsing & Comparison',
      ...constraintFields,
    };
  }

  if (hasProductCue && BROWSING_CUE_RE.test(lower) && !/\bsearch\s+(?:for|bar|box)\b/i.test(lower)) {
    return {
      kind: 'product_browsing',
      wantsComparison: false,
      minProductsToInspect: 1,
      subjectKeywords,
      searchQuery: cleanedQuery || null,
      requiresSearchBar: false,
      summaryLabel: 'Product Catalogue Browsing',
      ...constraintFields,
    };
  }

  if (hasProductCue && (EXPLICIT_SEARCH_CUE_RE.test(lower) || Boolean(cleanedQuery))) {
    return {
      kind: 'product_discovery',
      wantsComparison,
      minProductsToInspect: wantsComparison ? 2 : 0,
      subjectKeywords,
      searchQuery: cleanedQuery || null,
      requiresSearchBar: Boolean(cleanedQuery) && !BROWSING_CUE_RE.test(lower),
      summaryLabel: 'Product Discovery / Search',
      ...constraintFields,
    };
  }

  if (/\b(read|check|verify|summarize|summary|definition|define|explain|components|overview|introduction|hours|contact|address|faq|policy|documentation|docs|guide|about|syllabus|curriculum|fee|tuition|deadline|schedule|pricing|plans|support|eligibility|requirements|news|article|on this page|on the page)\b/i.test(lower)) {
    return {
      kind: 'information_retrieval',
      wantsComparison: false,
      minProductsToInspect: 0,
      subjectKeywords: tokenizeKeywords(taskDescription),
      searchQuery: null,
      requiresSearchBar: false,
      summaryLabel: 'Information Retrieval / Reading',
      ...constraintFields,
    };
  }

  return {
    kind: 'general_browsing',
    wantsComparison: false,
    minProductsToInspect: 0,
    subjectKeywords: tokenizeKeywords(taskDescription),
    searchQuery: null,
    requiresSearchBar: false,
    summaryLabel: 'General Website Browsing',
    ...constraintFields,
  };
}

const INFO_TASK_META_WORDS = new Set([
  'check', 'read', 'verify', 'page', 'site', 'website', 'information', 'info',
  'summarize', 'summary', 'list', 'its', 'key', 'explain', 'describe', 'tell',
  'what', 'where', 'how', 'does', 'this', 'about', 'locate', 'identify', 'extract',
  'compare', 'components', 'component', 'points', 'main', 'content', 'section',
  'article', 'find', 'definition', 'define', 'meaning', 'give', 'show', 'state',
  'overview', 'attributes', 'elements', 'factors', 'properties', 'principles',
  'characteristics', 'criteria', 'features', 'parts', 'aspects', 'dimensions',
  'also', 'then', 'only', 'their', 'they', 'them', 'there', 'which', 'from',
  'into', 'with', 'that', 'will', 'have', 'been', 'were', 'when', 'while',
]);

const DEFINITION_VERB_RE =
  /\b(is|are|refers?\s+to|means?|defined\s+as|can\s+be\s+defined|describes?|measures?|represents?|extent\s+to\s+which|degree\s+to\s+which|consists?\s+of|denotes?|designates?|characterizes?|encompasses?|involves?|concerns?)\b/i;

function normalizeMatchText(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function isTextGroundedInDom(candidate: string, domTextNorm: string): boolean {
  const norm = normalizeMatchText(candidate);
  if (!norm) return false;
  if (domTextNorm.includes(norm)) return true;
  // Require strong overlap of substantive tokens so partial paraphrased quotes still trace back to visible DOM
  const tokens = norm.split(' ').filter((t) => t.length >= 4);
  if (tokens.length === 0) return false;
  const hitCount = tokens.filter((t) => domTextNorm.includes(t)).length;
  return hitCount / tokens.length >= 0.7;
}

function looksLikeCompleteSentence(text: string): boolean {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length < 40) return false;
  const words = clean.split(' ').filter(Boolean);
  if (words.length < 7) return false;
  if (!DEFINITION_VERB_RE.test(clean)) return false;
  // Must not end mid-clause on ellipsis or dangling connector/punctuation
  if (/(?:\.\.\.|…|[,;:\-(]|\b(?:and|or|of|to|the|a|an|in|with|by|for|as|is|are|which|that))$/i.test(clean)) {
    return false;
  }
  return true;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 15);
}

function extractComponentsFromBodyText(bodyText: string, subjectKeywords: string[]): string[] {
  const sentences = splitSentences(bodyText);
  const componentCueRe =
    /\b(components?|defined by|consists? of|includes?|dimensions?|attributes?|factors?|characteristics?|elements?|criteria|pillars?|principles?|learnability|efficiency|memorability|errors?|satisfaction|effectiveness|accessibility|utility|ease of use|understandability|operability|attractiveness)\b/i;
  const knownTermsRe =
    /\b(learnability|efficiency|memorability|error(?:s| frequency| recovery)?|satisfaction|effectiveness|utility|accessibility|understandability|operability|attractiveness|flexibility|robustness|simplicity|clarity|consistency|feedback|readability)\b/gi;

  const found: string[] = [];
  const seen = new Set<string>();
  const add = (val: string) => {
    const clean = val.replace(/^[\s\-•*\d.)]+/, '').replace(/[.;:,]+$/, '').trim();
    const key = clean.toLowerCase();
    if (clean.length >= 3 && clean.length <= 120 && !seen.has(key)) {
      seen.add(key);
      found.push(clean);
    }
  };

  for (const s of sentences) {
    if (!componentCueRe.test(s)) continue;
    // Check explicit colon/list patterns: "components: A, B, and C"
    const listMatch = s.match(
      /(?:components?|dimensions?|attributes?|factors?|criteria|elements?|characteristics?|pillars?|defined by|consists? of|includes?)\s*(?:are|:|—|-|–)?\s*([^.!?]{10,240})/i,
    );
    if (listMatch) {
      const items = listMatch[1]
        .split(/\s*(?:,|;|\band\b|\bor\b)\s*/i)
        .map((x) => x.replace(/^(?:the|its|their|a|an|such as|including|namely)\s+/i, '').trim())
        .filter((x) => x.length >= 3 && x.length <= 60 && !/^(page|section|definition|source|article|wiki|reference)/i.test(x));
      if (items.length >= 2) {
        for (const item of items) add(item);
      }
    }
    // Check well-known usability/component terms appearing together in prose
    const terms = s.match(knownTermsRe) || [];
    for (const term of terms) {
      if (!subjectKeywords.includes(term.toLowerCase())) {
        add(term.charAt(0).toUpperCase() + term.slice(1).toLowerCase());
      }
    }
  }

  // Also allow explicit bullet-style lines in bodyExcerpt when they carry descriptive text
  const lines = bodyText.split(/\r?\n/).map((l) => l.trim());
  for (const line of lines) {
    if (/^[•*\-–]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
      const cleaned = line.replace(/^(?:[•*\-–]|\d+[.)])\s+/, '').trim();
      if (cleaned.length >= 4 && cleaned.length <= 90) add(cleaned);
    }
  }

  return found.slice(0, 10);
}

export function verifyInfoRetrievalEvidence(params: {
  taskDescription: string;
  snapshot: PageSnapshot;
  completionEvidence?: string | null;
  extractedDefinition?: string | null;
  identifiedKeyComponents?: string[] | null;
  extractedSummary?: string | null;
  supportingText?: string | null;
  reasoningSummary?: string | null;
  collectedInfo?: CollectedInfoEntry[];
  isFallback?: boolean;
}): {
  verified: boolean;
  missingRequirements: string[];
  record: InfoExtractionRecord;
  verificationNote: string;
} {
  const {
    taskDescription,
    snapshot,
    completionEvidence,
    extractedDefinition,
    identifiedKeyComponents,
    extractedSummary,
    supportingText,
    reasoningSummary,
    collectedInfo = [],
    isFallback = false,
  } = params;

  const lowerTask = taskDescription.toLowerCase();
  const wantsDefinition = /\b(definition|define|what is|meaning of|concept of|explain what)\b/i.test(lowerTask);
  const wantsComponents =
    /\b(components?|key elements?|key factors?|key points?|key attributes?|key principles?|dimensions?|pillars?|characteristics?|criteria|list its|list the)\b/i.test(
      lowerTask,
    );
  const wantsSummary = /\b(summarize|summary|overview|briefly explain|in brief)\b/i.test(lowerTask);

  const subjectKeywords = tokenizeKeywords(taskDescription).filter((t) => !INFO_TASK_META_WORDS.has(t));
  const activeSectionText = (snapshot.activeSection?.text || '').replace(/\s+/g, ' ').trim();
  const activeListItems = [
    ...(snapshot.activeSection?.listItems || []),
    ...collectedInfo.flatMap((e) => e.listItems || []),
  ]
    .map((li) => li.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const tableLines = [
    ...(snapshot.tables || []).map(formatTableSummaryLine),
    ...collectedInfo.flatMap((e) => (e.tables || []).map(formatTableSummaryLine)),
  ].filter(Boolean);
  const viewportClean = (snapshot.viewportText || '').replace(/\s+/g, ' ').trim();
  const rawBodyClean = (snapshot.bodyExcerpt || '').replace(/\s+/g, ' ').trim();
  // Combine all browser-visible text sources (active scrolled section, tables, collected earlier sections/pages,
  // viewport text, list items, and body excerpt) while deduplicating identical blocks.
  const bodySegments: string[] = [];
  const seenSegments = new Set<string>();
  const pushSegment = (seg: string) => {
    const clean = seg.trim();
    if (!clean) return;
    const key = clean.slice(0, 120).toLowerCase();
    if (seenSegments.has(key)) return;
    seenSegments.add(key);
    bodySegments.push(clean);
  };
  pushSegment(activeSectionText);
  if (activeListItems.length > 0) pushSegment(activeListItems.join(' ; '));
  for (const tl of tableLines) pushSegment(tl);
  pushSegment(viewportClean);
  for (const entry of collectedInfo) {
    pushSegment(entry.text);
  }
  pushSegment(rawBodyClean);
  const bodyClean = bodySegments.join(' ').trim();
  const bodyNorm = normalizeMatchText(bodyClean);
  const headingsNorm = [
    ...snapshot.headings,
    ...(snapshot.activeSection?.heading ? [snapshot.activeSection.heading] : []),
    ...collectedInfo.map((e) => e.heading),
  ].map((h) => normalizeMatchText(h));
  const fullDomNorm = `${normalizeMatchText(snapshot.title || '')} ${headingsNorm.join(' ')} ${bodyNorm}`.trim();

  // Helper: reject strings that merely repeat headings or keyword lists
  const isOnlyHeadingOrKeywords = (text: string): boolean => {
    const norm = normalizeMatchText(text);
    if (!norm) return true;
    if (headingsNorm.some((h) => h && (norm === h || (h.length >= 8 && norm.length <= h.length + 12)))) {
      return true;
    }
    const words = norm.split(' ').filter(Boolean);
    if (words.length < 5) return true;
    return false;
  };

  // Fallback runs must NEVER fabricate definitions/components/summaries from keyword matches alone
  let verifiedDefinition: string | null = null;
  let verifiedComponents: string[] = [];
  let verifiedSummary: string | null = null;
  let verifiedSupportingText: string | null = null;
  const missingRequirements: string[] = [];

  if (wantsDefinition || wantsComponents || wantsSummary) {
    // 1. Definition check
    if (wantsDefinition) {
      const candidates = [
        extractedDefinition?.trim(),
        ...(isFallback ? [] : splitSentences(bodyClean)),
      ].filter((c): c is string => Boolean(c && c.length > 0));

      for (const candidate of candidates) {
        if (isOnlyHeadingOrKeywords(candidate)) continue;
        if (!looksLikeCompleteSentence(candidate)) continue;
        const candNorm = normalizeMatchText(candidate);
        const matchesSubject =
          subjectKeywords.length === 0 || subjectKeywords.some((kw) => candNorm.includes(kw));
        if (!matchesSubject) continue;
        // Must be grounded in actual visible DOM body text (not only title/headings!)
        if (!isTextGroundedInDom(candidate, bodyNorm)) continue;
        verifiedDefinition = candidate.slice(0, 500);
        break;
      }
      if (!verifiedDefinition) {
        missingRequirements.push('complete definition grounded in visible page text');
      }
    }

    // 2. Key components check
    if (wantsComponents) {
      const rawComponents = Array.isArray(identifiedKeyComponents)
        ? identifiedKeyComponents.map((c) => String(c || '').trim()).filter(Boolean)
        : [];

      const groundedComponents: string[] = [];
      const seen = new Set<string>();
      for (const comp of rawComponents) {
        const key = normalizeMatchText(comp);
        if (!key || key.length < 3 || seen.has(key)) continue;
        // Require component to actually appear in visible body text (not just heading/TOC)
        if (!isTextGroundedInDom(comp, bodyNorm)) continue;
        seen.add(key);
        groundedComponents.push(comp.slice(0, 120));
      }

      if (groundedComponents.length >= 2) {
        verifiedComponents = groundedComponents.slice(0, 10);
      } else if (!isFallback) {
        const listExtracted = activeListItems
          .map((item) => item.replace(/^[•*\-–\d.)\s]+/, '').trim())
          .filter((item) => item.length >= 3 && item.length <= 120);
        if (listExtracted.length >= 2) {
          const merged: string[] = [];
          const mergedSeen = new Set<string>();
          for (const item of [...groundedComponents, ...listExtracted]) {
            const k = normalizeMatchText(item);
            if (!k || mergedSeen.has(k)) continue;
            mergedSeen.add(k);
            merged.push(item);
          }
          verifiedComponents = merged.slice(0, 10);
        } else {
          const bodyExtracted = extractComponentsFromBodyText(bodyClean, subjectKeywords);
          if (bodyExtracted.length >= 2) {
            verifiedComponents = bodyExtracted;
          }
        }
      }

      if (verifiedComponents.length < 2) {
        missingRequirements.push('identified key components (at least 2 grounded in visible body text)');
      }
    }

    // 3. Summary check
    if (wantsSummary) {
      const summaryCandidates = [
        extractedSummary?.trim(),
        !isFallback && reasoningSummary?.trim() ? reasoningSummary.trim() : null,
      ].filter((c): c is string => Boolean(c && c.length > 0));

      for (const sc of summaryCandidates) {
        if (isOnlyHeadingOrKeywords(sc)) continue;
        const cleanSc = sc.replace(/\s+/g, ' ').trim();
        const words = cleanSc.split(' ').filter(Boolean);
        // Reject raw boilerplate or keyword-only statements
        if (
          cleanSc.length < 40 ||
          words.length < 8 ||
          /^(?:deterministic fallback|matched visible content|located visible page content|headings?:)/i.test(cleanSc)
        ) {
          continue;
        }
        if (isTextGroundedInDom(cleanSc, fullDomNorm) || (verifiedDefinition && verifiedComponents.length >= 2)) {
          verifiedSummary = cleanSc.slice(0, 500);
          break;
        }
      }
      if (!verifiedSummary) {
        missingRequirements.push('readable summary grounded in extracted page content');
      }
    }

    // 4. Supporting browser-visible text check
    const supportCandidates = [
      supportingText?.trim(),
      verifiedDefinition,
      completionEvidence?.trim(),
    ].filter((c): c is string => Boolean(c && c.length >= 20));
    for (const st of supportCandidates) {
      if (isOnlyHeadingOrKeywords(st)) continue;
      if (isTextGroundedInDom(st, bodyNorm) && st.length >= 30) {
        verifiedSupportingText = st.replace(/\s+/g, ' ').trim().slice(0, 500);
        break;
      }
    }
    if (!verifiedSupportingText) {
      missingRequirements.push('supporting browser-visible evidence quote from body text');
    }
  } else {
    // General factual information retrieval (e.g., library office hours & contact email, pricing, address, policy facts)
    const threshold =
      subjectKeywords.length <= 2 ? subjectKeywords.length : Math.max(1, Math.ceil(subjectKeywords.length * 0.6));
    const matchedBodyKeywords = subjectKeywords.filter((kw) => bodyNorm.includes(kw));
    const hasEmailInBody = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(bodyClean);
    const hasTimeOrHoursInBody = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)|\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(bodyClean);
    const hasPhoneOrCurrencyOrDateInBody =
      /(?:\+\d{1,3}[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|[$€£₹]\s?\d+(?:[.,]\d{2})?|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b/i.test(bodyClean);
    const asksEmail = /\b(email|e-mail|mail|contact)\b/i.test(lowerTask);
    const asksHours = /\b(hours?|schedule|open|timing|time)\b/i.test(lowerTask);
    const hasSubstantiveBody = bodyClean.length >= 40 && !isOnlyHeadingOrKeywords(bodyClean);

    if (asksEmail && !hasEmailInBody) {
      missingRequirements.push('visible contact email address in page body');
    }
    if (asksHours && !hasTimeOrHoursInBody) {
      missingRequirements.push('visible hours/schedule values in page body');
    }
    if (subjectKeywords.length > 0 && matchedBodyKeywords.length < threshold) {
      missingRequirements.push(`matching body content for requested keywords (${subjectKeywords.join(', ')})`);
    }
    if (!hasSubstantiveBody && !hasEmailInBody && !hasTimeOrHoursInBody && !hasPhoneOrCurrencyOrDateInBody) {
      missingRequirements.push('substantive non-heading body text answering the request');
    }

    if (missingRequirements.length === 0) {
      verifiedSupportingText = bodyClean.slice(0, 400);
      verifiedSummary = (extractedSummary?.trim() || bodyClean.slice(0, 260)).slice(0, 400);
    }
  }

  const verified = missingRequirements.length === 0;
  const distinctSources = Array.from(
    new Set([snapshot.url, ...collectedInfo.map((e) => e.sourceUrl)].filter(Boolean)),
  );
  const multiSourceSuffix = distinctSources.length > 1 ? ` across ${distinctSources.length} observed section(s)/page(s)` : '';
  let verificationNote: string;
  if (verified) {
    verificationNote =
      wantsDefinition || wantsComponents || wantsSummary
        ? `Verified complete requested answer, key components, summary, and supporting browser-visible evidence from rendered DOM${multiSourceSuffix}.`
        : `Verified requested factual information directly from rendered page body text${multiSourceSuffix}.`;
  } else if (wantsDefinition && wantsComponents) {
    verificationNote =
      'The browser located the relevant section, but the complete requested definition and key components were not verified. The task is therefore marked Incomplete.';
  } else {
    verificationNote = `The browser located the relevant section, but required extracted information was not verified (missing: ${missingRequirements.join('; ')}). The task is therefore marked Incomplete.`;
  }

  const record: InfoExtractionRecord = {
    requestedInformation: taskDescription.trim().slice(0, 400),
    extractedDefinition: verifiedDefinition,
    identifiedKeyComponents: verifiedComponents,
    summary: verifiedSummary,
    sourceUrl: snapshot.url || null,
    supportingText: verifiedSupportingText,
    missingRequirements,
    extractionStatus: verified ? 'verified' : 'incomplete',
    evidenceStatus: verified && verifiedSupportingText ? 'verified' : 'incomplete',
    verificationNote,
  };

  return {
    verified,
    missingRequirements,
    record,
    verificationNote,
  };
}

export function findSearchControls(elements: InteractiveElementInfo[]): {
  searchInput: InteractiveElementInfo | null;
  searchSubmit: InteractiveElementInfo | null;
} {
  let bestInput: { el: InteractiveElementInfo; score: number } | null = null;
  for (const el of elements) {
    if (el.disabled) continue;
    const tag = el.tag.toLowerCase();
    const type = (el.type || '').toLowerCase();
    const role = (el.role || '').toLowerCase();
    const isEditable =
      (tag === 'input' && !['hidden', 'submit', 'button', 'image', 'checkbox', 'radio', 'file', 'password', 'reset'].includes(type)) ||
      role === 'searchbox' ||
      role === 'combobox' ||
      tag === 'textarea';
    if (!isEditable) continue;

    const id = (el.id || '').toLowerCase();
    const name = (el.name || '').toLowerCase();
    const placeholder = (el.placeholder || '').toLowerCase();
    const aria = (el.ariaLabel || '').toLowerCase();
    const title = (el.title || '').toLowerCase();
    const text = (el.text || '').toLowerCase();
    const combined = `${id} ${name} ${placeholder} ${aria} ${title} ${text}`;

    let score = 0;
    if (el.isSearchControl) score += 8;
    if (type === 'search' || role === 'searchbox') score += 10;
    if (/search[-_]?(?:box|text|input|field|bar)/.test(id) || /search[-_]?(?:box|text|input|field|bar)/.test(name)) score += 12;
    if (/^(?:q|query|k|s|search|search_query|keyword|keywords)$/.test(name) || /keywords?/.test(name)) score += 12;
    if (/search/.test(placeholder)) score += 9;
    if (/search/.test(aria) || /search/.test(title)) score += 8;
    if (/search/.test(id) || /search/.test(name)) score += 7;
    if (/search/.test(text)) score += 5;
    if (/keyword|find product|what are you looking/.test(combined)) score += 6;

    // Exclude email/password/newsletter inputs from being mistaken for search
    if (type === 'email' || /email|newsletter|subscribe|password|phone|mobile|zip|pin\s*code/.test(combined)) {
      score = 0;
    }

    if (score > 0 && (!bestInput || score > bestInput.score)) {
      bestInput = { el, score };
    }
  }

  let bestSubmit: { el: InteractiveElementInfo; score: number } | null = null;
  for (const el of elements) {
    if (el.disabled) continue;
    const tag = el.tag.toLowerCase();
    const type = (el.type || '').toLowerCase();
    const role = (el.role || '').toLowerCase();
    const isClickable =
      tag === 'button' ||
      (tag === 'input' && (type === 'submit' || type === 'image' || type === 'button')) ||
      role === 'button';
    if (!isClickable) continue;

    const id = (el.id || '').toLowerCase();
    const text = (el.text || '').toLowerCase().trim();
    const aria = (el.ariaLabel || '').toLowerCase();
    const title = (el.title || '').toLowerCase();
    const combined = `${id} ${text} ${aria} ${title}`;

    if (UNSAFE_ECOMMERCE_ACTION_RE.test(combined)) continue;

    let score = 0;
    if (/search[-_]?(?:submit|btn|button|go)/.test(id)) score += 14;
    if (/search/.test(id) && (type === 'submit' || type === 'image' || tag === 'button')) score += 10;
    if (text === 'go' && (type === 'submit' || id.includes('search'))) score += 12;
    if (/^(search|go|find)$/.test(text) || /^(search|go|submit search)$/.test(aria)) score += 10;
    if (/search/.test(aria) || /search/.test(title)) score += 7;
    if (el.isSearchControl && (tag === 'button' || type === 'submit' || type === 'image')) score += 6;

    if (score > 0 && (!bestSubmit || score > bestSubmit.score)) {
      bestSubmit = { el, score };
    }
  }

  return {
    searchInput: bestInput?.el ?? null,
    searchSubmit: bestSubmit?.el ?? null,
  };
}

export function parsePriceValue(priceText?: string): number | null {
  if (!priceText) return null;
  const cleaned = priceText.replace(/,/g, '');
  const match = cleaned.match(/(\d+(?:\.\d{1,2})?)/);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function extractBudgetConstraint(taskDescription: string): {
  wantsAffordable: boolean;
  maxPrice: number | null;
} {
  const lower = taskDescription.toLowerCase();
  const wantsAffordable = /\b(affordable|budget|cheap|cheapest|lowest price|inexpensive|economical|best value|low cost|pocket[- ]friendly|value for money)\b/.test(lower);
  const capMatch = lower.match(/(?:under|below|less than|within|max(?:imum)?|up to|at most)\s*(?:₹|rs\.?|inr|\$|usd|£|gbp|€|eur)?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)/i);
  const maxPrice = capMatch ? Number(capMatch[1].replace(/,/g, '')) : null;
  return {
    wantsAffordable,
    maxPrice: maxPrice && Number.isFinite(maxPrice) && maxPrice > 0 ? maxPrice : null,
  };
}

export interface RankedProductMatch {
  product: ProductListingInfo;
  relevanceScore: number;
  numericPrice: number | null;
  withinBudget: boolean;
}

export function rankProductsForTask(
  listings: ProductListingInfo[],
  taskDescription: string,
  contextText?: string,
): {
  matches: RankedProductMatch[];
  budget: { wantsAffordable: boolean; maxPrice: number | null };
  recommended: RankedProductMatch | null;
} {
  const budget = extractBudgetConstraint(taskDescription);
  const queryTokens = tokenizeKeywords(extractSearchQueryFromTask(taskDescription));
  if (!listings.length) return { matches: [], budget, recommended: null };

  const taskLower = taskDescription.toLowerCase();
  const stopAttrs = new Set([
    'affordable', 'budget', 'cheap', 'cheapest', 'under', 'below', 'suitable', 'everyday', 'daily',
    'use', 'good', 'option', 'compare', 'options', 'visible', 'rating', 'ratings', 'review', 'reviews',
    'item', 'items', 'product', 'products', 'store', 'shop', 'price', 'prices', 'book', 'books', 'any',
    'some', 'check', 'best', 'value', 'less', 'than', 'within',
  ]);
  const coreTokens = queryTokens.filter((t) => !stopAttrs.has(t) && !/^\d+$/.test(t));

  // If the user is already browsing a dedicated category page (e.g. /computers/laptops),
  // product cards rarely repeat the category noun ("laptop") in each model title.
  // Satisfy broad category nouns from page context while keeping strict matching for
  // specific attributes, shades/colors, brands, and budget caps.
  const categoryContextLower = (contextText || '').toLowerCase();
  const SPECIFIC_ATTR_RE = /^(nude|pink|red|matte|coral|berry|brown|peach|mauve|rose|beige|black|blue|green|white|taupe|plum|gold|silver|grey|gray|gaming|business|touch|oled|mini|pro|max|ultra|air|slim)$/;
  const isTokenSatisfiedByPageCategory = (tok: string): boolean => {
    if (!categoryContextLower || SPECIFIC_ATTR_RE.test(tok) || tok.length < 3) return false;
    const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:e?s)?(?:$|[^a-z0-9])`, 'i').test(categoryContextLower);
  };
  const specificTokens = coreTokens.filter((t) => !isTokenSatisfiedByPageCategory(t));
  const categoryMatchedByContext = coreTokens.length > 0 && specificTokens.length < coreTokens.length;
  const hasSpecificConstraint = specificTokens.length > 0;
  const tokensToMatch = specificTokens;

  const shadeOrColor = tokensToMatch.find((t) =>
    /^(nude|pink|red|matte|coral|berry|brown|peach|mauve|rose|beige|black|blue|green|white|taupe|plum)$/.test(t),
  );

  let ranked: RankedProductMatch[] = listings
    .map((item) => {
      const hay = `${item.title} ${item.description || ''}`.toLowerCase();
      let matched = categoryMatchedByContext ? 1 : 0;
      for (const tok of tokensToMatch) {
        if (hay.includes(tok)) matched += 1;
      }
      if (/\beveryday|daily|wearable\b/.test(taskLower) && /\beveryday|daily|wearable|all[- ]day\b/.test(hay)) {
        matched += 0.5;
      }
      const numericPrice = parsePriceValue(item.price);
      const withinBudget = budget.maxPrice === null || (numericPrice !== null && numericPrice <= budget.maxPrice);
      return { item, matched, numericPrice, withinBudget };
    })
    .filter((entry) => {
      if (hasSpecificConstraint) {
        const specificHit = tokensToMatch.some((tok) =>
          `${entry.item.title} ${entry.item.description || ''}`.toLowerCase().includes(tok),
        );
        return specificHit;
      }
      // Generic or category-matched catalog query (e.g., "find an affordable book under £30" or "find a laptop under $500" on /computers/laptops)
      if (budget.maxPrice !== null || budget.wantsAffordable) return entry.numericPrice !== null;
      return true;
    })
    .map((entry) => ({
      product: entry.item,
      relevanceScore: entry.matched > 0 ? entry.matched : 1,
      numericPrice: entry.numericPrice,
      withinBudget: entry.withinBudget,
    }));

  if (shadeOrColor) {
    const exactShade = ranked.filter((r) =>
      `${r.product.title} ${r.product.description || ''}`.toLowerCase().includes(shadeOrColor),
    );
    if (exactShade.length > 0) ranked = exactShade;
  }

  if (budget.maxPrice !== null) {
    const inBudget = ranked.filter((r) => r.withinBudget);
    if (inBudget.length > 0) {
      ranked = inBudget;
    } else if (!hasSpecificConstraint) {
      // Never return over-budget generic catalog matches when a strict budget cap was requested
      ranked = [];
    }
  }

  ranked.sort((a, b) => {
    if (budget.wantsAffordable || budget.maxPrice !== null) {
      if (a.numericPrice !== null && b.numericPrice !== null && a.numericPrice !== b.numericPrice) {
        return a.numericPrice - b.numericPrice;
      }
      if (a.numericPrice !== null && b.numericPrice === null) return -1;
      if (a.numericPrice === null && b.numericPrice !== null) return 1;
    }
    return b.relevanceScore - a.relevanceScore;
  });

  const top = ranked.slice(0, 6);
  return {
    matches: top,
    budget,
    recommended: top[0] ?? null,
  };
}

export function matchProductsToTask(
  listings: ProductListingInfo[],
  taskDescription: string,
): ProductListingInfo[] {
  return rankProductsForTask(listings, taskDescription).matches.map((m) => m.product);
}

/**
 * Verifies product-discovery claims directly against observed DOM listings (names, prices,
 * and requested budget cap) so completion is never accepted on unsupported model statements.
 */
export function verifyProductDiscoveryEvidence(params: {
  taskDescription: string;
  listings: ProductListingInfo[];
  pageContextText?: string;
}): {
  verified: boolean;
  summary: string;
  matchedCount: number;
  pricedCount: number;
  withinBudgetCount: number;
  maxPrice: number | null;
  topMatchesSummary: string | null;
} {
  const { taskDescription, listings, pageContextText } = params;
  const budget = extractBudgetConstraint(taskDescription);
  if (!listings.length) {
    return {
      verified: false,
      summary: 'No visible product listings were detected on the current page to verify the requested products.',
      matchedCount: 0,
      pricedCount: 0,
      withinBudgetCount: 0,
      maxPrice: budget.maxPrice,
      topMatchesSummary: null,
    };
  }

  const ranked = rankProductsForTask(listings, taskDescription, pageContextText);
  const priced = ranked.matches.filter((m) => m.numericPrice !== null && m.product.title.trim().length >= 3);
  const withinBudget = budget.maxPrice !== null ? priced.filter((m) => m.withinBudget) : priced;

  if (ranked.matches.length === 0) {
    return {
      verified: false,
      summary:
        budget.maxPrice !== null
          ? `No visible products matched the requested topic and budget cap (<= ${budget.maxPrice}).`
          : 'No visible products matched the requested search topic.',
      matchedCount: 0,
      pricedCount: priced.length,
      withinBudgetCount: 0,
      maxPrice: budget.maxPrice,
      topMatchesSummary: null,
    };
  }

  if (budget.maxPrice !== null && withinBudget.length === 0) {
    return {
      verified: false,
      summary: `Visible matching products did not include verified prices at or below ${budget.maxPrice}.`,
      matchedCount: ranked.matches.length,
      pricedCount: priced.length,
      withinBudgetCount: 0,
      maxPrice: budget.maxPrice,
      topMatchesSummary: null,
    };
  }

  const usable = budget.maxPrice !== null ? withinBudget : priced.length > 0 ? priced : ranked.matches;
  const topMatchesSummary = usable
    .slice(0, 4)
    .map((m) => `${m.product.title.slice(0, 65)}${m.product.price ? ` (${m.product.price})` : ''}`)
    .join('; ');

  return {
    verified: usable.length > 0,
    summary:
      budget.maxPrice !== null
        ? `Verified ${withinBudget.length} visible product(s) with names and prices <= ${budget.maxPrice}: ${topMatchesSummary}.`
        : `Verified ${usable.length} visible matching product(s): ${topMatchesSummary}.`,
    matchedCount: ranked.matches.length,
    pricedCount: priced.length,
    withinBudgetCount: withinBudget.length,
    maxPrice: budget.maxPrice,
    topMatchesSummary,
  };
}

export function isInfoExtractionTaskDescription(taskDescription: string): boolean {
  const lower = taskDescription.toLowerCase();
  if (isRegistrationTaskDescription(taskDescription) || isSearchTaskDescription(taskDescription)) {
    return false;
  }
  return /\b(read|check|verify|summarize|summary|definition|define|explain|components|overview|introduction|hours|contact|address|faq|policy|documentation|docs|guide|about|syllabus|curriculum|fee|tuition|deadline|schedule|pricing|plans|support|eligibility|requirements|news|article|on this page|on the page)\b/i.test(lower);
}

export function isRegistrationTaskDescription(taskDescription: string): boolean {
  const lower = taskDescription.toLowerCase();
  return /\b(register|registration|rsvp|sign up|enroll|enrol|attend|summit pass|apply|submit (?:the )?form|fill (?:out|the) form|contact form|feedback form|inquiry form|booking form)\b/i.test(lower);
}

export function isBackwardOrExitControl(
  el: Pick<InteractiveElementInfo, 'text' | 'ariaLabel' | 'title' | 'href' | 'inHeader' | 'inFooter' | 'isBrandHomeLink'>,
  currentUrl?: string,
): boolean {
  if (el.isBrandHomeLink) return true;
  const label = `${el.text || ''} ${el.ariaLabel || ''} ${el.title || ''}`
    .replace(/[←⇐‹◄↩]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!label) return false;

  // Never treat a forward registration control as backward navigation
  if (/\b(proceed to|student registration|registration form|confirm rsvp|confirm & register|register pass|register now|view & register)\b/i.test(label)) {
    return false;
  }

  if (/\b(back to|go back|^back$|previous|^prev$|exit|cancel|return to|leave page|^home$|hub\s+\w+)\b/i.test(label)) {
    return true;
  }

  // On subpages (event details / registration / confirmation), block header/footer links back to index.html or root "/"
  if (currentUrl && (el.inHeader || el.inFooter) && el.href) {
    const isSubpage = /event-details|\/events\/|\/register|confirmation/i.test(currentUrl);
    const pointsHome = /^(\.?\/|index\.html?(#.*)?|https?:\/\/[^/]+\/?(index\.html?)?)$/i.test(el.href.trim());
    if (isSubpage && pointsHome) {
      return true;
    }
  }

  return false;
}

function isSelfNavigationLink(href: string | undefined, currentUrl: string): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#')) return false;
  try {
    const resolved = new URL(trimmed, currentUrl);
    const current = new URL(currentUrl);
    const norm = (p: string) => p.replace(/\.html?$/i, '').replace(/\/+$/, '') || '/';
    return resolved.origin === current.origin && norm(resolved.pathname) === norm(current.pathname) && resolved.search === current.search;
  } catch {
    return false;
  }
}

export function computeStateFingerprint(snapshot: PageSnapshot): string {
  const textSample = (snapshot.viewportText || snapshot.activeSection?.text || snapshot.bodyExcerpt || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  let hash = 0;
  const len = Math.min(textSample.length, 800);
  for (let i = 0; i < len; i++) {
    hash = ((hash << 5) - hash + textSample.charCodeAt(i)) | 0;
  }
  const errSample = (snapshot.visibleErrors || []).join('|').toLowerCase();
  let errHash = 0;
  for (let i = 0; i < Math.min(errSample.length, 200); i++) {
    errHash = ((errHash << 5) - errHash + errSample.charCodeAt(i)) | 0;
  }
  const scrollBucket = Math.round((snapshot.scrollY || 0) / 100);
  const elCount = snapshot.interactiveElements.length;
  const errCount = snapshot.visibleErrors.length;
  const listingCount = (snapshot.productListings || []).length;
  const modalFlag = snapshot.hasOpenModal ? 1 : 0;
  const sectionKey = (snapshot.activeSection?.id || snapshot.activeSection?.heading || snapshot.urlHash || '')
    .replace(/\s+/g, '_')
    .toLowerCase()
    .slice(0, 32);
  return `${snapshot.url}|y=${scrollBucket}|h=${Math.round((snapshot.scrollHeight || 0) / 100)}|s=${sectionKey}|e=${elCount}|m=${modalFlag}|err=${errCount}:${(errHash >>> 0).toString(16)}|p=${listingCount}|t=${(hash >>> 0).toString(16)}`;
}

export function hasRegistrationConfirmationText(snapshot: PageSnapshot): boolean {
  const lowerBody = (snapshot.bodyExcerpt || '').toLowerCase();
  const lowerTitle = (snapshot.title || '').toLowerCase();
  return (
    lowerBody.includes('you are registered for') ||
    lowerBody.includes('registration confirmed') ||
    lowerTitle.includes('registration confirmed') ||
    (lowerBody.includes('delegate pass id:') && /cc-\d+/i.test(lowerBody)) ||
    (lowerBody.includes('reference id:') && lowerBody.includes('confirmed'))
  );
}

export function verifyRegistrationMilestones(params: {
  taskDescription: string;
  history: ExperimentAction[];
  snapshot: PageSnapshot;
  completionEvidence: string | null;
}): { verified: boolean; missing: string[]; summary: string } {
  if (!isRegistrationTaskDescription(params.taskDescription)) {
    return {
      verified: Boolean(params.completionEvidence),
      missing: params.completionEvidence ? [] : ['Visible task completion evidence'],
      summary: params.completionEvidence ? 'Task completion supported by visible evidence.' : 'Missing visible completion evidence.',
    };
  }

  const missing: string[] = [];
  const lowerEv = (params.completionEvidence || '').toLowerCase();

  const nonNewsletterFormActions = params.history.filter(
    (h) =>
      (h.actionType === 'type' || h.actionType === 'select') &&
      h.status === 'success' &&
      !/newsletter|subscribe|mailing list/i.test(h.targetElement),
  );

  const reachedRegistrationForm = params.history.some(
    (h) =>
      h.status === 'success' &&
      (nonNewsletterFormActions.includes(h) ||
        /\/register|event-details|registration|rsvp/i.test(`${h.pageUrl || ''} ${h.pageTitle || ''} ${h.targetElement}`)),
  );
  if (!reachedRegistrationForm) {
    missing.push('Registration form was not reached');
  }

  if (nonNewsletterFormActions.length === 0) {
    missing.push('No dummy registration fields were entered');
  }

  const hasVisibleConfirmation =
    hasRegistrationConfirmationText(params.snapshot) ||
    ((lowerEv.includes('reference id') || lowerEv.includes('delegate pass id')) && lowerEv.includes('confirmed'));
  if (!hasVisibleConfirmation) {
    missing.push('Registration confirmation was not visibly verified on the page');
  }

  const hasVisibleFormErrors = params.snapshot.visibleErrors.length > 0;
  if (hasVisibleFormErrors) {
    missing.push(`Visible validation error remains: ${params.snapshot.visibleErrors[0]}`);
  }

  return {
    verified: missing.length === 0,
    missing,
    summary:
      missing.length === 0
        ? 'Verified registration milestones: registration form reached, dummy test fields entered, and visible confirmation observed.'
        : `Registration task cannot be marked completed yet. Missing: ${missing.join('; ')}.`,
  };
}

export function decideFallbackAction(params: {
  taskDescription: string;
  persona: Persona;
  condition: ExperimentCondition;
  snapshot: PageSnapshot;
  history: ExperimentAction[];
  observedProducts?: ObservedProductRecord[];
  collectedInfo?: CollectedInfoEntry[];
}): AgentDecision {
  const { snapshot, taskDescription, persona, condition, history, observedProducts = [], collectedInfo = [] } = params;
  const lowerBody = snapshot.bodyExcerpt.toLowerCase();
  const lowerTitle = snapshot.title.toLowerCase();
  const registrationTask = isRegistrationTaskDescription(taskDescription);
  const intent = detectTaskIntent(taskDescription);

  // 0. Never attempt to interact with or fabricate results on access-restricted, maintenance, or empty pages
  if (snapshot.accessRestriction || snapshot.hasCaptchaOrBlock) {
    const restriction = snapshot.accessRestriction;
    const label = restriction?.label || 'Access Restriction / Bot Protection';
    const reason = restriction?.reason || snapshot.blockReason || 'Target website restricted automated access or returned an unusable interstitial.';
    const evidence =
      restriction?.evidence ||
      `Title="${snapshot.title || '(empty)'}", HTTP=${snapshot.httpStatus ?? 'unknown'}, controls=${snapshot.interactiveElements.length}, excerpt="${snapshot.bodyExcerpt.slice(0, 180)}"`;
    return {
      actionType: 'stop',
      targetRefId: null,
      targetDescription: label,
      inputValue: null,
      reasoningSummary: `${reason} Stopping honestly without bypassing protections or fabricating product listings, prices, ratings, or completion.`,
      observation: evidence,
      usabilityNote: null,
      taskAppearsComplete: false,
      completionEvidence: null,
      shouldStopReason: reason,
      executionMode: 'fallback',
    };
  }

  // 1. Check if a registration confirmation message is visibly present in DOM (with milestone verification)
  if (hasRegistrationConfirmationText(snapshot)) {
    const evidence = snapshot.bodyExcerpt.slice(0, 380).replace(/\s+/g, ' ').trim();
    const milestones = verifyRegistrationMilestones({
      taskDescription,
      history,
      snapshot,
      completionEvidence: evidence,
    });
    return {
      actionType: 'stop',
      targetRefId: null,
      targetDescription: 'Confirmation Screen',
      inputValue: null,
      reasoningSummary: milestones.verified
        ? 'Page explicitly displays registration confirmation evidence and all registration milestones are verified.'
        : `Confirmation text detected, but milestone verification flagged: ${milestones.missing.join('; ')}.`,
      observation: 'Observed confirmation heading and pass/reference ID on the rendered page.',
      usabilityNote: null,
      taskAppearsComplete: milestones.verified,
      completionEvidence: milestones.verified ? evidence : null,
      shouldStopReason: milestones.verified
        ? 'Task completion confirmed by visible page state and verified milestones.'
        : milestones.summary,
      executionMode: 'fallback',
    };
  }

  // 1b. E3 bounded human constraints: realistic patience threshold & caution on repeated friction.
  // E1 (Baseline) suppresses persona constraints; E2 applies persona preferences without early abandonment.
  const failedActionCount = history.filter((h) => h.status === 'failed').length;
  const consecutiveErrorSteps = history
    .slice(-4)
    .filter((h) => h.status === 'failed' || /validation|error|required|invalid/i.test(h.observation || '')).length;
  const isLowPatience = persona.patience <= 3 || persona.code === 'P3';
  const isCautiousPersona = persona.code === 'P2' || persona.code === 'P4' || persona.memory <= 3 || persona.visualAbility <= 3;

  if (condition === 'E3') {
    const abandonmentLimit = isLowPatience ? 2 : 3;
    const hitValidationWall =
      snapshot.visibleErrors.length > 0 &&
      consecutiveErrorSteps >= abandonmentLimit;
    const hitExcessSteps = isLowPatience && history.length >= 9 && !hasRegistrationConfirmationText(snapshot);
    const hitFailureThreshold = failedActionCount >= abandonmentLimit;

    if (hitValidationWall || hitFailureThreshold || hitExcessSteps) {
      const reason = hitFailureThreshold
        ? `Under E3 constraints, ${persona.code} (${persona.name}, patience ${persona.patience}/10) stopped after ${failedActionCount} failed browser action(s) without reliable progress.`
        : hitValidationWall
          ? `Under E3 constraints, ${persona.code} (${persona.name}, patience ${persona.patience}/10) abandoned safely after repeated visible validation friction (${snapshot.visibleErrors[0]}).`
          : `Under E3 constraints, ${persona.code} (${persona.name}, patience ${persona.patience}/10) abandoned safely after ${history.length} steps due to low patience threshold for multi-step detours.`;
      return {
        actionType: 'stop',
        targetRefId: null,
        targetDescription: 'Persona Patience Threshold',
        inputValue: null,
        reasoningSummary: reason,
        observation: `Condition E3 bounded constraint triggered (memory window: last 2–3 actions; failed=${failedActionCount}, errors=${snapshot.visibleErrors.length}, steps=${history.length}).`,
        usabilityNote: hitValidationWall
          ? `Validation error recovery demanded more patience than ${persona.name} (${persona.patience}/10) allows.`
          : `Workflow length/friction exceeded ${persona.name}'s patience threshold.`,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: reason,
        executionMode: 'fallback',
      };
    }
  }

  const searchTask =
    intent.kind === 'product_discovery' ||
    ((intent.kind === 'product_comparison' || intent.kind === 'product_browsing') && intent.requiresSearchBar);
  const isCatalogTask = intent.kind === 'product_comparison' || intent.kind === 'product_browsing';
  const infoTask = intent.kind === 'information_retrieval';
  const searchQuery = intent.searchQuery || '';
  const { searchInput, searchSubmit } = findSearchControls(snapshot.interactiveElements);

  const alreadySearched = history.some(
    (h) =>
      (h.actionType === 'search' && h.status === 'success') ||
      (h.actionType === 'click' && /search|go/i.test(h.targetElement) && h.status === 'success') ||
      (h.actionType === 'press' && h.inputValue === 'Enter' && h.status === 'success'),
  );
  const alreadyTypedQuery = history.some(
    (h) =>
      (h.actionType === 'type' || h.actionType === 'search') &&
      h.status === 'success' &&
      Boolean(searchQuery) &&
      (h.inputValue || '').toLowerCase().includes(searchQuery.toLowerCase().split(' ')[0]),
  );
  const looksLikeSearchResultsUrl = /[?&](k|q|query|search)=|\/s\?|\/search/i.test(snapshot.url);
  const listings = snapshot.productListings || [];

  const formatObservedProductLine = (p: ObservedProductRecord, idx: number): string => {
    const price = p.price || 'not displayed';
    const reviews = p.reviews || 'not displayed';
    const rating = p.rating ? `, rating: ${p.rating}` : '';
    const specs = p.specs && p.specs.length > 0 ? `, specs: ${p.specs.slice(0, 3).join(' | ')}` : '';
    const desc = !specs && p.description ? `, description: "${p.description.slice(0, 90)}"` : '';
    return `${idx + 1}. ${p.title} (price: ${price}${rating}, reviews: ${reviews}${specs}${desc})`;
  };

  const selectBestComparedProduct = (
    products: ObservedProductRecord[],
  ): { winner: ObservedProductRecord; rationale: string } => {
    const budget = extractBudgetConstraint(taskDescription);
    const parseRatingNum = (r?: string): number | null => {
      if (!r) return null;
      const m = r.match(/(\d(?:\.\d)?)/);
      return m ? Number(m[1]) : null;
    };
    const parseReviewCountNum = (r?: string): number => {
      if (!r) return 0;
      const m = r.replace(/,/g, '').match(/(\d+(?:\.\d+)?)(k)?/i);
      if (!m) return 0;
      return Math.round(Number(m[1]) * (m[2] ? 1000 : 1));
    };

    const scored = products.map((p) => {
      const priceNum = parsePriceValue(p.price);
      const ratingNum = parseRatingNum(p.rating);
      const reviewNum = parseReviewCountNum(p.reviews);
      const withinBudget = budget.maxPrice === null || (priceNum !== null && priceNum <= budget.maxPrice);
      let score = 0;
      if (withinBudget && budget.maxPrice !== null) score += 4;
      if (ratingNum !== null) score += ratingNum * 2;
      if (reviewNum > 0) score += Math.min(2, Math.log10(reviewNum + 1));
      if (p.specs && p.specs.length > 0) score += 0.8;
      if (p.price) score += 0.5;
      return { p, priceNum, ratingNum, reviewNum, withinBudget, score };
    });

    scored.sort((a, b) => {
      if (budget.wantsAffordable && a.priceNum !== null && b.priceNum !== null && a.priceNum !== b.priceNum) {
        if (Math.abs(a.score - b.score) < 1.2) return a.priceNum - b.priceNum;
      }
      return b.score - a.score;
    });

    const top = scored[0];
    const reasons: string[] = [];
    if (top.p.price) reasons.push(`price ${top.p.price}`);
    if (top.p.rating) reasons.push(`rating ${top.p.rating}`);
    if (top.p.reviews) reasons.push(`${top.p.reviews}`);
    if (top.p.specs && top.p.specs.length > 0) reasons.push(`specs visible (${top.p.specs.slice(0, 2).join(', ')})`);
    return {
      winner: top.p,
      rationale: reasons.length > 0 ? reasons.join(', ') : 'most complete visible product details',
    };
  };

  const buildCanonicalKey = (urlOrHref?: string, title?: string): string => {
    if (urlOrHref) {
      try {
        const parsed = new URL(urlOrHref, snapshot.url);
        return `${parsed.pathname}${parsed.search}`.replace(/\/+$/, '').toLowerCase() || '/';
      } catch {
        return urlOrHref.replace(/^demo:\/\/[^/]+/i, '').replace(/\/+$/, '').trim().toLowerCase();
      }
    }
    return (title || '').trim().toLowerCase();
  };

  const visitedProductKeys = new Set<string>();
  for (const op of observedProducts) {
    if (op.url) visitedProductKeys.add(buildCanonicalKey(op.url));
    if (op.title) visitedProductKeys.add(op.title.trim().toLowerCase());
  }
  for (const h of history) {
    if (h.actionType === 'click' && h.status === 'success') {
      if (h.pageUrl) visitedProductKeys.add(buildCanonicalKey(h.pageUrl));
      if (h.targetElement) visitedProductKeys.add(h.targetElement.trim().toLowerCase());
    }
  }

  // 2a. Multi-product browsing & comparison flow (NEVER forces sentence into search bar!)
  if (intent.wantsComparison && observedProducts.length >= intent.minProductsToInspect) {
    const compared = observedProducts.slice(0, 4);
    const lines = compared.map((p, i) => formatObservedProductLine(p, i));
    const { winner, rationale } = selectBestComparedProduct(compared);
    const missingFields = compared.some((p) => !p.price || !p.reviews || (!p.description && !(p.specs && p.specs.length)));
    const evidence = `Compared ${compared.length} distinct visited product page(s): ${lines.join('; ')}. Selected: "${winner.title}" (${rationale}).`;
    return {
      actionType: 'stop',
      targetRefId: null,
      targetDescription: 'Product Comparison Evidence',
      inputValue: null,
      reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Compared ${compared.length} distinct product page(s) using real DOM names, prices, specs, ratings, and review counts. Evidence-based selection: "${winner.title}" (${rationale}).`,
      observation: evidence.slice(0, 360),
      usabilityNote: missingFields
        ? 'One or more visited product pages omitted price, review count, or specification metadata; missing fields were not invented.'
        : null,
      taskAppearsComplete: true,
      completionEvidence: evidence.slice(0, 600),
      shouldStopReason: `Completed verified comparison of ${compared.length} distinct product pages and selected "${winner.title}".`,
      executionMode: 'fallback',
    };
  }

  if ((isCatalogTask || intent.wantsComparison) && snapshot.productDetail) {
    const lastAction = history[history.length - 1];
    const recentGoBackCount = history.slice(-3).filter((h) => h.actionType === 'go_back').length;
    const canGoBackSafely =
      lastAction?.actionType !== 'go_back' &&
      recentGoBackCount < 2 &&
      history.some(
        (h) => (h.actionType === 'navigate' || h.actionType === 'click') && h.status === 'success' && h.pageUrl && buildCanonicalKey(h.pageUrl) !== buildCanonicalKey(snapshot.url),
      );
    const needed = Math.max(1, intent.minProductsToInspect);
    if (intent.wantsComparison && observedProducts.length < needed && canGoBackSafely) {
      return {
        actionType: 'go_back',
        targetRefId: null,
        targetDescription: 'Back to product catalogue',
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Extracted visible details from "${snapshot.productDetail.title}" (${observedProducts.length}/${needed} product pages inspected). Navigating back safely to open another distinct product for comparison.`,
        observation: `Recorded price=${snapshot.productDetail.price || 'not displayed'}, reviews=${snapshot.productDetail.reviews || 'not displayed'}${snapshot.productDetail.rating ? `, rating=${snapshot.productDetail.rating}` : ''}${snapshot.productDetail.specs?.length ? `, specs=${snapshot.productDetail.specs.length}` : ''}.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }
    if (intent.wantsComparison && observedProducts.length < needed && !canGoBackSafely) {
      return {
        actionType: 'stop',
        targetRefId: null,
        targetDescription: 'Incomplete Product Comparison',
        inputValue: null,
        reasoningSummary: `Deterministic fallback could only verify ${observedProducts.length}/${needed} distinct product page(s) without repeating back-navigation loops. Stopping honestly as Incomplete.`,
        observation: `Observed products: ${observedProducts.map((p) => p.title).join(' | ') || 'none'}.`,
        usabilityNote: 'Unable to safely return to the listing page to inspect a second distinct product.',
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: `Comparison incomplete: only ${observedProducts.length}/${needed} distinct product pages inspected (stopped to avoid repeated navigation).`,
        executionMode: 'fallback',
      };
    }

    if (intent.kind === 'product_browsing' && !intent.wantsComparison) {
      const p = snapshot.productDetail;
      const evidence = `Inspected product page "${p.title}" (${p.url}): price=${p.price || 'not displayed'}, reviews=${p.reviews || 'not displayed'}${p.rating ? `, rating=${p.rating}` : ''}${p.description ? `, description="${p.description.slice(0, 140)}"` : ''}.`;
      return {
        actionType: 'stop',
        targetRefId: null,
        targetDescription: p.title.slice(0, 100),
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Inspected product detail page "${p.title}" using visible catalogue navigation.`,
        observation: evidence.slice(0, 360),
        usabilityNote: null,
        taskAppearsComplete: true,
        completionEvidence: evidence.slice(0, 600),
        shouldStopReason: 'Product detail page inspected with visible DOM evidence.',
        executionMode: 'fallback',
      };
    }
  }

  // On a product catalogue / listings page during comparison or browsing: click actual product links!
  if ((isCatalogTask || intent.wantsComparison) && listings.length > 0) {
    const subjectTokens = intent.subjectKeywords.filter(
      (t) => !['laptop', 'laptops'].includes(t) ? true : true,
    );
    const matchesSubject = (item: ProductListingInfo) => {
      if (subjectTokens.length === 0) return true;
      const hay = `${item.title} ${item.description || ''} ${item.href || ''}`.toLowerCase();
      return subjectTokens.some((tok) => hay.includes(tok));
    };
    const hasAnySubjectMatch = listings.some(matchesSubject);
    const pool = hasAnySubjectMatch ? listings.filter(matchesSubject) : listings;

    // Resolve each unvisited listing to a genuine clickable anchor refId in the current DOM
    const findListingAnchorRef = (item: ProductListingInfo): InteractiveElementInfo | null => {
      if (item.detailLinkRefId) {
        const direct = snapshot.interactiveElements.find((e) => e.refId === item.detailLinkRefId && !e.disabled);
        if (direct && !UNSAFE_ECOMMERCE_ACTION_RE.test(`${direct.text} ${direct.ariaLabel || ''}`)) return direct;
      }
      if (item.href) {
        const targetKey = buildCanonicalKey(item.href);
        const byHref = snapshot.interactiveElements.find(
          (e) =>
            (e.tag === 'a' || e.role === 'link') &&
            e.href &&
            buildCanonicalKey(e.href) === targetKey &&
            !UNSAFE_ECOMMERCE_ACTION_RE.test(`${e.text} ${e.ariaLabel || ''}`),
        );
        if (byHref) return byHref;
      }
      const normTitle = item.title.trim().toLowerCase().slice(0, 24);
      if (normTitle.length >= 4) {
        const byTitle = snapshot.interactiveElements.find(
          (e) =>
            (e.tag === 'a' || e.role === 'link') &&
            (`${e.text} ${e.title || ''} ${e.ariaLabel || ''}`.toLowerCase().includes(normTitle)) &&
            !UNSAFE_ECOMMERCE_ACTION_RE.test(`${e.text} ${e.ariaLabel || ''}`),
        );
        if (byTitle) return byTitle;
      }
      return null;
    };

    const unvisitedLink = pool
      .filter((item) => {
        const keyUrl = item.href ? buildCanonicalKey(item.href) : '';
        const keyTitle = item.title.trim().toLowerCase();
        return !(keyUrl && visitedProductKeys.has(keyUrl)) && !visitedProductKeys.has(keyTitle);
      })
      .map((item) => ({ item, anchor: findListingAnchorRef(item) }))
      .find((entry) => Boolean(entry.anchor));

    if (intent.wantsComparison && unvisitedLink?.anchor) {
      const { item, anchor } = unvisitedLink;
      return {
        actionType: 'click',
        targetRefId: anchor.refId,
        targetDescription: item.title.slice(0, 100),
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Identified real product listing "${item.title.slice(0, 60)}"${item.price ? ` (${item.price})` : ''} in the DOM catalogue and opening its product page (${observedProducts.length}/${intent.minProductsToInspect} inspected so far).`,
        observation: `Catalogue contains ${listings.length} visible product card(s); opening "${item.title.slice(0, 50)}" via link ${anchor.refId}.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }

    if (intent.kind === 'product_browsing' && !intent.wantsComparison && hasAnySubjectMatch) {
      const { matches } = rankProductsForTask(pool, taskDescription);
      const shown = (matches.length > 0 ? matches.map((m) => m.product) : pool).slice(0, 5);
      const summaryLines = shown.map((p, idx) => `${idx + 1}. ${p.title}${p.price ? ` (${p.price})` : ''}${p.rating ? ` — ${p.rating}` : ''}${p.reviews ? ` [${p.reviews}]` : ''}`);
      const evidenceText = `Browsed ${pool.length} visible catalogue listing(s) on ${snapshot.url}: ${summaryLines.join('; ')}.`;
      return {
        actionType: 'stop',
        targetRefId: null,
        targetDescription: 'Catalogue Product Listings',
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Inspected ${listings.length} real DOM product listing(s) directly from the catalogue without forcing a search-box submission.`,
        observation: evidenceText.slice(0, 360),
        usabilityNote: null,
        taskAppearsComplete: true,
        completionEvidence: evidenceText.slice(0, 600),
        shouldStopReason: 'Visible product listings collected directly from catalogue DOM.',
        executionMode: 'fallback',
      };
    }

    // If comparison requested >=2 products and fewer than required unvisited links are available on this page:
    if (intent.wantsComparison && observedProducts.length < intent.minProductsToInspect) {
      const scrollCount = history.filter((h) => h.actionType === 'scroll').length;
      if (scrollCount < 2 && snapshot.interactiveElements.length > 0 && snapshot.scrollY + 700 < snapshot.scrollHeight) {
        return {
          actionType: 'scroll',
          targetRefId: null,
          targetDescription: 'Catalogue viewport down',
          inputValue: 'down',
          reasoningSummary: `Inspected ${observedProducts.length}/${intent.minProductsToInspect} product page(s) so far; scrolling down to reveal additional product links.`,
          observation: `Scroll offset ${snapshot.scrollY} / ${snapshot.scrollHeight}px.`,
          usabilityNote: null,
          taskAppearsComplete: false,
          completionEvidence: null,
          shouldStopReason: null,
          executionMode: 'fallback',
        };
      }
      return {
        actionType: 'stop',
        targetRefId: null,
        targetDescription: 'Incomplete Product Comparison',
        inputValue: null,
        reasoningSummary: `Deterministic fallback could only inspect ${observedProducts.length} of the requested ${intent.minProductsToInspect} product page(s) on ${snapshot.url}. Stopping honestly as Incomplete without fabricating missing product details or recommendations.`,
        observation: `Observed products: ${observedProducts.map((p) => p.title).join(' | ') || 'none'}. Visible listings: ${listings.length}.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: `Comparison incomplete: only ${observedProducts.length}/${intent.minProductsToInspect} distinct product pages could be opened and inspected.`,
        executionMode: 'fallback',
      };
    }
  }

  // 2b. On catalog browsing/comparison tasks WITHOUT visible product cards yet, prefer category/navigation links BEFORE any search bar!
  if ((isCatalogTask || intent.kind === 'general_browsing') && listings.length === 0) {
    const clickedLabels = new Set(
      history.filter((h) => h.actionType === 'click' && h.status === 'success').map((h) => h.targetElement.toLowerCase()),
    );
    const navMatch = snapshot.interactiveElements
      .filter((e) => (e.tag === 'a' || e.tag === 'button' || e.role === 'link' || e.role === 'button') && e.text.trim().length > 0)
      .filter((e) => !clickedLabels.has(e.text.toLowerCase()))
      .filter((e) => !UNSAFE_ECOMMERCE_ACTION_RE.test(`${e.text} ${e.ariaLabel || ''} ${e.href || ''}`))
      .filter((e) => !isBackwardOrExitControl(e, snapshot.url))
      .filter((e) => !isSelfNavigationLink(e.href, snapshot.url))
      .map((el) => {
        const label = `${el.text} ${el.ariaLabel || ''} ${el.title || ''}`.toLowerCase();
        let score = 0;
        for (const kw of intent.subjectKeywords) {
          if (kw.length >= 3 && label.includes(kw)) score += 6;
        }
        if (isCatalogTask && /\b(computers?|electronics|notebooks?|shop|products?|catalog(?:ue)?|all products|store)\b/i.test(label)) {
          score += 2;
        }
        if (el.inFooter) score -= 4;
        return { el, score };
      })
      .filter((entry) => entry.score >= 2)
      .sort((a, b) => b.score - a.score);

    if (navMatch.length > 0) {
      const pick = navMatch[0].el;
      return {
        actionType: 'click',
        targetRefId: pick.refId,
        targetDescription: pick.text.slice(0, 100),
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Navigating via existing visible category/link "${pick.text.slice(0, 60)}" rather than forcing a search-box query.`,
        observation: `No product cards visible on current page; following relevant navigation link (score ${navMatch[0].score}).`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }
  }

  // 2c. If product discovery search task and we are on a results or category listing page with real extracted product listings
  if (searchTask && (alreadySearched || looksLikeSearchResultsUrl || listings.length >= 2) && listings.length > 0) {
    const pageCategoryContext = `${snapshot.url} ${snapshot.title || ''} ${snapshot.headings.join(' ')}`;
    const { matches, budget, recommended } = rankProductsForTask(listings, taskDescription, pageCategoryContext);
    const qualifyingMatches = budget.maxPrice !== null ? matches.filter((m) => m.withinBudget) : matches;
    const qualifyingRecommended =
      budget.maxPrice !== null
        ? (recommended && recommended.withinBudget ? recommended : qualifyingMatches[0] ?? null)
        : recommended;
    const constraintTag = budget.maxPrice !== null ? ` (budget <= ${budget.maxPrice})` : '';
    if (qualifyingMatches.length > 0) {
      const summaryLines = qualifyingMatches.slice(0, 5).map((m, idx) => {
        const p = m.product;
        const parts = [`${idx + 1}. ${p.title}`];
        if (p.price) parts.push(`(${p.price})`);
        if (p.rating) parts.push(`— ${p.rating}`);
        return parts.join(' ');
      });
      const recLine =
        qualifyingRecommended && (budget.wantsAffordable || budget.maxPrice !== null)
          ? ` Best budget-friendly real DOM match: "${qualifyingRecommended.product.title}"${qualifyingRecommended.product.price ? ` at ${qualifyingRecommended.product.price}` : ''}${qualifyingRecommended.product.rating ? ` (${qualifyingRecommended.product.rating})` : ''}.`
          : '';
      const evidenceText = `Found ${qualifyingMatches.length} visible matching product listing(s)${constraintTag} on ${snapshot.url}: ${summaryLines.join('; ')}.${recLine}`;
      return {
        actionType: 'stop',
        targetRefId: null,
        targetDescription: 'Search Results Product Listings',
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Inspected ${listings.length} real DOM product listing(s)${budget.wantsAffordable || budget.maxPrice !== null ? ' and filtered/ranked by parsed real price' : ''}, finding ${qualifyingMatches.length} matching "${searchQuery || 'catalog criteria'}"${constraintTag}. Did not add to cart, purchase, or log in.${recLine}`,
        observation: evidenceText.slice(0, 360),
        usabilityNote: qualifyingMatches.some((m) => !m.product.price || !m.product.rating)
          ? 'Some visible product listings omitted price or rating metadata; missing fields were not invented.'
          : null,
        taskAppearsComplete: true,
        completionEvidence: evidenceText.slice(0, 600),
        shouldStopReason: `Matching product listings${constraintTag} collected and verified from rendered listings.`,
        executionMode: 'fallback',
      };
    }

    const overBudgetListingsCount =
      budget.maxPrice !== null
        ? listings.filter((l) => {
            const p = parsePriceValue(l.price);
            return p !== null && p > budget.maxPrice!;
          }).length
        : 0;
    const overBudgetMatchedCount = matches.length > 0 ? matches.length : overBudgetListingsCount;
    const hadOverBudgetOnly = budget.maxPrice !== null && overBudgetMatchedCount > 0;

    // No matching (and in-budget) product in current viewport — scroll once or twice only if the page actually has more height
    const scrollCount = history.filter((h) => h.actionType === 'scroll').length;
    if (scrollCount < 2 && snapshot.scrollY + 250 < snapshot.scrollHeight) {
      return {
        actionType: 'scroll',
        targetRefId: null,
        targetDescription: 'Search results viewport down',
        inputValue: 'down',
        reasoningSummary: hadOverBudgetOnly
          ? `Inspected ${listings.length} product listing(s); ${overBudgetMatchedCount} exceeded the requested budget cap <= ${budget.maxPrice}. Scrolling down to inspect more visible listings.`
          : `Inspected ${listings.length} product listing(s), none matched all attributes of "${searchQuery}" yet. Scrolling down to inspect more visible listings.`,
        observation: `Scroll offset ${snapshot.scrollY} / ${snapshot.scrollHeight}px.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }

    return {
      actionType: 'stop',
      targetRefId: null,
      targetDescription: alreadySearched ? 'Search Results' : 'Catalogue Listings',
      inputValue: null,
      reasoningSummary: hadOverBudgetOnly
        ? `Inspected ${listings.length} visible product listing(s); ${overBudgetMatchedCount} exceeded the requested budget cap <= ${budget.maxPrice}. Not marking task complete.`
        : alreadySearched
          ? `Inspected ${listings.length} visible product listing(s) after searching for "${searchQuery}", but could not verify an exact matching product in the rendered text.`
          : `Inspected ${listings.length} visible product listing(s) on ${snapshot.url}, but could not verify a match for "${searchQuery}" in the rendered cards or budget criteria.`,
      observation: `Sample titles observed: ${listings.slice(0, 3).map((l) => `${l.title}${l.price ? ` (${l.price})` : ''}`).join(' | ').slice(0, 260)}`,
      usabilityNote: null,
      taskAppearsComplete: false,
      completionEvidence: null,
      shouldStopReason: hadOverBudgetOnly
        ? `Visible listings were inspected, but none satisfied the requested budget cap <= ${budget.maxPrice}.`
        : alreadySearched
          ? `Search executed for "${searchQuery}", but no product listing in the inspected results matched the requested criteria.`
          : `No product listing on ${snapshot.url} matched "${searchQuery}" under the requested criteria.`,
      executionMode: 'fallback',
    };
  }

  // 3. Explicit product discovery search ONLY when a clean concise query exists (max 3 tokens, never a task sentence!)
  const isCleanConciseQuery =
    Boolean(searchQuery) &&
    searchQuery.split(/\s+/).length <= 3 &&
    !/\b(browse|open|compare|listings|check|navigate|return|safely|least)\b/i.test(searchQuery);

  if (searchTask && searchInput && isCleanConciseQuery) {
    const currentValue = (searchInput.value || '').trim().toLowerCase();
    const firstToken = searchQuery.toLowerCase().split(/\s+/)[0] || '';
    const hasQueryEntered = (firstToken && currentValue.includes(firstToken)) || alreadyTypedQuery;

    if (!hasQueryEntered) {
      const label = searchInput.ariaLabel || searchInput.placeholder || searchInput.text || searchInput.id || searchInput.name || 'Search input';
      const fbIntent = detectTaskIntent(taskDescription);
      const constraintNote = fbIntent.constraintsSummary
        ? ` (preserving task constraint: ${fbIntent.constraintsSummary} for post-search filtering & verification)`
        : '';
      return {
        actionType: 'type',
        targetRefId: searchInput.refId,
        targetDescription: label.slice(0, 100),
        inputValue: searchQuery,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Identified search input "${label.slice(0, 50)}" via DOM inspection and entering concise query "${searchQuery}"${constraintNote}.`,
        observation: `Found <${searchInput.tag}>${searchInput.id ? `#${searchInput.id}` : ''}${searchInput.name ? `[name="${searchInput.name}"]` : ''} (${searchInput.type || searchInput.role || 'text'})${constraintNote}.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }

    if (hasQueryEntered && !alreadySearched) {
      if (searchSubmit) {
        const submitLabel = searchSubmit.text || searchSubmit.ariaLabel || searchSubmit.title || searchSubmit.id || 'Search submit button';
        return {
          actionType: 'click',
          targetRefId: searchSubmit.refId,
          targetDescription: submitLabel.slice(0, 100),
          inputValue: null,
          reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Submitting search query "${searchQuery}" via "${submitLabel.slice(0, 40)}".`,
          observation: `Search input contains query; clicking submit control to load real results.`,
          usabilityNote: null,
          taskAppearsComplete: false,
          completionEvidence: null,
          shouldStopReason: null,
          executionMode: 'fallback',
        };
      }
      return {
        actionType: 'press',
        targetRefId: searchInput.refId,
        targetDescription: 'Enter key on search bar',
        inputValue: 'Enter',
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): No separate search submit button detected; pressing Enter to submit "${searchQuery}".`,
        observation: `Submitting search directly via keyboard Enter.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }
  }

  const filledLabels = new Set(
    history
      .filter((h) => (h.actionType === 'type' || h.actionType === 'select') && h.status === 'success')
      .map((h) => h.targetElement.toLowerCase()),
  );
  const clickedUrls = new Set(
    history.filter((h) => h.actionType === 'click' && h.status === 'success').map((h) => h.targetElement.toLowerCase()),
  );
  const errorText = snapshot.visibleErrors.join(' ').toLowerCase();

  // 4. For non-search form tasks, fill visible unfilled form fields with dummy test data.
  // Exclude newsletter/subscribe/footer inputs and prioritize modal/form required fields & validation errors.
  const isNewsletterEl = (e: InteractiveElementInfo) =>
    Boolean(e.isNewsletterInput) ||
    /newsletter|subscribe|mailing list/i.test(`${e.text} ${e.placeholder || ''} ${e.name || ''} ${e.ariaLabel || ''}`);

  const rawInputs = snapshot.interactiveElements.filter(
    (e) =>
      (e.tag === 'input' || e.tag === 'textarea') &&
      !['hidden', 'submit', 'button', 'image', 'checkbox', 'radio', 'search'].includes(e.type || '') &&
      !e.isSearchControl &&
      !isNewsletterEl(e) &&
      !(e.inFooter && !e.inModal),
  );
  // Prefer inputs inside an open modal or inside an actual <form>
  const modalInputs = rawInputs.filter((e) => e.inModal);
  const formInputs = modalInputs.length > 0 ? modalInputs : rawInputs.filter((e) => e.inForm);
  const inputs = formInputs.length > 0 ? formInputs : rawInputs;
  const activeFormId = inputs.find((e) => e.formId)?.formId || null;

  if (!searchTask) {
    const orderedInputs = [...inputs].sort((a, b) => {
      const aErr = errorText && (errorText.includes((a.name || '').toLowerCase()) || errorText.includes((a.text || '').toLowerCase().split(' ')[0] || '___')) ? 3 : 0;
      const bErr = errorText && (errorText.includes((b.name || '').toLowerCase()) || errorText.includes((b.text || '').toLowerCase().split(' ')[0] || '___')) ? 3 : 0;
      const aModal = a.inModal ? 2 : 0;
      const bModal = b.inModal ? 2 : 0;
      return (bErr + bModal + (b.required ? 1 : 0)) - (aErr + aModal + (a.required ? 1 : 0));
    });

    for (const inp of orderedInputs) {
      const rawLabel = inp.text || inp.ariaLabel || inp.name || inp.placeholder || inp.refId;
      const label = rawLabel.toLowerCase();
      if (label.includes('search') || label.includes('keyword')) continue;
      // Under E2/E3, impatient persona (P3) skips clearly optional fields once required fields exist
      const hasRequiredFieldsLeft = orderedInputs.some((other) => other.required && !(other.value || '').trim());
      if ((condition === 'E2' || condition === 'E3') && isLowPatience && !inp.required && hasRequiredFieldsLeft) {
        continue;
      }

      const currentVal = (inp.value || '').trim();
      const mentionedInError =
        Boolean(errorText) &&
        ((inp.type === 'email' && errorText.includes('email')) ||
          (label.includes('email') && errorText.includes('email')) ||
          (label.includes('name') && (errorText.includes('name') || errorText.includes('first and last'))) ||
          ((label.includes('phone') || inp.type === 'tel') && (errorText.includes('phone') || errorText.includes('10 digit'))) ||
          (label.includes('college') && (errorText.includes('college') || errorText.includes('department') || errorText.includes('institution'))) ||
          (label.includes('sid') && errorText.includes('sid')) ||
          (inp.type === 'date' && errorText.includes('date')));
      const satisfiesBasicFormat =
        Boolean(currentVal) &&
        (inp.type === 'email' || label.includes('email')
          ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(currentVal)
          : label.includes('name') && (errorText.includes('first and last') || errorText.includes('space'))
            ? currentVal.includes(' ')
            : label.includes('phone') || inp.type === 'tel'
              ? currentVal.replace(/\D/g, '').length >= 10
              : inp.type === 'date'
                ? /^\d{4}-\d{2}-\d{2}$/.test(currentVal)
                : inp.type === 'url'
                  ? /^https?:\/\//i.test(currentVal)
                  : true);
      const alreadyFilled =
        (Boolean(currentVal) && satisfiesBasicFormat) ||
        (!mentionedInError &&
          (filledLabels.has(label) || filledLabels.has((inp.name || '').toLowerCase())));
      if (alreadyFilled) continue;

      let dummy = 'Alex Rivera';
      if (inp.type === 'email' || label.includes('email')) dummy = 'alex.rivera@example.edu';
      else if (inp.type === 'date' || /\b(date|dob|arrival|check-?in)\b/.test(label)) dummy = '2026-12-20';
      else if (inp.type === 'url' || /\b(website|portfolio|linkedin|url)\b/.test(label)) dummy = 'https://example.edu';
      else if (inp.type === 'number' || /\b(age|quantity|count|attendees|team size)\b/.test(label)) dummy = '2';
      else if (inp.tag === 'textarea' || /\b(comment|message|notes?|reason|motivation|feedback)\b/.test(label)) {
        dummy = 'Synthetic usability test submission with dummy text.';
      } else if (label.includes('sid') || label.includes('student id') || label.includes('code')) dummy = 'STU-2026-042';
      else if (label.includes('phone') || label.includes('mobile') || inp.type === 'tel') dummy = '5550104200';
      else if (label.includes('college') || label.includes('department') || label.includes('university') || label.includes('institution')) {
        dummy = 'Department of Computer Science';
      }

      const jargonNote =
        (label.includes('sid') || (!inp.placeholder && !inp.ariaLabel && rawLabel.length <= 5)) &&
        (condition === 'E2' || condition === 'E3') &&
        isCautiousPersona
          ? `Field label "${rawLabel}" lacks plain-language explanation or format example for ${persona.name}.`
          : null;

      return {
        actionType: 'type',
        targetRefId: inp.refId,
        targetDescription: rawLabel,
        inputValue: dummy,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Filling ${inp.required ? 'required ' : ''}form field "${rawLabel}" (${inp.type || inp.tag}) with dummy test value${mentionedInError ? ' (requested by validation message)' : ''}.`,
        observation: `Located <${inp.tag}> (${inp.type || 'text'})${inp.required ? ' [required]' : ''}${inp.formId ? ` in #${inp.formId}` : ''} awaiting valid input.`,
        usabilityNote: jargonNote,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }

    // Select unselected/placeholder dropdowns belonging to the active form/modal
    const selects = snapshot.interactiveElements.filter(
      (e) =>
        e.tag === 'select' &&
        !isNewsletterEl(e) &&
        (!activeFormId || !e.formId || e.formId === activeFormId),
    );
    for (const sel of selects) {
      const label = sel.text || sel.name || sel.refId;
      const lowerLabel = label.toLowerCase();
      const val = (sel.value || '').trim();
      const isPlaceholderVal = !val || /^(choose|select)\b/i.test(val);
      const mentionedInError =
        Boolean(errorText) &&
        ((lowerLabel.includes('department') && errorText.includes('department')) ||
          (lowerLabel.includes('track') && errorText.includes('track')) ||
          (lowerLabel.includes('event') && errorText.includes('event')));
      if (!isPlaceholderVal && !mentionedInError) continue;
      if (!mentionedInError && filledLabels.has(lowerLabel)) continue;

      const candidate = (sel.options || []).find(
        (opt) => opt && !/^(choose|select)\b/i.test(opt.trim()),
      );
      if (candidate) {
        return {
          actionType: 'select',
          targetRefId: sel.refId,
          targetDescription: label,
          inputValue: candidate,
          reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Choosing "${candidate}" in unselected dropdown "${label}"${mentionedInError ? ' (flagged by validation message)' : ''}.`,
          observation: `Found <select> "${label}" with current value "${val || '(empty)'}" and ${sel.options?.length || 0} option(s).`,
          usabilityNote: null,
          taskAppearsComplete: false,
          completionEvidence: null,
          shouldStopReason: null,
          executionMode: 'fallback',
        };
      }
    }

    // Radio groups in the active form/modal (pick first option of an unselected group)
    const radios = snapshot.interactiveElements.filter(
      (e) =>
        e.tag === 'input' &&
        e.type === 'radio' &&
        !e.disabled &&
        (!activeFormId || !e.formId || e.formId === activeFormId),
    );
    const radioGroups = new Map<string, InteractiveElementInfo[]>();
    for (const r of radios) {
      const key = r.name || r.refId;
      const arr = radioGroups.get(key) || [];
      arr.push(r);
      radioGroups.set(key, arr);
    }
    for (const [groupName, group] of radioGroups.entries()) {
      const anyChecked = group.some((g) => Boolean(g.checked));
      if (anyChecked) continue;
      const anyRequired = group.some((g) => Boolean(g.required)) || errorText.includes(groupName.toLowerCase());
      if (!anyRequired && (condition === 'E2' || condition === 'E3') && isLowPatience) continue;
      const pick = group[0];
      const label = pick.text || pick.ariaLabel || pick.value || groupName;
      return {
        actionType: 'click',
        targetRefId: pick.refId,
        targetDescription: `Radio: ${label.slice(0, 80)}`,
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Selecting option "${label.slice(0, 50)}" for unselected radio group "${groupName}".`,
        observation: `Radio group "${groupName}" had no checked selection across ${group.length} option(s).`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }

    // Required safe checkboxes in active form/modal (never check marketing/payment/destructive consent)
    const requiredCheckboxes = snapshot.interactiveElements.filter(
      (e) =>
        e.tag === 'input' &&
        e.type === 'checkbox' &&
        !e.disabled &&
        !e.checked &&
        !isNewsletterEl(e) &&
        (!activeFormId || !e.formId || e.formId === activeFormId) &&
        (e.required || (Boolean(errorText) && /agree|terms|checkbox|consent|confirm/.test(errorText))) &&
        !/newsletter|marketing|promotions|credit card|charge|pay|subscribe|delete/i.test(`${e.text} ${e.name || ''} ${e.ariaLabel || ''}`),
    );
    if (requiredCheckboxes.length > 0) {
      const cb = requiredCheckboxes[0];
      const label = cb.text || cb.ariaLabel || cb.name || 'Required checkbox';
      return {
        actionType: 'click',
        targetRefId: cb.refId,
        targetDescription: label.slice(0, 90),
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Checking required non-payment form checkbox "${label.slice(0, 60)}" for dummy test submission.`,
        observation: `Found unchecked required checkbox in form${activeFormId ? ` #${activeFormId}` : ''}.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }

    // Multi-step form "Next" / "Continue" button inside the active form/modal
    const nextStepBtn =
      inputs.length > 0
        ? snapshot.interactiveElements.find((e) => {
            if (isBackwardOrExitControl(e, snapshot.url)) return false;
            if (e.inFooter && !e.inModal) return false;
            const sameForm = activeFormId ? e.formId === activeFormId : Boolean(e.inForm || e.inModal);
            if (!sameForm) return false;
            return (
              (e.tag === 'button' || e.role === 'button') &&
              /^(next|next step|continue|proceed to step|step 2)$/i.test(e.text.trim()) &&
              !clickedUrls.has(e.text.toLowerCase())
            );
          })
        : undefined;
    if (nextStepBtn) {
      const btnText = nextStepBtn.text || nextStepBtn.ariaLabel || 'Next Step';
      return {
        actionType: 'click',
        targetRefId: nextStepBtn.refId,
        targetDescription: btnText,
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Current form step fields completed; advancing via "${btnText}".`,
        observation: `Multi-step form control detected inside${activeFormId ? ` #${activeFormId}` : ' active form'}.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }

    // Submit form button ONLY if it belongs to the SAME actual <form> / modal as the filled inputs.
    const submitBtn =
      inputs.length > 0
        ? snapshot.interactiveElements.find((e) => {
            if (isBackwardOrExitControl(e, snapshot.url)) return false;
            if (e.inFooter && !e.inModal) return false;
            const sameForm = activeFormId ? e.formId === activeFormId : Boolean(e.inForm || e.inModal);
            if (!sameForm) return false;
            return (
              (e.tag === 'button' && (e.type === 'submit' || /confirm rsvp|confirm & register|submit|register|send/i.test(e.text))) ||
              (e.tag === 'input' && e.type === 'submit')
            );
          })
        : undefined;
    if (submitBtn) {
      // Under E2/E3, cautious personas (P2 Elderly, P4 L2 speaker) perform one deliberate inspection
      // step to verify labels/entries before submitting the form. E1 baseline and P3 submit directly.
      const alreadyInspectedForm = history.some(
        (h) => h.actionType === 'inspect' && h.pageUrl === snapshot.url,
      );
      if ((condition === 'E2' || condition === 'E3') && isCautiousPersona && !alreadyInspectedForm) {
        return {
          actionType: 'inspect',
          targetRefId: null,
          targetDescription: `Review form entries before submitting (${persona.code})`,
          inputValue: null,
          reasoningSummary: `${condition} persona rule (${persona.code} — ${persona.name}): Pausing to review all visible form labels, values, and required fields before clicking "${submitBtn.text || 'Submit'}".`,
          observation: `Deliberate pre-submit verification check triggered for ${persona.name} (memory=${persona.memory}/10, visual=${persona.visualAbility}/10).`,
          usabilityNote: null,
          taskAppearsComplete: false,
          completionEvidence: null,
          shouldStopReason: null,
          executionMode: 'fallback',
        };
      }

      const submitText = submitBtn.text || submitBtn.ariaLabel || 'Submit Button';
      return {
        actionType: 'click',
        targetRefId: submitBtn.refId,
        targetDescription: submitText,
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): All visible required form controls filled; clicking "${submitText}" and will inspect resulting page/modal for confirmation evidence.`,
        observation: `Ready to submit form${activeFormId ? ` #${activeFormId}` : ''} on ${snapshot.url}.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: null,
        executionMode: 'fallback',
      };
    }
  }

  // 4b. Information extraction tasks (docs, university info, FAQ, policies, pricing, contact, news)
  // NEVER mark information retrieval complete from bare keyword/heading/partial-excerpt matches alone.
  if (infoTask && !searchTask && !registrationTask) {
    const infoCheck = verifyInfoRetrievalEvidence({
      taskDescription,
      snapshot,
      collectedInfo,
      isFallback: true,
    });
    if (infoCheck.verified) {
      const snippet = (infoCheck.record.supportingText || snapshot.bodyExcerpt.slice(0, 360)).replace(/\s+/g, ' ').trim();
      return {
        actionType: 'stop',
        targetRefId: null,
        targetDescription: 'Verified Informational Content',
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Verified requested factual content directly in rendered DOM body on ${snapshot.url}.`,
        observation: `Verified body excerpt: ${snippet.slice(0, 240)}`,
        usabilityNote: null,
        taskAppearsComplete: true,
        completionEvidence: `Verified visible body evidence on ${snapshot.url}: ${snippet}`,
        shouldStopReason: 'Requested informational content verified directly in rendered DOM.',
        extractedDefinition: infoCheck.record.extractedDefinition,
        identifiedKeyComponents: infoCheck.record.identifiedKeyComponents,
        extractedSummary: infoCheck.record.summary,
        supportingText: infoCheck.record.supportingText,
        executionMode: 'fallback',
      };
    }

    const lowerTask = taskDescription.toLowerCase();
    const requiresRichExtraction =
      /\b(definition|define|what is|meaning of|summarize|summary|overview|components?|key elements?|key factors?|key points?|list its|list the)\b/i.test(
        lowerTask,
      );
    const metaWords = new Set([...INFO_TASK_META_WORDS]);
    const infoKeywords = tokenizeKeywords(taskDescription).filter((t) => !metaWords.has(t));
    const lowerHeadingText = [
      ...snapshot.headings,
      ...(snapshot.activeSection?.heading ? [snapshot.activeSection.heading] : []),
    ]
      .join(' ')
      .toLowerCase();
    const lowerTitleText = (snapshot.title || '').toLowerCase();
    const lowerVisibleText = `${lowerBody} ${(snapshot.viewportText || '').toLowerCase()} ${(snapshot.activeSection?.text || '').toLowerCase()}`;
    const relevantSectionVisible = infoKeywords.some(
      (kw) => lowerHeadingText.includes(kw) || lowerTitleText.includes(kw) || lowerVisibleText.includes(kw),
    );
    const activeSectionSubstantive = Boolean(
      snapshot.activeSection &&
        ((snapshot.activeSection.text || '').length >= 80 || (snapshot.activeSection.listItems || []).length >= 2),
    );
    const scrollHistoryInfo = history.filter((h) => h.actionType === 'scroll');
    const canScrollMore = snapshot.scrollY + (snapshot.viewportHeight || 720) < snapshot.scrollHeight && scrollHistoryInfo.length < 2;
    const lastScrollFlat =
      scrollHistoryInfo.length > 0 &&
      /no new content|unchanged|reached bottom/i.test(scrollHistoryInfo[scrollHistoryInfo.length - 1].observation || '');
    const navigatedAlready = history.some((h) => h.actionType === 'click' && h.status === 'success');

    // In deterministic fallback mode on rich definition/component/summary tasks, never fabricate completion.
    // Stop cleanly as Incomplete once the relevant section is visible and scrolling is unnecessary or exhausted.
    if (requiresRichExtraction && relevantSectionVisible && (!canScrollMore || lastScrollFlat || navigatedAlready || activeSectionSubstantive)) {
      return {
        actionType: 'stop',
        targetRefId: null,
        targetDescription: 'Incomplete Information Extraction',
        inputValue: null,
        reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): ${infoCheck.verificationNote}`,
        observation: `Relevant section detected on ${snapshot.url}, but keyword matching alone cannot verify complete definition, key components, or summary.`,
        usabilityNote: null,
        taskAppearsComplete: false,
        completionEvidence: null,
        shouldStopReason: infoCheck.verificationNote,
        executionMode: 'fallback',
      };
    }
  }

  // 5. Rank forward, task-relevant links/buttons (exclude Back/Previous/Home/Exit/BrandHome/self-links & cart/login)
  const keywords = tokenizeKeywords(`${taskDescription} ${searchQuery}`);
  const onEventDetailsPage = /\/events\/[a-z0-9-]+|event-details/i.test(snapshot.url);
  const candidates = snapshot.interactiveElements
    .filter((e) => (e.tag === 'a' || e.tag === 'button' || e.role === 'link' || e.role === 'button') && e.text.trim().length > 0)
    .filter((e) => !clickedUrls.has(e.text.toLowerCase()))
    .filter((e) => !UNSAFE_ECOMMERCE_ACTION_RE.test(`${e.text} ${e.ariaLabel || ''} ${e.href || ''}`))
    .filter((e) => !isBackwardOrExitControl(e, snapshot.url))
    .filter((e) => !isSelfNavigationLink(e.href, snapshot.url))
    .map((el) => {
      const label = `${el.text} ${el.ariaLabel || ''} ${el.title || ''}`.toLowerCase();
      const cardText = (el.containerHeading || '').toLowerCase();
      const hay = `${label} ${el.href || ''} ${cardText}`.toLowerCase();
      let score = 0;

      for (const kw of keywords) {
        if (label.includes(kw)) score += 3;
        else if (cardText.includes(kw)) score += 3;
        else if (hay.includes(kw)) score += 1;
      }

      if (registrationTask) {
        // Strongly prefer genuine registration controls when task asks to register
        if (/proceed to student registration|student registration|registration form|register now/i.test(label)) score += 14;
        else if (/view\s*&\s*register|\bregister\b|\brsvp form\b|\bquick rsvp\b/i.test(label)) score += 11;
        else if (/\bevent details\b|\bsummit details\b|\bview details\b|\bfeatured summit\b/i.test(label) && !onEventDetailsPage) score += 7;
        else if (/\bexplore events\b|\bview all events\b/i.test(label) && !onEventDetailsPage) score += 4;
        // Discourage "bypass" shortcuts, footer links, header generic links, and unrelated event buttons
        if (/\bbypass\b/i.test(label)) score -= 8;
        if (el.inFooter) score -= 6;
        if (el.inHeader && !/featured summit|register/i.test(label)) score -= 6;
        if (cardText && !keywords.some((kw) => cardText.includes(kw)) && /reserve seat|details/i.test(label)) score -= 8;
        if (onEventDetailsPage && /^events$|^all events$|^events directory$|^upcoming events$/i.test(el.text.trim())) score -= 12;
      } else {
        if (/register|rsvp|summit|events|details|explore|proceed|beauty|makeup|cosmetics|search|faq|docs|documentation|pricing|contact|hours|policy|guide/i.test(hay)) score += 2;
        if (/^(next|next page|page 2|load more|view more|read more)$/i.test(el.text.trim())) score += 2;
      }

      // Persona-conditioned ranking nudges in E2 / E3 (E1 remains neutral baseline)
      if (condition === 'E2' || condition === 'E3') {
        if (isLowPatience && /\bnow\b|\bdirect\b|\bregister\b|\bsubmit\b|\bview\s*&\s*register\b/i.test(label)) {
          score += 3;
        }
        if (isCautiousPersona && el.text.trim().length >= 8 && !/\b(sid|rsvp|cta)\b/i.test(label)) {
          score += 2;
        }
        if (persona.code === 'P1' && /\b(details|guide|help|overview|learn more|explore)\b/i.test(label)) {
          score += 2;
        }
      }

      if (/archive|privacy|terms|support desk/i.test(hay) && !infoTask) score -= 6;
      return { el, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  if (candidates.length > 0) {
    const pick = candidates[0].el;
    return {
      actionType: 'click',
      targetRefId: pick.refId,
      targetDescription: pick.text.slice(0, 100),
      inputValue: null,
      reasoningSummary: `Deterministic fallback (${condition}, ${persona.code}): Selected forward task-relevant control "${pick.text.slice(0, 60)}"${pick.containerHeading ? ` under "${pick.containerHeading.slice(0, 45)}"` : ''} while avoiding brand-home, backward, and unrelated controls.`,
      observation: `Inspected ${snapshot.interactiveElements.length} interactive controls on "${snapshot.title}" (score ${candidates[0].score}).`,
      usabilityNote: null,
      taskAppearsComplete: false,
      completionEvidence: null,
      shouldStopReason: null,
      executionMode: 'fallback',
    };
  }

  const noControlsAtAll = snapshot.interactiveElements.length === 0;
  const veryThinContent = snapshot.bodyExcerpt.trim().length < 120;

  // 6. Smart scrolling: only scroll if the page actually has meaningful content,
  // prior scroll revealed new content, and meaningful document height remains beyond viewport.
  const scrollHistory = history.filter((h) => h.actionType === 'scroll');
  const lastScrollMadeNoProgress =
    scrollHistory.length > 0 &&
    /no new content|unchanged|reached bottom/i.test(scrollHistory[scrollHistory.length - 1].observation || '');
  const canScrollFurther = snapshot.scrollY + 720 < snapshot.scrollHeight;
  if (!(noControlsAtAll && veryThinContent) && !lastScrollMadeNoProgress && scrollHistory.length < 3 && canScrollFurther) {
    return {
      actionType: 'scroll',
      targetRefId: null,
      targetDescription: 'Viewport down',
      inputValue: 'down',
      reasoningSummary: 'No forward task-relevant control matched in the current viewport; scrolling down to inspect additional DOM content.',
      observation: `Before scroll: offset ${snapshot.scrollY} of ${snapshot.scrollHeight}px, ${snapshot.interactiveElements.length} controls visible.`,
      usabilityNote: null,
      taskAppearsComplete: false,
      completionEvidence: null,
      shouldStopReason: null,
      executionMode: 'fallback',
    };
  }

  const isEmptyUnusablePage = noControlsAtAll && veryThinContent && !lastScrollMadeNoProgress;
  const stopDescription = isEmptyUnusablePage
    ? `Target page ${snapshot.url} rendered no interactive controls and minimal visible text (${snapshot.bodyExcerpt.trim().length} chars, title "${snapshot.title || '(empty)'}", HTTP ${snapshot.httpStatus ?? 'unknown'}).`
    : lastScrollMadeNoProgress
      ? `Scrolling revealed no new content on ${snapshot.url} and no further forward controls matched the task.`
      : `No further relevant interactive elements detected on ${snapshot.url} (inspected ${snapshot.interactiveElements.length} control(s), ${listings.length} product listing(s)).`;

  return {
    actionType: 'stop',
    targetRefId: null,
    targetDescription: isEmptyUnusablePage ? 'Empty / Inaccessible Page' : 'Current page',
    inputValue: null,
    reasoningSummary: isEmptyUnusablePage
      ? 'Stopped honestly because the rendered page contained no interactive controls and insufficient visible content to proceed.'
      : lastScrollMadeNoProgress
        ? 'Stopped safely because the previous scroll revealed no new content and no further forward task controls were found.'
        : `No further forward task-relevant controls found in deterministic fallback mode after inspecting ${snapshot.interactiveElements.length} element(s).`,
    observation: `Exhausted safe forward candidates on ${snapshot.url} (title="${snapshot.title || '(empty)'}", HTTP=${snapshot.httpStatus ?? 'unknown'}, ${listings.length} product listing(s), scroll ${snapshot.scrollY}/${snapshot.scrollHeight}px).`,
    usabilityNote: 'Autonomous Gemini AI reasoning was unavailable; deterministic fallback stopped honestly without fabricating results.',
    taskAppearsComplete: false,
    completionEvidence: null,
    shouldStopReason: stopDescription,
    executionMode: 'fallback',
  };
}

interface DomainProfile {
  label: string;
  urlPatterns: RegExp[];
  contentPatterns: RegExp[];
  taskPatterns: RegExp[];
}

const DOMAIN_PROFILES: DomainProfile[] = [
  {
    label: 'Academic / Event Registration',
    urlPatterns: [/campusconnect/i, /eventbrite/i, /lu\.ma/i, /meetup/i, /conference/i, /summit/i, /symposium/i, /\.edu\b/i, /\.ac\./i],
    contentPatterns: [/\bsummit\b/i, /\bconference\b/i, /\bsymposium\b/i, /\bstudent registration\b/i, /\brsvp\b/i, /\bkeynote\b/i, /\bcampus events\b/i, /\bworkshop\b/i],
    taskPatterns: [/\bai innovation summit\b/i, /\bstudent registration\b/i, /\bevent registration\b/i, /\bsummit\b/i, /\bconference\b/i, /\bsymposium\b/i, /\brsvp\b/i, /\bregister for\b.*\b(event|webinar|workshop|summit|seminar)\b/i],
  },
  {
    label: 'E-Commerce / Retail Marketplace',
    urlPatterns: [/\bshop\./i, /\bstore\./i, /\bmart\./i, /\bmall\./i, /\bmarket(?:place)?\b/i, /\bretail\b/i, /\bcommerce\b/i, /\bcart\b/i],
    contentPatterns: [/\badd to cart\b/i, /\bshopping cart\b/i, /\bbuy now\b/i, /\bdeals\b/i, /\bbest sellers\b/i, /\bcheckout\b/i, /\bproduct\b/i, /\border\b/i],
    taskPatterns: [/\badd to cart\b/i, /\bshopping cart\b/i, /\bbuy a\b/i, /\border a\b/i, /\bpurchase\b/i, /\bcheckout\b/i, /\bcompare prices\b/i, /\bproduct listing\b/i],
  },
  {
    label: 'Banking & Financial Services',
    urlPatterns: [/\bbank\b/i, /\bchase\./i, /\bhdfc/i, /\bicici/i, /\bpaypal\./i, /\bstripe\./i],
    contentPatterns: [/\bwire transfer\b/i, /\bchecking account\b/i, /\bmortgage\b/i, /\bcredit card statement\b/i, /\bbalance\b/i],
    taskPatterns: [/\bwire transfer\b/i, /\bbank statement\b/i, /\bopen a checking\b/i, /\bapply for a loan\b/i, /\btransfer money\b/i],
  },
  {
    label: 'Food Delivery & Restaurants',
    urlPatterns: [/\bzomato\./i, /\bswiggy\./i, /\bubereats\./i, /\bdoordash\./i, /\bopentable\./i],
    contentPatterns: [/\border food\b/i, /\brestaurant\b/i, /\bmenu\b/i, /\bdelivery\b/i, /\btable reservation\b/i],
    taskPatterns: [/\border food\b/i, /\bbook a table\b/i, /\bdelivery menu\b/i, /\bfind a restaurant\b/i],
  },
  {
    label: 'Travel & Hospitality Booking',
    urlPatterns: [/\bbooking\./i, /\bexpedia\./i, /\bairbnb\./i, /\bmakemytrip\./i, /\bskyscanner\./i, /\bairline/i],
    contentPatterns: [/\bbook a flight\b/i, /\bhotel\b/i, /\bcheck-in\b/i, /\bitinerary\b/i, /\bboarding pass\b/i],
    taskPatterns: [/\bbook a flight\b/i, /\bhotel room\b/i, /\btrain ticket\b/i, /\bcheck flight\b/i, /\breserve a hotel\b/i],
  },
  {
    label: 'Healthcare & Medical Portal',
    urlPatterns: [/\bhospital\b/i, /\bclinic\b/i, /\bhealth\b/i, /\bmychart\b/i, /\bpracto\./i],
    contentPatterns: [/\bdoctor appointment\b/i, /\bpatient portal\b/i, /\bprescription\b/i, /\bmedical record\b/i],
    taskPatterns: [/\bdoctor appointment\b/i, /\bbook a consultation\b/i, /\bmedical record\b/i, /\brefill prescription\b/i],
  },
];

export function detectTaskDomainMismatch(
  experiment: Pick<ExperimentRecord, 'websiteUrl' | 'taskDescription' | 'status' | 'stopReason' | 'actions'>,
): TaskMismatchObservation | null {
  if (experiment.status === 'completed') return null;

  const urlText = experiment.websiteUrl || '';
  const taskText = experiment.taskDescription || '';
  const stopText = experiment.stopReason || '';
  const actionCorpus = experiment.actions
    .map((a) => `${a.pageTitle || ''} ${a.observation || ''} ${a.reasoningSummary || ''} ${a.targetElement || ''} ${a.errorDetails || ''}`)
    .join(' ');
  const siteCorpus = `${urlText} ${actionCorpus}`;

  const requestedDomains = DOMAIN_PROFILES.filter((d) =>
    d.taskPatterns.some((re) => re.test(taskText)),
  );
  const siteUrlMatches = DOMAIN_PROFILES.filter((d) =>
    d.urlPatterns.some((re) => re.test(urlText)),
  );
  const siteContentMatches = DOMAIN_PROFILES.filter((d) =>
    d.contentPatterns.some((re) => re.test(siteCorpus)),
  );

  // Explicit mismatch clues stated by the live agent or stop reason
  const explicitMismatchPhrases = [
    /task[- ]website mismatch/i,
    /does not (?:contain|offer|provide|support|have).*(?:workflow|registration|event|summit|feature|booking|portal)/i,
    /no (?:event|summit|student)?\s*registration (?:form|workflow|page|option) (?:found|exists|available|present)/i,
    /unrelated (?:website|domain|task|platform)/i,
    /wrong (?:website|site|domain)/i,
    /is an? (?:e-commerce|shopping|retail|marketplace|news|social media) (?:site|website|store|platform)/i,
  ];
  const explicitHit = explicitMismatchPhrases.find((re) => re.test(`${stopText} ${actionCorpus}`));

  // Case 1: Task unambiguously belongs to Domain A, while target URL/content belongs to Domain B (and not Domain A)
  if (requestedDomains.length > 0) {
    const req = requestedDomains[0];
    const siteLooksLikeRequested =
      req.urlPatterns.some((re) => re.test(urlText)) ||
      (req.contentPatterns.filter((re) => re.test(siteCorpus)).length >= 2);
    const conflictingSite = [...siteUrlMatches, ...siteContentMatches].find(
      (s) => s.label !== req.label,
    );

    if (!siteLooksLikeRequested && conflictingSite) {
      const evidenceSnippet =
        explicitHit
          ? stopText || actionCorpus.match(new RegExp(`.{0,60}${explicitHit.source}.{0,90}`, 'i'))?.[0] || ''
          : `URL "${urlText}" matches "${conflictingSite.label}", while observed titles/actions (${experiment.actions
              .map((a) => a.pageTitle)
              .filter(Boolean)
              .slice(0, 2)
              .join(', ') || 'initial page load'}) did not contain "${req.label}" workflows.`;
      return {
        detected: true,
        classification: 'Task-Website Mismatch',
        websiteDomainType: conflictingSite.label,
        requestedTaskDomain: req.label,
        reason: `Task-Website Mismatch: The assigned task requires a "${req.label}" workflow (${taskText.slice(0, 120)}), whereas ${urlText} operates as a "${conflictingSite.label}" site and does not offer this workflow. The task could not be completed due to scope mismatch rather than a website usability defect.`,
        evidence: evidenceSnippet.trim() || `Target URL domain (${conflictingSite.label}) does not match assigned task domain (${req.label}).`,
      };
    }
  }

  // Case 2: Agent explicitly observed that the website does not contain the requested workflow
  if (explicitHit) {
    const detectedSiteType = siteUrlMatches[0]?.label || siteContentMatches[0]?.label || 'Target Website';
    const detectedTaskType = requestedDomains[0]?.label || 'Assigned Task Workflow';
    const matchSnippet = `${stopText} ${actionCorpus}`.match(new RegExp(`.{0,40}${explicitHit.source}.{0,120}`, 'i'))?.[0]?.trim();
    return {
      detected: true,
      classification: 'Task-Website Mismatch',
      websiteDomainType: detectedSiteType,
      requestedTaskDomain: detectedTaskType,
      reason: `Task-Website Mismatch: The website (${urlText}) does not contain the workflow required to complete the assigned task. Non-completion reflects a task-domain mismatch, not a website usability violation.`,
      evidence: matchSnippet || stopText || 'Autonomous agent observation confirmed the requested workflow does not exist on this site.',
    };
  }

  return null;
}

function isMismatchComplaintIssue(issueText: string, taskDescription: string): boolean {
  const lower = issueText.toLowerCase();
  if (/task[- ]website mismatch|unrelated task|wrong website|outside the (?:website|site)'?s domain|does not (?:contain|offer|provide|support) the requested/i.test(lower)) {
    return true;
  }
  if (/task ended with status "(?:incomplete|stopped)"|could not verify successful completion/i.test(lower)) {
    return true;
  }
  const taskKeywords = tokenizeKeywords(taskDescription).slice(0, 5);
  if (
    taskKeywords.length > 0 &&
    /missing|no |lack(?:s|ing)?|cannot find|not available|not found|absent/.test(lower) &&
    taskKeywords.some((kw) => lower.includes(kw))
  ) {
    return true;
  }
  return false;
}

export async function evaluateExperimentHeuristics(params: {
  experiment: Pick<
    ExperimentRecord,
    | 'websiteUrl'
    | 'taskDescription'
    | 'condition'
    | 'personaSnapshot'
    | 'status'
    | 'completionEvidence'
    | 'stopReason'
    | 'actions'
    | 'executionMode'
    | 'executionTrace'
  >;
  forceFallback?: boolean;
  deadlineAtMs?: number;
}): Promise<HeuristicEvaluationResult> {
  const { experiment } = params;
  // Pre-check task-domain alignment before assigning any website usability severity
  const preDetectedMismatch = detectTaskDomainMismatch(experiment);

  const actionDigest = experiment.actions
    .map(
      (a) =>
        `#${a.actionNumber} [${a.actionType}] source=${a.decisionSource || 'unspecified'} target="${a.targetElement.slice(0, 80)}" status=${a.status}${a.errorDetails ? ` err="${a.errorDetails.slice(0, 120)}"` : ''} obs="${(a.observation || '').slice(0, 200)}" url="${a.pageUrl || ''}"`,
    )
    .join('\n');

  if (!params.forceFallback && experiment.executionMode === 'gemini') {
    const schema = {
      type: 'object',
      properties: {
        taskWebsiteMismatch: {
          type: 'object',
          properties: {
            detected: { type: 'boolean' },
            websiteDomainType: { type: 'string' },
            requestedTaskDomain: { type: 'string' },
            reason: { type: 'string' },
            evidence: { type: 'string' },
          },
          required: ['detected', 'reason', 'evidence'],
        },
        summary: { type: 'string' },
        issues: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              heuristicId: { type: 'integer' },
              classification: { type: 'string', enum: ['usability_defect', 'task_website_mismatch'] },
              description: { type: 'string' },
              evidence: { type: 'string' },
              severity: { type: 'integer' },
              affectedElement: { type: 'string' },
              userImpact: { type: 'string' },
              suggestedImprovement: { type: 'string' },
            },
            required: ['heuristicId', 'classification', 'description', 'evidence', 'severity', 'affectedElement', 'userImpact', 'suggestedImprovement'],
          },
        },
        scores: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              heuristicId: { type: 'integer' },
              score: { type: 'number' },
              notes: { type: 'string' },
            },
            required: ['heuristicId', 'score', 'notes'],
          },
        },
      },
      required: ['taskWebsiteMismatch', 'summary', 'issues', 'scores'],
    };

    const prompt = [
      `WEBSITE: ${experiment.websiteUrl}`,
      `TASK: ${experiment.taskDescription}`,
      `CONDITION: ${experiment.condition} (${EXPERIMENT_CONDITIONS[experiment.condition].name})`,
      experiment.condition === 'E1'
        ? `PERSONA: Baseline (E1 — persona constraints intentionally disabled)`
        : `PERSONA: ${experiment.personaSnapshot.code} — ${experiment.personaSnapshot.name} (Experience: ${experiment.personaSnapshot.experience}, Language: ${experiment.personaSnapshot.languageFluency}, Patience: ${experiment.personaSnapshot.patience}/10, Memory: ${experiment.personaSnapshot.memory}/10, Visual: ${experiment.personaSnapshot.visualAbility}/10, Behaviour: ${experiment.personaSnapshot.behaviour})`,
      `FINAL STATUS: ${experiment.status}`,
      `COMPLETION EVIDENCE: ${experiment.completionEvidence || 'None'}`,
      `STOP REASON: ${experiment.stopReason || 'None'}`,
      preDetectedMismatch
        ? `PRE-CHECK SIGNAL: Possible Task-Website Mismatch (${preDetectedMismatch.requestedTaskDomain} vs ${preDetectedMismatch.websiteDomainType}). Verify strictly from evidence below.`
        : '',
      '',
      'ACTION LOG EVIDENCE:',
      actionDigest || '(No actions recorded)',
      '',
      'NIELSEN 10 HEURISTICS:',
      HEURISTICS.map((h) => `${h.id}. ${h.name}`).join('\n'),
      '',
      'STEP 1 — TASK-DOMAIN MISMATCH & ACCESS RESTRICTION CHECK (MANDATORY BEFORE SCORING):',
      'Determine whether the assigned task actually belongs on the target website (e.g., an event registration task on an e-commerce retail site is a Task-Website Mismatch because a retail store is NOT an event registration portal).',
      '- If a Task-Website Mismatch exists: set taskWebsiteMismatch.detected=true with clear reason & evidence.',
      '- Do NOT classify access restrictions (CAPTCHA/bot protection, Site Maintenance/downtime pages, WAF/geo-blocks, HTTP 403/429/5xx errors, or empty/inaccessible pages) as Nielsen heuristic violations.',
      '- Do NOT classify missing unrelated task workflows or inability to complete an unrelated task as Nielsen heuristic violations (mark classification="task_website_mismatch" with severity=0 if noted at all, or omit from issues).',
      '- Do NOT penalize the target website’s Nielsen heuristic scores for unrelated task requirements or access restrictions.',
      '- DO preserve genuine website usability defects independently observed on real site features (e.g. broken control click failure, inaccessible form error, unclear existing site label).',
      '',
      'STEP 2 — EVIDENCE-BASED EVALUATION:',
      'Only report defects supported by actual action log observations. Severity scale for genuine usability_defect items: 0=none, 1=cosmetic, 2=minor, 3=major, 4=critical. Provide 0-100 heuristic scores grounded strictly in observed website interaction.',
    ].join('\n');

    const res = await callGeminiJson<{
      taskWebsiteMismatch?: {
        detected: boolean;
        websiteDomainType?: string;
        requestedTaskDomain?: string;
        reason?: string;
        evidence?: string;
      };
      summary: string;
      issues: Array<{
        heuristicId: number;
        classification?: 'usability_defect' | 'task_website_mismatch';
        description: string;
        evidence: string;
        severity: number;
        affectedElement: string;
        userImpact: string;
        suggestedImprovement: string;
      }>;
      scores: Array<{ heuristicId: number; score: number; notes: string }>;
    }>({
      systemInstruction:
        'You are a rigorous HCI researcher evaluating real browser usability testing logs. Always evaluate Task-Website Mismatch BEFORE assigning Nielsen heuristic violations. Never penalize a website for lacking an unrelated workflow. Preserve genuine observed usability defects. Never fabricate evidence.',
      input: prompt,
      schema,
      timeoutMs: getGeminiEvalTimeoutMs(),
      maxRetries: Math.min(1, getGeminiMaxRetries()),
      thinkingLevel: getGeminiEvalThinkingLevel(),
      deadlineAtMs: params.deadlineAtMs,
      stage: 'evaluation',
    });

    if ('data' in res) {
      const blockedByAccessRestriction =
        experiment.status !== 'completed' &&
        (experiment.actions.some(
          (a) =>
            (a.status === 'blocked' || a.actionType === 'stop') &&
            /captcha|validatecaptcha|continue shopping|bot[- ]verification|bot protection|recaptcha|hcaptcha|turnstile|access verification|access restriction|access denial|access denied|unusual traffic|site maintenance|under maintenance|scheduled maintenance|temporarily unavailable|service unavailable|contact your administrator|empty \/ inaccessible|empty page|blank page|inaccessible content|waf|geo-block|external website rate limit|external rate limit|external_rate_limit|http (?:401|403|429|451|500|502|503|504)|reference #/i.test(
              `${a.targetElement} ${a.errorDetails || ''} ${a.observation || ''} ${a.reasoningSummary || ''}`,
            ),
        ) ||
          /site maintenance|under maintenance|bot-verification|captcha|empty \/ inaccessible|inaccessible content|access restriction|external website rate limit|external rate limit|waf|http (?:401|403|429|451|500|502|503|504)/i.test(
            experiment.stopReason || '',
          ));

      const geminiMismatch = res.data.taskWebsiteMismatch?.detected
        ? {
            detected: true,
            classification: 'Task-Website Mismatch' as const,
            websiteDomainType: res.data.taskWebsiteMismatch.websiteDomainType || preDetectedMismatch?.websiteDomainType,
            requestedTaskDomain: res.data.taskWebsiteMismatch.requestedTaskDomain || preDetectedMismatch?.requestedTaskDomain,
            reason: String(res.data.taskWebsiteMismatch.reason || preDetectedMismatch?.reason || 'The assigned task falls outside the target website’s domain.').slice(0, 500),
            evidence: String(res.data.taskWebsiteMismatch.evidence || preDetectedMismatch?.evidence || 'Verified during autonomous evaluation.').slice(0, 500),
          }
        : preDetectedMismatch;

      // Reclassify or keep genuine issues cleanly
      let genuineIdx = 0;
      const issues: UsabilityIssue[] = [];
      for (const item of (res.data.issues || []).slice(0, 15)) {
        const isMismatchItem =
          item.classification === 'task_website_mismatch' ||
          (Boolean(geminiMismatch?.detected) &&
            isMismatchComplaintIssue(`${item.description} ${item.evidence}`, experiment.taskDescription));

        if (isMismatchItem) {
          // Do not store task-domain mismatches as penalized Nielsen violations
          continue;
        }
        genuineIdx += 1;
        const hid = Math.min(10, Math.max(1, Math.round(item.heuristicId || 1)));
        const heuristic = HEURISTICS.find((h) => h.id === hid) || HEURISTICS[0];
        const sev = Math.min(4, Math.max(0, Math.round(item.severity || 0))) as 0 | 1 | 2 | 3 | 4;
        const affected = String(item.affectedElement || 'Page').slice(0, 160);
        const evidenceStr = String(item.evidence || 'Observed in action timeline.').slice(0, 400);
        const actionNumMatch = evidenceStr.match(/#(\d+)/);
        const matchedAction = actionNumMatch
          ? experiment.actions.find((a) => a.actionNumber === Number(actionNumMatch[1]) && a.screenshotRef)
          : experiment.actions.find(
              (a) =>
                a.screenshotRef &&
                affected.length > 2 &&
                a.targetElement.toLowerCase().includes(affected.toLowerCase().slice(0, 18)),
            );
        issues.push({
          issueCode: `UI-${String(genuineIdx).padStart(2, '0')}`,
          heuristicId: hid,
          heuristicCategory: heuristic.name,
          classification: 'usability_defect',
          description: String(item.description || '').slice(0, 400),
          evidence: evidenceStr,
          severity: sev,
          affectedElement: affected,
          userImpact: String(item.userImpact || '').slice(0, 300),
          suggestedImprovement: String(item.suggestedImprovement || '').slice(0, 300),
          screenshotRef: matchedAction?.screenshotRef || null,
        });
      }

      const unobservableBlockedRun = blockedByAccessRestriction && issues.length === 0;
      const scores: HeuristicScore[] = HEURISTICS.map((h) => {
        const found = (res.data.scores || []).find((s) => Math.round(s.heuristicId) === h.id);
        const hIssues = issues.filter((i) => i.heuristicId === h.id);
        const maxSev = hIssues.length ? Math.max(...hIssues.map((i) => i.severity)) : 0;
        // Keep Gemini heuristic rows honest: never emit misleading 80/100 scores when an access restriction prevented observing the site
        let scoreVal = unobservableBlockedRun
          ? 0
          : found
            ? Math.min(100, Math.max(0, Math.round(found.score)))
            : 80;
        if (!unobservableBlockedRun && geminiMismatch?.detected && hIssues.length === 0) {
          scoreVal = Math.max(scoreVal, 80);
        }
        return {
          heuristicId: h.id,
          name: h.name,
          score: scoreVal,
          issueCount: hIssues.length,
          maxSeverity: maxSev,
          notes: unobservableBlockedRun
            ? 'Not penalized — external access restriction prevented observing the live website.'
            : geminiMismatch?.detected && hIssues.length === 0
              ? 'Not penalized — task-domain mismatch excluded from website usability scoring.'
              : found
                ? String(found.notes || '').slice(0, 260)
                : 'Evaluated based on observed session evidence.',
        };
      });

      const summary = geminiMismatch?.detected
        ? `Classified as Task-Website Mismatch (excluded from website usability defects): ${geminiMismatch.reason} Preserved ${issues.length} genuine website usability defect(s).`
        : String(res.data.summary || 'Evidence-based heuristic evaluation completed.').slice(0, 800);

      return {
        summary,
        taskMismatch: geminiMismatch,
        issues,
        scores,
        executionMode: 'gemini',
        apiMeta: res.apiMeta,
      };
    }

    const fbEval = buildDeterministicHeuristicEvaluation(experiment, res.error, preDetectedMismatch);
    return { ...fbEval, apiMeta: res.apiMeta };
  }

  const stoppedBeforePlanningByAccessBlock =
    experiment.status === 'blocked' &&
    experiment.actions.every((a) => a.decisionSource === 'browser_layer' || a.actionType === 'navigate' || a.actionType === 'stop') &&
    experiment.actions.some(
      (a) =>
        a.actionType === 'stop' &&
        a.status === 'blocked' &&
        /(captcha|bot|maintenance|downtime|waf|access restriction|rate limit|http\s*(401|403|429|451|50\d)|empty|inaccessible)/i.test(
          `${a.targetElement || ''} ${a.errorDetails || ''}`,
        ),
    );
  const fbEval = buildDeterministicHeuristicEvaluation(
    experiment,
    stoppedBeforePlanningByAccessBlock
      ? 'Stopped safely before AI or fallback action planning because the target page could not be observed for heuristic scoring.'
      : experiment.executionMode === 'hybrid'
        ? 'Evaluation generated in rule-based fallback mode because the session switched from Gemini AI to fallback mid-run.'
        : experiment.executionMode === 'fallback'
          ? 'Evaluation generated in deterministic fallback mode (0 Gemini agent actions executed).'
          : null,
    preDetectedMismatch,
  );
  return {
    ...fbEval,
    apiMeta: { attempted: false, succeeded: false, status: 'not_called', error: null, latencyMs: null },
  };
}

export function buildDeterministicHeuristicEvaluation(
  experiment: Pick<
    ExperimentRecord,
    | 'websiteUrl'
    | 'taskDescription'
    | 'condition'
    | 'personaSnapshot'
    | 'status'
    | 'completionEvidence'
    | 'stopReason'
    | 'actions'
    | 'executionMode'
    | 'executionTrace'
  >,
  fallbackReason: string | null,
  preDetectedMismatch?: TaskMismatchObservation | null,
): HeuristicEvaluationResult {
  const mismatch = preDetectedMismatch !== undefined ? preDetectedMismatch : detectTaskDomainMismatch(experiment);
  const issues: UsabilityIssue[] = [];
  const pushIssue = (
    heuristicId: number,
    description: string,
    evidence: string,
    severity: 0 | 1 | 2 | 3 | 4,
    affectedElement: string,
    userImpact: string,
    suggestedImprovement: string,
    screenshotRef?: string | null,
  ) => {
    const h = HEURISTICS.find((x) => x.id === heuristicId) || HEURISTICS[0];
    issues.push({
      issueCode: `UI-${String(issues.length + 1).padStart(2, '0')}`,
      heuristicId,
      heuristicCategory: h.name,
      classification: 'usability_defect',
      description,
      evidence,
      severity,
      affectedElement,
      userImpact,
      suggestedImprovement,
      screenshotRef: screenshotRef || null,
    });
  };

  // Separate access restrictions (CAPTCHA/bot gates, maintenance pages, WAF/geo-blocks, HTTP errors, empty/inaccessible pages)
  // and AI unavailability from genuine website usability defects.
  const accessRestrictionAction = experiment.actions.find(
    (a) =>
      (a.status === 'blocked' || a.actionType === 'stop') &&
      /captcha|validatecaptcha|continue shopping|bot[- ]verification|bot protection|recaptcha|hcaptcha|turnstile|access verification|access restriction|access denial|access denied|unusual traffic|site maintenance|under maintenance|scheduled maintenance|temporarily unavailable|service unavailable|contact your administrator|empty \/ inaccessible|empty page|blank page|inaccessible content|waf|geo-block|external website rate limit|external rate limit|external_rate_limit|http (?:401|403|429|451|500|502|503|504)|reference #/i.test(
        `${a.targetElement} ${a.errorDetails || ''} ${a.observation || ''} ${a.reasoningSummary || ''}`,
      ),
  );
  const blockedByAccessRestriction =
    experiment.status !== 'completed' &&
    Boolean(
      accessRestrictionAction ||
        /site maintenance|under maintenance|bot-verification|captcha|empty \/ inaccessible|inaccessible content|access restriction|external website rate limit|external rate limit|waf|http (?:401|403|429|451|500|502|503|504)/i.test(
          experiment.stopReason || '',
        ),
    );
  const accessRestrictionLabel = accessRestrictionAction?.targetElement || 'Access Restriction';
  const isRateLimitStop = /external website rate limit|external rate limit|external_rate_limit|http 429/i.test(
    `${accessRestrictionAction?.targetElement || ''} ${accessRestrictionAction?.errorDetails || ''} ${experiment.stopReason || ''}`,
  );
  const isMaintenanceStop = /maintenance|temporarily unavailable|service unavailable|contact your administrator/i.test(
    `${accessRestrictionAction?.targetElement || ''} ${accessRestrictionAction?.errorDetails || ''} ${experiment.stopReason || ''}`,
  );
  const isBotGateStop = /captcha|validatecaptcha|continue shopping|bot[- ]verification|bot protection|recaptcha|hcaptcha|turnstile|unusual traffic/i.test(
    `${accessRestrictionAction?.targetElement || ''} ${accessRestrictionAction?.errorDetails || ''} ${experiment.stopReason || ''}`,
  );
  const isEmptyPageStop = /empty \/ inaccessible|empty page|blank page|no interactive controls|inaccessible content/i.test(
    `${accessRestrictionAction?.targetElement || ''} ${accessRestrictionAction?.errorDetails || ''} ${experiment.stopReason || ''}`,
  );
  const stoppedDueToAiFallback =
    experiment.status !== 'completed' &&
    Boolean(fallbackReason) &&
    /quota|rate limit|timed out|timeout|api key|unavailable/i.test(fallbackReason || '');

  // Always preserve genuine usability defects independently observed during real interactions
  for (const act of experiment.actions) {
    if (act.status === 'failed') {
      pushIssue(
        9,
        `Browser interaction failed on "${act.targetElement}".`,
        `Action #${act.actionNumber} (${act.actionType}): ${act.errorDetails || 'Execution error.'}`,
        3,
        act.targetElement,
        'Interrupted user progress and required retry or workaround.',
        'Ensure interactive controls remain visible, stable, and clearly labeled with reliable accessible names.',
        act.screenshotRef || null,
      );
    }
    if (act.status === 'blocked' && !mismatch?.detected && !blockedByAccessRestriction) {
      pushIssue(
        3,
        `Automated access or task path was blocked on ${act.pageUrl || experiment.websiteUrl}.`,
        act.errorDetails || act.observation || 'Blocked by login or payment gate.',
        3,
        act.targetElement,
        'Prevents unauthenticated or first-time visitors from completing the workflow directly.',
        'Clarify prerequisites up front before users begin multi-step tasks.',
        act.screenshotRef || null,
      );
    }
    if (act.targetElement.toLowerCase().includes('sid')) {
      pushIssue(
        2,
        'Abbreviated form label "SID Code" uses institutional jargon without plain-language expansion.',
        `Action #${act.actionNumber} observed field "${act.targetElement}" during form entry.`,
        experiment.personaSnapshot.code === 'P4' || experiment.personaSnapshot.code === 'P2' ? 2 : 1,
        act.targetElement,
        'May slow down non-native English speakers or infrequent visitors trying to interpret the field.',
        'Replace "SID Code" with "Student ID Number" and show a clear format example.',
        act.screenshotRef || null,
      );
    }
  }

  // Only emit incomplete-task usability defect when the task actually matched the website's domain
  // AND was not stopped by an access restriction (CAPTCHA, maintenance, WAF, HTTP error, empty page) or AI unavailability.
  if (experiment.status !== 'completed' && !mismatch?.detected && !blockedByAccessRestriction && !stoppedDueToAiFallback) {
    pushIssue(
      1,
      `Task ended with status "${experiment.status}" rather than confirmed completion.`,
      experiment.stopReason || `Reached ${experiment.actions.length} action(s) without visible task confirmation evidence.`,
      experiment.status === 'blocked' ? 3 : 2,
      experiment.websiteUrl,
      'User could not verify successful completion of the intended goal.',
      'Provide clearer step-by-step progress cues and prominent next-step calls to action.',
    );
  }

  const totalActions = experiment.actions.length;
  const failedCount = experiment.actions.filter((a) => a.status === 'failed').length;
  if (totalActions > 8 && !mismatch?.detected) {
    pushIssue(
      7,
      `Task required ${totalActions} sequential actions, indicating elevated navigation effort.`,
      `Recorded ${totalActions} browser actions on ${experiment.websiteUrl}.`,
      experiment.personaSnapshot.patience <= 3 ? 3 : 2,
      'Navigation flow',
      'Impatient or busy users face higher abandonment risk on multi-step journeys.',
      'Surface a direct primary action link from the landing page to the target task.',
    );
  }

  const nonDefectStop = Boolean(mismatch?.detected || blockedByAccessRestriction || stoppedDueToAiFallback);
  const agentActionsObserved = experiment.actions.filter((a) => a.decisionSource !== 'browser_layer').length;
  const hasInsufficientTaskEvidence =
    (!mismatch?.detected && !blockedByAccessRestriction && agentActionsObserved === 0 && issues.length === 0) ||
    (experiment.status === 'completed' && agentActionsObserved === 0 && !experiment.completionEvidence);
  const unobservableBlockedRun = blockedByAccessRestriction && issues.length === 0;
  const isUnscored = unobservableBlockedRun || hasInsufficientTaskEvidence;

  const restrictionNote = isRateLimitStop
    ? 'Not penalized — external website rate limiting (HTTP 429) prevented product detail inspection.'
    : isMaintenanceStop
      ? 'Not penalized — site maintenance / downtime page prevented task evaluation.'
      : isBotGateStop
        ? 'Not penalized — automated bot-verification / CAPTCHA protection blocked access before task evaluation.'
        : isEmptyPageStop
          ? 'Not penalized — target page rendered empty/inaccessible content with no usable controls.'
          : 'Not penalized — external access restriction prevented task evaluation.';

  const scores: HeuristicScore[] = HEURISTICS.map((h) => {
    const hIssues = issues.filter((i) => i.heuristicId === h.id);
    const maxSev = hIssues.length ? Math.max(...hIssues.map((i) => i.severity)) : 0;
    // Do NOT report a misleading usability score when an access restriction or insufficient task evidence prevented evaluating the site.
    const score = isUnscored
      ? 0
      : Math.max(
          15,
          Math.min(
            96,
            (experiment.status === 'completed' || nonDefectStop ? 84 : 62) -
              (hIssues.reduce((acc, i) => acc + i.severity * 9, 0) + (h.id === 9 ? failedCount * 4 : 0)),
          ),
        );
    return {
      heuristicId: h.id,
      name: h.name,
      score,
      issueCount: hIssues.length,
      maxSeverity: maxSev,
      notes:
        hIssues.length > 0
          ? `[Browser evidence] ${hIssues.length} genuine issue(s) recorded (max severity ${maxSev}).`
          : mismatch?.detected
            ? '[Rule-based classification] Not penalized — Task-Website Mismatch excluded from website usability scoring.'
            : blockedByAccessRestriction
              ? `[Browser evidence] ${restrictionNote}`
              : hasInsufficientTaskEvidence
                ? '[Not scored] Insufficient task execution evidence to assess this heuristic.'
                : stoppedDueToAiFallback
                  ? '[Rule-based fallback note] Not penalized — agent stopped during AI fallback without an observed website usability defect.'
                  : `[Fallback rule-based evaluation] No direct defect observed for ${h.shortName.toLowerCase()} in recorded action log.`,
    };
  });

  const restrictionHeadline = isRateLimitStop
    ? 'external website rate limiting (HTTP 429)'
    : isMaintenanceStop
      ? 'a site maintenance / downtime page'
      : isBotGateStop
        ? 'an automated bot-verification / CAPTCHA gate'
        : isEmptyPageStop
          ? 'an empty or inaccessible page'
          : `an access restriction (${accessRestrictionLabel})`;

  // Derive accurate execution & persona wording consistent with canonical execution metadata
  const trace = experiment.executionTrace;
  const actionGemini = experiment.actions.filter((a) => a.decisionSource === 'gemini').length;
  const actionFallback = experiment.actions.filter((a) => a.decisionSource === 'fallback').length;
  const traceGemini = trace ? Math.max(0, Number(trace.geminiActionDecisions ?? 0)) : 0;
  const traceFallback = trace ? Math.max(0, Number(trace.fallbackActionDecisions ?? 0)) : 0;
  const useTraceCounts = trace != null && (traceGemini > 0 || traceFallback > 0 || actionGemini + actionFallback === 0);
  const geminiActionCount = useTraceCounts ? traceGemini : actionGemini;
  const fallbackActionCount = useTraceCounts ? traceFallback : actionFallback;
  const isHybridRun =
    (geminiActionCount > 0 && fallbackActionCount > 0) ||
    (experiment.executionMode === 'hybrid' && geminiActionCount > 0);
  const isFallbackOnlyRun = !isHybridRun && geminiActionCount === 0;

  const blockedBeforeAgentPlanning = unobservableBlockedRun && isFallbackOnlyRun && fallbackActionCount === 0;
  let executionPersonaNote = '';
  if (blockedBeforeAgentPlanning) {
    executionPersonaNote =
      ` Agent Actions: 0 Gemini, 0 fallback (stopped by browser safety layer before planning).` +
      (experiment.condition === 'E2' || experiment.condition === 'E3'
        ? ` Persona Instructions Sent: No. Persona Behavior Verified: No.` +
          (experiment.condition === 'E3' ? ' E3 Constraints: Not applied.' : '')
        : '') +
      ` Evaluation Source: Evaluation Unavailable (page could not be observed for scoring). Research Eligibility: Ineligible${experiment.condition === 'E1' ? '.' : ' for Gemini persona comparison.'}`;
  } else if (experiment.condition === 'E2' || experiment.condition === 'E3') {
    if (isHybridRun) {
      const sentFlag =
        trace?.personaInstructionsSent !== undefined
          ? trace.personaInstructionsSent
          : trace?.personaInjectedToGemini !== undefined
            ? trace.personaInjectedToGemini
            : null;
      const sentLabel =
        sentFlag === true
          ? 'Yes (partial — Gemini actions only)'
          : sentFlag === false
            ? 'No'
            : 'Unverified';
      const eligLabel = sentFlag === false ? 'Ineligible' : 'Needs Review';
      executionPersonaNote =
        ` Execution Mode: Hybrid Gemini + Fallback — ${geminiActionCount} Gemini action(s), ${fallbackActionCount} fallback action(s).` +
        ` Persona Instructions Sent: ${sentLabel}.` +
        ` Persona Behavior Verified: Unverified.` +
        (experiment.condition === 'E3'
          ? ' E3 Constraints: Unverified (partial — fallback actions did not enforce E3).'
          : '') +
        ` Evaluation Source: Fallback Rule-Based Evaluation. Research Eligibility: ${eligLabel}.`;
    } else if (isFallbackOnlyRun) {
      executionPersonaNote =
        ` Execution Mode: Deterministic Fallback (0 Gemini agent actions).` +
        ` Persona Instructions Sent: No.` +
        ` Persona Behavior Verified: No.` +
        (experiment.condition === 'E3' ? ' E3 Constraints: Not applied.' : '') +
        ' Evaluation Source: Fallback Rule-Based Evaluation. Research Eligibility: Ineligible for Gemini persona comparison.';
    } else {
      executionPersonaNote =
        ` Execution Mode: Gemini AI (${geminiActionCount} Gemini action(s), 0 fallback action(s)).` +
        ' Evaluation Source: Fallback Rule-Based Evaluation. Research Eligibility: Needs Review (excluded from primary pure-Gemini analysis).';
    }
  } else if (isHybridRun) {
    executionPersonaNote =
      ` Execution Mode: Hybrid Gemini + Fallback — ${geminiActionCount} Gemini action(s), ${fallbackActionCount} fallback action(s).` +
      ' Evaluation Source: Fallback Rule-Based Evaluation. Research Eligibility: Needs Review.';
  } else if (isFallbackOnlyRun) {
    executionPersonaNote =
      ' Execution Mode: Deterministic Fallback (0 Gemini agent actions). Evaluation Source: Fallback Rule-Based Evaluation. Research Eligibility: Ineligible as a Gemini AI run.';
  } else {
    executionPersonaNote =
      ` Execution Mode: Gemini AI (${geminiActionCount} Gemini action(s), 0 fallback action(s)). Evaluation Source: Fallback Rule-Based Evaluation. Research Eligibility: Needs Review (excluded from primary pure-Gemini analysis).`;
  }

  const summary = mismatch?.detected
    ? `[Fallback Rule-Based Evaluation] Classified as Task-Website Mismatch (excluded from website usability defect count & average severity). ${mismatch.reason} Browser evidence recorded ${experiment.actions.length} real action(s) and preserved ${issues.length} genuine website usability defect(s).${executionPersonaNote}`
    : blockedBeforeAgentPlanning
      ? `[Evaluation Unavailable — Access Restriction] Stopped safely because ${experiment.websiteUrl} served ${restrictionHeadline} (${experiment.stopReason || 'access restricted'}). Classified as an access restriction rather than a website usability defect (${issues.length} genuine usability defect(s) recorded).${fallbackReason ? ` Note: ${fallbackReason}` : ''}${executionPersonaNote}`
      : blockedByAccessRestriction
        ? `[Fallback Rule-Based Evaluation] Stopped safely because ${experiment.websiteUrl} served ${restrictionHeadline} (${experiment.stopReason || 'access restricted'}). Classified as an access restriction rather than a website usability defect (${issues.length} genuine usability defect(s) recorded).${fallbackReason ? ` Fallback note: ${fallbackReason}` : ''}${executionPersonaNote}`
        : `[Fallback Rule-Based Evaluation] Browser evidence recorded ${experiment.actions.length} real action(s) on ${experiment.websiteUrl} under ${experiment.condition} (${experiment.personaSnapshot.name}) with final status "${experiment.status}". Identified ${issues.length} genuine evidence-based usability defect(s).${fallbackReason ? ` Fallback note: ${fallbackReason}` : ''}${executionPersonaNote}`;

  return {
    summary,
    taskMismatch: mismatch,
    issues,
    scores,
    executionMode: 'fallback',
    fallbackReason,
  };
}
