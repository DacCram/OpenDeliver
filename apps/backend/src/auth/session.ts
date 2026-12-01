import crypto from 'node:crypto';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { EnvConfig } from '../config/env.js';

export const SESSION_COOKIE_NAME = 'od_session';
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionPayload {
  sub: 'owner';
  iat: number;
  exp: number;
}

/**
 * Constant-time comparison of owner access secrets using SHA-256 digests.
 */
export function verifyOwnerSecret(submitted: string, expected: string): boolean {
  const submittedDigest = crypto.createHash('sha256').update(submitted, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(submittedDigest, expectedDigest);
}

function signPayload(payloadB64: string, sessionSecret: string): string {
  return crypto
    .createHmac('sha256', sessionSecret)
    .update(payloadB64, 'utf8')
    .digest('base64url');
}

/**
 * Create a signed HMAC-SHA256 session token.
 */
export function createSessionToken(
  sessionSecret: string,
  ttlMs = DEFAULT_SESSION_TTL_MS
): string {
  const now = Date.now();
  const payload: SessionPayload = {
    sub: 'owner',
    iat: now,
    exp: now + ttlMs
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(payloadB64, sessionSecret);
  return `${payloadB64}.${signature}`;
}

/**
 * Verify an HMAC-SHA256 session token and return its payload if valid and unexpired.
 */
export function verifySessionToken(
  token: string | undefined,
  sessionSecret: string
): SessionPayload | null {
  if (!token) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) {
    return null;
  }

  const expectedSig = signPayload(payloadB64, sessionSecret);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as SessionPayload;
    if (decoded.sub !== 'owner' || typeof decoded.exp !== 'number') {
      return null;
    }
    if (decoded.exp <= Date.now()) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function buildSessionCookieOptions(
  env: EnvConfig,
  isHttpsRequest = false
): CookieSerializeOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: env.COOKIE_SECURE || env.NODE_ENV === 'production' || isHttpsRequest,
    maxAge: Math.floor(DEFAULT_SESSION_TTL_MS / 1000)
  };
}
