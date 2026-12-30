import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import {
  type AccessRestrictionInfo,
  type ActionType,
  type ExecutionMode,
  type ExecutionPhase,
  type ExecutionTrace,
  type ExperimentAction,
  type ExperimentCondition,
  type ExperimentStatus,
  type GeminiApiStatus,
  type LiveExecutionProgress,
  type PageReadinessStrategy,
  type Persona,
} from '../shared/types.ts';
import {
  classifyFallbackCategory,
  deriveCanonicalExecutionMetadata,
} from '../shared/executionMetadata.ts';
import {
  appendExperimentAction,
  finalizeExperiment,
  insertExperimentSkeleton,
  updateExperimentProgress,
} from './db.ts';
import { renderCampusConnectPage } from './demoCampusConnect.ts';
import { renderShopSmartPage } from './demoShopSmart.ts';
import {
  analyzeActionProgress,
  computeStateFingerprint,
  decideNextAgentAction,
  detectTaskIntent,
  evaluateExperimentHeuristics,
  getActiveGeminiCooldown,
  getConfiguredModel,
  isBackwardOrExitControl,
  isFastGeminiModel,
  isGeminiKeyConfigured,
  isGroundedE3Note,
  isGroundedPersonaNote,
  isRegistrationTaskDescription,
  recordCollectedInfoEntry,
  verifyInfoRetrievalEvidence,
  verifyProductDiscoveryEvidence,
  verifyRegistrationMilestones,
  type CollectedInfoEntry,
  type InteractiveElementInfo,
  type ObservedProductRecord,
  type PageSnapshot,
  type ProductDetailInfo,
  type ProductListingInfo,
} from './gemini.ts';
import {
  getDnsValidationStats,
  isDemoCampusConnectUrl,
  isDemoShopSmartUrl,
  validatePublicUrl,
} from './security.ts';

const NON_ESSENTIAL_TELEMETRY_HOST_RE =
  /(?:^|\.)(?:doubleclick\.net|googlesyndication\.com|google-analytics\.com|googletagmanager\.com|scorecardresearch\.com|hotjar\.com|clarity\.ms|bat\.bing\.com|connect\.facebook\.net|adservice\.google\.[a-z.]+|quantserve\.com|taboola\.com|outbrain\.com|criteo\.com|adsrvr\.org|segment\.io|mixpanel\.com|newrelic\.com|nr-data\.net)$/i;

const CAPTCHA_HOST_ALLOW_RE =
  /(?:recaptcha|hcaptcha|turnstile|challenges\.cloudflare\.com|arkoselabs|funcaptcha|captcha)/i;

/**
 * Universal filter for strictly non-essential background telemetry, autoplay media, or
 * third-party ad/analytics beacons that slow down headless page loads without affecting
 * layout, HTML, CSS, core JS, images, fonts, product content, XHR/fetch APIs, or CAPTCHAs.
 */
export function isNonEssentialTelemetryRequest(reqUrl: string, resourceType: string): boolean {
  if (CAPTCHA_HOST_ALLOW_RE.test(reqUrl)) return false;
  if (
    resourceType === 'document' ||
    resourceType === 'stylesheet' ||
    resourceType === 'image' ||
    resourceType === 'font' ||
    resourceType === 'xhr' ||
    resourceType === 'fetch'
  ) {
    return false;
  }
  if (resourceType === 'media' || resourceType === 'ping') {
    return true;
  }
  try {
    const parsed = new URL(reqUrl);
    if (NON_ESSENTIAL_TELEMETRY_HOST_RE.test(parsed.hostname.toLowerCase())) {
      return true;
    }
    if (/\/(?:beacon|pixel|collect|analytics\/|telemetry|uedata)/i.test(parsed.pathname)) {
      return resourceType === 'other' || resourceType === 'script' || resourceType === 'eventsource';
    }
  } catch {
    return false;
  }
  return false;
}

export interface PageReadinessResult {
  ready: boolean;
  timedOut: boolean;
  durationMs: number;
  earlyReason: 'content_ready' | 'captcha_or_block' | 'timeout' | 'error';
  strategy: PageReadinessStrategy;
  controlsFound?: number;
  textChars?: number;
}

/**
 * Universal multi-strategy, reflow-free adaptive page readiness detector.
 * - Uses lightweight textContent & DOM structure queries (avoids repeated innerText reflows).
 * - Immediately exits on CAPTCHA/bot-protection/maintenance gates.
 * - Recognizes static/article/educational pages, form/registration pages, commerce catalogs,
 *   and JS-heavy SPAs (waits briefly for hydration/skeletons to settle, never for ads/analytics).
 */
export async function waitForPageReady(
  page: Page,
  options?: { maxWaitMs?: number; pollIntervalMs?: number; minControls?: number; minTextChars?: number },
): Promise<PageReadinessResult> {
  const maxWaitMs = Math.max(0, options?.maxWaitMs ?? 2000);
  const pollIntervalMs = Math.max(50, options?.pollIntervalMs ?? 120);
  const minControls = options?.minControls ?? 3;
  const minTextChars = options?.minTextChars ?? 120;
  const startedAt = Date.now();
  let lastControls = -1;
  let lastStrategy: PageReadinessStrategy = 'unknown';
  let lastTextChars = 0;

  while (true) {
    try {
      const probe = await page.evaluate(
        ({ controlsNeeded, textNeeded }) => {
          const title = document.title || '';
          const body = document.body;
          const rawText = (body?.textContent || '').replace(/\s+/g, ' ').trim();
          const textChars = rawText.length;
          const sampleLower = `${title} ${rawText.slice(0, 700)}`.toLowerCase();

          const hasCaptcha =
            Boolean(
              document.querySelector(
                'form[action*="captcha" i], form[action*="challenge" i], #challenge-form, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .cf-turnstile',
              ),
            ) ||
            /enter the characters you see below|click the button below to continue shopping|verify you are human|unusual traffic|access denied|request blocked|site maintenance|under maintenance/i.test(
              sampleLower,
            );
          if (hasCaptcha) {
            return { state: 'captcha_or_block' as const, strategy: 'blocked' as const, controls: 0, textChars };
          }

          const controls = document.querySelectorAll(
            'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="searchbox"], [role="combobox"]',
          ).length;
          const forms = document.querySelectorAll('form').length;
          const formFields = Array.from(document.querySelectorAll('form')).reduce((max, formEl) => {
            const fields = formEl.querySelectorAll(
              'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="search"]):not([type="checkbox"]):not([type="radio"]), select, textarea',
            ).length;
            return Math.max(max, fields);
          }, 0);
          const hasMainContent = Boolean(
            document.querySelector('main, article, [role="main"], h1, h2'),
          );
          const hasSpaRoot = Boolean(document.querySelector('#root, #app, #__next, [data-reactroot], app-root'));
          const hasVisibleLoader = Boolean(
            document.querySelector('[aria-busy="true"], .skeleton, [class*="skeleton" i], [data-loading="true"]'),
          );
          const looksLikeCommerce =
            /(?:₹|Rs\.?|\$|£|€)\s?\d/.test(rawText.slice(0, 4000)) ||
            Boolean(
              document.querySelector(
                '[itemtype*="Product"], [data-testid*="product" i], [data-product-id], [data-sku], .product-card, .product-item, article[class*="product" i]',
              ),
            );
          const looksLoadingText = textChars < 240 && /\b(loading|please wait|initializing|fetching)\b/i.test(sampleLower);

          const strategy: 'static' | 'form' | 'commerce' | 'dynamic_spa' | 'unknown' =
            formFields >= 2 && forms >= 1 && textChars < 6000
              ? 'form'
              : looksLikeCommerce
                ? 'commerce'
                : hasSpaRoot && (controls < controlsNeeded || hasVisibleLoader || looksLoadingText)
                  ? 'dynamic_spa'
                  : hasMainContent || textChars >= textNeeded
                    ? 'static'
                    : 'unknown';

          // Form pages are usable once interactive fields are present
          if (strategy === 'form' && controls >= 2 && (textChars >= 12 || formFields >= 2)) {
            return { state: 'content_ready' as const, strategy, controls, textChars };
          }

          // Compact commerce/catalog pages with real controls and visible prices/titles
          if (strategy === 'commerce' && controls >= 2 && textChars >= 20 && !hasVisibleLoader && !looksLoadingText) {
            return { state: 'content_ready' as const, strategy, controls, textChars };
          }

          // Dynamic SPA still showing skeleton/empty shell: wait for hydration/settle
          if (strategy === 'dynamic_spa' && (controls < controlsNeeded || hasVisibleLoader || looksLoadingText)) {
            return { state: 'pending' as const, strategy, controls, textChars };
          }

          // Commerce or static/educational/news pages with substantive content
          if (controls >= controlsNeeded && textChars >= textNeeded) {
            return { state: 'content_ready' as const, strategy, controls, textChars };
          }

          // Completed document with at least minimal usable content
          if (document.readyState === 'complete' && ((controls >= 1 && textChars >= 50) || (hasMainContent && textChars >= 80))) {
            return { state: 'content_ready' as const, strategy, controls, textChars };
          }

          return { state: 'pending' as const, strategy, controls, textChars };
        },
        { controlsNeeded: minControls, textNeeded: minTextChars },
      );

      const prevControls = lastControls;
      lastStrategy = probe.strategy;
      lastControls = probe.controls;
      lastTextChars = probe.textChars;

      if (probe.state === 'captcha_or_block') {
        return {
          ready: false,
          timedOut: false,
          durationMs: Date.now() - startedAt,
          earlyReason: 'captcha_or_block',
          strategy: 'blocked',
          controlsFound: probe.controls,
          textChars: probe.textChars,
        };
      }

      if (probe.state === 'content_ready') {
        return {
          ready: true,
          timedOut: false,
          durationMs: Date.now() - startedAt,
          earlyReason: 'content_ready',
          strategy: probe.strategy,
          controlsFound: probe.controls,
          textChars: probe.textChars,
        };
      }

      // Dynamic SPA stability exit: if controls appeared and stabilized across two consecutive polls, proceed without waiting further
      if (
        probe.strategy === 'dynamic_spa' &&
        prevControls > 0 &&
        probe.controls === prevControls &&
        probe.controls >= minControls &&
        probe.textChars >= minTextChars &&
        Date.now() - startedAt >= pollIntervalMs
      ) {
        return {
          ready: true,
          timedOut: false,
          durationMs: Date.now() - startedAt,
          earlyReason: 'content_ready',
          strategy: 'dynamic_spa',
          controlsFound: probe.controls,
          textChars: probe.textChars,
        };
      }
    } catch {
      return {
        ready: false,
        timedOut: false,
        durationMs: Date.now() - startedAt,
        earlyReason: 'error',
        strategy: lastStrategy,
        controlsFound: Math.max(0, lastControls),
        textChars: lastTextChars,
      };
    }

    const remaining = maxWaitMs - (Date.now() - startedAt);
    if (remaining <= 0) {
      return {
        ready: false,
        timedOut: true,
        durationMs: Date.now() - startedAt,
        earlyReason: 'timeout',
        strategy: lastStrategy,
        controlsFound: Math.max(0, lastControls),
        textChars: lastTextChars,
      };
    }
    await page.waitForTimeout(Math.min(pollIntervalMs, remaining));
  }
}

/**
 * Identifies external HTTP 429 rate limiting or minimal "Retry in Xs" / "Too Many Requests" throttle screens.
 */
export function isRateLimitResponse(params: {
  httpStatus?: number | null;
  bodyExcerpt?: string | null;
  interactiveElementCount?: number;
  accessRestriction?: AccessRestrictionInfo | null;
}): boolean {
  if (params.httpStatus === 429) return true;
  if (params.accessRestriction?.kind === 'external_rate_limit') return true;
  const count = params.interactiveElementCount ?? 0;
  const text = params.bodyExcerpt || '';
  if (count <= 2 && /\b(retry\s+in\s+\d{1,2}\s*s|too many requests|rate limit(?:ed)?)\b/i.test(text)) {
    return true;
  }
  return false;
}

/**
 * Normalizes a URL to its origin host key so HTTP 429 cooldown retries are capped per host
 * instead of retrying every distinct product detail URL on the same rate-limited domain.
 */
export function extractRateLimitOriginKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase().slice(0, 120);
  }
}

/**
 * Formats visible search/category cards strictly as listing-level evidence (never detail-page inspections).
 */
export function formatListingLevelEvidence(
  listings: ProductListingInfo[],
  maxItems = 5,
): { count: number; summary: string } {
  const clean = listings.filter((p) => Boolean(p.title && p.title.trim().length > 0));
  if (clean.length === 0) return { count: 0, summary: '' };
  const summary = clean
    .slice(0, maxItems)
    .map((p, idx) => {
      const parts = [p.title.trim().slice(0, 80)];
      if (p.price) parts.push(p.price.trim());
      if (p.rating) parts.push(p.rating.trim());
      if (p.reviews) parts.push(p.reviews.trim());
      return `(${idx + 1}) ${parts.join(' | ')}`;
    })
    .join('; ');
  return { count: clean.length, summary };
}

const MAX_CONCURRENT_SESSIONS = Math.max(1, Number(process.env.MAX_CONCURRENT_SESSIONS || 2));
const DEFAULT_SESSION_TIMEOUT_MS = isFastGeminiModel() ? 240_000 : 480_000;
const SESSION_TIMEOUT_MS = Math.min(
  900_000,
  Math.max(60_000, Number(process.env.EXPERIMENT_SESSION_TIMEOUT_MS || DEFAULT_SESSION_TIMEOUT_MS)),
); // 4 min default for fast flash-lite runs; 8 min for heavier models
const MAX_CONSECUTIVE_GEMINI_FAILURES = 2;

export interface LiveStreamEvent {
  type: 'status' | 'action' | 'issue' | 'complete' | 'error';
  experimentId: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

type StreamListener = (event: LiveStreamEvent) => void;

const activeRuns = new Map<
  string,
  { abort: AbortController; listeners: Set<StreamListener>; signature: string }
>();

export function getActiveRunCount(): number {
  return activeRuns.size;
}

export function hasActiveDuplicateRun(params: {
  browserId: string;
  websiteUrl: string;
  taskDescription: string;
  condition: ExperimentCondition;
  personaId: string;
}): boolean {
  const sig = `${params.browserId}|${params.websiteUrl.trim().toLowerCase()}|${params.taskDescription.trim().toLowerCase()}|${params.condition}|${params.personaId}`;
  for (const entry of activeRuns.values()) {
    if (entry.signature === sig) return true;
  }
  return false;
}

export interface PlaywrightAvailability {
  available: boolean;
  executablePath: string | null;
  source: 'env' | 'playwright' | 'browsers-path' | 'system' | null;
}

export function getBrowserLaunchArgs(): string[] {
  return [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--disable-gpu-sandbox',
    '--disable-software-rasterizer',
    '--no-zygote',
    '--renderer-process-limit=2',
    '--js-flags=--max-old-space-size=192',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--disable-breakpad',
    '--disable-component-update',
    '--no-first-run',
    '--mute-audio',
  ];
}

function findExecutableInBrowsersPath(browsersPath: string): string | null {
  try {
    if (!fs.existsSync(browsersPath)) return null;

    // Prefer direct symlinks or newest revision directories matching Playwright layout
    const directCandidates = [
      path.join(browsersPath, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      path.join(browsersPath, 'chrome-linux64', 'chrome'),
      path.join(browsersPath, 'chrome-linux', 'chrome'),
    ];
    for (const candidate of directCandidates) {
      if (fs.existsSync(candidate)) return candidate;
    }

    const entries = fs.readdirSync(browsersPath, { withFileTypes: true });
    const revDirs = entries
      .filter((entry) => entry.isDirectory() && /^(chromium|chromium_headless_shell)-\d+/.test(entry.name))
      .map((entry) => {
        const match = entry.name.match(/-(\d+)$/);
        return { name: entry.name, rev: match ? Number(match[1]) : 0 };
      })
      .sort((a, b) => b.rev - a.rev);

    for (const { name } of revDirs) {
      const dir = path.join(browsersPath, name);
      const subCandidates = [
        path.join(dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        path.join(dir, 'chrome-linux64', 'chrome'),
        path.join(dir, 'chrome-linux', 'chrome'),
        path.join(dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      ];
      for (const candidate of subCandidates) {
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } catch {
    // Ignore unreadable directories and continue to remaining fallbacks
  }
  return null;
}

export function isPlaywrightAvailable(): PlaywrightAvailability {
  // 1. Explicit operator override
  const envOverride = process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim();
  if (envOverride && fs.existsSync(envOverride)) {
    return { available: true, executablePath: envOverride, source: 'env' };
  }

  // 2. Canonical version-matched Playwright resolution (respects PLAYWRIGHT_BROWSERS_PATH)
  try {
    const pwExec = chromium.executablePath();
    if (pwExec && fs.existsSync(pwExec)) {
      return { available: true, executablePath: pwExec, source: 'playwright' };
    }
  } catch {
    // Fall through to PLAYWRIGHT_BROWSERS_PATH scan & system paths
  }

  // 3. Dynamic scan inside PLAYWRIGHT_BROWSERS_PATH (handles headless-shell-only installs and any revision)
  const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (browsersPath && browsersPath !== '0') {
    const found = findExecutableInBrowsersPath(browsersPath);
    if (found) {
      return { available: true, executablePath: found, source: 'browsers-path' };
    }
  }

  // 4. Standard Linux system browser binaries
  const systemCandidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const p of systemCandidates) {
    if (fs.existsSync(p)) {
      return { available: true, executablePath: p, source: 'system' };
    }
  }

  return { available: false, executablePath: null, source: null };
}

export function subscribeToExperiment(experimentId: string, listener: StreamListener): () => void {
  const entry = activeRuns.get(experimentId);
  if (!entry) return () => {};
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
  };
}

export function stopActiveExperiment(experimentId: string): boolean {
  const entry = activeRuns.get(experimentId);
  if (!entry) return false;
  entry.abort.abort();
  return true;
}

function emitEvent(experimentId: string, type: LiveStreamEvent['type'], payload: Record<string, unknown>): void {
  const entry = activeRuns.get(experimentId);
  if (!entry) return;
  const ev: LiveStreamEvent = {
    type,
    experimentId,
    payload,
    timestamp: new Date().toISOString(),
  };
  for (const listener of entry.listeners) {
    try {
      listener(ev);
    } catch {
      // ignore closed stream
    }
  }
}

const SHARED_BROWSER_IDLE_TTL_MS = Math.max(
  15_000,
  Number(process.env.BROWSER_IDLE_TTL_MS || (MAX_CONCURRENT_SESSIONS <= 1 ? 30_000 : 60_000)),
);

let sharedBrowser: Browser | null = null;
let sharedBrowserLaunchPromise: Promise<Browser> | null = null;
let activeBrowserContexts = 0;
let idleBrowserTimer: NodeJS.Timeout | null = null;

function clearIdleBrowserTimer(): void {
  if (idleBrowserTimer) {
    clearTimeout(idleBrowserTimer);
    idleBrowserTimer = null;
  }
}

function scheduleIdleBrowserClose(): void {
  clearIdleBrowserTimer();
  if (activeBrowserContexts > 0 || !sharedBrowser) return;
  idleBrowserTimer = setTimeout(() => {
    idleBrowserTimer = null;
    if (activeBrowserContexts === 0 && sharedBrowser) {
      const toClose = sharedBrowser;
      sharedBrowser = null;
      void toClose.close().catch(() => {});
    }
  }, SHARED_BROWSER_IDLE_TTL_MS);
  idleBrowserTimer.unref?.();
}

export async function closeSharedBrowserForShutdown(): Promise<void> {
  clearIdleBrowserTimer();
  const toClose = sharedBrowser;
  sharedBrowser = null;
  sharedBrowserLaunchPromise = null;
  if (toClose) {
    await toClose.close().catch(() => {});
  }
}

async function launchFreshChromium(): Promise<Browser> {
  const info = isPlaywrightAvailable();
  if (!info.available) {
    throw new Error(
      'Headless Chromium browser executable is not available in this environment. Please verify Playwright installation.',
    );
  }
  const instance = await chromium.launch({
    headless: true,
    executablePath: info.source === 'playwright' ? undefined : info.executablePath || undefined,
    args: getBrowserLaunchArgs(),
  });
  instance.once('disconnected', () => {
    if (sharedBrowser === instance) {
      sharedBrowser = null;
    }
  });
  return instance;
}

/**
 * Reuses a single Chromium process while every experiment still gets a 100% isolated
 * BrowserContext (fresh cookies, cache, storage, history). Auto-closes after idle TTL
 * to keep memory usage low on Render's free plan.
 */
export async function acquireBrowserInstance(): Promise<{
  browser: Browser;
  reused: boolean;
  launchDurationMs: number;
}> {
  const startedAt = Date.now();
  clearIdleBrowserTimer();

  if (sharedBrowser && sharedBrowser.isConnected()) {
    activeBrowserContexts += 1;
    return {
      browser: sharedBrowser,
      reused: true,
      launchDurationMs: Date.now() - startedAt,
    };
  }

  sharedBrowser = null;
  if (!sharedBrowserLaunchPromise) {
    sharedBrowserLaunchPromise = launchFreshChromium()
      .then((b) => {
        sharedBrowser = b;
        return b;
      })
      .finally(() => {
        sharedBrowserLaunchPromise = null;
      });
  }

  const browser = await sharedBrowserLaunchPromise;
  activeBrowserContexts += 1;
  return {
    browser,
    reused: false,
    launchDurationMs: Date.now() - startedAt,
  };
}

export function releaseBrowserInstance(): void {
  activeBrowserContexts = Math.max(0, activeBrowserContexts - 1);
  if (activeBrowserContexts === 0) {
    scheduleIdleBrowserClose();
  }
}

export interface ElementInteractability {
  attached: boolean;
  visible: boolean;
  enabled: boolean;
  editable: boolean;
  isContentEditable: boolean;
  tag: string;
  coveredBy: string | null;
  reason: string | null;
}

function escapeCssAttr(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function buildSemanticFallbackSelectors(meta?: InteractiveElementInfo | null): string[] {
  if (!meta) return [];
  const selectors: string[] = [];
  const tag = meta.tag?.toLowerCase() || '';
  if (meta.id && /^[A-Za-z0-9_.:-]+$/.test(meta.id)) {
    selectors.push(`#${escapeCssAttr(meta.id)}`);
  }
  if (meta.name && tag) {
    selectors.push(`${tag}[name="${escapeCssAttr(meta.name)}"]`);
  }
  if (meta.placeholder && tag) {
    selectors.push(`${tag}[placeholder="${escapeCssAttr(meta.placeholder)}"]`);
  }
  if (meta.ariaLabel && tag) {
    selectors.push(`${tag}[aria-label="${escapeCssAttr(meta.ariaLabel)}"]`);
  }
  if (meta.role === 'searchbox' || meta.type === 'search') {
    selectors.push('input[type="search"], [role="searchbox"]');
  }
  if (meta.isSearchControl && (tag === 'input' || meta.role === 'combobox')) {
    selectors.push('form[role="search"] input:not([type="hidden"]), input[type="search"], [role="searchbox"]');
  }
  return Array.from(new Set(selectors));
}

export async function inspectElementInteractability(locator: ReturnType<Page['locator']>): Promise<ElementInteractability> {
  const count = await locator.count().catch(() => 0);
  if (count === 0) {
    return {
      attached: false,
      visible: false,
      enabled: false,
      editable: false,
      isContentEditable: false,
      tag: '',
      coveredBy: null,
      reason: 'Element is detached or no longer present in the DOM.',
    };
  }
  try {
    return await locator.first().evaluate((node) => {
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      const inputEl = el as HTMLInputElement;
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const visible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number(style.opacity) !== 0 &&
        !el.hidden &&
        rect.width > 0 &&
        rect.height > 0;
      const isDisabled =
        Boolean((el as HTMLButtonElement).disabled) ||
        el.getAttribute('aria-disabled') === 'true' ||
        Boolean(el.closest('fieldset[disabled]'));
      const isReadOnly =
        Boolean(inputEl.readOnly) ||
        el.getAttribute('aria-readonly') === 'true';
      const isContentEditable = Boolean(el.isContentEditable || el.getAttribute('contenteditable') === 'true');
      const isTextControl =
        isContentEditable ||
        tag === 'textarea' ||
        (tag === 'input' &&
          !['hidden', 'submit', 'button', 'reset', 'checkbox', 'radio', 'file', 'image'].includes(
            (inputEl.type || 'text').toLowerCase(),
          ));
      const enabled = !isDisabled;
      const editable = enabled && !isReadOnly && isTextControl;

      let coveredBy: string | null = null;
      if (visible && rect.top >= 0 && rect.left >= 0 && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth) {
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const topEl = document.elementFromPoint(cx, cy) as HTMLElement | null;
        if (topEl && topEl !== el && !el.contains(topEl) && !topEl.contains(el)) {
          const idPart = topEl.id ? `#${topEl.id}` : '';
          const rolePart = topEl.getAttribute('role') ? `[role=${topEl.getAttribute('role')}]` : '';
          coveredBy = `${topEl.tagName.toLowerCase()}${idPart}${rolePart}`.slice(0, 60);
        }
      }

      let reason: string | null = null;
      if (!visible) reason = 'Element is hidden or has zero rendered dimensions.';
      else if (!enabled) reason = 'Element is disabled (disabled or aria-disabled="true").';
      else if (isReadOnly && isTextControl) reason = 'Element is read-only and cannot be edited.';
      else if (coveredBy) reason = `Element is obscured by overlapping "${coveredBy}".`;

      return { attached: true, visible, enabled, editable, isContentEditable, tag, coveredBy, reason };
    });
  } catch {
    return {
      attached: false,
      visible: false,
      enabled: false,
      editable: false,
      isContentEditable: false,
      tag: '',
      coveredBy: null,
      reason: 'Element became detached during interactability inspection.',
    };
  }
}

export async function resolveActionLocator(
  page: Page,
  refId: string,
  meta?: InteractiveElementInfo | null,
): Promise<{
  locator: ReturnType<Page['locator']>;
  usedFallbackSelector: string | null;
  state: ElementInteractability;
}> {
  const primary = page.locator(`[data-sul-id="${refId}"]`).first();
  const primaryState = await inspectElementInteractability(primary);
  if (primaryState.attached && primaryState.visible) {
    return { locator: primary, usedFallbackSelector: null, state: primaryState };
  }
  const fallbacks = buildSemanticFallbackSelectors(meta);
  for (const sel of fallbacks) {
    const candidate = page.locator(sel).first();
    const state = await inspectElementInteractability(candidate);
    if (state.attached && state.visible) {
      return { locator: candidate, usedFallbackSelector: sel, state };
    }
  }
  return { locator: primary, usedFallbackSelector: null, state: primaryState };
}

export async function fillInputReliably(params: {
  page: Page;
  refId: string;
  meta?: InteractiveElementInfo | null;
  value: string;
  timeoutMs?: number;
  onStaleRetry?: () => void;
}): Promise<{
  usedLocator: ReturnType<Page['locator']>;
  method: 'fill' | 'fill_retry' | 'keyboard_insert';
  usedFallbackSelector: string | null;
  verifiedValue: string | null;
}> {
  const { page, refId, meta, value } = params;
  const fillTimeout = Math.min(3500, Math.max(800, params.timeoutMs ?? 2500));

  let resolved = await resolveActionLocator(page, refId, meta);
  if (!resolved.state.attached) {
    throw new Error(resolved.state.reason || `Element "${refId}" is detached or missing from the page.`);
  }
  if (!resolved.state.visible) {
    throw new Error(resolved.state.reason || `Element "${refId}" is not visible.`);
  }
  if (!resolved.state.enabled) {
    throw new Error(resolved.state.reason || `Element "${refId}" is disabled.`);
  }
  if (!resolved.state.editable) {
    throw new Error(resolved.state.reason || `Element "${refId}" is not editable (tag="${resolved.state.tag}").`);
  }

  await resolved.locator.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});

  // Primary Playwright fill
  try {
    await resolved.locator.fill(value, { timeout: fillTimeout });
    const verifiedValue = resolved.state.isContentEditable
      ? await resolved.locator.evaluate((el) => (el.textContent || '').trim()).catch(() => null)
      : await resolved.locator.inputValue({ timeout: 1200 }).catch(() => null);
    return { usedLocator: resolved.locator, method: 'fill', usedFallbackSelector: resolved.usedFallbackSelector, verifiedValue };
  } catch (firstErr) {
    const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
    params.onStaleRetry?.();

    // Refresh locator once using semantic attributes in case the DOM re-rendered
    const refreshed = await resolveActionLocator(page, refId, meta);
    if (!refreshed.state.attached || !refreshed.state.visible || !refreshed.state.enabled || !refreshed.state.editable) {
      throw new Error(refreshed.state.reason || `Element "${refId}" became non-interactable: ${firstMsg.slice(0, 180)}`);
    }
    resolved = refreshed;
    await resolved.locator.scrollIntoViewIfNeeded({ timeout: 1200 }).catch(() => {});

    // Retry fill cleanly if DOM refreshed
    if (/detached|not attached|stale/i.test(firstMsg) || resolved.usedFallbackSelector) {
      try {
        await resolved.locator.fill(value, { timeout: Math.min(2200, fillTimeout) });
        const verifiedValue = resolved.state.isContentEditable
          ? await resolved.locator.evaluate((el) => (el.textContent || '').trim()).catch(() => null)
          : await resolved.locator.inputValue({ timeout: 1200 }).catch(() => null);
        return { usedLocator: resolved.locator, method: 'fill_retry', usedFallbackSelector: resolved.usedFallbackSelector, verifiedValue };
      } catch {
        // Fall through to real keyboard entry fallback below
      }
    }

    // If element IS attached, visible, enabled, and editable but Playwright fill timed out
    // (e.g. sticky overlay/animation/stability check), use real focus + keyboard insertText.
    if (/timeout|intercepts pointer|waiting for element to be stable|not stable/i.test(firstMsg)) {
      await resolved.locator.evaluate((el) => {
        (el as HTMLElement).focus();
      });
      await page.keyboard.press('ControlOrMeta+a').catch(() => {});
      await page.keyboard.press('Backspace').catch(() => {});
      await page.keyboard.insertText(value);
      const verifiedValue = resolved.state.isContentEditable
        ? await resolved.locator.evaluate((el) => (el.textContent || '').trim()).catch(() => null)
        : await resolved.locator.inputValue({ timeout: 1200 }).catch(() => null);
      if (verifiedValue !== null && (value === '' ? verifiedValue === '' : verifiedValue.length > 0)) {
        return { usedLocator: resolved.locator, method: 'keyboard_insert', usedFallbackSelector: resolved.usedFallbackSelector, verifiedValue };
      }
      throw new Error(
        resolved.state.coveredBy
          ? `Input "${refId}" could not receive text because it is obscured by "${resolved.state.coveredBy}".`
          : `Input "${refId}" timed out during fill and did not accept keyboard text (${firstMsg.slice(0, 140)}).`,
      );
    }

    throw new Error(`Input "${refId}" fill failed: ${firstMsg.slice(0, 220)}`);
  }
}

export async function capturePageSnapshot(
  page: Page,
  options?: { httpStatus?: number | null },
): Promise<PageSnapshot> {
  const httpStatus = options?.httpStatus ?? null;
  const extracted = await page.evaluate((currentHttpStatus: number | null) => {
    // Fast reflow-free visible text extraction (inlined to avoid tsx/esbuild __name wrappers inside browser context)
    let visibleText = '';
    if (document.body) {
      const skippedTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
      const chunks: string[] = [];
      let total = 0;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node: Node | null;
      while ((node = walker.nextNode()) !== null && total < 8000) {
        const val = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
        if (!val) continue;
        let hiddenAncestor = false;
        let cur = node.parentElement;
        while (cur && cur !== document.body) {
          if (
            skippedTags.has(cur.tagName) ||
            cur.hidden ||
            cur.getAttribute('aria-hidden') === 'true' ||
            (cur.style && (cur.style.display === 'none' || cur.style.visibility === 'hidden' || cur.style.opacity === '0'))
          ) {
            hiddenAncestor = true;
            break;
          }
          cur = cur.parentElement;
        }
        if (hiddenAncestor) continue;
        chunks.push(val);
        total += val.length + 1;
      }
      visibleText = chunks.join(' ').trim().slice(0, 8000);
    }
    const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
      .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
      .filter((t) => t.length > 0 && t.length < 140)
      .slice(0, 15);

    const visibleErrors = Array.from(
      document.querySelectorAll(
        '[role="alert"], .error, .alert-error, .invalid-feedback, .form-error-feedback, [class*="error-feedback"], [class*="form-error"], [id*="formFeedback" i], [id*="error-msg" i]',
      ),
    )
      .filter((el) => {
        const s = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) !== 0 && r.height > 0;
      })
      .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 8);

    const hasOpenModal = Array.from(
      document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"], .modal.show, .modal.open, .modal.active'),
    ).some((el) => {
      const s = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) !== 0 && r.width > 0 && r.height > 0;
    });

    // Clear previous temporary ids
    document.querySelectorAll('[data-sul-id]').forEach((el) => el.removeAttribute('data-sul-id'));

    // Pre-build label[for] lookup once (O(L + N) instead of O(L * N) full-DOM scans)
    const labelForMap = new Map<string, string>();
    document.querySelectorAll('label[for]').forEach((lbl) => {
      const targetId = lbl.getAttribute('for');
      if (targetId && !labelForMap.has(targetId)) {
        const txt = (lbl.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt) labelForMap.set(targetId, txt);
      }
    });

    // Scan high-value interactive controls before plain links to avoid hundreds of unnecessary style/rect reads
    const primaryControls = Array.from(
      document.querySelectorAll(
        'input:not([type="hidden"]), select, textarea, button, summary, [role="button"], [role="searchbox"], [role="combobox"], [role="textbox"]',
      ),
    );
    const linkControls = Array.from(document.querySelectorAll('a[href], [role="link"]'));
    const interactiveNodes = [...primaryControls, ...linkControls];
    let visibleLinkCount = 0;

    const candidates: Array<{
      el: HTMLElement;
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
      isSearchControl: boolean;
      priority: number;
      inForm: boolean;
      formId?: string;
      inHeader: boolean;
      inFooter: boolean;
      inModal: boolean;
      isBrandHomeLink: boolean;
      isNewsletterInput: boolean;
      containerHeading?: string;
      expanded?: boolean;
    }> = [];

    for (const node of interactiveNodes) {
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      const inputEl = el as HTMLInputElement;
      if (tag === 'input' && inputEl.type === 'hidden') continue;
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') continue;
      const isPlainLink = tag === 'a' || el.getAttribute('role') === 'link';
      if (isPlainLink && visibleLinkCount >= 110) continue;

      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (isPlainLink) visibleLinkCount += 1;

      let labelText = inputEl.id ? labelForMap.get(inputEl.id) || '' : '';
      if (!labelText && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
        const wrappingLabel = el.closest('label');
        if (wrappingLabel) labelText = (wrappingLabel.textContent || '').replace(/\s+/g, ' ').trim();
      }

      const idAttr = el.id || undefined;
      const nameAttr = inputEl.name || undefined;
      const placeholderAttr = inputEl.placeholder || undefined;
      const ariaLabelAttr = el.getAttribute('aria-label') || undefined;
      const titleAttr = el.getAttribute('title') || undefined;
      const roleAttr = el.getAttribute('role') || undefined;
      const explicitType = el.getAttribute('type') || undefined;

      const formEl = el.closest('form') as HTMLFormElement | null;
      const inForm = Boolean(formEl);
      const formId = formEl?.id || formEl?.getAttribute('name') || undefined;
      const inHeader = Boolean(el.closest('header, [role="banner"]'));
      const inFooter = Boolean(el.closest('footer, [role="contentinfo"]'));
      const inModal = Boolean(
        el.closest('[role="dialog"], dialog[open], [aria-modal="true"], .modal.show, .modal.open, .modal.active'),
      );

      // Avoid treating standalone <button> elements outside any <form> as type="submit"
      const typeAttr =
        tag === 'button'
          ? explicitType || (inForm ? 'submit' : 'button')
          : inputEl.type || undefined;

      const rawText = (
        labelText ||
        ariaLabelAttr ||
        placeholderAttr ||
        titleAttr ||
        el.textContent ||
        (tag === 'input' ? inputEl.value : '') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 100);

      const hrefAttr = tag === 'a' ? (el as HTMLAnchorElement).getAttribute('href') || undefined : undefined;
      const isBrandHomeLink = Boolean(
        tag === 'a' &&
          inHeader &&
          (el.classList.contains('brand-link') ||
            el.classList.contains('logo') ||
            Boolean(el.querySelector('.brand-name, .brand-badge, .logo')) ||
            /^hub\s+/i.test(rawText)),
      );

      const containerEl = el.closest('article, .event-card, .card, .form-card, [role="dialog"], section');
      const headingEl = containerEl?.querySelector('h1, h2, h3, h4');
      const containerHeading = headingEl
        ? (headingEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90) || undefined
        : undefined;

      const inSearchForm = Boolean(
        el.closest('form[role="search"], form[name*="search" i], form[action*="/s" i], form[action*="search" i], [role="search"], [role="searchbox"]'),
      );
      const searchSignal = `${idAttr || ''} ${nameAttr || ''} ${placeholderAttr || ''} ${ariaLabelAttr || ''} ${titleAttr || ''} ${rawText}`;
      const isSearchControl =
        inSearchForm ||
        typeAttr === 'search' ||
        roleAttr === 'searchbox' ||
        /search[-_]?(?:box|text|input|field|bar|submit|btn|button|keywords?)|\b(?:query|keywords?)\b/i.test(searchSignal) ||
        ((tag === 'input' || roleAttr === 'combobox') && /\bsearch\b/i.test(searchSignal)) ||
        ((tag === 'button' || typeAttr === 'submit' || typeAttr === 'image') && /^(search|go|find)$/i.test(rawText.trim()));

      const newsletterSignal = `${placeholderAttr || ''} ${nameAttr || ''} ${ariaLabelAttr || ''} ${rawText} ${formId || ''}`;
      const isNewsletterInput = Boolean(
        (tag === 'input' || tag === 'textarea') &&
          !isSearchControl &&
          (/newsletter|subscribe|mailing list/i.test(newsletterSignal) || (inFooter && !inModal)),
      );

      const isRequired = Boolean(inputEl.required || el.getAttribute('aria-required') === 'true');

      const inProductCard = Boolean(
        el.closest(
          '[itemtype*="Product"], [data-testid*="product" i], [data-component-type*="result" i], [data-product-id], [data-sku], .product-card, .product-item, .product-base, li.product-base, .product-wrapper, .thumbnail, article[class*="product" i], [data-id]',
        ),
      );
      const isEditableControl =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        roleAttr === 'textbox' ||
        roleAttr === 'searchbox' ||
        roleAttr === 'combobox' ||
        Boolean(el.isContentEditable);
      const ariaExpandedAttr = el.getAttribute('aria-expanded');
      let expandedState: boolean | undefined;
      if (ariaExpandedAttr === 'true') expandedState = true;
      else if (ariaExpandedAttr === 'false') expandedState = false;
      else if (tag === 'summary' && el.parentElement && el.parentElement.tagName === 'DETAILS') {
        expandedState = el.parentElement.hasAttribute('open');
      }

      let priority = 1;
      if (isSearchControl && (tag === 'input' || roleAttr === 'searchbox' || roleAttr === 'combobox')) priority = 100;
      else if (isSearchControl && (tag === 'button' || typeAttr === 'submit' || typeAttr === 'image' || roleAttr === 'button')) priority = 95;
      else if (isNewsletterInput) priority = 15;
      else if (isEditableControl && (inModal || inForm)) priority = isRequired ? 90 : 84;
      else if (isEditableControl) priority = 80;
      else if ((tag === 'button' || typeAttr === 'submit' || roleAttr === 'button') && (inModal || inForm)) priority = 75;
      else if (expandedState === false) priority = 62;
      else if (tag === 'button' || roleAttr === 'button' || tag === 'summary') priority = 60;
      else if (tag === 'a' && inProductCard && rawText.length > 0 && !/add to (cart|basket|bag)|buy now|wishlist/i.test(rawText)) priority = 58;
      else if (tag === 'a' && rawText.length > 0) priority = inFooter || isBrandHomeLink ? 12 : 25;

      let options: string[] | undefined;
      if (tag === 'select') {
        options = Array.from((el as HTMLSelectElement).options)
          .map((o) => o.text.trim())
          .filter(Boolean)
          .slice(0, 12);
      }

      candidates.push({
        el,
        tag,
        type: typeAttr,
        role: roleAttr,
        id: idAttr,
        text: rawText,
        placeholder: placeholderAttr,
        name: nameAttr,
        ariaLabel: ariaLabelAttr,
        title: titleAttr,
        href: hrefAttr,
        options,
        required: isRequired,
        value:
          tag === 'input' || tag === 'textarea' || tag === 'select'
            ? String(inputEl.value || '').slice(0, 80)
            : undefined,
        checked:
          tag === 'input' && (typeAttr === 'checkbox' || typeAttr === 'radio')
            ? Boolean(inputEl.checked)
            : undefined,
        disabled: Boolean(inputEl.disabled || el.getAttribute('aria-disabled') === 'true'),
        isSearchControl,
        priority,
        inForm,
        formId,
        inHeader,
        inFooter,
        inModal,
        isBrandHomeLink,
        isNewsletterInput,
        containerHeading,
        expanded: expandedState,
      });
    }

    // Sort highest-priority controls (search bar, form inputs, modals, buttons) ahead of nav/footer links
    // so dense navigation headers on any website never push key controls past the element cap.
    candidates.sort((a, b) => b.priority - a.priority);
    const topCandidates = candidates.slice(0, 90);

    const elements = topCandidates.map((c, idx) => {
      const refId = `el_${idx + 1}`;
      c.el.setAttribute('data-sul-id', refId);
      return {
        refId,
        tag: c.tag,
        type: c.type,
        role: c.role,
        id: c.id,
        text: c.text,
        placeholder: c.placeholder,
        name: c.name,
        ariaLabel: c.ariaLabel,
        title: c.title,
        href: c.href,
        options: c.options,
        required: c.required,
        value: c.value,
        checked: c.checked,
        disabled: c.disabled,
        isSearchControl: c.isSearchControl,
        priority: c.priority,
        inForm: c.inForm,
        formId: c.formId,
        inHeader: c.inHeader,
        inFooter: c.inFooter,
        inModal: c.inModal,
        isBrandHomeLink: c.isBrandHomeLink,
        isNewsletterInput: c.isNewsletterInput,
        containerHeading: c.containerHeading,
        ...(c.expanded !== undefined ? { expanded: c.expanded } : {}),
      };
    });

    // Extract visible structured catalog / product cards using universal semantic DOM patterns
    const productListings: Array<{
      title: string;
      price?: string;
      rating?: string;
      reviews?: string;
      description?: string;
      href?: string;
      detailLinkRefId?: string;
    }> = [];
    const seenTitles = new Set<string>();

    const priceRe = /(?:₹|Rs\.?|\$|£|€)\s?\d[\d,.]*/;
    const hasCurrencyOrProductHints =
      priceRe.test(visibleText) ||
      Boolean(
        document.querySelector(
          '[itemtype*="Product"], [data-testid*="product" i], [data-component-type*="result" i], [data-product-id], [data-sku], .product-card, .product-item, .product-base, li.product-base, .product-wrapper, .thumbnail, article[class*="product" i]',
        ),
      );

    const structuredResultCards = hasCurrencyOrProductHints
      ? Array.from(document.querySelectorAll('[itemtype*="Product"], [data-component-type*="result" i], [data-product-id], [data-sku]'))
      : [];
    const semanticCards = !hasCurrencyOrProductHints || structuredResultCards.length
      ? []
      : Array.from(
          document.querySelectorAll(
            '[data-testid*="product" i], .product-card, .product-item, .product-base, li.product-base, .product-wrapper, .thumbnail, article',
          ),
        );
    const fallbackDataCards =
      !hasCurrencyOrProductHints || structuredResultCards.length || semanticCards.length
        ? []
        : Array.from(document.querySelectorAll('[data-id], .card')).filter((el) => {
            const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
            return priceRe.test(txt) && txt.length >= 12 && txt.length <= 900 && Boolean(el.querySelector('a[href]'));
          });

    let cards = (structuredResultCards.length ? structuredResultCards : semanticCards.length ? semanticCards : fallbackDataCards).slice(0, 40);
    // If semantic cards matched (e.g. <article> news/blog entries) without any prices, also try priced [data-id] / .card nodes
    if (
      cards.length > 0 &&
      !structuredResultCards.length &&
      !cards.some((c) => priceRe.test(c.textContent || ''))
    ) {
      const pricedFallback = Array.from(document.querySelectorAll('[data-id], [data-sku], [data-product-id], .card')).filter((el) => {
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        return priceRe.test(txt) && txt.length >= 12 && txt.length <= 900 && Boolean(el.querySelector('a[href]'));
      });
      if (pricedFallback.length > 0) {
        cards = pricedFallback.slice(0, 40);
      }
    }

    const isDetailPagePath =
      /\/(product|products|item|items|dp|gp\/product|catalogue|p)\/[^/]+/i.test(window.location.pathname) &&
      !/\/(category|categories|search|collection|collections|page-\d+)\b/i.test(window.location.pathname);

    if (!isDetailPagePath) {
      for (const card of cards) {
        if (productListings.length >= 20) break;
        // Skip empty-identifier placeholder/ad wrapper cards generically
        const explicitKey =
          card.getAttribute('data-product-id') ??
          card.getAttribute('data-sku') ??
          card.getAttribute('data-item-id') ??
          card.getAttribute('data-listing-id');
        if (explicitKey === '') continue;

      const titleEl =
        card.querySelector('h2 a[title], h3 a[title], h2 a span, h2 span, h2 a, h3 a, h3, [itemprop="name"], [data-cy="title-recipe"], .product-title, a[title]') ||
        null;
      const visibleTitle = (titleEl?.textContent || '').replace(/\s+/g, ' ').trim();
      const attrTitle = (
        titleEl?.getAttribute?.('title') ||
        titleEl?.closest?.('a[title]')?.getAttribute?.('title') ||
        card.querySelector('h2 a[title], h3 a[title]')?.getAttribute?.('title') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
      const isTruncated = /(\.\.\.|…)$/.test(visibleTitle);
      let titleText = (
        attrTitle && (isTruncated || attrTitle.length > visibleTitle.length || !visibleTitle)
          ? attrTitle
          : visibleTitle || attrTitle
      ).slice(0, 180);
      if (!titleText || titleText.length < 4 || /^(view|buy|quick view|sponsored|deal|ad)$/i.test(titleText)) {
        const links = Array.from(card.querySelectorAll('a[href]')) as HTMLAnchorElement[];
        const bestLink = links
          .map((a) => (a.getAttribute('title') || a.textContent || '').replace(/\s+/g, ' ').trim())
          .filter((t) => t.length >= 6 && !priceRe.test(t.slice(0, 6)) && !/^\d+(\.\d)?\s*\(/.test(t))
          .sort((a, b) => b.length - a.length)[0];
        const imgAlt = (card.querySelector('img[alt]')?.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
        titleText = (bestLink || imgAlt || '').slice(0, 180);
      }
      if (!titleText || titleText.length < 4) continue;
      const key = titleText.toLowerCase();
      if (seenTitles.has(key)) continue;
      seenTitles.add(key);

      const cardText = (card.textContent || '').replace(/\s+/g, ' ').trim();
      const priceEl = card.querySelector(
        '[itemprop="price"], [data-testid*="price" i], [class*="price" i]',
      );
      const rawPriceText = (priceEl?.textContent || '').replace(/\s+/g, ' ').trim();
      const cleanPriceMatch = rawPriceText.match(priceRe) || cardText.match(priceRe);
      let priceText = cleanPriceMatch ? cleanPriceMatch[0].trim().slice(0, 24) : '';
      if (!priceText && rawPriceText && /^\d[\d,.]*$/.test(rawPriceText)) {
        priceText = rawPriceText.slice(0, 24);
      }

      const dataRatingEl = card.querySelector('[data-rating]');
      const dataRatingAttr = dataRatingEl?.getAttribute('data-rating')?.trim() || '';
      let ratingText = '';
      if (/^[1-5](?:\.\d)?$/.test(dataRatingAttr)) {
        ratingText = `${dataRatingAttr} out of 5`;
      }
      if (!ratingText) {
        const ratingEl = card.querySelector('[itemprop="ratingValue"], [aria-label*="out of 5" i], [class*="star-rating" i], [class*="rating-star" i], [class*="icon-alt" i]');
        const candidate = (ratingEl?.textContent || ratingEl?.getAttribute('aria-label') || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 40);
        if (candidate && !/^\d[\d,.]*k?\s*(reviews?|ratings?)$/i.test(candidate)) {
          ratingText = candidate;
        }
        if (!ratingText && ratingEl) {
          const cls = typeof ratingEl.className === 'string' ? ratingEl.className : '';
          const wordMatch = cls.match(/\b(one|two|three|four|five)\b/i);
          const wordMap: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5' };
          if (wordMatch) {
            ratingText = `${wordMap[wordMatch[1].toLowerCase()]} out of 5`;
          }
        }
      }
      if (!ratingText) {
        const compactRating = cardText.match(/\b([1-5](?:\.\d)?)\s*(?:★|out of 5|stars?|\(\s*\d[\d,.]*k?\s*\))/i);
        if (compactRating) ratingText = `${compactRating[1]} out of 5`;
      }

      const reviewsEl = card.querySelector(
        '[itemprop="reviewCount"], [aria-label*="ratings" i], [aria-label*="reviews" i], [class*="review-count" i], [class*="rating-count" i], [class*="reviews" i]',
      );
      let reviewsText = (reviewsEl?.getAttribute('aria-label') || reviewsEl?.textContent || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 36);
      if (!reviewsText) {
        const revMatch = cardText.match(/(\d[\d,.]*k?\s*(?:reviews?|ratings?)|\(\s*\d[\d,.]*k?\s*\))/i);
        if (revMatch) reviewsText = revMatch[1].trim();
      }

      const linkEl = card.querySelector('h2 a[href], h3 a[href], a[title][href], a.title[href], a[href]') as HTMLAnchorElement | null;
      const hrefVal = linkEl?.getAttribute('href') || undefined;
      let detailLinkRefId = linkEl?.getAttribute('data-sul-id') || undefined;
      if (!detailLinkRefId && linkEl) {
        const innerTagged = linkEl.querySelector('[data-sul-id]');
        detailLinkRefId = innerTagged?.getAttribute('data-sul-id') || undefined;
      }

      const descText = cardText
        .replace(titleText, '')
        .trim()
        .slice(0, 160);

        productListings.push({
          title: titleText,
          price: priceText || undefined,
          rating: ratingText || undefined,
          reviews: reviewsText || undefined,
          description: descText || undefined,
          href: hrefVal ? hrefVal.slice(0, 240) : undefined,
          detailLinkRefId,
        });
      }
    }

    // Extract single product detail metadata ONLY when this page is genuinely a product detail view (not a multi-product grid)
    let productDetail: ProductDetailInfo | null = null;
    const boilerplateHeadingRe = /^(test sites|all products|home|shop|catalogue|catalog|store|welcome|products|laptops|computers|books|menu|search)$/i;
    const isLikelyDetailUrl = /\/(product|products|item|items|dp|gp\/product|catalogue|p)\/[^/]+/i.test(window.location.pathname) &&
      !/\/(category|categories|search|collection|collections|page-\d+)\b/i.test(window.location.pathname);
    const hasSingleProductDom =
      (productListings.length <= 1 || isLikelyDetailUrl) &&
      Boolean(
        isLikelyDetailUrl ||
          document.querySelector('[itemtype*="schema.org/Product" i], .product_main, #productTitle, [data-testid="product-detail"]'),
      );
    if (hasSingleProductDom) {
      const titleCandidates = Array.from(
        document.querySelectorAll(
          '.product_main h1, #productTitle, h1[itemprop="name"], [data-testid="product-title"], h4.title, .caption h4:not(.price), .caption h4 a[title], main h1, h1',
        ),
      );
      let detailTitle = '';
      for (const el of titleCandidates) {
        const attrTitle = (el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
        const textTitle = (el.textContent || '').replace(/\s+/g, ' ').trim();
        const candidate = (textTitle.includes('...') || textTitle.includes('…')) && attrTitle ? attrTitle : (textTitle || attrTitle);
        if (candidate.length >= 3 && !boilerplateHeadingRe.test(candidate.replace(/\s+/g, ' ').trim())) {
          detailTitle = candidate.slice(0, 180);
          break;
        }
      }
      if (!detailTitle) {
        const fallbackDocTitle = (document.title || '').split(/[|—–-]/)[0].replace(/\s+/g, ' ').trim();
        if (fallbackDocTitle.length >= 3 && !boilerplateHeadingRe.test(fallbackDocTitle)) {
          detailTitle = fallbackDocTitle.slice(0, 180);
        }
      }

      const detailPriceEl = document.querySelector(
        '[itemprop="price"], [data-testid*="price" i], [class*="product-price" i], .price, h4.price, [class*="price" i]',
      );
      const detailRawPrice = (detailPriceEl?.textContent || '').replace(/\s+/g, ' ').trim();
      const detailPriceMatch = detailRawPrice.match(priceRe) || visibleText.match(priceRe);
      const detailPrice = detailPriceMatch ? detailPriceMatch[0].trim().slice(0, 24) : undefined;

      const detailRatingEl = document.querySelector('[data-rating], [itemprop="ratingValue"], [aria-label*="out of 5" i], [class*="star-rating" i], [class*="rating-star" i], [class*="icon-alt" i]');
      let detailRating = '';
      if (detailRatingEl) {
        const dataRating = (detailRatingEl.getAttribute('data-rating') || '').trim();
        if (/^\d+(?:\.\d+)?$/.test(dataRating)) {
          detailRating = `${dataRating} out of 5`;
        } else {
          const aria = (detailRatingEl.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
          const txt = (detailRatingEl.textContent || '').replace(/\s+/g, ' ').trim();
          const rawCandidate = aria || txt;
          if (rawCandidate && !/\breviews?\b/i.test(rawCandidate) && /\d/.test(rawCandidate)) {
            detailRating = rawCandidate.slice(0, 40);
          }
          if (!detailRating) {
            const cls = typeof detailRatingEl.className === 'string' ? detailRatingEl.className : '';
            const wordMatch = cls.match(/\b(one|two|three|four|five)\b/i);
            const wordMap: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5' };
            if (wordMatch) detailRating = `${wordMap[wordMatch[1].toLowerCase()]} out of 5`;
          }
        }
      }
      if (!detailRating) {
        const ratingContainer = document.querySelector('.ratings, [itemprop="aggregateRating"], [class*="rating"]');
        if (ratingContainer) {
          const filledStars = Array.from(
            ratingContainer.querySelectorAll('[class*="icon-star" i]'),
          ).filter((s) => {
            const c = typeof s.className === 'string' ? s.className : '';
            return !/(?:empty|outline|-o\b|half|grey|gray|muted)/i.test(c);
          });
          if (filledStars.length >= 1 && filledStars.length <= 5) {
            detailRating = `${filledStars.length} out of 5`;
          }
        }
      }

      const detailReviewsEl = document.querySelector(
        '[data-testid*="review" i], [itemprop="reviewCount"], .review-count, .ratings, [class*="review-count" i], [aria-label*="reviews" i], [aria-label*="ratings" i]',
      );
      let detailReviews = (detailReviewsEl?.getAttribute('aria-label') || detailReviewsEl?.textContent || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 48);
      if (detailReviews && !/\d/.test(detailReviews)) detailReviews = '';
      if (!detailReviews) {
        const revM = visibleText.match(/\b(\d[\d,.]*k?\s*(?:customer\s+)?(?:reviews?|ratings?))\b/i);
        if (revM) detailReviews = revM[1].trim();
      }

      const detailDescEl = document.querySelector(
        '[itemprop="description"], #product_description ~ p, #productDescription, .product-description, .description, [data-testid*="description" i]',
      );
      const detailDesc = (detailDescEl?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 260) || undefined;

      const specRows = Array.from(
        document.querySelectorAll('table.specs tr, table.table tr, main table tr, .specs li, [itemprop="additionalProperty"]'),
      )
        .map((r) => {
          const th = r.querySelector('th');
          const td = r.querySelector('td');
          if (th && td) {
            const k = (th.textContent || '').replace(/\s+/g, ' ').trim();
            const v = (td.textContent || '').replace(/\s+/g, ' ').trim();
            return k && v ? `${k}: ${v}` : `${k}${v}`;
          }
          return (r.textContent || '').replace(/\s+/g, ' ').trim();
        })
        .filter((t) => t.length >= 4 && t.length <= 120)
        .slice(0, 8);
      if (specRows.length === 0) {
        const swatchGroup = document.querySelector('.swatches');
        if (swatchGroup) {
          const prevLabel = swatchGroup.previousElementSibling;
          const labelTxt = (prevLabel?.textContent || 'Options').replace(/[:\s]+$/g, '').replace(/\s+/g, ' ').trim();
          const vals = Array.from(swatchGroup.querySelectorAll('button, .swatch'))
            .filter((b) => !b.classList.contains('disabled') && !b.hasAttribute('disabled'))
            .map((b) => (b.textContent || b.getAttribute('value') || '').trim())
            .filter(Boolean);
          if (vals.length > 0) {
            specRows.push(`${labelTxt}: ${vals.join(', ')}`.slice(0, 120));
          }
        }
      }

      if (detailTitle.length >= 3 && (detailPrice || detailDesc || detailReviews || specRows.length > 0 || isLikelyDetailUrl)) {
        productDetail = {
          url: window.location.href,
          title: detailTitle,
          price: detailPrice,
          rating: detailRating || undefined,
          reviews: detailReviews || undefined,
          description: detailDesc,
          specs: specRows.length > 0 ? specRows : undefined,
        };
      }
    }

    const lower = visibleText.toLowerCase();
    const lowerTitle = (document.title || '').toLowerCase();
    const lowerHeadings = headings.join(' ').toLowerCase();
    const combinedText = `${lowerTitle} ${lowerHeadings} ${lower}`;
    const challengeCaptchaFormEl = document.querySelector(
      'form[action*="captcha" i], form[action*="challenge" i], #challenge-form',
    );
    const hasChallengeCaptchaForm = Boolean(challengeCaptchaFormEl);
    const challengeFormAction = (challengeCaptchaFormEl?.getAttribute('action') || '').trim();
    const hasSubstantialAccessibleContent = elements.length >= 10 && visibleText.length >= 500;
    const hasVisibleCaptchaIframe = Array.from(
      document.querySelectorAll('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .cf-turnstile'),
    ).some((node) => {
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = node.getBoundingClientRect();
      return rect.width >= 100 && rect.height >= 40;
    });
    const htmlCommentBotNotice = (document.body?.innerHTML || '')
      .slice(0, 600)
      .toLowerCase()
      .includes('to discuss automated access');

    const titleSnippet = document.title ? `"${document.title}"` : '(empty title)';
    const httpLabel = currentHttpStatus != null ? `HTTP ${currentHttpStatus}` : 'HTTP status unavailable';
    const excerptSnippet = visibleText.slice(0, 180) || '(no visible text)';
    const titleOrHeadingText = `${lowerTitle} ${lowerHeadings}`;
    const maintenanceRe = /\b(site maintenance|under maintenance|scheduled maintenance|system maintenance|down for maintenance|currently under maintenance|we'll be back soon|we will be back soon|currently upgrading)\b/i;

    let accessRestriction: {
      kind: 'captcha_bot_protection' | 'maintenance_downtime' | 'waf_geo_block' | 'external_rate_limit' | 'http_error' | 'empty_inaccessible_page';
      label: string;
      reason: string;
      evidence: string;
      httpStatus?: number | null;
    } | null = null;

    if (
      hasChallengeCaptchaForm ||
      lower.includes('click the button below to continue shopping') ||
      lower.includes('enter the characters you see below') ||
      lower.includes("sorry, we just need to make sure you're not a robot") ||
      htmlCommentBotNotice
    ) {
      const actionDetail = challengeFormAction ? ` (form action: ${challengeFormAction.slice(0, 80)})` : '';
      accessRestriction = {
        kind: 'captcha_bot_protection',
        label: 'Access Verification / CAPTCHA',
        reason: `Target website served an automated bot-verification / CAPTCHA gate${actionDetail}.`,
        evidence: `${httpLabel}, title=${titleSnippet}, controls=${elements.length}, excerpt="${excerptSnippet}"`,
        httpStatus: currentHttpStatus,
      };
    } else if (hasVisibleCaptchaIframe && !hasSubstantialAccessibleContent) {
      accessRestriction = {
        kind: 'captcha_bot_protection',
        label: 'Access Verification / CAPTCHA',
        reason: 'Target website rendered a blocking third-party CAPTCHA verification widget.',
        evidence: `${httpLabel}, title=${titleSnippet}, controls=${elements.length}, excerpt="${excerptSnippet}"`,
        httpStatus: currentHttpStatus,
      };
    } else if (
      elements.length <= 12 &&
      visibleText.length < 1800 &&
      (lower.includes('verify you are human') ||
        lower.includes('unusual traffic') ||
        lower.includes('checking your browser before accessing'))
    ) {
      accessRestriction = {
        kind: 'captcha_bot_protection',
        label: 'Access Verification / Bot Protection',
        reason: 'Target website displayed an automated human-verification or traffic challenge screen.',
        evidence: `${httpLabel}, title=${titleSnippet}, controls=${elements.length}, excerpt="${excerptSnippet}"`,
        httpStatus: currentHttpStatus,
      };
    } else if (
      (maintenanceRe.test(titleOrHeadingText) && elements.length <= 12) ||
      (elements.length <= 8 && visibleText.length < 1800 && maintenanceRe.test(combinedText)) ||
      (elements.length === 0 &&
        visibleText.length < 320 &&
        /\b(temporarily unavailable|service unavailable|oops!\s*something went wrong|please contact your administrator)\b/i.test(
          combinedText,
        ))
    ) {
      accessRestriction = {
        kind: 'maintenance_downtime',
        label: 'Site Maintenance / Downtime',
        reason: `Target website returned a maintenance or temporary downtime page (${titleSnippet}) instead of the live application.`,
        evidence: `${httpLabel}, title=${titleSnippet}, headings="${headings.join(' | ') || '(none)'}", controls=${elements.length}, excerpt="${excerptSnippet}"`,
        httpStatus: currentHttpStatus,
      };
    } else if (
      (elements.length <= 8 || /\b(access denied|request blocked)\b/i.test(titleOrHeadingText)) &&
      ((/\baccess denied\b/i.test(combinedText) &&
        (/\b(permission|reference #|edgesuite|akamai|forbidden|blocked)\b/i.test(combinedText) || elements.length <= 2)) ||
        /\b(request blocked|not available in your country|not available in your region|geo-restricted|ddos protection by cloudflare|attention required! \| cloudflare|datadome|perimeterx)\b/i.test(
          combinedText,
        ))
    ) {
      accessRestriction = {
        kind: 'waf_geo_block',
        label: 'WAF / Access Restriction',
        reason: `Target website blocked automated access via a WAF, firewall, or regional restriction screen (${titleSnippet}).`,
        evidence: `${httpLabel}, title=${titleSnippet}, controls=${elements.length}, excerpt="${excerptSnippet}"`,
        httpStatus: currentHttpStatus,
      };
    } else if (
      currentHttpStatus === 429 ||
      (elements.length <= 2 && /\b(retry\s+in\s+\d{1,2}\s*s|too many requests|rate limit(?:ed)?)\b/i.test(combinedText))
    ) {
      accessRestriction = {
        kind: 'external_rate_limit',
        label: 'External Website Rate Limit (HTTP 429)',
        reason: 'Target website returned HTTP 429 (external rate limiting) and did not serve usable page content for automated inspection.',
        evidence: `${httpLabel}, title=${titleSnippet}, controls=${elements.length}, excerpt="${excerptSnippet}"`,
        httpStatus: currentHttpStatus ?? 429,
      };
    } else if (
      currentHttpStatus != null &&
      currentHttpStatus >= 400 &&
      ([401, 403, 451, 500, 502, 503, 504].includes(currentHttpStatus) ||
        (elements.length < 5 && visibleText.length < 400))
    ) {
      accessRestriction = {
        kind: 'http_error',
        label: `HTTP ${currentHttpStatus} Access Error`,
        reason: `Target website returned HTTP ${currentHttpStatus} and did not serve usable page content for automated testing.`,
        evidence: `${httpLabel}, title=${titleSnippet}, controls=${elements.length}, excerpt="${excerptSnippet}"`,
        httpStatus: currentHttpStatus,
      };
    }

    const blockReason = accessRestriction?.reason || null;
    const hasCaptchaOrBlock = Boolean(accessRestriction);
    const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
    const hasLoginWall = hasPasswordInput && (lower.includes('sign in') || lower.includes('log in'));
    const hasPaymentForm =
      Boolean(document.querySelector('input[autocomplete="cc-number"], input[name*="card"]')) ||
      (lower.includes('credit card') && lower.includes('cvv'));

    const viewportHeight = Math.round(window.innerHeight || 720);
    const urlHashRaw = (window.location.hash || '').replace(/^#/, '').trim();
    let decodedHash = urlHashRaw;
    try {
      decodedHash = decodeURIComponent(urlHashRaw);
    } catch {
      // keep raw hash if percent-encoding is malformed
    }

    // Viewport-aware & section-aware visible extraction (no nested named helpers — avoids tsx/esbuild __name wrappers in browser context)
    const contentRoot =
      document.querySelector('main, article, [role="main"], #content, #main-content') ||
      document.body;
    const EXCLUDED_CHROME_SEL =
      'script, style, noscript, template, svg, nav, footer, [role="navigation"], [role="contentinfo"], .toc, #toc, .table-of-contents, .navbox, .sidebar, .breadcrumb, .cookie-banner';

    const viewportChunks: string[] = [];
    const seenViewportLines = new Set<string>();
    let viewportTextLen = 0;
    if (contentRoot) {
      const vpNodes = Array.from(
        contentRoot.querySelectorAll('h1, h2, h3, h4, p, li, dt, dd, blockquote, td, th'),
      );
      for (const el of vpNodes) {
        if (viewportTextLen >= 2200) break;
        if (el.closest(EXCLUDED_CHROME_SEL)) continue;
        const htmlEl = el as HTMLElement;
        if (htmlEl.hidden || htmlEl.getAttribute('aria-hidden') === 'true') continue;
        const rect = htmlEl.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.bottom < 0 || rect.top > viewportHeight) continue;
        const st = window.getComputedStyle(htmlEl);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
        const txt = (htmlEl.textContent || '').replace(/\[edit\]/gi, '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length < 3) continue;
        const key = txt.slice(0, 90).toLowerCase();
        if (seenViewportLines.has(key)) continue;
        seenViewportLines.add(key);
        viewportChunks.push(txt);
        viewportTextLen += txt.length + 1;
      }
    }
    const viewportText = viewportChunks.join(' ').trim().slice(0, 2200);

    const headingNodes = Array.from(
      (contentRoot || document).querySelectorAll('h1, h2, h3'),
    ).filter((el) => {
      if (el.closest(EXCLUDED_CHROME_SEL)) return false;
      const htmlEl = el as HTMLElement;
      if (htmlEl.hidden || htmlEl.getAttribute('aria-hidden') === 'true') return false;
      const st = window.getComputedStyle(htmlEl);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
      const r = htmlEl.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });

    const sectionRecords: Array<{
      el: HTMLElement;
      id: string;
      heading: string;
      level: number;
      inViewport: boolean;
      top: number;
      preview: string;
      text: string;
      listItems: string[];
    }> = [];

    for (let hi = 0; hi < headingNodes.length && hi < 36; hi++) {
      const hEl = headingNodes[hi] as HTMLElement;
      const headingText = (hEl.textContent || '')
        .replace(/\[edit\]/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
      if (!headingText) continue;
      const hLevel = Number(hEl.tagName.slice(1)) || 2;
      const hRect = hEl.getBoundingClientRect();
      // Resolve anchor ID from heading, inner headline span, or enclosing section/wrapper
      const innerIdEl = hEl.querySelector('[id]');
      const closestSection = hEl.closest('section[id], article[id], div[id][role="region"]');
      const resolvedId = (
        hEl.id ||
        innerIdEl?.getAttribute('id') ||
        (closestSection && closestSection !== contentRoot ? closestSection.id : '') ||
        ''
      ).trim();

      // Collect visible paragraphs and list items belonging to this heading's section
      const secTextParts: string[] = [];
      const secListItems: string[] = [];
      let secTextLen = 0;
      let anyBlockInViewport = hRect.bottom >= 0 && hRect.top <= viewportHeight;
      const nextHeading = headingNodes[hi + 1] || null;
      // Handle modern wrappers around headings by stepping from the compact wrapper element if needed
      let cursorParent: HTMLElement = hEl;
      if (
        hEl.parentElement &&
        hEl.parentElement !== contentRoot &&
        hEl.parentElement !== document.body &&
        hEl.parentElement.children.length <= 2 &&
        (hEl.parentElement.textContent || '').trim().length <= headingText.length + 20
      ) {
        cursorParent = hEl.parentElement;
      }
      const sectionContainer = hEl.closest('section');
      const useSectionContainer = Boolean(
        sectionContainer &&
          sectionContainer !== contentRoot &&
          sectionContainer !== document.body &&
          sectionContainer.querySelectorAll('h1, h2, h3').length <= 1,
      );

      let scanNodes: Element[] = [];
      if (useSectionContainer && sectionContainer) {
        scanNodes = Array.from(sectionContainer.querySelectorAll('p, li, dt, dd, blockquote, tr'));
      } else {
        let sib: Element | null = cursorParent.nextElementSibling;
        let guard = 0;
        while (sib && guard < 24) {
          guard += 1;
          if (sib === nextHeading || (nextHeading && sib.contains(nextHeading))) break;
          if (/^H[1-3]$/.test(sib.tagName)) {
            const sibLvl = Number(sib.tagName.slice(1)) || 2;
            if (sibLvl <= hLevel) break;
          }
          if (!sib.closest(EXCLUDED_CHROME_SEL)) {
            const tagSib = sib.tagName;
            if (tagSib === 'P' || tagSib === 'BLOCKQUOTE' || tagSib === 'LI' || tagSib === 'DT' || tagSib === 'DD' || tagSib === 'TR') {
              scanNodes.push(sib);
            } else {
              const nested = Array.from(sib.querySelectorAll('p, li, dt, dd, blockquote, tr')).slice(0, 24);
              for (const n of nested) {
                if (nextHeading && (n === nextHeading || n.contains(nextHeading))) break;
                scanNodes.push(n);
              }
            }
          }
          sib = sib.nextElementSibling;
        }
      }

      for (const node of scanNodes) {
        if (node.closest(EXCLUDED_CHROME_SEL)) continue;
        const nEl = node as HTMLElement;
        if (nEl.hidden || nEl.getAttribute('aria-hidden') === 'true') continue;
        const ns = window.getComputedStyle(nEl);
        if (ns.display === 'none' || ns.visibility === 'hidden' || Number(ns.opacity) === 0) continue;
        const nr = nEl.getBoundingClientRect();
        if (nr.width === 0 || nr.height === 0) continue;
        if (nr.bottom >= 0 && nr.top <= viewportHeight) anyBlockInViewport = true;
        if (node.tagName === 'TR') {
          const cells = Array.from(node.querySelectorAll('th, td'))
            .map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean)
            .slice(0, 6);
          if (cells.length > 0 && secTextLen < 1600) {
            const rowTxt = cells.join(' | ');
            secTextParts.push(rowTxt);
            secTextLen += rowTxt.length + 1;
          }
          continue;
        }
        const t = (nEl.textContent || '').replace(/\[edit\]/gi, '').replace(/\s+/g, ' ').trim();
        if (!t || t.length < 4) continue;
        if (node.tagName === 'LI') {
          if (secListItems.length < 12 && t.length <= 220) {
            secListItems.push(t);
          }
          if (secTextLen < 1600) {
            secTextParts.push(t);
            secTextLen += t.length + 1;
          }
        } else if (secTextLen < 1600) {
          secTextParts.push(t);
          secTextLen += t.length + 1;
        }
      }

      const secText = secTextParts.join(' ').trim().slice(0, 1600);
      sectionRecords.push({
        el: hEl,
        id: resolvedId,
        heading: headingText,
        level: hLevel,
        inViewport: anyBlockInViewport,
        top: hRect.top,
        preview: secText.slice(0, 160),
        text: secText,
        listItems: secListItems,
      });
    }

    // Determine active section: prefer visible #hash target, otherwise heading/section currently visible at top of viewport
    let activeRecord: (typeof sectionRecords)[number] | null = null;
    if (decodedHash) {
      const hashLower = decodedHash.toLowerCase();
      activeRecord =
        sectionRecords.find(
          (r) => r.id.toLowerCase() === hashLower && r.inViewport,
        ) ||
        sectionRecords.find(
          (r) => r.id.toLowerCase() === hashLower && r.top < viewportHeight * 1.25 && r.top > -viewportHeight * 1.5,
        ) ||
        null;
    }
    if (!activeRecord) {
      const inViewRecords = sectionRecords.filter((r) => r.inViewport && (r.text.length >= 20 || r.listItems.length > 0));
      if (inViewRecords.length > 0) {
        // Prefer the visible section whose heading is nearest the top of the viewport (preferring h2/h3 over page title h1 when scrolled)
        activeRecord =
          inViewRecords.find((r) => r.top >= -120 && r.top <= viewportHeight * 0.55 && r.level >= 2) ||
          inViewRecords.find((r) => r.top >= -120 && r.top <= viewportHeight * 0.55) ||
          inViewRecords[0];
      } else {
        const passed = sectionRecords.filter((r) => r.top < 0);
        if (passed.length > 0) activeRecord = passed[passed.length - 1];
      }
    }

    const activeSection = activeRecord
      ? {
          id: activeRecord.id || undefined,
          heading: activeRecord.heading,
          text: activeRecord.text,
          listItems: activeRecord.listItems,
          inViewport: activeRecord.inViewport,
        }
      : null;

    const sections = sectionRecords
      .sort((a, b) => Number(b.inViewport) - Number(a.inViewport))
      .slice(0, 20)
      .map((r) => ({
        id: r.id || undefined,
        heading: r.heading,
        level: r.level,
        inViewport: r.inViewport,
        preview: r.preview,
        listItemCount: r.listItems.length || undefined,
      }));

    // Extract visible HTML tables (strictly inline, prioritizing tables currently in viewport)
    const tableRecords: Array<{
      caption?: string;
      headers: string[];
      rows: string[][];
      inViewport: boolean;
    }> = [];
    if (contentRoot) {
      const tableNodes = Array.from(contentRoot.querySelectorAll('table'));
      for (const tbl of tableNodes) {
        if (tbl.closest(EXCLUDED_CHROME_SEL)) continue;
        const tEl = tbl as HTMLElement;
        if (tEl.hidden || tEl.getAttribute('aria-hidden') === 'true') continue;
        const ts = window.getComputedStyle(tEl);
        if (ts.display === 'none' || ts.visibility === 'hidden' || Number(ts.opacity) === 0) continue;
        const tr = tEl.getBoundingClientRect();
        if (tr.width === 0 || tr.height === 0) continue;
        const inViewport = tr.bottom >= 0 && tr.top <= viewportHeight;
        const capEl = tbl.querySelector('caption');
        let captionText = capEl ? (capEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90) : '';
        if (!captionText) {
          const prevEl = tbl.previousElementSibling;
          if (prevEl && /^H[1-4]$/.test(prevEl.tagName)) {
            captionText = (prevEl.textContent || '').replace(/\[edit\]/gi, '').replace(/\s+/g, ' ').trim().slice(0, 90);
          }
        }
        const allTr = Array.from(tbl.querySelectorAll('tr')).filter((row) => {
          const rEl = row as HTMLElement;
          if (rEl.hidden || rEl.getAttribute('aria-hidden') === 'true') return false;
          const rs = window.getComputedStyle(rEl);
          return rs.display !== 'none' && rs.visibility !== 'hidden';
        });
        if (allTr.length === 0) continue;
        let headers: string[] = [];
        let dataStartIdx = 0;
        const firstRowTh = Array.from(allTr[0].querySelectorAll('th'));
        if (firstRowTh.length > 0 && allTr[0].querySelectorAll('td').length === 0) {
          headers = firstRowTh
            .map((h) => (h.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40))
            .filter(Boolean)
            .slice(0, 6);
          dataStartIdx = 1;
        }
        const rows: string[][] = [];
        for (let ri = dataStartIdx; ri < allTr.length && rows.length < 8; ri++) {
          const cells = Array.from(allTr[ri].querySelectorAll('th, td'))
            .map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90))
            .slice(0, 6);
          if (cells.some((c) => c.length > 0)) {
            rows.push(cells);
          }
        }
        if (rows.length > 0) {
          tableRecords.push({
            ...(captionText ? { caption: captionText } : {}),
            headers,
            rows,
            inViewport,
          });
        }
      }
      tableRecords.sort((a, b) => Number(b.inViewport) - Number(a.inViewport));
    }
    const tables = tableRecords.slice(0, 3);

    return {
      url: window.location.href,
      title: document.title || '',
      headings,
      bodyExcerpt: visibleText.slice(0, 3200),
      interactiveElements: elements as InteractiveElementInfo[],
      productListings,
      productDetail,
      visibleErrors,
      hasOpenModal,
      hasCaptchaOrBlock,
      blockReason,
      accessRestriction,
      httpStatus: currentHttpStatus,
      hasLoginWall,
      hasPaymentForm,
      scrollY: Math.round(window.scrollY || 0),
      scrollHeight: Math.round(document.documentElement.scrollHeight || 0),
      viewportHeight,
      urlHash: decodedHash || undefined,
      viewportText,
      activeSection,
      sections,
      ...(tables.length > 0 ? { tables } : {}),
    };
  }, httpStatus);

  return extracted;
}

async function captureScreenshotDataUrl(
  page: Page,
  options?: { timeoutMs?: number },
): Promise<{ dataUrl: string | null; timedOut: boolean }> {
  const timeoutMs = Math.min(3500, Math.max(800, options?.timeoutMs ?? 2500));
  try {
    const buf = await page.screenshot({
      type: 'jpeg',
      quality: 38,
      fullPage: false,
      scale: 'css',
      animations: 'disabled',
      caret: 'hide',
      timeout: timeoutMs,
    });
    return { dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`, timedOut: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { dataUrl: null, timedOut: /timeout|timed out/i.test(msg) };
  }
}

export interface StartExperimentInput {
  browserId: string;
  websiteUrl: string;
  isDemoTarget: boolean;
  taskDescription: string;
  condition: ExperimentCondition;
  persona: Persona;
  maxSteps: number;
  notes: string;
}

export function startAutonomousExperiment(input: StartExperimentInput): {
  ok: true;
  experimentId: string;
} | {
  ok: false;
  error: string;
  statusCode: number;
} {
  if (activeRuns.size >= MAX_CONCURRENT_SESSIONS) {
    return {
      ok: false,
      statusCode: 429,
      error: `Maximum concurrent browser sessions (${MAX_CONCURRENT_SESSIONS}) are currently active. Please wait for an experiment to finish.`,
    };
  }

  const sig = `${input.browserId}|${input.websiteUrl.trim().toLowerCase()}|${input.taskDescription.trim().toLowerCase()}|${input.condition}|${input.persona.id}`;
  const experimentId = `exp_${crypto.randomBytes(8).toString('hex')}`;
  const abort = new AbortController();
  activeRuns.set(experimentId, { abort, listeners: new Set(), signature: sig });

  const activeCooldown = isGeminiKeyConfigured() ? getActiveGeminiCooldown() : { active: false, retryWindow: null, remainingMs: 0, reason: null };
  const initialMode: ExecutionMode = !isGeminiKeyConfigured() || activeCooldown.active ? 'fallback' : 'gemini';
  const initialReason = !isGeminiKeyConfigured()
    ? 'GEMINI_API_KEY is not configured; using clearly labelled deterministic fallback.'
    : activeCooldown.active
      ? `Gemini HTTP 429 cooldown active (${activeCooldown.retryWindow} remaining). Starting directly in Deterministic Fallback without making wasted API calls.`
      : null;

  insertExperimentSkeleton({
    id: experimentId,
    browserId: input.browserId,
    websiteUrl: input.websiteUrl,
    isDemoTarget: input.isDemoTarget,
    taskDescription: input.taskDescription,
    condition: input.condition,
    personaId: input.persona.id,
    personaSnapshot: input.persona,
    maxSteps: input.maxSteps,
    notes: input.notes,
    status: 'running',
    executionMode: initialMode,
    executionModeReason: initialReason,
    aiModel: getConfiguredModel(),
    startedAt: new Date().toISOString(),
  });

  // Execute asynchronously so HTTP returns promptly for live streaming / polling
  void executeExperimentLoop(experimentId, input, initialMode, initialReason, abort.signal).finally(() => {
    activeRuns.delete(experimentId);
  });

  return { ok: true, experimentId };
}

async function executeExperimentLoop(
  experimentId: string,
  input: StartExperimentInput,
  initialMode: ExecutionMode,
  initialReason: string | null,
  signal: AbortSignal,
): Promise<void> {
  const startTime = Date.now();
  const sessionDeadlineAtMs = startTime + SESSION_TIMEOUT_MS;
  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  const recordedActions: ExperimentAction[] = [];
  let executionMode: ExecutionMode = initialMode;
  let executionModeReason: string | null = initialReason;
  let finalStatus: ExperimentStatus = 'incomplete';
  let completionEvidence: string | null = null;
  let stopReason: string | null = null;
  let accessRestriction: AccessRestrictionInfo | null = null;
  let finalScreenshotRef: string | null = null;
  let retries = 0;
  let geminiActionCount = 0;
  let consecutiveGeminiFailures = 0;
  let geminiCircuitOpen = initialMode === 'fallback';
  let personaInstructionsSentCount = 0;
  let personaBehaviorSignalsCount = 0;
  let personaActionsObservedCount = 0;
  let e3ConstraintsSentCount = 0;
  let e3BehaviorSignalsCount = 0;
  const personaBehaviorNotes: string[] = [];
  const e3ConstraintNotes: string[] = [];
  let fallbackReasonFirst: string | null = initialReason;
  const activeCooldownAtStart = getActiveGeminiCooldown();
  let geminiRateLimited = activeCooldownAtStart.active;
  const geminiLatencies: number[] = [];
  const observedProducts: ObservedProductRecord[] = [];
  let rateLimitRetryCount = 0;
  let productDetailRateLimited = false;
  let lastHealthyListings: ProductListingInfo[] = [];
  let lastHealthyListingsUrl: string | null = null;
  const taskIntent = detectTaskIntent(input.taskDescription);
  const executionTrace: ExecutionTrace = {
    geminiConfigured: isGeminiKeyConfigured(),
    geminiModel: getConfiguredModel(),
    primaryModel: getConfiguredModel(),
    modelSwitched: false,
    modelSwitchReason: null,
    apiAttempts: [],
    taskConstraintsSummary: taskIntent.constraintsSummary ?? null,
    geminiCallsAttempted: 0,
    geminiCallsSucceeded: 0,
    geminiActionDecisions: 0,
    geminiEvaluationUsed: false,
    fallbackActionDecisions: 0,
    browserLayerStops: 0,
    captchaDetectedBy: null,
    accessRestrictionKind: null,
    personaInjectedToGemini: false,
    personaInstructionsSent: input.condition === 'E1' ? null : false,
    personaInstructionsSentCount: 0,
    personaReasoningObserved: false,
    personaActionsObserved: false,
    personaActionsObservedCount: 0,
    personaBehaviorVerified: input.condition === 'E1' ? 'not_applicable' : 'unverified',
    personaBehaviorNotes: [],
    e3ConstraintsSent: input.condition === 'E3' ? false : null,
    e3ConstraintsVerified: input.condition === 'E3' ? 'not_applied' : 'not_applicable',
    e3ConstraintNotes: [],
    systemPromptDigest: null,
    evaluationSource: 'unknown',
    infoExtraction: null,
    fallbackCategory: activeCooldownAtStart.active ? 'rate_limit' : !isGeminiKeyConfigured() ? 'unconfigured' : 'none',
    fallbackReason: initialReason,
    personaExcludedFromComparison: false,
    personaExclusionReason: null,
    personaCode: input.persona.code,
    conditionApplied: input.condition,
    lastApiStatus: (activeCooldownAtStart.active ? 'rate_limited' : 'not_called') as GeminiApiStatus,
    lastApiError: activeCooldownAtStart.active ? activeCooldownAtStart.reason : null,
    retryWindow: activeCooldownAtStart.active ? activeCooldownAtStart.retryWindow : null,
    avgGeminiLatencyMs: null,
    validationRejections: 0,
    searchExecutions: 0,
    taskIntent: taskIntent.kind,
    observedProductsCount: 0,
    detailPagesInspectedCount: 0,
    listingLevelProductsCount: 0,
    listingLevelEvidence: null,
    productDetailRateLimited: false,
    rateLimitRetryCount: 0,
    liveProgress: {
      currentStep: 0,
      currentPhase: 'launching',
      currentAction: 'Acquiring isolated Chromium context',
      phaseStartedAt: new Date(startTime).toISOString(),
      lastUpdatedAt: new Date(startTime).toISOString(),
      navigationSucceeded: null,
      pageReady: null,
      readinessTimedOut: false,
      readinessStrategy: 'unknown',
      browserLaunchDurationMs: null,
      browserReused: false,
      navigationDurationMs: null,
      readinessDurationMs: null,
      observationDurationMs: null,
      geminiDurationMs: null,
      actionExecutionDurationMs: null,
      verificationDurationMs: null,
      cumulativeObservationMs: 0,
      cumulativeGeminiMs: 0,
      cumulativeActionExecutionMs: 0,
      cumulativeVerificationMs: 0,
      totalElapsedMs: 0,
      lastPhaseMessage: 'Preparing isolated Chromium browser context...',
      blockedSubresourcesCount: 0,
      dnsLookupsPerformed: 0,
      dnsCacheHits: 0,
      jsErrorsCount: 0,
      staleElementRetries: 0,
      geminiPromptPrepDurationMs: null,
      geminiNetworkDurationMs: null,
      geminiParseDurationMs: null,
      actionValidationDurationMs: null,
      locatorDetectionDurationMs: null,
      browserInteractionDurationMs: null,
      postActionReadinessDurationMs: null,
      screenshotCaptureDurationMs: null,
      evidenceVerificationDurationMs: null,
      heuristicEvaluationDurationMs: null,
      cumulativeGeminiPromptPrepMs: 0,
      cumulativeGeminiNetworkMs: 0,
      cumulativeGeminiParseMs: 0,
      cumulativeGeminiRetryDelayMs: 0,
      cumulativeActionValidationMs: 0,
      cumulativeLocatorDetectionMs: 0,
      cumulativeBrowserInteractionMs: 0,
      cumulativePostActionReadinessMs: 0,
      cumulativeScreenshotCaptureMs: 0,
      cumulativeEvidenceVerificationMs: 0,
      promptCharsLast: null,
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    },
  };
  let blockedSubresourcesCount = 0;
  let jsErrorsCount = 0;
  let staleElementRetries = 0;
  const recentJsErrors: string[] = [];
  let browserAcquired = false;
  let cachedNextSnapshot: PageSnapshot | null = null;
  let lastFreshScreenshot: { url: string; scrollY: number; dataUrl: string | null } | null = null;
  const dnsStatsAtStart = getDnsValidationStats();

  const liveProgress: LiveExecutionProgress = executionTrace.liveProgress!;
  const syncLiveProgress = (
    patch: Partial<LiveExecutionProgress>,
    options?: { persist?: boolean; emit?: boolean },
  ) => {
    const nowIso = new Date().toISOString();
    const dnsNow = getDnsValidationStats();
    Object.assign(liveProgress, patch, {
      lastUpdatedAt: nowIso,
      totalElapsedMs: Date.now() - startTime,
      blockedSubresourcesCount,
      dnsLookupsPerformed: Math.max(0, dnsNow.lookups - dnsStatsAtStart.lookups),
      dnsCacheHits: Math.max(0, dnsNow.cacheHits - dnsStatsAtStart.cacheHits),
      jsErrorsCount,
      staleElementRetries,
      memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    });
    if (patch.currentPhase) {
      liveProgress.phaseStartedAt = nowIso;
    }
    if (options?.persist !== false) {
      updateExperimentProgress(experimentId, {
        executionTimeMs: liveProgress.totalElapsedMs,
        executionTrace,
      });
    }
    if (options?.emit !== false) {
      emitEvent(experimentId, 'status', {
        status: 'running',
        executionMode,
        message: liveProgress.lastPhaseMessage || liveProgress.currentAction || liveProgress.currentPhase,
        liveProgress: { ...liveProgress },
      });
    }
  };

  const boilerplateTitleRe = /^(test sites|all products|home|shop|catalogue|catalog|store|welcome|products|laptops|computers|books|menu|search)$/i;
  const recordObservedProductDetail = (detail: ProductDetailInfo | null | undefined, pageDisplayUrl: string) => {
    if (!detail || !detail.title) return;
    const normUrl = pageDisplayUrl.split('#')[0].replace(/\/+$/, '').toLowerCase();
    const normTitle = detail.title.trim().toLowerCase();
    const existing = observedProducts.find((p) => {
      const pUrl = p.url.split('#')[0].replace(/\/+$/, '').toLowerCase();
      if (normUrl && pUrl && pUrl === normUrl) return true;
      if (!normUrl && normTitle.length >= 6 && !boilerplateTitleRe.test(normTitle)) {
        return p.title.trim().toLowerCase() === normTitle;
      }
      return false;
    });
    if (existing) {
      if (!existing.price && detail.price) existing.price = detail.price;
      if (!existing.rating && detail.rating) existing.rating = detail.rating;
      if (!existing.reviews && detail.reviews) existing.reviews = detail.reviews;
      if (!existing.description && detail.description) existing.description = detail.description;
      if ((!existing.specs || existing.specs.length === 0) && detail.specs?.length) existing.specs = detail.specs;
      return;
    }
    observedProducts.push({
      url: pageDisplayUrl,
      title: detail.title,
      price: detail.price,
      rating: detail.rating,
      reviews: detail.reviews,
      description: detail.description,
      specs: detail.specs,
      source: 'detail_page',
    });
  };

  const pushAction = (action: ExperimentAction) => {
    recordedActions.push(action);
    appendExperimentAction(experimentId, action);
    const total = recordedActions.length;
    const succ = recordedActions.filter((a) => a.status === 'success').length;
    const fail = recordedActions.filter((a) => a.status === 'failed').length;
    const rate = total > 0 ? Number(((succ / total) * 100).toFixed(1)) : 0;
    if (action.screenshotRef) finalScreenshotRef = action.screenshotRef;

    updateExperimentProgress(experimentId, {
      executionMode,
      executionModeReason,
      totalActions: total,
      successfulActions: succ,
      failedActions: fail,
      retries,
      actionSuccessRate: rate,
      executionTimeMs: Date.now() - startTime,
      finalScreenshotRef,
      executionTrace,
    });
    emitEvent(experimentId, 'action', {
      action,
      executionMode,
      actionSuccessRate: rate,
      liveProgress: { ...liveProgress },
    });
  };

  let consecutiveScreenshotTimeouts = 0;

  const getOrCaptureScreenshot = async (targetPage: Page, urlKey: string, scrollY: number): Promise<string | null> => {
    if (
      lastFreshScreenshot &&
      lastFreshScreenshot.url === urlKey &&
      lastFreshScreenshot.scrollY === scrollY &&
      lastFreshScreenshot.dataUrl
    ) {
      return lastFreshScreenshot.dataUrl;
    }
    const shotStart = Date.now();
    const res = await captureScreenshotDataUrl(targetPage, {
      timeoutMs: consecutiveScreenshotTimeouts >= 2 ? 1500 : 2500,
    });
    const shotMs = Date.now() - shotStart;
    if (res.timedOut) consecutiveScreenshotTimeouts += 1;
    else if (res.dataUrl) consecutiveScreenshotTimeouts = 0;
    lastFreshScreenshot = { url: urlKey, scrollY, dataUrl: res.dataUrl };
    syncLiveProgress(
      {
        screenshotCaptureDurationMs: shotMs,
        cumulativeScreenshotCaptureMs: (liveProgress.cumulativeScreenshotCaptureMs ?? 0) + shotMs,
      },
      { persist: false, emit: false },
    );
    return res.dataUrl;
  };

  try {
    syncLiveProgress({
      currentStep: 0,
      currentPhase: 'launching',
      currentAction: 'Acquiring isolated Chromium context',
      lastPhaseMessage: 'Launching or reusing Chromium browser with a fresh isolated context...',
    });

    const acquired = await acquireBrowserInstance();
    browser = acquired.browser;
    browserAcquired = true;
    const chromiumVersion = browser.version() || '136.0.0.0';
    context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/${chromiumVersion} Safari/537.36 SyntheticUserLab/1.0 (Academic Usability Research)`,
      ignoreHTTPSErrors: false,
    });
    context.setDefaultTimeout(10000);

    let page = await context.newPage();
    syncLiveProgress(
      {
        browserLaunchDurationMs: acquired.launchDurationMs,
        browserReused: acquired.reused,
        lastPhaseMessage: acquired.reused
          ? `Reused warm Chromium process (${acquired.launchDurationMs}ms) with fresh isolated context.`
          : `Launched fresh Chromium process (${acquired.launchDurationMs}ms).`,
      },
      { persist: false, emit: false },
    );

    const tabStack: Page[] = [];
    const rateLimitRetriedHosts = new Set<string>();
    const confirmedRateLimitedHosts = new Set<string>();

    // Track main-frame HTTP status codes, Retry-After header, dialogs, and runtime JS errors
    let lastHttpStatus: number | null = null;
    let lastRetryAfterSec: number | null = null;
    const recentDialogs: string[] = [];

    const attachActivePageListeners = (target: Page) => {
      target.on('response', (resp) => {
        try {
          if (target === page && resp.request().isNavigationRequest() && resp.frame() === target.mainFrame()) {
            lastHttpStatus = resp.status();
            const ra = resp.headers()['retry-after'];
            if (ra && /^\d+$/.test(ra.trim())) {
              lastRetryAfterSec = Number(ra.trim());
            } else if (resp.status() !== 429) {
              lastRetryAfterSec = null;
            }
          }
        } catch {
          // ignore detached frame events
        }
      });
      target.on('dialog', async (dialog) => {
        const msg = dialog.message().replace(/\s+/g, ' ').trim().slice(0, 220);
        recentDialogs.push(`Browser dialog (${dialog.type()}): "${msg}"`);
        await dialog.dismiss().catch(() => {});
      });
      target.on('pageerror', (err) => {
        jsErrorsCount += 1;
        const msg = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim().slice(0, 140);
        if (msg) {
          recentJsErrors.push(msg);
          if (recentJsErrors.length > 5) recentJsErrors.shift();
        }
      });
    };
    attachActivePageListeners(page);

    const isShopSmartRun = input.isDemoTarget && isDemoShopSmartUrl(input.websiteUrl);
    const isCampusDemoRun = input.isDemoTarget && !isShopSmartRun;
    const demoOrigin = isShopSmartRun
      ? 'https://shopsmart.synthetic-lab.invalid'
      : 'https://campusconnect.synthetic-lab.invalid';
    const demoDisplayOrigin = isShopSmartRun ? 'demo://shopsmart' : 'demo://campusconnect';

    // Context-level route handler: Serve built-in sandbox demo targets safely, and SSRF-guard ALL tabs/popups
    await context.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      if (
        isCampusDemoRun &&
        (reqUrl.startsWith('https://campusconnect.synthetic-lab.invalid') || reqUrl.startsWith('demo://campusconnect'))
      ) {
        const subPath =
          reqUrl
            .replace(/^https:\/\/campusconnect\.synthetic-lab\.invalid/i, '')
            .replace(/^demo:\/\/campusconnect/i, '') || '/';
        const rendered = renderCampusConnectPage(subPath);
        await route.fulfill({
          status: rendered.status,
          contentType: rendered.contentType,
          body: rendered.body.replaceAll('demo://campusconnect', 'https://campusconnect.synthetic-lab.invalid'),
        });
        return;
      }
      if (
        isShopSmartRun &&
        (reqUrl.startsWith('https://shopsmart.synthetic-lab.invalid') || reqUrl.startsWith('demo://shopsmart'))
      ) {
        const subPath =
          reqUrl
            .replace(/^https:\/\/shopsmart\.synthetic-lab\.invalid/i, '')
            .replace(/^demo:\/\/shopsmart/i, '') || '/';
        const rendered = renderShopSmartPage(subPath);
        await route.fulfill({
          status: rendered.status,
          contentType: rendered.contentType,
          body: rendered.body.replaceAll('demo://shopsmart', 'https://shopsmart.synthetic-lab.invalid'),
        });
        return;
      }
      if (reqUrl.startsWith('http://') || reqUrl.startsWith('https://')) {
        const resourceType = route.request().resourceType();
        if (!input.isDemoTarget && isNonEssentialTelemetryRequest(reqUrl, resourceType)) {
          blockedSubresourcesCount += 1;
          await route.abort('blockedbyclient');
          return;
        }
        const check = await validatePublicUrl(reqUrl, {
          skipDns: false,
          bypassDnsCache: false,
        });
        if (!check.valid) {
          await route.abort('blockedbyclient');
          return;
        }
        await route.continue();
        return;
      }
      if (reqUrl === 'about:blank' || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
        await route.continue();
        return;
      }
      await route.abort('blockedbyclient');
    });

    // Initial navigation (strictly distinguish navigation success vs page readiness)
    const isDemoUrl =
      input.isDemoTarget || isDemoCampusConnectUrl(input.websiteUrl) || isDemoShopSmartUrl(input.websiteUrl);
    const navStart = Date.now();
    syncLiveProgress({
      currentStep: 1,
      currentPhase: 'navigating',
      currentAction: `Navigating to ${input.websiteUrl}`,
      lastPhaseMessage: `Opening ${input.websiteUrl} (domcontentloaded)...`,
    });
    let initialNavigationSucceeded = false;
    try {
      let navTimedOutButUsable = false;
      try {
        const navResp = isDemoUrl
          ? await page.goto(`${demoOrigin}/`, {
              waitUntil: 'domcontentloaded',
              timeout: 12000,
            })
          : await page.goto(input.websiteUrl, { waitUntil: 'domcontentloaded', timeout: 18000 });
        initialNavigationSucceeded = true;
        if (navResp) lastHttpStatus = navResp.status();
      } catch (gotoErr) {
        const msg = gotoErr instanceof Error ? gotoErr.message : String(gotoErr);
        // On slow external websites whose HTML already streamed in, verify usability before hard-failing
        if (/timeout/i.test(msg)) {
          const probe = await waitForPageReady(page, { maxWaitMs: 600, pollIntervalMs: 100 });
          if (probe.ready || probe.earlyReason === 'captcha_or_block') {
            navTimedOutButUsable = true;
          } else {
            throw gotoErr;
          }
        } else {
          throw gotoErr;
        }
      }
      const navDurationMs = Date.now() - navStart;

      syncLiveProgress({
        currentStep: 1,
        currentPhase: 'readiness_check',
        currentAction: 'Checking page readiness',
        navigationSucceeded: initialNavigationSucceeded,
        navigationDurationMs: navDurationMs,
        lastPhaseMessage: navTimedOutButUsable
          ? `Navigation timed out after ${(navDurationMs / 1000).toFixed(1)}s, checking already-streamed content...`
          : `DOM loaded in ${(navDurationMs / 1000).toFixed(1)}s. Checking intelligent page readiness...`,
      });

      const readiness = await waitForPageReady(page, {
        maxWaitMs: isDemoUrl ? 400 : 2000,
        pollIntervalMs: 100,
      });

      // Capture DOM observation FIRST, then screenshot sequentially so Chromium's compositor
      // never contends with DOM layout reads and timing metrics stay strictly non-overlapping.
      const initialObsStart = Date.now();
      const initialSnap = await capturePageSnapshot(page, { httpStatus: lastHttpStatus }).catch(() => null);
      const initialObsMs = Date.now() - initialObsStart;
      if (initialSnap) {
        cachedNextSnapshot = initialSnap;
      }

      const initialShotStart = Date.now();
      const initialShotRes = await captureScreenshotDataUrl(page, { timeoutMs: 2500 });
      const initialShotMs = Date.now() - initialShotStart;
      if (initialShotRes.timedOut) consecutiveScreenshotTimeouts += 1;
      else if (initialShotRes.dataUrl) consecutiveScreenshotTimeouts = 0;
      const shot = initialShotRes.dataUrl;

      const pageTitle = initialSnap?.title || (await page.title().catch(() => ''));
      const displayNavUrl = input.isDemoTarget ? demoDisplayOrigin : page.url();
      lastFreshScreenshot = {
        url: displayNavUrl,
        scrollY: initialSnap?.scrollY ?? 0,
        dataUrl: shot,
      };
      const readinessNote = readiness.earlyReason === 'captcha_or_block'
        ? 'Access/verification gate detected immediately.'
        : readiness.ready
          ? `Page ready (${readiness.strategy}) in ${readiness.durationMs}ms.`
          : readiness.timedOut
            ? `Navigation completed, but page readiness timed out after ${readiness.durationMs}ms (${readiness.strategy}; continuing with current DOM).`
            : `Readiness check finished (${readiness.earlyReason}, ${readiness.durationMs}ms).`;

      syncLiveProgress(
        {
          currentStep: 1,
          currentPhase: 'readiness_check',
          currentAction: `Loaded ${pageTitle || displayNavUrl}`,
          navigationSucceeded: initialNavigationSucceeded,
          pageReady: readiness.ready,
          readinessTimedOut: readiness.timedOut,
          readinessStrategy: readiness.strategy,
          navigationDurationMs: navDurationMs,
          readinessDurationMs: readiness.durationMs,
          observationDurationMs: initialObsMs,
          cumulativeObservationMs: liveProgress.cumulativeObservationMs + initialObsMs,
          screenshotCaptureDurationMs: initialShotMs,
          cumulativeScreenshotCaptureMs: (liveProgress.cumulativeScreenshotCaptureMs ?? 0) + initialShotMs,
          lastPhaseMessage: readinessNote,
        },
        { persist: false, emit: false },
      );

      pushAction({
        actionNumber: 1,
        actionType: 'navigate',
        targetElement: input.websiteUrl,
        reasoningSummary: `Opened target URL in an isolated Chromium viewport to begin ${input.condition} evaluation.`,
        observation: `${navTimedOutButUsable ? 'Navigation timed out on trailing resources, but streamed DOM was usable. ' : ''}Loaded "${pageTitle}" (HTTP ${lastHttpStatus ?? 'unknown'}, ${displayNavUrl}). Launch: ${liveProgress.browserLaunchDurationMs ?? 0}ms${liveProgress.browserReused ? ' (warm)' : ''}, Nav: ${navDurationMs}ms. ${readinessNote}`,
        status: 'success',
        decisionSource: 'browser_layer',
        timestamp: new Date().toISOString(),
        pageUrl: displayNavUrl,
        pageTitle,
        screenshotRef: shot,
        durationMs: Date.now() - navStart,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Navigation failed';
      const navDurationMs = Date.now() - navStart;
      syncLiveProgress({
        currentStep: 1,
        currentPhase: 'failed',
        currentAction: 'Initial navigation failed',
        navigationSucceeded: initialNavigationSucceeded,
        pageReady: false,
        readinessTimedOut: false,
        navigationDurationMs: navDurationMs,
        lastPhaseMessage: `Initial navigation failed after ${(navDurationMs / 1000).toFixed(1)}s: ${msg.slice(0, 140)}`,
      });
      pushAction({
        actionNumber: 1,
        actionType: 'navigate',
        targetElement: input.websiteUrl,
        reasoningSummary: 'Attempted initial navigation to target website.',
        observation: 'Browser failed to load the target website.',
        status: 'failed',
        timestamp: new Date().toISOString(),
        pageUrl: input.websiteUrl,
        errorDetails: msg.slice(0, 300),
        durationMs: navDurationMs,
      });
      finalStatus = 'failed';
      stopReason = `Initial navigation failed: ${msg.slice(0, 220)}`;
      throw new Error(stopReason);
    }

    // Track repeated signatures for loop detection, collected info evidence, & bounded DOM recovery
    const recentSignatures: string[] = [];
    const collectedInfoEntries: CollectedInfoEntry[] = [];
    let domRecoveryAttempts = 0;

    for (let step = 2; step <= input.maxSteps + 1; step++) {
      if (signal.aborted) {
        finalStatus = 'stopped';
        stopReason = 'Experiment stopped manually by user.';
        break;
      }
      if (Date.now() - startTime > SESSION_TIMEOUT_MS) {
        finalStatus = 'timed_out';
        stopReason = `Session exceeded maximum allowed execution timeout (${Math.round(SESSION_TIMEOUT_MS / 1000)}s).`;
        break;
      }

      const stepStart = Date.now();
      const obsStart = Date.now();
      syncLiveProgress({
        currentStep: step,
        currentPhase: 'observing',
        currentAction: `Observing page state (Step ${step})`,
        lastPhaseMessage: cachedNextSnapshot
          ? `Reusing post-scroll DOM snapshot (Step ${step})...`
          : `Extracting interactive DOM elements & content (Step ${step})...`,
      });

      let snapshot: PageSnapshot;
      let reusedCachedSnap = false;
      if (cachedNextSnapshot) {
        snapshot = cachedNextSnapshot;
        cachedNextSnapshot = null;
        reusedCachedSnap = true;
      } else {
        snapshot = await capturePageSnapshot(page, { httpStatus: lastHttpStatus });
      }
      // Bounded recovery re-inspection when a dynamic page has not yet rendered controls
      if (!snapshot.hasCaptchaOrBlock && snapshot.interactiveElements.length < 2 && domRecoveryAttempts < 2) {
        domRecoveryAttempts += 1;
        await waitForPageReady(page, { maxWaitMs: 1200, pollIntervalMs: 120, minControls: 2, minTextChars: 80 });
        snapshot = await capturePageSnapshot(page, { httpStatus: lastHttpStatus });
        reusedCachedSnap = false;
      }
      const obsDurationMs = reusedCachedSnap ? 0 : Date.now() - obsStart;
      if (!reusedCachedSnap) {
        syncLiveProgress(
          {
            observationDurationMs: obsDurationMs,
            cumulativeObservationMs: liveProgress.cumulativeObservationMs + obsDurationMs,
          },
          { persist: false, emit: false },
        );
      }

      // After bounded DOM recovery, classify completely blank / unrendered pages explicitly as empty/inaccessible
      if (
        !snapshot.hasCaptchaOrBlock &&
        snapshot.interactiveElements.length === 0 &&
        snapshot.bodyExcerpt.trim().length < 100
      ) {
        const evidence = `HTTP ${lastHttpStatus ?? 'unknown'}, title="${snapshot.title || '(empty)'}", controls=0, bodyChars=${snapshot.bodyExcerpt.trim().length}, excerpt="${snapshot.bodyExcerpt.trim() || '(empty body)'}"`;
        const reason = `Target page rendered empty or inaccessible content after ${domRecoveryAttempts} recovery check(s) (0 interactive controls, ${snapshot.bodyExcerpt.trim().length} visible text characters).`;
        snapshot.hasCaptchaOrBlock = true;
        snapshot.blockReason = reason;
        snapshot.accessRestriction = {
          kind: 'empty_inaccessible_page',
          label: 'Empty / Inaccessible Page',
          reason,
          evidence,
          httpStatus: lastHttpStatus,
        };
      }

      const displayUrl = input.isDemoTarget
        ? snapshot.url.replace(demoOrigin, demoDisplayOrigin)
        : snapshot.url;
      snapshot.url = displayUrl;

      // Single respectful per-host cooldown retry when a target server returns HTTP 429 / "Retry in Xs"
      // (Never retries CAPTCHAs, WAF blocks, or login walls; never retries additional product URLs after confirmed HTTP 429.)
      const looksLikeRateLimitPage = isRateLimitResponse({
        httpStatus: lastHttpStatus,
        bodyExcerpt: snapshot.bodyExcerpt,
        interactiveElementCount: snapshot.interactiveElements.length,
        accessRestriction: snapshot.accessRestriction,
      });
      if (!input.isDemoTarget && looksLikeRateLimitPage && !signal.aborted) {
        const hostKey = extractRateLimitOriginKey(displayUrl);
        if (
          !rateLimitRetriedHosts.has(hostKey) &&
          rateLimitRetryCount < 1 &&
          Date.now() + 8000 < sessionDeadlineAtMs
        ) {
          rateLimitRetriedHosts.add(hostKey);
          rateLimitRetryCount += 1;
          executionTrace.rateLimitRetryCount = rateLimitRetryCount;
          const bodyRetryMatch = `${snapshot.bodyExcerpt} ${snapshot.accessRestriction?.evidence || ''}`.match(/\bretry\s+in\s+(\d{1,2})\s*s/i);
          const requestedSec = lastRetryAfterSec ?? (bodyRetryMatch ? Number(bodyRetryMatch[1]) : 3);
          const waitMs = Math.min(6000, Math.max(3000, (Number.isFinite(requestedSec) ? requestedSec : 3) * 1000 + 500));
          await page.waitForTimeout(waitMs);
          if (signal.aborted) {
            finalStatus = 'stopped';
            stopReason = 'Experiment stopped manually by user during HTTP 429 cooldown.';
            break;
          }
          const retryResp = await page.reload({ waitUntil: 'domcontentloaded', timeout: 18000 }).catch(() => null);
          if (retryResp) lastHttpStatus = retryResp.status();
          await page.waitForTimeout(900);
          snapshot = await capturePageSnapshot(page, { httpStatus: lastHttpStatus });
          snapshot.url = page.url();
        }

        const stillRateLimited = isRateLimitResponse({
          httpStatus: lastHttpStatus,
          bodyExcerpt: snapshot.bodyExcerpt,
          interactiveElementCount: snapshot.interactiveElements.length,
          accessRestriction: snapshot.accessRestriction,
        });
        if (stillRateLimited) {
          confirmedRateLimitedHosts.add(hostKey);
          const isDetailAttempt =
            tabStack.length > 0 ||
            lastHealthyListings.length > 0 ||
            /\/(product|products|item|items|dp|gp\/product|catalogue|p)\/[^/]+/i.test(displayUrl);
          if (isDetailAttempt) {
            productDetailRateLimited = true;
            executionTrace.productDetailRateLimited = true;
          }

          const listingInfo = formatListingLevelEvidence(lastHealthyListings, 5);
          executionTrace.detailPagesInspectedCount = observedProducts.filter((p) => p.source === 'detail_page').length;
          executionTrace.observedProductsCount = executionTrace.detailPagesInspectedCount;
          executionTrace.listingLevelProductsCount = listingInfo.count;
          executionTrace.listingLevelEvidence = listingInfo.summary || null;

          // Capture screenshot from the rate-limited page first, then close stray popup tabs cleanly
          const shot = await getOrCaptureScreenshot(page, displayUrl, snapshot.scrollY);
          const detailEvidence =
            snapshot.accessRestriction?.evidence ||
            `HTTP ${lastHttpStatus ?? 429}, title="${snapshot.title || '(empty)'}", excerpt="${snapshot.bodyExcerpt.slice(0, 180)}"`;
          if (tabStack.length > 0) {
            const closingTab = page;
            page = tabStack.pop()!;
            closingTab.removeAllListeners();
            await closingTab.close().catch(() => {});
          }

          const reasonText =
            isDetailAttempt && listingInfo.count > 0
              ? `Search results loaded successfully (${listingInfo.count} listing(s) preserved from ${lastHealthyListingsUrl || 'search results'} as listing-level evidence), but opening product detail page(s) returned HTTP 429 (external website rate limiting) after ${rateLimitRetryCount} cooldown retry. Stopped safely without retrying additional product links or bypassing rate limits.`
              : `Target website returned HTTP 429 (external website rate limiting) after ${rateLimitRetryCount} cooldown retry. Stopped safely without retrying additional pages or bypassing rate limits.`;
          const combinedEvidence =
            isDetailAttempt && listingInfo.count > 0
              ? `${detailEvidence} | Verified detail pages inspected: ${executionTrace.detailPagesInspectedCount}. Preserved listing-level evidence (NOT detail-page inspections): ${listingInfo.summary}`
              : `${detailEvidence} | Verified detail pages inspected: ${executionTrace.detailPagesInspectedCount}.`;

          accessRestriction = {
            kind: 'external_rate_limit',
            label: 'External Website Rate Limit (HTTP 429)',
            reason: reasonText,
            evidence: combinedEvidence,
            httpStatus: lastHttpStatus ?? 429,
          };
          executionTrace.browserLayerStops += 1;
          executionTrace.accessRestrictionKind = 'external_rate_limit';

          pushAction({
            actionNumber: step,
            actionType: 'stop',
            targetElement: 'External Website Rate Limit (HTTP 429)',
            reasoningSummary: `${reasonText} Access restrictions and rate limits are never bypassed, and unvisited product detail pages are never fabricated.`,
            observation: combinedEvidence,
            status: 'blocked',
            decisionSource: 'browser_layer',
            timestamp: new Date().toISOString(),
            pageUrl: displayUrl,
            pageTitle: snapshot.title,
            screenshotRef: shot,
            errorDetails: reasonText,
            durationMs: Date.now() - stepStart,
          });
          finalStatus = 'blocked';
          completionEvidence = null;
          stopReason = reasonText;
          break;
        }
      }

      // Safety & access-restriction checks before asking agent to interact
      if (snapshot.hasCaptchaOrBlock || snapshot.accessRestriction) {
        const shot = await getOrCaptureScreenshot(page, displayUrl, snapshot.scrollY);
        const restriction = snapshot.accessRestriction;
        const label = restriction?.label || 'Access Verification / CAPTCHA';
        const detail = restriction?.reason || snapshot.blockReason || 'Website displayed CAPTCHA or access restriction gate.';
        const evidence =
          restriction?.evidence ||
          `HTTP ${lastHttpStatus ?? 'unknown'}, title="${snapshot.title || '(empty)'}", excerpt="${snapshot.bodyExcerpt.slice(0, 200)}"`;
        accessRestriction = restriction || {
          kind: 'captcha_bot_protection',
          label,
          reason: detail,
          evidence,
          httpStatus: lastHttpStatus,
        };
        executionTrace.browserLayerStops += 1;
        executionTrace.accessRestrictionKind = accessRestriction.kind;
        if (accessRestriction.kind === 'captcha_bot_protection') {
          executionTrace.captchaDetectedBy = 'browser_layer';
        }
        pushAction({
          actionNumber: step,
          actionType: 'stop',
          targetElement: label,
          reasoningSummary: `${detail} Stopping safely per research integrity policy — access restrictions, maintenance screens, and bot protections are never bypassed, and product data is never fabricated.`,
          observation: evidence,
          status: 'blocked',
          decisionSource: 'browser_layer',
          timestamp: new Date().toISOString(),
          pageUrl: displayUrl,
          pageTitle: snapshot.title,
          screenshotRef: shot,
          errorDetails: detail,
          durationMs: Date.now() - stepStart,
        });
        finalStatus = 'blocked';
        stopReason = `${label}: ${detail} (${evidence})`;
        break;
      }

      if (snapshot.hasPaymentForm) {
        const shot = await getOrCaptureScreenshot(page, displayUrl, snapshot.scrollY);
        pushAction({
          actionNumber: step,
          actionType: 'stop',
          targetElement: 'Payment Form',
          reasoningSummary: 'Detected credit card/payment form. Stopping safely — real payments are never submitted.',
          observation: 'Payment input detected on current page.',
          status: 'blocked',
          timestamp: new Date().toISOString(),
          pageUrl: displayUrl,
          pageTitle: snapshot.title,
          screenshotRef: shot,
          errorDetails: 'Stopped safely before payment entry.',
          durationMs: Date.now() - stepStart,
        });
        finalStatus = 'blocked';
        stopReason = 'Target workflow reached a payment form. Stopped safely.';
        break;
      }

      if (snapshot.hasLoginWall && /login|account|sign in/i.test(snapshot.bodyExcerpt) && !input.isDemoTarget) {
        const shot = await getOrCaptureScreenshot(page, displayUrl, snapshot.scrollY);
        pushAction({
          actionNumber: step,
          actionType: 'stop',
          targetElement: 'Authentication Wall',
          reasoningSummary: 'Detected authentication/password gate. Stopping safely — credentials are never bypassed.',
          observation: 'Password sign-in form encountered.',
          status: 'blocked',
          timestamp: new Date().toISOString(),
          pageUrl: displayUrl,
          pageTitle: snapshot.title,
          screenshotRef: shot,
          errorDetails: 'Authentication required to proceed.',
          durationMs: Date.now() - stepStart,
        });
        finalStatus = 'blocked';
        stopReason = 'Website requires login/authentication to proceed. Stopped safely.';
        break;
      }

      if (snapshot.productListings && snapshot.productListings.length > 0 && (lastHttpStatus == null || lastHttpStatus < 400)) {
        lastHealthyListings = snapshot.productListings.slice(0, 12);
        lastHealthyListingsUrl = displayUrl;
      }

      if (snapshot.productDetail) {
        recordObservedProductDetail(snapshot.productDetail, displayUrl);
      }

      if (taskIntent.kind === 'information_retrieval') {
        recordCollectedInfoEntry(collectedInfoEntries, { ...snapshot, url: displayUrl }, input.taskDescription);
      }

      // Universal progress & loop check before spending another Gemini call or step
      const progressAnalysis = analyzeActionProgress({
        taskDescription: input.taskDescription,
        snapshot,
        history: recordedActions,
        taskIntent,
      });
      if (progressAnalysis.shouldHalt) {
        if (taskIntent.kind === 'information_retrieval' && !executionTrace.infoExtraction) {
          const haltInfoCheck = verifyInfoRetrievalEvidence({
            taskDescription: input.taskDescription,
            snapshot,
            collectedInfo: collectedInfoEntries,
            isFallback: geminiCircuitOpen || geminiRateLimited,
          });
          executionTrace.infoExtraction = haltInfoCheck.record;
        }
        const shot = await getOrCaptureScreenshot(page, displayUrl, snapshot.scrollY);
        const haltMsg =
          progressAnalysis.haltReason ||
          'Loop detection halted repeated non-progressing actions to avoid exhausting the step budget.';
        pushAction({
          actionNumber: step,
          actionType: 'stop',
          targetElement: snapshot.activeSection?.heading || 'Non-progressing loop',
          reasoningSummary: haltMsg,
          observation: `consecutiveScrolls=${progressAnalysis.consecutiveScrolls}, sameAnchorRepeats=${progressAnalysis.consecutiveSameAnchorClicks}, unchangedSearches=${progressAnalysis.repeatedUnchangedSearches}, unchangedClicks=${progressAnalysis.repeatedUnchangedClicks}, activeSection="${snapshot.activeSection?.heading || 'none'}" (${snapshot.activeSection?.text?.length || 0} chars).`,
          status: 'skipped',
          decisionSource: 'browser_layer',
          timestamp: new Date().toISOString(),
          pageUrl: displayUrl,
          pageTitle: snapshot.title,
          screenshotRef: shot,
          errorDetails: 'Stopped safely after non-progressing repeated actions.',
          durationMs: Date.now() - stepStart,
        });
        finalStatus = 'incomplete';
        stopReason = executionTrace.infoExtraction?.verificationNote
          ? `${haltMsg} ${executionTrace.infoExtraction.verificationNote}`
          : haltMsg;
        break;
      }

      const geminiStart = Date.now();
      const usingFallbackNow = geminiCircuitOpen || geminiRateLimited;
      syncLiveProgress({
        currentStep: step,
        currentPhase: 'awaiting_gemini',
        currentAction: usingFallbackNow
          ? `Planning fallback action (Step ${step})`
          : `Requesting Gemini AI decision (Step ${step})`,
        lastPhaseMessage: usingFallbackNow
          ? `Gemini unavailable — selecting deterministic fallback action for Step ${step}.`
          : `Sending page observation${input.condition !== 'E1' ? ` + ${input.persona.code} persona instructions` : ''} to Gemini (${executionTrace.geminiModel})...`,
      });

      const decision = await decideNextAgentAction({
        taskDescription: input.taskDescription,
        condition: input.condition,
        persona: input.persona,
        snapshot,
        history: recordedActions,
        stepNumber: step - 1,
        maxSteps: input.maxSteps,
        forceFallback: usingFallbackNow,
        observedProducts,
        taskIntent,
        progressWarning: progressAnalysis.shouldWarn ? progressAnalysis.warningMessage : null,
        collectedInfo: collectedInfoEntries,
        deadlineAtMs: sessionDeadlineAtMs,
        signal,
      });

      const geminiDurationMs = Date.now() - geminiStart;
      const meta = decision.apiMeta;
      const promptPrepMs = meta?.promptPrepMs ?? 0;
      const networkMs = meta?.attempted ? (meta.networkLatencyMs ?? meta.latencyMs ?? geminiDurationMs) : 0;
      const parseMs = meta?.parseMs ?? 0;
      const retryDelayMs = meta?.retryDelayMs ?? 0;
      const validationMs = meta?.validationMs ?? 0;
      const stepGeminiTotalMs = meta?.attempted ? (meta.latencyMs ?? geminiDurationMs) : 0;
      syncLiveProgress(
        {
          geminiDurationMs: stepGeminiTotalMs,
          cumulativeGeminiMs: liveProgress.cumulativeGeminiMs + stepGeminiTotalMs,
          geminiPromptPrepDurationMs: promptPrepMs,
          cumulativeGeminiPromptPrepMs: (liveProgress.cumulativeGeminiPromptPrepMs ?? 0) + promptPrepMs,
          geminiNetworkDurationMs: networkMs,
          cumulativeGeminiNetworkMs: (liveProgress.cumulativeGeminiNetworkMs ?? 0) + networkMs,
          geminiParseDurationMs: parseMs,
          cumulativeGeminiParseMs: (liveProgress.cumulativeGeminiParseMs ?? 0) + parseMs,
          cumulativeGeminiRetryDelayMs: (liveProgress.cumulativeGeminiRetryDelayMs ?? 0) + retryDelayMs,
          actionValidationDurationMs: validationMs,
          cumulativeActionValidationMs: (liveProgress.cumulativeActionValidationMs ?? 0) + validationMs,
          ...(meta?.promptChars ? { promptCharsLast: meta.promptChars } : {}),
        },
        { persist: false, emit: false },
      );

      if (signal.aborted) {
        finalStatus = 'stopped';
        stopReason = 'Experiment stopped manually by user while awaiting Gemini decision.';
        break;
      }

      if (decision.apiMeta?.attempted) {
        executionTrace.geminiCallsAttempted += 1;
        executionTrace.lastApiStatus = decision.apiMeta.status;
        executionTrace.lastApiError = decision.apiMeta.error;
        if (decision.apiMeta.attempts?.length) {
          executionTrace.apiAttempts = [
            ...(executionTrace.apiAttempts ?? []),
            ...decision.apiMeta.attempts,
          ].slice(-30);
        }
        if (decision.apiMeta.modelSwitched) {
          executionTrace.modelSwitched = true;
          executionTrace.modelSwitchReason = decision.apiMeta.modelSwitchReason ?? null;
          if (decision.apiMeta.model) {
            executionTrace.geminiModel = decision.apiMeta.model;
          }
        }
        if (decision.apiMeta.retryWindow) {
          executionTrace.retryWindow = decision.apiMeta.retryWindow;
        }
        if (decision.apiMeta.status === 'rate_limited') {
          geminiRateLimited = true;
          geminiCircuitOpen = true;
        } else if (decision.apiMeta.status === 'auth_error') {
          geminiCircuitOpen = true;
        }
        if (decision.apiMeta.succeeded) {
          executionTrace.geminiCallsSucceeded += 1;
          consecutiveGeminiFailures = 0;
          if (decision.apiMeta.latencyMs != null) geminiLatencies.push(decision.apiMeta.latencyMs);
        } else {
          consecutiveGeminiFailures += 1;
          if (consecutiveGeminiFailures >= MAX_CONSECUTIVE_GEMINI_FAILURES) {
            geminiCircuitOpen = true;
          }
        }
      }
      if (decision.validationRejected) {
        executionTrace.validationRejections += 1;
      }

      if (decision.executionMode === 'gemini') {
        geminiActionCount += 1;
        executionTrace.geminiActionDecisions += 1;
        if (decision.systemPromptDigest && !executionTrace.systemPromptDigest) {
          executionTrace.systemPromptDigest = decision.systemPromptDigest;
        }
        if (input.condition === 'E2' || input.condition === 'E3') {
          if (decision.personaInjected) {
            personaInstructionsSentCount += 1;
            executionTrace.personaInjectedToGemini = true;
            executionTrace.personaInstructionsSent = true;
          }
          if (input.condition === 'E3' && decision.e3ConstraintsApplied) {
            e3ConstraintsSentCount += 1;
            executionTrace.e3ConstraintsSent = true;
          }
          // Strictly validate grounded persona/E3 evidence from Gemini's explicit fields — never generic filler
          if (isGroundedPersonaNote(decision.personaBehaviorNote, input.persona)) {
            personaBehaviorSignalsCount += 1;
            if (decision.actionType !== 'stop') {
              personaActionsObservedCount += 1;
            }
            const snippet = decision.personaBehaviorNote!.trim().slice(0, 180);
            if (snippet && personaBehaviorNotes.length < 5) personaBehaviorNotes.push(snippet);
          }
          if (input.condition === 'E3' && isGroundedE3Note(decision.e3ConstraintNote)) {
            e3BehaviorSignalsCount += 1;
            const snippet = decision.e3ConstraintNote!.trim().slice(0, 180);
            if (snippet && e3ConstraintNotes.length < 5) e3ConstraintNotes.push(snippet);
          }
        }
      } else {
        executionTrace.fallbackActionDecisions += 1;
        const fbReason =
          decision.fallbackReason ||
          'Gemini became unavailable; switched to clearly labelled deterministic fallback.';
        if (!fallbackReasonFirst) fallbackReasonFirst = fbReason;
        const nextMode: ExecutionMode = geminiActionCount > 0 ? 'hybrid' : 'fallback';
        if (executionMode !== nextMode) {
          executionMode = nextMode;
          executionModeReason = fbReason;
          emitEvent(experimentId, 'status', {
            status: 'running',
            executionMode: nextMode,
            message: executionModeReason,
          });
        }
      }

      if (decision.actionType === 'stop') {
        const evidenceVerifyStart = Date.now();
        let verified = Boolean(decision.taskAppearsComplete && decision.completionEvidence);
        let milestoneNote: string | null = null;

        // Enforce strict milestone verification for registration tasks (never accept a mere button click)
        if (verified && isRegistrationTaskDescription(input.taskDescription)) {
          const check = verifyRegistrationMilestones({
            taskDescription: input.taskDescription,
            history: recordedActions,
            snapshot,
            completionEvidence: decision.completionEvidence,
          });
          if (!check.verified) {
            verified = false;
            milestoneNote = check.summary;
          }
        }

        // Enforce strict verification for comparison tasks for BOTH Gemini and fallback:
        // never claim completed without >= minProductsToInspect real distinct detail pages visited
        const detailPagesVerified = observedProducts.filter((p) => p.source === 'detail_page').length;
        let comparisonIncomplete = false;
        if (verified && productDetailRateLimited) {
          verified = false;
          milestoneNote = `Product detail pages were blocked by external HTTP 429 rate limiting (${detailPagesVerified} detail page(s) verified).`;
        } else if (
          verified &&
          taskIntent.wantsComparison &&
          detailPagesVerified < taskIntent.minProductsToInspect
        ) {
          verified = false;
          comparisonIncomplete = true;
          milestoneNote = `Comparison incomplete: only ${detailPagesVerified}/${taskIntent.minProductsToInspect} distinct product detail page(s) were actually opened and verified.`;
        }

        // Enforce strict evidence-based verification for product discovery tasks (names, prices, budget cap)
        let discoveryIncomplete = false;
        let verifiedDiscoverySummary: string | null = null;
        if (verified && taskIntent.kind === 'product_discovery' && !taskIntent.wantsComparison) {
          const listingsForCheck =
            snapshot.productListings && snapshot.productListings.length > 0
              ? snapshot.productListings
              : lastHealthyListings;
          const discoveryCheck = verifyProductDiscoveryEvidence({
            taskDescription: input.taskDescription,
            listings: listingsForCheck,
            pageContextText: `${snapshot.title} ${snapshot.headings.join(' ')}`,
          });
          if (!discoveryCheck.verified) {
            verified = false;
            discoveryIncomplete = true;
            milestoneNote = discoveryCheck.summary;
          } else {
            verifiedDiscoverySummary = discoveryCheck.summary;
          }
        }

        // Enforce strict verification for information retrieval tasks for BOTH Gemini and fallback:
        // never mark completed on keywords, headings, page load, scrolling, or partial excerpts alone.
        let infoIncomplete = false;
        let enrichedInfoEvidence: string | null = null;
        if (taskIntent.kind === 'information_retrieval') {
          const infoCheck = verifyInfoRetrievalEvidence({
            taskDescription: input.taskDescription,
            snapshot,
            completionEvidence: decision.completionEvidence,
            extractedDefinition: decision.extractedDefinition,
            identifiedKeyComponents: decision.identifiedKeyComponents,
            extractedSummary: decision.extractedSummary,
            supportingText: decision.supportingText,
            reasoningSummary: decision.reasoningSummary,
            collectedInfo: collectedInfoEntries,
            isFallback: decision.executionMode !== 'gemini',
          });
          executionTrace.infoExtraction = infoCheck.record;
          if (!infoCheck.verified) {
            verified = false;
            infoIncomplete = true;
            milestoneNote = infoCheck.verificationNote;
          } else if (
            infoCheck.record.extractedDefinition ||
            infoCheck.record.identifiedKeyComponents.length > 0 ||
            infoCheck.record.summary
          ) {
            const parts: string[] = [];
            if (infoCheck.record.extractedDefinition) {
              parts.push(`Definition: ${infoCheck.record.extractedDefinition}`);
            }
            if (infoCheck.record.identifiedKeyComponents.length > 0) {
              parts.push(`Key Components: ${infoCheck.record.identifiedKeyComponents.join(', ')}`);
            }
            if (infoCheck.record.summary) {
              parts.push(`Summary: ${infoCheck.record.summary}`);
            }
            if (infoCheck.record.sourceUrl) {
              parts.push(`Source: ${infoCheck.record.sourceUrl}`);
            }
            enrichedInfoEvidence = parts.join(' | ').slice(0, 900);
          }
        }

        const evidenceVerifyMs = Date.now() - evidenceVerifyStart;
        syncLiveProgress(
          {
            evidenceVerificationDurationMs: evidenceVerifyMs,
            cumulativeEvidenceVerificationMs: (liveProgress.cumulativeEvidenceVerificationMs ?? 0) + evidenceVerifyMs,
            verificationDurationMs: (liveProgress.cumulativeEvidenceVerificationMs ?? 0) + evidenceVerifyMs,
            cumulativeVerificationMs: (liveProgress.cumulativeEvidenceVerificationMs ?? 0) + evidenceVerifyMs,
          },
          { persist: false, emit: false },
        );

        // Reuse the fresh screenshot already captured for this exact URL & scroll position (eliminates duplicate 1-4s capture)
        const shot = await getOrCaptureScreenshot(page, displayUrl, snapshot.scrollY);
        const enrichedDiscoveryEvidence =
          verifiedDiscoverySummary && decision.completionEvidence
            ? `${decision.completionEvidence} | DOM check: ${verifiedDiscoverySummary}`.slice(0, 900)
            : verifiedDiscoverySummary;
        let finalCompletionEvidence = enrichedInfoEvidence || enrichedDiscoveryEvidence || decision.completionEvidence;
        let finalStopReasoning = milestoneNote
          ? `${decision.reasoningSummary} Verification gate: ${milestoneNote}`
          : decision.reasoningSummary;
        if (
          verified &&
          taskIntent.wantsComparison &&
          observedProducts.length >= taskIntent.minProductsToInspect
        ) {
          const domSpecsSummary = observedProducts
            .slice(0, 4)
            .map((p, i) => {
              const parts = [p.title];
              if (p.price) parts.push(p.price);
              if (p.rating) parts.push(p.rating);
              if (p.reviews) parts.push(p.reviews);
              if (p.specs?.length) parts.push(`specs: ${p.specs.slice(0, 3).join(', ')}`);
              if (p.description) parts.push(`details: ${p.description.slice(0, 120)}`);
              return `(${i + 1}) ${parts.join(' | ')}`;
            })
            .join('; ');
          const evidenceLower = (finalCompletionEvidence || '').toLowerCase();
          const missingSpecs = observedProducts.some((p) => {
            const snippet = (p.description || p.specs?.[0] || '').slice(0, 18).toLowerCase();
            return snippet.length >= 6 && !evidenceLower.includes(snippet);
          });
          if (missingSpecs) {
            finalCompletionEvidence = `${finalCompletionEvidence || ''} Verified DOM specs: ${domSpecsSummary}`.trim().slice(0, 900);
          }
          if (missingSpecs && !/\bspecs?:|\bdetails:|ssd|ram|gb|intel|celeron|ryzen|core\s*i\d/i.test(finalStopReasoning)) {
            finalStopReasoning = `${finalStopReasoning} Compared DOM records: ${domSpecsSummary}`.slice(0, 900);
          }
        }

        pushAction({
          actionNumber: step,
          actionType: 'stop',
          targetElement: decision.targetDescription,
          reasoningSummary: finalStopReasoning,
          observation: decision.observation,
          status: verified ? 'success' : 'skipped',
          decisionSource: decision.executionMode === 'gemini' ? 'gemini' : 'fallback',
          timestamp: new Date().toISOString(),
          pageUrl: displayUrl,
          pageTitle: snapshot.title,
          screenshotRef: shot,
          durationMs: Date.now() - stepStart,
          model: decision.apiMeta?.model ?? executionTrace.geminiModel,
          apiStatus: decision.apiMeta?.status ?? 'not_called',
          apiLatencyMs: decision.apiMeta?.latencyMs ?? null,
          retryCount: decision.apiMeta?.retryCount ?? 0,
          personaInstructionsSent:
            decision.executionMode === 'gemini' ? Boolean(decision.personaInjected) : false,
          personaBehaviorNote:
            decision.executionMode === 'gemini' && isGroundedPersonaNote(decision.personaBehaviorNote, input.persona)
              ? decision.personaBehaviorNote!.trim().slice(0, 220)
              : null,
          e3ConstraintNote:
            decision.executionMode === 'gemini' && input.condition === 'E3' && isGroundedE3Note(decision.e3ConstraintNote)
              ? decision.e3ConstraintNote!.trim().slice(0, 220)
              : null,
        });
        if (verified) {
          finalStatus = 'completed';
          completionEvidence = finalCompletionEvidence;
          stopReason = 'Task completed with verified browser evidence.';
        } else {
          // Classify as 'unverified' if real submission/search steps succeeded without verifiable confirmation text,
          // versus 'incomplete' when the workflow stopped early due to missing controls, mismatch, or errors.
          const attemptedTerminalStep = recordedActions.some(
            (a) =>
              a.status === 'success' &&
              ((a.actionType === 'click' && /\b(submit|confirm|register|send|search|go)\b/i.test(a.targetElement)) ||
                (a.actionType === 'press' && a.inputValue === 'Enter')),
          );
          const hasExplicitMismatchOrPatience = /mismatch|patience threshold|abandoned|no further|empty \/ inaccessible/i.test(
            `${decision.shouldStopReason || ''} ${decision.reasoningSummary || ''}`,
          );
          finalStatus = productDetailRateLimited
            ? 'blocked'
            : comparisonIncomplete || infoIncomplete || discoveryIncomplete
              ? 'incomplete'
              : milestoneNote || (attemptedTerminalStep && !hasExplicitMismatchOrPatience)
                ? 'unverified'
                : 'incomplete';
          stopReason = milestoneNote || decision.shouldStopReason || 'Agent stopped before confirming task completion.';
        }
        break;
      }

      // State-aware loop detection: combines action, target, input, URL, scroll offset, and DOM fingerprint
      // so repeated actions that produce real progress (e.g. scrolling further down) are allowed.
      const stateFingerprint = computeStateFingerprint(snapshot);
      const signature = `${decision.actionType}|${decision.targetDescription.toLowerCase()}|${decision.inputValue || ''}|${stateFingerprint}`;
      recentSignatures.push(signature);
      const exactRepeats = recentSignatures.slice(-6).filter((s) => s === signature).length;
      const lastNavUrls = recordedActions
        .filter((a) => a.actionType === 'click' && a.status === 'success' && a.pageUrl)
        .slice(-4)
        .map((a) => a.pageUrl as string);
      const isValidComparisonGoBack =
        taskIntent.wantsComparison &&
        (decision.actionType === 'go_back' || recordedActions.some((a) => a.actionType === 'go_back' && a.status === 'success'));
      const isPingPongCycle =
        !isValidComparisonGoBack &&
        lastNavUrls.length >= 4 &&
        lastNavUrls[0] === lastNavUrls[2] &&
        lastNavUrls[1] === lastNavUrls[3] &&
        lastNavUrls[0] !== lastNavUrls[1];

      if (exactRepeats >= 2 || isPingPongCycle) {
        const shot = await getOrCaptureScreenshot(page, displayUrl, snapshot.scrollY);
        const loopReason = isPingPongCycle
          ? `Loop detection halted repeated A→B navigation cycle (${lastNavUrls[0]} ⇄ ${lastNavUrls[1]}) without task progress.`
          : `Loop detection halted repeated "${decision.actionType}" on "${decision.targetDescription}" because the URL, scroll position, and DOM state did not change.`;
        pushAction({
          actionNumber: step,
          actionType: 'stop',
          targetElement: decision.targetDescription,
          reasoningSummary: loopReason,
          observation: `State fingerprint unchanged: ${stateFingerprint.slice(0, 140)}`,
          status: 'skipped',
          timestamp: new Date().toISOString(),
          pageUrl: displayUrl,
          pageTitle: snapshot.title,
          screenshotRef: shot,
          errorDetails: 'Stopped safely to prevent non-progressing browser loop.',
          durationMs: Date.now() - stepStart,
        });
        finalStatus = 'incomplete';
        stopReason = loopReason;
        break;
      }

      // Execute validated Playwright action
      let actionStatus: ExperimentAction['status'] = 'success';
      let errorDetails: string | null = null;
      let actionObservation = decision.observation;
      let execType: ActionType = decision.actionType;
      let execTargetDesc = decision.targetDescription;

      // During multi-product comparison tasks, if the agent clicks Home/brand-logo on a product detail page
      // intending to return to the listings page, use browser history go_back so it stays in the category.
      if (
        execType === 'click' &&
        taskIntent.wantsComparison &&
        observedProducts.length < taskIntent.minProductsToInspect &&
        snapshot.productDetail &&
        decision.targetRefId
      ) {
        const clickedEl = snapshot.interactiveElements.find((e) => e.refId === decision.targetRefId);
        const hasPriorListingPage = recordedActions.some(
          (a) => (a.actionType === 'navigate' || a.actionType === 'click') && a.status === 'success' && a.pageUrl && a.pageUrl !== displayUrl,
        );
        if (clickedEl && hasPriorListingPage && (isBackwardOrExitControl(clickedEl, snapshot.url) || /^home$/i.test(clickedEl.text.trim()))) {
          execType = 'go_back';
          execTargetDesc = 'Back to product listings (avoided Home detour)';
          actionObservation = `Used browser history go_back instead of "${clickedEl.text.trim() || 'Home'}" to return directly to the category listings page.`;
        }
      }
      const beforeScrollY = snapshot.scrollY;
      const beforeHeight = snapshot.scrollHeight;
      const beforeBodyLen = snapshot.bodyExcerpt.length;
      const beforeElementCount = snapshot.interactiveElements.length;

      // Defense-in-depth: never click additional product links on a host already confirmed HTTP 429 rate-limited
      if (execType === 'click' && decision.targetRefId && confirmedRateLimitedHosts.size > 0) {
        const clickedEl = snapshot.interactiveElements.find((e) => e.refId === decision.targetRefId);
        const candidateUrl = clickedEl?.href
          ? (() => {
              try {
                return new URL(clickedEl.href, page.url()).href;
              } catch {
                return clickedEl.href;
              }
            })()
          : '';
        if (candidateUrl && confirmedRateLimitedHosts.has(extractRateLimitOriginKey(candidateUrl))) {
          const listingInfo = formatListingLevelEvidence(lastHealthyListings, 5);
          const reasonText =
            `Halted click on "${execTargetDesc}" because ${extractRateLimitOriginKey(candidateUrl)} is already confirmed rate-limited (HTTP 429).` +
            (listingInfo.count > 0
              ? ` Preserved ${listingInfo.count} listing-level search card(s) without claiming detail-page inspection.`
              : '');
          const shot = await getOrCaptureScreenshot(page, displayUrl, snapshot.scrollY);
          accessRestriction = {
            kind: 'external_rate_limit',
            label: 'External Website Rate Limit (HTTP 429)',
            reason: reasonText,
            evidence: listingInfo.summary
              ? `Confirmed HTTP 429 host. Verified detail pages: ${observedProducts.filter((p) => p.source === 'detail_page').length}. Listing-level evidence: ${listingInfo.summary}`
              : `Confirmed HTTP 429 host. Verified detail pages: ${observedProducts.filter((p) => p.source === 'detail_page').length}.`,
            httpStatus: 429,
          };
          executionTrace.browserLayerStops += 1;
          executionTrace.accessRestrictionKind = 'external_rate_limit';
          executionTrace.productDetailRateLimited = true;
          executionTrace.listingLevelProductsCount = listingInfo.count;
          executionTrace.listingLevelEvidence = listingInfo.summary || null;
          pushAction({
            actionNumber: step,
            actionType: 'stop',
            targetElement: execTargetDesc,
            reasoningSummary: reasonText,
            observation: accessRestriction.evidence,
            status: 'blocked',
            decisionSource: 'browser_layer',
            timestamp: new Date().toISOString(),
            pageUrl: displayUrl,
            pageTitle: snapshot.title,
            screenshotRef: shot,
            errorDetails: reasonText,
            durationMs: Date.now() - stepStart,
          });
          finalStatus = 'blocked';
          completionEvidence = null;
          stopReason = reasonText;
          break;
        }
      }

      const actionExecStart = Date.now();
      syncLiveProgress({
        currentStep: step,
        currentPhase: 'executing_action',
        currentAction: `${execType}: ${execTargetDesc}`.slice(0, 120),
        lastPhaseMessage: `Executing browser action "${execType}" on "${execTargetDesc.slice(0, 60)}"...`,
      });

      const runWithStaleRetry = async <T>(fn: () => Promise<T>): Promise<T> => {
        try {
          return await fn();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!/detached|not attached|stale|intercepts pointer|target closed/i.test(msg)) {
            throw err;
          }
          staleElementRetries += 1;
          await page.waitForTimeout(100);
          return await fn();
        }
      };

      const jsErrorsBeforeAction = jsErrorsCount;
      let locatorDetectionMs = 0;
      let browserInteractionMs = 0;
      let postActionReadinessMs = 0;

      try {
        if (execType === 'click' && decision.targetRefId) {
          const urlBeforeClick = page.url();
          const clickedMeta = snapshot.interactiveElements.find((e) => e.refId === decision.targetRefId);
          const rawClickHref = (clickedMeta?.href || '').trim();
          let isSameDocAnchorClick = false;
          let targetAnchorHash = '';
          if (rawClickHref.startsWith('#') && rawClickHref.length > 1) {
            isSameDocAnchorClick = true;
            targetAnchorHash = rawClickHref.slice(1);
          } else if (rawClickHref && rawClickHref.includes('#')) {
            try {
              const curU = new URL(urlBeforeClick);
              const nextU = new URL(rawClickHref, urlBeforeClick);
              if (
                nextU.origin === curU.origin &&
                nextU.pathname === curU.pathname &&
                nextU.search === curU.search &&
                nextU.hash.length > 1
              ) {
                isSameDocAnchorClick = true;
                targetAnchorHash = nextU.hash.slice(1);
              }
            } catch {
              // ignore malformed href
            }
          }
          const mayOpenPopup =
            !isSameDocAnchorClick &&
            (clickedMeta?.tag === 'a' ||
              clickedMeta?.role === 'link' ||
              !clickedMeta);
          const isToggleControl =
            clickedMeta?.type === 'checkbox' || clickedMeta?.type === 'radio';

          const locStart = Date.now();
          const resolvedClick = await resolveActionLocator(page, decision.targetRefId, clickedMeta);
          if (!resolvedClick.state.attached || !resolvedClick.state.visible || !resolvedClick.state.enabled) {
            throw new Error(
              resolvedClick.state.reason ||
                `Target control "${execTargetDesc.slice(0, 60)}" is not clickable.`,
            );
          }
          const locator = resolvedClick.locator;
          await locator.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
          locatorDetectionMs += Date.now() - locStart;

          const interactStart = Date.now();
          const popupPromise = mayOpenPopup
            ? context.waitForEvent('page', { timeout: 1200 }).catch(() => null)
            : Promise.resolve(null);
          const pagesBefore = new Set(context.pages());
          let popupPage: Page | null = null;
          let detectedModalOrAlert = false;
          const sameTabTimeoutMs = isSameDocAnchorClick ? 450 : isToggleControl ? 350 : mayOpenPopup ? 1300 : 650;
          const sameTabChangePromise = page
            .waitForFunction(
              (prevUrl: string) =>
                window.location.href !== prevUrl ||
                Boolean(document.querySelector('[role="dialog"], dialog[open], [aria-modal="true"], .modal.show, .modal.open')) ||
                Array.from(document.querySelectorAll('.form-error-feedback, [role="alert"], .invalid-feedback')).some((el) => {
                  const s = window.getComputedStyle(el);
                  return s.display !== 'none' && s.visibility !== 'hidden' && (el.textContent || '').trim().length > 0;
                }),
              urlBeforeClick,
              { timeout: sameTabTimeoutMs },
            )
            .then(() => 'same_tab' as const)
            .catch(() => 'timeout' as const);

          await runWithStaleRetry(() => locator.click({ timeout: 3500 }));
          browserInteractionMs += Date.now() - interactStart;

          const postStart = Date.now();
          // Race new-tab (target="_blank" / window.open) against same-tab navigation/modal without stalling on in-page controls
          let sameTabOutcome: 'same_tab' | 'timeout' = 'timeout';
          if (mayOpenPopup) {
            const winner = await Promise.race([
              popupPromise.then((p) => (p ? { kind: 'popup' as const, page: p } : new Promise<never>(() => {}))),
              sameTabChangePromise.then((kind) => ({ kind })),
            ]);
            if (winner.kind === 'popup') {
              popupPage = winner.page;
            } else {
              sameTabOutcome = winner.kind;
              popupPage = context.pages().find((p) => !pagesBefore.has(p) && !p.isClosed()) || null;
            }
          } else {
            sameTabOutcome = await sameTabChangePromise;
            popupPage = context.pages().find((p) => !pagesBefore.has(p) && !p.isClosed()) || null;
          }

          if (popupPage) {
            let popupStatus: number | null = null;
            let popupRetryAfter: number | null = null;
            const onPopupResp = (resp: import('playwright-core').Response) => {
              try {
                if (resp.request().isNavigationRequest() && resp.frame() === popupPage!.mainFrame()) {
                  popupStatus = resp.status();
                  const ra = resp.headers()['retry-after'];
                  if (ra && /^\d+$/.test(ra.trim())) popupRetryAfter = Number(ra.trim());
                }
              } catch {
                // ignore detached frame events
              }
            };
            popupPage.on('response', onPopupResp);
            await popupPage.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
            await waitForPageReady(popupPage, { maxWaitMs: input.isDemoTarget ? 300 : 900, pollIntervalMs: 100 });
            popupPage.off('response', onPopupResp);
            const popupRawUrl = popupPage.url();
            // Close any additional stray popup tabs opened by the same click
            for (const extra of context.pages()) {
              if (!pagesBefore.has(extra) && extra !== popupPage && !extra.isClosed()) {
                await extra.close().catch(() => {});
              }
            }
            if (popupRawUrl && popupRawUrl !== 'about:blank') {
              const targetCheck = input.isDemoTarget
                ? { valid: true, normalizedUrl: popupRawUrl, error: undefined }
                : await validatePublicUrl(popupRawUrl, { skipDns: false });
              if (!targetCheck.valid || !targetCheck.normalizedUrl) {
                await popupPage.close().catch(() => {});
                actionStatus = 'blocked';
                errorDetails = targetCheck.error || 'New-tab destination blocked by SSRF policy.';
                actionObservation = `New tab blocked (${popupRawUrl.slice(0, 80)}). ${actionObservation}`.trim();
              } else {
                // Promote the already-loaded popup tab instead of closing & re-fetching the same URL twice
                tabStack.push(page);
                page = popupPage;
                attachActivePageListeners(page);
                lastHttpStatus = popupStatus;
                lastRetryAfterSec = popupRetryAfter;
                const displayPopupUrl = input.isDemoTarget
                  ? page.url().replace(demoOrigin, demoDisplayOrigin)
                  : page.url();
                actionObservation = `Switched to new-tab product page at ${displayPopupUrl}. ${actionObservation}`.trim();
              }
            } else {
              await popupPage.close().catch(() => {});
            }
          } else {
            const urlChangedNow = page.url() !== urlBeforeClick;
            if (isSameDocAnchorClick) {
              // Allow smooth/in-page anchor scroll to settle, then immediately capture destination section snapshot
              await page.waitForTimeout(180);
              const afterAnchorSnap = await capturePageSnapshot(page, { httpStatus: lastHttpStatus }).catch(() => null);
              if (afterAnchorSnap) {
                cachedNextSnapshot = afterAnchorSnap;
                const activeLabel = afterAnchorSnap.activeSection
                  ? ` Active section in view: "${afterAnchorSnap.activeSection.heading}" (${afterAnchorSnap.activeSection.text.length} chars, ${afterAnchorSnap.activeSection.listItems.length} list items).`
                  : '';
                actionObservation = `Jumped to in-page section #${targetAnchorHash || afterAnchorSnap.urlHash || 'section'} (scroll ${beforeScrollY}→${afterAnchorSnap.scrollY}px).${activeLabel} Read ACTIVE SECTION / VIEWPORT TEXT before scrolling.`.trim();
              } else {
                actionObservation = `Jumped to in-page section #${targetAnchorHash || 'section'}. ${actionObservation}`.trim();
              }
            } else if (urlChangedNow) {
              await page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {});
              await waitForPageReady(page, { maxWaitMs: input.isDemoTarget ? 250 : 750, pollIntervalMs: 100 });
            } else if (sameTabOutcome === 'same_tab') {
              // Modal or validation alert appeared on the same page — no redundant navigation wait needed
              detectedModalOrAlert = true;
            } else if (!isToggleControl && mayOpenPopup) {
              await waitForPageReady(page, { maxWaitMs: input.isDemoTarget ? 200 : 500, pollIntervalMs: 100 });
            }
          }
          postActionReadinessMs += Date.now() - postStart;

          if (recentDialogs.length > 0) {
            actionObservation = `${recentDialogs.splice(0).join(' | ')} ${actionObservation}`.trim();
          }
          const clickedElMeta = snapshot.interactiveElements.find((e) => e.refId === decision.targetRefId);
          if (clickedElMeta && (clickedElMeta.type === 'checkbox' || clickedElMeta.type === 'radio')) {
            const isNowChecked = await locator.isChecked({ timeout: 2500 }).catch(() => null);
            if (isNowChecked !== null) {
              actionObservation = `Verified checked=${isNowChecked}. ${actionObservation}`.trim();
            }
          } else if (!popupPage && !isSameDocAnchorClick && actionStatus === 'success') {
            const urlAfterClick = page.url();
            const displayAfterClick = input.isDemoTarget
              ? urlAfterClick.replace(demoOrigin, demoDisplayOrigin)
              : urlAfterClick;
            if (urlAfterClick !== urlBeforeClick) {
              actionObservation = `Navigated to ${displayAfterClick}. ${actionObservation}`.trim();
            } else if (!detectedModalOrAlert) {
              actionObservation = `URL unchanged after click (${displayAfterClick}) — do not repeat this click. ${actionObservation}`.trim();
            }
          }
        } else if (execType === 'search' && decision.targetRefId) {
          executionTrace.searchExecutions += 1;
          const query = String(decision.inputValue ?? '').trim();
          const urlBefore = page.url();
          const beforeTextLen = snapshot.bodyExcerpt.length;
          const searchMeta = snapshot.interactiveElements.find((e) => e.refId === decision.targetRefId);

          const locStart = Date.now();
          const submitBtn = snapshot.interactiveElements.find(
            (e) =>
              e.isSearchControl &&
              e.refId !== decision.targetRefId &&
              (e.tag === 'button' || e.type === 'submit' || e.type === 'image' || e.role === 'button'),
          );
          const submitLocator = submitBtn ? page.locator(`[data-sul-id="${submitBtn.refId}"]`).first() : null;
          const fillResult = await fillInputReliably({
            page,
            refId: decision.targetRefId,
            meta: searchMeta,
            value: query,
            timeoutMs: 2500,
            onStaleRetry: () => {
              staleElementRetries += 1;
            },
          });
          const locator = fillResult.usedLocator;
          locatorDetectionMs += Date.now() - locStart;

          const interactStart = Date.now();
          const submitTransitionPromise = page
            .waitForFunction(
              ({ prevUrl, prevLen }: { prevUrl: string; prevLen: number }) =>
                window.location.href !== prevUrl ||
                Math.abs(((document.body?.textContent || '').trim().length) - prevLen) > 250,
              { prevUrl: urlBefore, prevLen: beforeTextLen },
              { timeout: input.isDemoTarget ? 1000 : 2500 },
            )
            .catch(() => null);

          if (submitLocator) {
            await submitLocator.click({ timeout: 2000 }).catch(async () => {
              await runWithStaleRetry(() => locator.press('Enter', { timeout: 2500 }));
            });
          } else {
            await runWithStaleRetry(() => locator.press('Enter', { timeout: 2500 }));
          }
          browserInteractionMs += Date.now() - interactStart;

          const postStart = Date.now();
          await submitTransitionPromise;
          if (page.url() !== urlBefore) {
            await page.waitForLoadState('domcontentloaded', { timeout: 7000 }).catch(() => {});
          }
          await waitForPageReady(page, { maxWaitMs: input.isDemoTarget ? 300 : 1200, pollIntervalMs: 100 });
          postActionReadinessMs += Date.now() - postStart;

          const urlAfter = page.url();
          actionObservation = `${actionObservation} Searched "${query}" (${urlBefore !== urlAfter ? `navigated to ${urlAfter}` : 'submitted on current page'}).`.trim();
        } else if (execType === 'type' && decision.targetRefId) {
          const typeMeta = snapshot.interactiveElements.find((e) => e.refId === decision.targetRefId);
          const interactStart = Date.now();
          const fillResult = await fillInputReliably({
            page,
            refId: decision.targetRefId,
            meta: typeMeta,
            value: String(decision.inputValue ?? ''),
            timeoutMs: 2500,
            onStaleRetry: () => {
              staleElementRetries += 1;
            },
          });
          browserInteractionMs += Date.now() - interactStart;

          if (fillResult.verifiedValue !== null) {
            actionObservation = `${actionObservation} Verified field value="${fillResult.verifiedValue.slice(0, 60)}" (${fillResult.method}).`.trim();
          }
        } else if (execType === 'select' && decision.targetRefId) {
          const selectMeta = snapshot.interactiveElements.find((e) => e.refId === decision.targetRefId);
          const locStart = Date.now();
          const resolvedSelect = await resolveActionLocator(page, decision.targetRefId, selectMeta);
          if (!resolvedSelect.state.attached || !resolvedSelect.state.visible || !resolvedSelect.state.enabled) {
            throw new Error(resolvedSelect.state.reason || `Select element "${decision.targetRefId}" is not interactable.`);
          }
          const locator = resolvedSelect.locator;
          locatorDetectionMs += Date.now() - locStart;

          const interactStart = Date.now();
          const val = String(decision.inputValue ?? '');
          await runWithStaleRetry(async () => {
            try {
              await locator.selectOption({ label: val }, { timeout: 3000 });
            } catch {
              await locator.selectOption({ value: val }, { timeout: 3000 });
            }
          });
          browserInteractionMs += Date.now() - interactStart;
        } else if (execType === 'scroll') {
          const interactStart = Date.now();
          const delta = decision.inputValue === 'up' ? -600 : 650;
          await page.evaluate((y) => window.scrollBy(0, y), delta);
          browserInteractionMs += Date.now() - interactStart;

          const postStart = Date.now();
          await page.waitForTimeout(180);
          postActionReadinessMs += Date.now() - postStart;

          const afterScrollSnap = await capturePageSnapshot(page, { httpStatus: lastHttpStatus });
          cachedNextSnapshot = afterScrollSnap;
          const movedPx = afterScrollSnap.scrollY - beforeScrollY;
          const newHeight = afterScrollSnap.scrollHeight > beforeHeight;
          const newText = afterScrollSnap.bodyExcerpt.length > beforeBodyLen + 20;
          const newControls = afterScrollSnap.interactiveElements.length > beforeElementCount;
          const prevSecHeading = snapshot.activeSection?.heading || '';
          const nextSecHeading = afterScrollSnap.activeSection?.heading || '';
          const newSectionRevealed = Boolean(nextSecHeading && nextSecHeading !== prevSecHeading);
          const prevVpHead = (snapshot.viewportText || '').slice(0, 120);
          const nextVpHead = (afterScrollSnap.viewportText || '').slice(0, 120);
          const newViewportText = Boolean(nextVpHead && nextVpHead !== prevVpHead);
          const reachedBottom =
            afterScrollSnap.scrollHeight > 0 &&
            afterScrollSnap.scrollY + (afterScrollSnap.viewportHeight || 720) >= afterScrollSnap.scrollHeight - 40;
          if (movedPx === 0 && !newHeight && !newText && !newControls && !newViewportText) {
            actionObservation = `No new content revealed (scroll position unchanged at ${afterScrollSnap.scrollY}/${afterScrollSnap.scrollHeight}px${nextSecHeading ? `, still in "${nextSecHeading}"` : ''}).`;
          } else if (newSectionRevealed) {
            actionObservation = `Scrolled ${beforeScrollY}→${afterScrollSnap.scrollY}px (height ${afterScrollSnap.scrollHeight}px). New section in view: "${nextSecHeading}" (${afterScrollSnap.activeSection?.text?.length || 0} chars, ${afterScrollSnap.activeSection?.listItems?.length || 0} list items).${reachedBottom ? ' Reached bottom.' : ''}`;
          } else {
            actionObservation = `Scrolled ${beforeScrollY}→${afterScrollSnap.scrollY}px (height ${afterScrollSnap.scrollHeight}px, ${nextSecHeading ? `same section "${nextSecHeading}"` : 'no new heading'}${newViewportText ? ', viewport updated' : ', no new content'}${reachedBottom ? ', reached bottom' : ''}).`;
          }
        } else if (execType === 'press') {
          const allowedKeys = new Set(['Enter', 'Escape', 'Tab', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp']);
          const key = allowedKeys.has(decision.inputValue || '') ? (decision.inputValue as string) : 'Enter';
          const urlBeforePress = page.url();
          const interactStart = Date.now();
          if (decision.targetRefId) {
            const locator = page.locator(`[data-sul-id="${decision.targetRefId}"]`).first();
            await locator.press(key, { timeout: 3500 }).catch(async () => {
              await page.keyboard.press(key);
            });
          } else {
            await page.keyboard.press(key);
          }
          browserInteractionMs += Date.now() - interactStart;

          const postStart = Date.now();
          if (key === 'Enter') {
            await page
              .waitForFunction((prevUrl: string) => window.location.href !== prevUrl, urlBeforePress, {
                timeout: input.isDemoTarget ? 800 : 2000,
              })
              .catch(() => null);
            if (page.url() !== urlBeforePress) {
              await page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {});
            }
            await waitForPageReady(page, { maxWaitMs: input.isDemoTarget ? 300 : 1000, pollIntervalMs: 100 });
          } else {
            await page.waitForTimeout(100);
          }
          postActionReadinessMs += Date.now() - postStart;
        } else if (execType === 'go_back') {
          const interactStart = Date.now();
          if (tabStack.length > 0) {
            const closingTab = page;
            const prevTab = tabStack.pop()!;
            page = prevTab;
            lastHttpStatus = 200;
            closingTab.removeAllListeners();
            await closingTab.close().catch(() => {});
            await page.bringToFront().catch(() => {});
            browserInteractionMs += Date.now() - interactStart;
            const restoredUrl = input.isDemoTarget ? page.url().replace(demoOrigin, demoDisplayOrigin) : page.url();
            actionObservation = `Closed product tab and returned to previous listings tab (${restoredUrl}).`;
          } else {
            const beforeBackUrl = page.url();
            await page.goBack({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => null);
            browserInteractionMs += Date.now() - interactStart;
            const postStart = Date.now();
            await waitForPageReady(page, { maxWaitMs: input.isDemoTarget ? 250 : 800, pollIntervalMs: 100 });
            postActionReadinessMs += Date.now() - postStart;
            if (page.url() === beforeBackUrl) {
              actionObservation = `Browser history go_back kept URL unchanged at ${input.isDemoTarget ? beforeBackUrl.replace(demoOrigin, demoDisplayOrigin) : beforeBackUrl}.`;
            } else {
              actionObservation = `Navigated back to ${input.isDemoTarget ? page.url().replace(demoOrigin, demoDisplayOrigin) : page.url()}.`;
            }
          }
        } else if (execType === 'wait') {
          const postStart = Date.now();
          await page.waitForTimeout(750);
          postActionReadinessMs += Date.now() - postStart;
        } else if (execType === 'inspect') {
          await page.waitForTimeout(50);
        } else if (execType === 'navigate' && decision.inputValue) {
          const check = await validatePublicUrl(decision.inputValue, { skipDns: false });
          if (!check.valid || check.isDemoTarget) {
            actionStatus = 'blocked';
            errorDetails = check.error || 'Navigation target blocked by SSRF policy.';
          } else {
            const interactStart = Date.now();
            await page.goto(check.normalizedUrl!, { waitUntil: 'domcontentloaded', timeout: 16000 });
            browserInteractionMs += Date.now() - interactStart;
            const postStart = Date.now();
            await waitForPageReady(page, { maxWaitMs: 1200, pollIntervalMs: 100 });
            postActionReadinessMs += Date.now() - postStart;
          }
        } else {
          actionStatus = 'failed';
          errorDetails = `Missing valid target element reference for action "${execType}".`;
        }
      } catch (err) {
        retries += 1;
        actionStatus = 'failed';
        errorDetails = (err instanceof Error ? err.message : String(err)).slice(0, 260);
      }

      if (jsErrorsCount > jsErrorsBeforeAction && recentJsErrors.length > 0) {
        actionObservation = `${actionObservation} [JS runtime error observed: ${recentJsErrors[recentJsErrors.length - 1]}]`.trim();
      }

      const actionExecDurationMs = Date.now() - actionExecStart;
      let postShotMs = 0;
      let postObsMs = 0;

      // Capture DOM snapshot FIRST, then screenshot sequentially so renderer resources
      // never contend and timing telemetry stays strictly non-overlapping.
      const shouldPrecaptureNext = !cachedNextSnapshot && step < input.maxSteps + 1 && !signal.aborted;
      let precapturedSnap: PageSnapshot | null = null;
      if (shouldPrecaptureNext) {
        const obsStepStart = Date.now();
        precapturedSnap = await capturePageSnapshot(page, { httpStatus: lastHttpStatus }).catch(() => null);
        postObsMs = Date.now() - obsStepStart;
        if (precapturedSnap) {
          cachedNextSnapshot = precapturedSnap;
        }
      }

      const afterUrl = input.isDemoTarget
        ? page.url().replace(demoOrigin, demoDisplayOrigin)
        : page.url();
      const afterScrollY = precapturedSnap?.scrollY ?? cachedNextSnapshot?.scrollY ?? snapshot.scrollY;
      const afterVpHead = (precapturedSnap?.viewportText ?? cachedNextSnapshot?.viewportText ?? '').slice(0, 120);
      const beforeVpHead = (snapshot.viewportText ?? '').slice(0, 120);
      const domViewportUnchanged = afterVpHead === beforeVpHead && !precapturedSnap?.hasOpenModal && !cachedNextSnapshot?.hasOpenModal;
      const canReuseScreenshot =
        Boolean(lastFreshScreenshot?.dataUrl) &&
        lastFreshScreenshot?.url === afterUrl &&
        lastFreshScreenshot?.scrollY === afterScrollY &&
        (execType === 'inspect' ||
          execType === 'wait' ||
          (execType === 'scroll' && domViewportUnchanged) ||
          (actionStatus === 'failed' && !precapturedSnap?.hasOpenModal));

      let afterShot: string | null = null;
      if (canReuseScreenshot) {
        afterShot = lastFreshScreenshot!.dataUrl;
      } else {
        const shotStepStart = Date.now();
        const shotRes = await captureScreenshotDataUrl(page, {
          timeoutMs: consecutiveScreenshotTimeouts >= 2 ? 1500 : 2500,
        });
        postShotMs = Date.now() - shotStepStart;
        if (shotRes.timedOut) consecutiveScreenshotTimeouts += 1;
        else if (shotRes.dataUrl) consecutiveScreenshotTimeouts = 0;
        afterShot = shotRes.dataUrl ?? lastFreshScreenshot?.dataUrl ?? null;
      }

      lastFreshScreenshot = {
        url: afterUrl,
        scrollY: afterScrollY,
        dataUrl: afterShot,
      };

      syncLiveProgress(
        {
          actionExecutionDurationMs: actionExecDurationMs,
          cumulativeActionExecutionMs: liveProgress.cumulativeActionExecutionMs + actionExecDurationMs,
          locatorDetectionDurationMs: locatorDetectionMs,
          cumulativeLocatorDetectionMs: (liveProgress.cumulativeLocatorDetectionMs ?? 0) + locatorDetectionMs,
          browserInteractionDurationMs: browserInteractionMs,
          cumulativeBrowserInteractionMs: (liveProgress.cumulativeBrowserInteractionMs ?? 0) + browserInteractionMs,
          postActionReadinessDurationMs: postActionReadinessMs,
          cumulativePostActionReadinessMs: (liveProgress.cumulativePostActionReadinessMs ?? 0) + postActionReadinessMs,
          screenshotCaptureDurationMs: postShotMs,
          cumulativeScreenshotCaptureMs: (liveProgress.cumulativeScreenshotCaptureMs ?? 0) + postShotMs,
          ...(shouldPrecaptureNext
            ? {
                observationDurationMs: postObsMs,
                cumulativeObservationMs: liveProgress.cumulativeObservationMs + postObsMs,
              }
            : {}),
        },
        { persist: false, emit: false },
      );

      const afterTitle = precapturedSnap?.title || (await page.title().catch(() => snapshot.title));

      pushAction({
        actionNumber: step,
        actionType: execType,
        targetElement: execTargetDesc,
        selector: decision.targetRefId || undefined,
        inputValue: decision.inputValue || undefined,
        reasoningSummary: decision.usabilityNote
          ? `${decision.reasoningSummary} Note: ${decision.usabilityNote}`
          : decision.reasoningSummary,
        observation: actionObservation,
        status: actionStatus,
        decisionSource: decision.executionMode === 'gemini' ? 'gemini' : 'fallback',
        timestamp: new Date().toISOString(),
        pageUrl: afterUrl,
        pageTitle: afterTitle,
        screenshotRef: afterShot,
        errorDetails,
        durationMs: Date.now() - stepStart,
        model: decision.apiMeta?.model ?? executionTrace.geminiModel,
        apiStatus: decision.apiMeta?.status ?? 'not_called',
        apiLatencyMs: decision.apiMeta?.latencyMs ?? null,
        retryCount: decision.apiMeta?.retryCount ?? 0,
        personaInstructionsSent:
          decision.executionMode === 'gemini' ? Boolean(decision.personaInjected) : false,
        personaBehaviorNote:
          decision.executionMode === 'gemini' && isGroundedPersonaNote(decision.personaBehaviorNote, input.persona)
            ? decision.personaBehaviorNote!.trim().slice(0, 220)
            : null,
        e3ConstraintNote:
          decision.executionMode === 'gemini' && input.condition === 'E3' && isGroundedE3Note(decision.e3ConstraintNote)
            ? decision.e3ConstraintNote!.trim().slice(0, 220)
            : null,
      });

      if (step === input.maxSteps + 1) {
        if (taskIntent.kind === 'information_retrieval' && !executionTrace.infoExtraction) {
          const finalSnapForInfo = precapturedSnap || cachedNextSnapshot || snapshot;
          const endInfoCheck = verifyInfoRetrievalEvidence({
            taskDescription: input.taskDescription,
            snapshot: finalSnapForInfo,
            collectedInfo: collectedInfoEntries,
            isFallback: geminiCircuitOpen || geminiRateLimited || geminiActionCount === 0,
          });
          executionTrace.infoExtraction = endInfoCheck.record;
        }
        finalStatus = 'incomplete';
        stopReason = executionTrace.infoExtraction?.verificationNote
          ? `Reached configured maximum step limit (${input.maxSteps} agent actions) without confirmed completion. ${executionTrace.infoExtraction.verificationNote}`
          : `Reached configured maximum step limit (${input.maxSteps} agent actions) without confirmed completion.`;
      }
    }
  } catch (err) {
    finalStatus = 'failed';
    if (!stopReason) {
      stopReason = (err instanceof Error ? err.message : 'Unexpected browser execution failure').slice(0, 280);
    }
  } finally {
    // Release transient snapshot/screenshot references promptly for 512MB Render free-tier headroom
    cachedNextSnapshot = null;
    lastFreshScreenshot = null;
    if (context) {
      for (const p of context.pages()) {
        try {
          p.removeAllListeners();
          if (!p.isClosed()) {
            await p.close().catch(() => {});
          }
        } catch {
          // ignore
        }
      }
      await context.close().catch(() => {});
      context = null;
    }
    if (browserAcquired) {
      releaseBrowserInstance();
    }
  }

  // Evidence-based Nielsen Heuristic Evaluation
  const totalActions = recordedActions.length;
  const successfulActions = recordedActions.filter((a) => a.status === 'success').length;
  const failedActions = recordedActions.filter((a) => a.status === 'failed').length;
  const actionSuccessRate = totalActions > 0 ? Number(((successfulActions / totalActions) * 100).toFixed(1)) : 0;
  const executionTimeMs = Date.now() - startTime;

  const fallbackActionCount = executionTrace.fallbackActionDecisions;
  if (geminiActionCount > 0 && fallbackActionCount > 0) {
    executionMode = 'hybrid';
  } else if (geminiActionCount > 0 && fallbackActionCount === 0) {
    executionMode = 'gemini';
  } else {
    executionMode = 'fallback';
  }

  const skipGeminiEvalForUnobservableBlock =
    Boolean(accessRestriction) && geminiActionCount === 0 && failedActions === 0;

  // Populate pre-evaluation persona & E3 verification flags strictly from actual Gemini calls
  executionTrace.personaInstructionsSentCount = personaInstructionsSentCount;
  executionTrace.personaReasoningObserved = personaBehaviorSignalsCount > 0;
  executionTrace.personaActionsObserved = personaActionsObservedCount > 0;
  executionTrace.personaActionsObservedCount = personaActionsObservedCount;
  executionTrace.personaBehaviorNotes = personaBehaviorNotes;
  executionTrace.e3ConstraintNotes = e3ConstraintNotes;
  if (input.condition === 'E1') {
    executionTrace.personaInjectedToGemini = false;
    executionTrace.personaInstructionsSent = null;
    executionTrace.personaBehaviorVerified = 'not_applicable';
    executionTrace.e3ConstraintsSent = null;
    executionTrace.e3ConstraintsVerified = 'not_applicable';
  } else if (executionMode === 'gemini' && geminiActionCount > 0) {
    const allSent = personaInstructionsSentCount === geminiActionCount;
    executionTrace.personaInstructionsSent = allSent;
    executionTrace.personaInjectedToGemini = allSent;
    executionTrace.personaBehaviorVerified = allSent && personaBehaviorSignalsCount > 0 ? 'verified' : 'unverified';
    if (input.condition === 'E3') {
      const allE3Sent = e3ConstraintsSentCount === geminiActionCount;
      executionTrace.e3ConstraintsSent = allE3Sent;
      executionTrace.e3ConstraintsVerified =
        allE3Sent && e3BehaviorSignalsCount > 0 ? 'verified' : 'unverified';
    } else {
      executionTrace.e3ConstraintsSent = null;
      executionTrace.e3ConstraintsVerified = 'not_applicable';
    }
  } else if (executionMode === 'hybrid') {
    executionTrace.personaInstructionsSent = personaInstructionsSentCount > 0;
    executionTrace.personaInjectedToGemini = personaInstructionsSentCount > 0;
    executionTrace.personaBehaviorVerified = 'unverified';
    executionTrace.e3ConstraintsSent = input.condition === 'E3' ? e3ConstraintsSentCount > 0 : null;
    executionTrace.e3ConstraintsVerified = input.condition === 'E3' ? 'unverified' : 'not_applicable';
  } else {
    executionTrace.personaInstructionsSent = false;
    executionTrace.personaInjectedToGemini = false;
    executionTrace.personaBehaviorVerified = 'unverified';
    executionTrace.e3ConstraintsSent = input.condition === 'E3' ? false : null;
    executionTrace.e3ConstraintsVerified = input.condition === 'E3' ? 'not_applied' : 'not_applicable';
  }

  syncLiveProgress({
    currentPhase: 'evaluating',
    currentAction: 'Running Nielsen heuristic evaluation',
    lastPhaseMessage: 'Evaluating recorded evidence against Nielsen heuristics...',
  });

  const heuristicEvalStart = Date.now();
  const evalResult = await evaluateExperimentHeuristics({
    experiment: {
      websiteUrl: input.websiteUrl,
      taskDescription: input.taskDescription,
      condition: input.condition,
      personaSnapshot: input.persona,
      status: finalStatus,
      completionEvidence,
      stopReason,
      actions: recordedActions,
      executionMode,
      executionTrace,
    },
    forceFallback:
      executionMode === 'fallback' ||
      executionMode === 'hybrid' ||
      geminiRateLimited ||
      skipGeminiEvalForUnobservableBlock,
    deadlineAtMs: sessionDeadlineAtMs,
  });
  const heuristicEvalMs = Date.now() - heuristicEvalStart;
  const totalVerifyAndEvalMs = (liveProgress.cumulativeEvidenceVerificationMs ?? 0) + heuristicEvalMs;
  syncLiveProgress(
    {
      heuristicEvaluationDurationMs: heuristicEvalMs,
      verificationDurationMs: totalVerifyAndEvalMs,
      cumulativeVerificationMs: totalVerifyAndEvalMs,
    },
    { persist: false, emit: false },
  );

  if (evalResult.apiMeta?.attempted) {
    executionTrace.geminiCallsAttempted += 1;
    executionTrace.lastApiStatus = evalResult.apiMeta.status;
    executionTrace.lastApiError = evalResult.apiMeta.error;
    if (evalResult.apiMeta.attempts?.length) {
      executionTrace.apiAttempts = [
        ...(executionTrace.apiAttempts ?? []),
        ...evalResult.apiMeta.attempts,
      ].slice(-30);
    }
    if (evalResult.apiMeta.modelSwitched) {
      executionTrace.modelSwitched = true;
      executionTrace.modelSwitchReason = evalResult.apiMeta.modelSwitchReason ?? null;
      if (evalResult.apiMeta.model) {
        executionTrace.geminiModel = evalResult.apiMeta.model;
      }
    }
    if (evalResult.apiMeta.retryDelayMs) {
      syncLiveProgress(
        {
          cumulativeGeminiRetryDelayMs:
            (liveProgress.cumulativeGeminiRetryDelayMs ?? 0) + evalResult.apiMeta.retryDelayMs,
        },
        { persist: false, emit: false },
      );
    }
    if (evalResult.apiMeta.retryWindow) {
      executionTrace.retryWindow = evalResult.apiMeta.retryWindow;
    }
    if (evalResult.apiMeta.succeeded) {
      executionTrace.geminiCallsSucceeded += 1;
      if (evalResult.apiMeta.latencyMs != null) geminiLatencies.push(evalResult.apiMeta.latencyMs);
    }
  }
  executionTrace.geminiEvaluationUsed = evalResult.executionMode === 'gemini';
  executionTrace.evaluationSource = skipGeminiEvalForUnobservableBlock
    ? 'not_scored'
    : evalResult.executionMode === 'gemini'
      ? 'gemini'
      : 'fallback';
  executionTrace.avgGeminiLatencyMs = geminiLatencies.length
    ? Math.round(geminiLatencies.reduce((a, b) => a + b, 0) / geminiLatencies.length)
    : null;
  const finalDetailPagesCount = observedProducts.filter((p) => p.source === 'detail_page').length;
  const finalListingInfo = formatListingLevelEvidence(lastHealthyListings, 5);
  executionTrace.observedProductsCount = finalDetailPagesCount;
  executionTrace.detailPagesInspectedCount = finalDetailPagesCount;
  executionTrace.listingLevelProductsCount = finalListingInfo.count;
  executionTrace.listingLevelEvidence = finalListingInfo.summary || null;
  executionTrace.productDetailRateLimited = productDetailRateLimited;
  executionTrace.rateLimitRetryCount = rateLimitRetryCount;

  if (skipGeminiEvalForUnobservableBlock) {
    executionModeReason = `Stopped by browser inspection layer (${accessRestriction!.label}) before Gemini action planning (0 Gemini browser actions). Skipped AI heuristic call because the target page could not be observed.`;
  } else if (executionMode === 'hybrid') {
    executionModeReason =
      fallbackReasonFirst ||
      `Hybrid execution: ${geminiActionCount} action(s) executed by Gemini AI and ${fallbackActionCount} action(s) executed by Deterministic Fallback.`;
  } else if (evalResult.executionMode === 'fallback' && executionMode === 'gemini') {
    executionModeReason =
      evalResult.fallbackReason ||
      'Gemini executed all agent actions, but heuristic evaluation used rule-based fallback.';
  } else if (executionMode === 'fallback' && !executionModeReason) {
    executionModeReason =
      fallbackReasonFirst ||
      evalResult.fallbackReason ||
      'Deterministic fallback executed because Gemini AI was unavailable.';
  }

  executionTrace.fallbackReason =
    executionMode === 'gemini' && evalResult.executionMode === 'gemini'
      ? null
      : fallbackReasonFirst || evalResult.fallbackReason || executionModeReason || null;
  executionTrace.fallbackCategory = classifyFallbackCategory({
    executionMode,
    lastApiStatus: executionTrace.lastApiStatus,
    reasonText: `${executionTrace.fallbackReason || ''} ${executionTrace.lastApiError || ''}`.trim() || null,
    hasAccessRestriction: Boolean(accessRestriction),
    geminiActions: geminiActionCount,
    fallbackActions: fallbackActionCount,
  });

  // Compute one canonical research eligibility decision from the finished run evidence
  const genuineIssueCount = evalResult.issues.filter((i) => i.classification !== 'task_website_mismatch').length;
  const canonical = deriveCanonicalExecutionMetadata({
    condition: input.condition,
    status: finalStatus,
    executionMode,
    executionModeReason,
    aiModel: executionTrace.geminiModel,
    isLegacyExcluded: false,
    taskMismatch: evalResult.taskMismatch,
    accessRestriction,
    executionTrace,
    actions: recordedActions,
    metrics: {
      taskCompleted: finalStatus === 'completed',
      taskCompletionRate: finalStatus === 'completed' ? 100 : 0,
      actionSuccessRate,
      totalActions,
      successfulActions,
      failedActions,
      retries,
      executionTimeMs,
      usabilityIssueCount: genuineIssueCount,
      averageSeverity: 0,
      usabilityScore: 0,
    },
  });

  executionMode = canonical.executionMode;
  executionTrace.researchEligibility = canonical.researchEligibility;
  executionTrace.researchEligibilityReason = canonical.researchEligibilityReason;
  executionTrace.personaExcludedFromComparison = !canonical.personaComparisonIncluded;
  executionTrace.personaExclusionReason = canonical.personaComparisonIncluded
    ? null
    : canonical.researchEligibilityReason;

  const terminalPhase: ExecutionPhase =
    finalStatus === 'completed'
      ? 'completed'
      : finalStatus === 'stopped'
        ? 'stopped'
        : 'failed';
  syncLiveProgress(
    {
      currentPhase: terminalPhase,
      currentAction: stopReason || `Finished (${finalStatus})`,
      totalElapsedMs: executionTimeMs,
      lastPhaseMessage: stopReason || `Session finished with status: ${finalStatus}.`,
    },
    { persist: false, emit: false },
  );

  finalizeExperiment({
    experimentId,
    status: finalStatus,
    executionMode,
    executionModeReason,
    completionEvidence,
    stopReason,
    summary: evalResult.summary,
    taskMismatch: evalResult.taskMismatch,
    accessRestriction,
    executionTrace,
    completedAt: new Date().toISOString(),
    executionTimeMs,
    taskCompleted: finalStatus === 'completed',
    totalActions,
    successfulActions,
    failedActions,
    retries,
    actionSuccessRate,
    issues: evalResult.issues,
    heuristicScores: evalResult.scores,
    finalScreenshotRef,
  });

  emitEvent(experimentId, 'complete', {
    status: finalStatus,
    executionMode,
    summary: evalResult.summary,
    taskMismatchDetected: Boolean(evalResult.taskMismatch?.detected),
    issueCount: evalResult.issues.filter((i) => i.classification !== 'task_website_mismatch').length,
    actionSuccessRate,
    executionTimeMs,
  });
}
