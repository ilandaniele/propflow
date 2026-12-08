import { createHmac, timingSafeEqual } from 'node:crypto';

const PREFIX = 'pfa1_';
const UUID_LEN = 16;
const ISSUED_LEN = 4;
const PAYLOAD_LEN = UUID_LEN + ISSUED_LEN;
const MAC_LEN = 16;
const MINUTE_MS = 60_000;

export const ACCESS_TOKEN_TTL_MS = 60 * MINUTE_MS;

export type DecodedAccessToken =
  | { ok: true; contractId: string }
  | { ok: false; reason: 'invalid' | 'expired' };

function authSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error('[access-control/token] AUTH_SECRET is required to sign access codes');
  return secret;
}

function computeMac(orgId: string, payload: Buffer): Buffer {
  return createHmac('sha256', authSecret())
    .update('access-qr:v1|')
    .update(orgId)
    .update('|')
    .update(payload)
    .digest()
    .subarray(0, MAC_LEN);
}

function uuidToBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replace(/-/g, ''), 'hex');
}

function bytesToUuid(buf: Buffer): string {
  const hex = buf.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Signed, short-lived QR access code bound to one org and contract. */
export function encodeAccessToken(orgId: string, contractId: string, issuedAt: Date = new Date()): string {
  const payload = Buffer.alloc(PAYLOAD_LEN);
  uuidToBytes(contractId).copy(payload, 0);
  payload.writeUInt32BE(Math.floor(issuedAt.getTime() / MINUTE_MS) >>> 0, UUID_LEN);
  return `${PREFIX}${Buffer.concat([payload, computeMac(orgId, payload)]).toString('base64url')}`;
}

/** Rejects tampered codes, codes signed for another org and codes older than the TTL. */
export function decodeAccessToken(token: string, orgId: string, now: Date = new Date()): DecodedAccessToken {
  if (!token.startsWith(PREFIX)) return { ok: false, reason: 'invalid' };
  const full = Buffer.from(token.slice(PREFIX.length), 'base64url');
  if (full.length !== PAYLOAD_LEN + MAC_LEN) return { ok: false, reason: 'invalid' };

  const payload = full.subarray(0, PAYLOAD_LEN);
  if (!timingSafeEqual(computeMac(orgId, payload), full.subarray(PAYLOAD_LEN))) return { ok: false, reason: 'invalid' };

  const issuedAtMs = payload.readUInt32BE(UUID_LEN) * MINUTE_MS;
  const ageMs = now.getTime() - issuedAtMs;
  if (ageMs > ACCESS_TOKEN_TTL_MS || ageMs < -MINUTE_MS) return { ok: false, reason: 'expired' };

  return { ok: true, contractId: bytesToUuid(payload.subarray(0, UUID_LEN)) };
}

/** Accepts a raw code or the verify URL a phone camera / handheld scanner produces. */
export function extractAccessToken(input: string): string {
  const trimmed = input.trim();
  try {
    return new URL(trimmed).searchParams.get('code')?.trim() ?? '';
  } catch {
    return trimmed;
  }
}
