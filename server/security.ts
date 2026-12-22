import crypto from 'crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { UserRole } from '../shared/types.ts';

type BranchAccessMode = 'all' | 'selected';

// Derive ephemeral fallback secrets if env vars are unset (never hardcoded literals)
const FALLBACK_SESSION_SECRET = crypto.randomBytes(32);
const FALLBACK_ENCRYPTION_KEY = crypto.randomBytes(32);
const FALLBACK_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): Buffer {
  const envSecret =
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return FALLBACK_SESSION_SECRET;
}

function getEncryptionKey(): Buffer {
  const envKey = process.env.ENCRYPTION_KEY?.trim();
  if (envKey && envKey.length >= 16) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  return FALLBACK_ENCRYPTION_KEY;
}

export function getWebhookSigningSecret(): string {
  const envSecret = process.env.WEBHOOK_SIGNING_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : FALLBACK_WEBHOOK_SECRET;
}

// Password hashing via Node crypto.scryptSync (memory-hard, per-password random salt)
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

// AES-256-GCM encryption for payment gateway API keys & secrets
export function encryptSecret(plaintext: string): { encrypted: string; last4: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encryptedBuf = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const payload = `${iv.toString('hex')}:${authTag.toString('hex')}:${encryptedBuf.toString('hex')}`;
  const last4 = plaintext.length >= 4 ? plaintext.slice(-4) : plaintext;
  return { encrypted: payload, last4 };
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted payload');
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

// RFC 7519 HS256 JWT session tokens (compatible with Auth.js/NextAuth JWT strategy & Socket.IO)
export interface SessionPayload {
  sub?: string;
  jti?: string;
  iat?: number;
  userId: string;
  role: string;
  userCode?: string;
  restaurantId?: string;
  branchId?: string;
  branchAccessMode?: BranchAccessMode;
  allowedBranchIds?: string[];
  isPrimarySuperAdmin?: boolean;
  isPrimaryBoss?: boolean;
  tokenVersion: number;
  exp: number;
}

const JWT_HEADER_B64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>, durationHours = 12): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const expMs = Date.now() + durationHours * 60 * 60 * 1000;
  const fullPayload: SessionPayload = {
    ...payload,
    sub: payload.sub || payload.userId,
    jti: payload.jti || crypto.randomUUID(),
    iat: nowSec,
    exp: expMs,
  };
  const body = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const signingInput = `${JWT_HEADER_B64}.${body}`;
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${sig}`;
}

export async function signJwtTokenAsync(
  payload: Omit<SessionPayload, 'exp'>,
  durationHours = 12
): Promise<string> {
  const jti = payload.jti || crypto.randomUUID();
  return new SignJWT({
    ...payload,
    sub: payload.sub || payload.userId,
    jti,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setJti(jti)
    .setSubject(payload.userId)
    .setExpirationTime(`${Math.max(1, Math.round(durationHours))}h`)
    .sign(getSessionSecret());
}

export async function verifyJwtTokenAsync(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSessionSecret(), { algorithms: ['HS256'] });
    if (typeof payload.userId !== 'string' || typeof payload.role !== 'string') return null;
    const rawExp = typeof payload.exp === 'number' ? payload.exp : 0;
    const expMs = rawExp > 1e12 ? rawExp : rawExp * 1000;
    if (!expMs || Date.now() > expMs) return null;
    return {
      sub: payload.sub,
      jti: payload.jti,
      iat: payload.iat,
      userId: payload.userId,
      role: payload.role,
      userCode: typeof payload.userCode === 'string' ? payload.userCode : undefined,
      restaurantId: typeof payload.restaurantId === 'string' ? payload.restaurantId : undefined,
      branchId: typeof payload.branchId === 'string' ? payload.branchId : undefined,
      branchAccessMode:
        payload.branchAccessMode === 'all' || payload.branchAccessMode === 'selected'
          ? payload.branchAccessMode
          : undefined,
      allowedBranchIds: Array.isArray(payload.allowedBranchIds)
        ? payload.allowedBranchIds.filter((x): x is string => typeof x === 'string')
        : undefined,
      isPrimarySuperAdmin: Boolean(payload.isPrimarySuperAdmin),
      isPrimaryBoss: Boolean(payload.isPrimaryBoss),
      tokenVersion: typeof payload.tokenVersion === 'number' ? payload.tokenVersion : 1,
      exp: expMs,
    };
  } catch {
    return verifySessionToken(token);
  }
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  // Support 3-part RFC 7519 HS256 JWT and legacy 2-part tokens
  if (parts.length === 3) {
    const [headerB64, body, sig] = parts;
    const signingInput = `${headerB64}.${body}`;
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(signingInput)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
      const expMs = parsed.exp > 1e12 ? parsed.exp : parsed.exp * 1000;
      if (!expMs || Date.now() > expMs) return null;
      return { ...parsed, exp: expMs };
    } catch {
      return null;
    }
  }
  if (parts.length === 2) {
    const [body, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(body)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    try {
      const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
      if (!parsed.exp || Date.now() > parsed.exp) return null;
      return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

// HMAC-SHA256 webhook signature verification for payment gateways
export function signWebhookPayload(rawPayload: string): string {
  return crypto
    .createHmac('sha256', getWebhookSigningSecret())
    .update(rawPayload)
    .digest('hex');
}

export function verifyWebhookSignature(rawPayload: string, signatureHex: string): boolean {
  const expected = signWebhookPayload(rawPayload);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signatureHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// Generate secure readable one-time password for newly created / reset accounts
export function generateOneTimePassword(length = 10): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function generateReceiptToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export const SESSION_COOKIE_NAME = 'dg_session';

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function serializeSessionCookie(token: string, maxAgeSeconds: number, isHttps: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(60, Math.floor(maxAgeSeconds))}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function serializeClearSessionCookie(isHttps: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function generateUniqueUserCode(existingCodes: Set<string>): string {
  for (let attempt = 0; attempt < 250; attempt++) {
    const num = crypto.randomInt(100000, 1000000);
    const code = String(num);
    if (!existingCodes.has(code)) {
      existingCodes.add(code);
      return code;
    }
  }
  // Linear scan fallback if collision density is high
  for (let n = 100000; n <= 999999; n++) {
    const code = String(n);
    if (!existingCodes.has(code)) {
      existingCodes.add(code);
      return code;
    }
  }
  throw new Error('Exhausted 6-digit user ID space.');
}

export function formatPosActorRole(role: UserRole, designationName?: string): string {
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'boss') return 'Boss';
  if (role === 'manager') return 'Manager';
  if (designationName && designationName.toLowerCase().includes('cashier')) {
    return 'Cashier';
  }
  return 'Staff';
}
