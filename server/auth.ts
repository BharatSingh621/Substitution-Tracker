import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const AUTH_FILE = path.resolve(DATA_DIR, 'admin_auth.json');

// Verify path stays confined inside DATA_DIR
function assertConfinedPath(targetPath: string, baseDir: string): string {
  const resolved = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  if (!resolved.startsWith(resolvedBase + path.sep) && resolved !== resolvedBase) {
    throw new Error('Resolved path escapes base directory');
  }
  return resolved;
}

interface StoredAdminCredential {
  username: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
}

interface SessionPayload {
  sub: string;
  iat: number;
  exp: number;
  jti: string;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_LIMIT_MAX_ATTEMPTS = 10;

// Secret key from env or ephemeral in-memory random bytes (never hardcoded)
const sessionSecret: Buffer = process.env.SESSION_SECRET
  ? crypto.createHash('sha256').update(process.env.SESSION_SECRET).digest()
  : crypto.randomBytes(32);

const revokedTokens = new Set<string>();
const rateLimitBuckets = new Map<string, RateLimitBucket>();

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readStoredCredential(): StoredAdminCredential | null {
  try {
    const safePath = assertConfinedPath(AUTH_FILE, DATA_DIR);
    if (!fs.existsSync(safePath)) return null;
    const raw = fs.readFileSync(safePath, 'utf8');
    const parsed = JSON.parse(raw) as StoredAdminCredential;
    if (
      typeof parsed?.username === 'string' &&
      typeof parsed?.passwordSalt === 'string' &&
      typeof parsed?.passwordHash === 'string'
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredCredential(cred: StoredAdminCredential): void {
  ensureDataDir();
  const safePath = assertConfinedPath(AUTH_FILE, DATA_DIR);
  const tmpPath = assertConfinedPath(`${AUTH_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`, DATA_DIR);
  fs.writeFileSync(tmpPath, JSON.stringify(cred, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, safePath);
}

function hashPassword(password: string, saltHex: string): Buffer {
  return crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64);
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  const maxLen = Math.max(bufA.length, bufB.length);
  const padA = Buffer.alloc(maxLen);
  const padB = Buffer.alloc(maxLen);
  bufA.copy(padA);
  bufB.copy(padB);
  const equal = crypto.timingSafeEqual(padA, padB);
  return equal && bufA.length === bufB.length;
}

export function isEnvConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0);
}

export function isSetupRequired(): boolean {
  if (isEnvConfigured()) return false;
  return readStoredCredential() === null;
}

export function getRateLimitStatus(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const bucket = rateLimitBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (bucket.count >= RATE_LIMIT_MAX_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordAuthAttempt(ip: string, success: boolean): void {
  const now = Date.now();
  if (success) {
    rateLimitBuckets.delete(ip);
    return;
  }
  const bucket = rateLimitBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateLimitBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    bucket.count += 1;
  }
}

export function setupInitialAdmin(username: string, password: string): { ok: boolean; error?: string } {
  if (isEnvConfigured()) {
    return { ok: false, error: 'Admin credentials are managed by environment variables.' };
  }
  if (readStoredCredential() !== null) {
    return { ok: false, error: 'Admin account has already been configured.' };
  }
  const cleanUser = username.trim();
  if (cleanUser.length < 3 || cleanUser.length > 50) {
    return { ok: false, error: 'Username must be between 3 and 50 characters.' };
  }
  if (password.length < 8 || password.length > 128) {
    return { ok: false, error: 'Password must be at least 8 characters.' };
  }
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derived = hashPassword(password, saltHex);
  writeStoredCredential({
    username: cleanUser,
    passwordSalt: saltHex,
    passwordHash: derived.toString('hex'),
    createdAt: new Date().toISOString(),
  });
  return { ok: true };
}

export function verifyAdminCredentials(username: string, password: string): boolean {
  const cleanUser = username.trim();
  if (!cleanUser || !password) return false;

  // Environment variable passcode always takes precedence over any claimed fallback
  if (isEnvConfigured()) {
    const envUser = (process.env.ADMIN_USERNAME || 'admin').trim();
    const envPass = process.env.ADMIN_PASSWORD || '';
    const userMatch = constantTimeStringEqual(cleanUser.toLowerCase(), envUser.toLowerCase());
    const passMatch = constantTimeStringEqual(password, envPass);
    return userMatch && passMatch;
  }

  const stored = readStoredCredential();
  if (!stored) return false;
  const userMatch = constantTimeStringEqual(cleanUser.toLowerCase(), stored.username.toLowerCase());
  const computed = hashPassword(password, stored.passwordSalt);
  const expected = Buffer.from(stored.passwordHash, 'hex');
  const passMatch =
    computed.length === expected.length && crypto.timingSafeEqual(computed, expected);
  return userMatch && passMatch;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64').toString('utf8');
}

function signPayload(encodedPayload: string): string {
  return base64UrlEncode(
    crypto.createHmac('sha256', sessionSecret).update(encodedPayload).digest()
  );
}

export function issueAdminToken(username: string): { token: string; expiresAt: string } {
  const now = Date.now();
  const payload: SessionPayload = {
    sub: username.trim(),
    iat: now,
    exp: now + SESSION_TTL_MS,
    jti: crypto.randomBytes(16).toString('hex'),
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = signPayload(encoded);
  return {
    token: `${encoded}.${sig}`,
    expiresAt: new Date(payload.exp).toISOString(),
  };
}

export function verifyAdminToken(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = signPayload(encoded);
  if (!constantTimeStringEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(encoded)) as SessionPayload;
    if (!parsed || typeof parsed.exp !== 'number' || typeof parsed.jti !== 'string') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    if (revokedTokens.has(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function revokeAdminToken(token: string | undefined): void {
  const payload = verifyAdminToken(token);
  if (payload) {
    revokedTokens.add(payload.jti);
  }
}

export function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  return authHeader.slice(7).trim() || undefined;
}

export function getOptionalAdminSession(req: Request): SessionPayload | null {
  const token = extractBearerToken(req);
  return verifyAdminToken(token);
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const session = getOptionalAdminSession(req);
  if (!session) {
    res.status(401).json({
      error: 'Administrator sign-in is required to perform this action.',
    });
    return;
  }
  (req as Request & { adminSession?: SessionPayload }).adminSession = session;
  next();
}
