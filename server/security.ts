import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { Request, Response } from 'express';

const SECRET =
  process.env.BROWSER_TOKEN_SECRET && process.env.BROWSER_TOKEN_SECRET.trim().length >= 16
    ? process.env.BROWSER_TOKEN_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const TOKEN_COOKIE_NAME = 'sul_browser_token';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

export interface BrowserTokenPayload {
  browserId: string;
  iat: number;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function signPayload(data: string): string {
  return base64UrlEncode(crypto.createHmac('sha256', SECRET).update(data).digest());
}

export function createBrowserToken(existingBrowserId?: string): {
  token: string;
  payload: BrowserTokenPayload;
} {
  const now = Date.now();
  const payload: BrowserTokenPayload = {
    browserId: existingBrowserId || `br_${crypto.randomBytes(16).toString('hex')}`,
    iat: now,
    exp: now + TOKEN_TTL_MS,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const signature = signPayload(encoded);
  return {
    token: `${encoded}.${signature}`,
    payload,
  };
}

export function verifyBrowserToken(token: string | undefined | null): BrowserTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  const expected = signPayload(encoded);

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(encoded)) as BrowserTokenPayload;
    if (!parsed.browserId || !parsed.exp || Date.now() > parsed.exp) {
      return null;
    }
    if (!/^br_[a-f0-9]{32}$/.test(parsed.browserId)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractTokenFromRequest(req: Request): string | null {
  const headerToken = req.headers['x-browser-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
      const [rawKey, ...rest] = pair.trim().split('=');
      if (rawKey === TOKEN_COOKIE_NAME) {
        return decodeURIComponent(rest.join('='));
      }
    }
  }
  if (typeof req.query.browserToken === 'string' && req.query.browserToken.trim()) {
    return req.query.browserToken.trim();
  }
  return null;
}

export function setBrowserTokenCookie(res: Response, token: string): void {
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.APP_URL?.startsWith('https://'));
  const parts = [
    `${TOKEN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(TOKEN_TTL_MS / 1000)}`,
    isProd ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isProd) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 127) return true; // loopback
    if (a === 169 && b === 254) return true; // link-local & cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && parts[2] === 0) return true;
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (family === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // link-local
    }
    if (normalized.startsWith('ff')) return true; // multicast
    if (normalized.startsWith('::ffff:')) {
      const mappedV4 = normalized.slice('::ffff:'.length);
      return isPrivateOrReservedIp(mappedV4);
    }
    return false;
  }

  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  'instance-data',
]);

export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  isDemoTarget?: boolean;
  resolvedIps?: string[];
  error?: string;
}

export function isDemoCampusConnectUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim().toLowerCase();
  return (
    trimmed === 'demo://campusconnect' ||
    trimmed.startsWith('demo://campusconnect/') ||
    trimmed === '/demo/campusconnect' ||
    trimmed.startsWith('/demo/campusconnect/')
  );
}

export function isDemoShopSmartUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim().toLowerCase();
  return (
    trimmed === 'demo://shopsmart' ||
    trimmed.startsWith('demo://shopsmart/') ||
    trimmed === '/demo/shopsmart' ||
    trimmed.startsWith('/demo/shopsmart/') ||
    trimmed.startsWith('/demo/shopsmart?')
  );
}

const DNS_CACHE_TTL_MS = 60_000;
const DNS_CACHE_MAX_ENTRIES = 512;

interface CachedDnsEntry {
  ips: string[];
  expiresAt: number;
}

const validDnsCache = new Map<string, CachedDnsEntry>();
const inFlightDnsLookups = new Map<string, Promise<string[]>>();

let dnsLookupStats = {
  lookups: 0,
  cacheHits: 0,
};

export function getDnsValidationStats(): { lookups: number; cacheHits: number } {
  return { ...dnsLookupStats };
}

export function clearDnsValidationCacheForTesting(): void {
  validDnsCache.clear();
  inFlightDnsLookups.clear();
  dnsLookupStats = { lookups: 0, cacheHits: 0 };
}

function cacheValidDns(hostname: string, ips: string[]): void {
  if (validDnsCache.size >= DNS_CACHE_MAX_ENTRIES) {
    const oldestKey = validDnsCache.keys().next().value;
    if (oldestKey) validDnsCache.delete(oldestKey);
  }
  validDnsCache.set(hostname, {
    ips,
    expiresAt: Date.now() + DNS_CACHE_TTL_MS,
  });
}

async function resolveHostnameIps(hostname: string, bypassCache = false): Promise<string[]> {
  if (!bypassCache) {
    const cached = validDnsCache.get(hostname);
    if (cached && cached.expiresAt > Date.now()) {
      dnsLookupStats.cacheHits += 1;
      return cached.ips;
    }
    if (cached) {
      validDnsCache.delete(hostname);
    }
  }

  const existing = inFlightDnsLookups.get(hostname);
  if (existing) {
    dnsLookupStats.cacheHits += 1;
    return existing;
  }

  dnsLookupStats.lookups += 1;
  const promise = dns
    .lookup(hostname, { all: true, verbatim: true })
    .then((records) => records.map((r) => r.address))
    .finally(() => {
      inFlightDnsLookups.delete(hostname);
    });

  inFlightDnsLookups.set(hostname, promise);
  return promise;
}

export async function validatePublicUrl(
  rawUrl: string,
  options?: { skipDns?: boolean; bypassDnsCache?: boolean },
): Promise<UrlValidationResult> {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, error: 'Website URL is required.' };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    return { valid: false, error: 'URL exceeds the maximum allowed length.' };
  }

  if (isDemoCampusConnectUrl(trimmed)) {
    return {
      valid: true,
      normalizedUrl: 'demo://campusconnect',
      isDemoTarget: true,
      resolvedIps: [],
    };
  }

  if (isDemoShopSmartUrl(trimmed)) {
    return {
      valid: true,
      normalizedUrl: 'demo://shopsmart',
      isDemoTarget: true,
      resolvedIps: [],
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format. Please include https:// or http://.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      error: `Unsupported URL scheme "${parsed.protocol}". Only http:// and https:// are permitted.`,
    };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'URLs containing embedded credentials are not allowed.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    return { valid: false, error: 'URL hostname is missing.' };
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return {
      valid: false,
      error: 'Local, internal, and cloud metadata hostnames are blocked for security (SSRF protection).',
    };
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      return {
        valid: false,
        error: 'Private, loopback, link-local, and reserved IP addresses are blocked (SSRF protection).',
      };
    }
    return { valid: true, normalizedUrl: parsed.toString(), isDemoTarget: false, resolvedIps: [hostname] };
  }

  if (options?.skipDns) {
    return { valid: true, normalizedUrl: parsed.toString(), isDemoTarget: false, resolvedIps: [] };
  }

  try {
    const ips = await resolveHostnameIps(hostname, Boolean(options?.bypassDnsCache));
    if (!ips.length) {
      return { valid: false, error: `Could not resolve hostname "${hostname}".` };
    }
    for (const ip of ips) {
      if (isPrivateOrReservedIp(ip)) {
        // Never cache private/restricted DNS answers
        validDnsCache.delete(hostname);
        return {
          valid: false,
          error: `Hostname "${hostname}" resolves to a private or restricted IP address (${ip}) and is blocked.`,
        };
      }
    }
    cacheValidDns(hostname, ips);
    return {
      valid: true,
      normalizedUrl: parsed.toString(),
      isDemoTarget: false,
      resolvedIps: ips,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'DNS lookup failed';
    return {
      valid: false,
      error: `Unable to resolve website hostname "${hostname}": ${msg}`,
    };
  }
}

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}
