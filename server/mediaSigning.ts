import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { getAppBaseUrl } from './oauthProviders.js';

const EPHEMERAL_FALLBACK_SIGNING_KEY = crypto.randomBytes(32);

function getMediaSigningKey(): Buffer {
  const raw =
    process.env.TOKEN_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim() || '';
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'TOKEN_ENCRYPTION_KEY or SESSION_SECRET must be set in production to sign temporary media URLs.'
      );
    }
    return EPHEMERAL_FALLBACK_SIGNING_KEY;
  }
  return crypto.createHash('sha256').update(`rupa-media-sign:${raw}`, 'utf8').digest();
}

export function validatePublicHttpsAppUrl(overrideBaseUrl?: string):
  | { ok: true; baseUrl: string }
  | { ok: false; errorCode: string; errorMessage: string } {
  const raw = (overrideBaseUrl || getAppBaseUrl()).replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      ok: false,
      errorCode: 'PUBLIC_HTTPS_APP_URL_REQUIRED',
      errorMessage:
        'APP_URL is invalid. Set APP_URL to a publicly reachable HTTPS origin (for example https://rupa.encif.com) so Meta can fetch media for publishing.',
    };
  }

  if (process.env.NODE_ENV === 'test') {
    return { ok: true, baseUrl: raw };
  }

  const host = parsed.hostname.toLowerCase();
  const isLocalHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal');

  if (parsed.protocol !== 'https:' || isLocalHost) {
    return {
      ok: false,
      errorCode: 'PUBLIC_HTTPS_APP_URL_REQUIRED',
      errorMessage: `APP_URL ("${raw}") must be a publicly reachable HTTPS URL (not localhost/HTTP) so Meta can download media containers. Configure APP_URL=https://rupa.encif.com on both web and worker services.`,
    };
  }

  return { ok: true, baseUrl: raw };
}

function computeSignature(
  assetId: string,
  workspaceId: string,
  exp: string,
  fmt: string
): string {
  return crypto
    .createHmac('sha256', getMediaSigningKey())
    .update(`media:v1:${assetId}:${workspaceId}:${exp}:${fmt}`, 'utf8')
    .digest('hex');
}

export function createSignedMediaUrl(params: {
  assetId: string;
  workspaceId: string;
  ttlSeconds?: number;
  asJpeg?: boolean;
  baseUrlOverride?: string;
}):
  | { ok: true; url: string; expiresAt: Date }
  | { ok: false; errorCode: string; errorMessage: string } {
  const baseCheck = validatePublicHttpsAppUrl(params.baseUrlOverride);
  if (!baseCheck.ok) return baseCheck;

  const ttlSeconds = Math.max(60, Math.min(3600, params.ttlSeconds ?? 900));
  const expMs = Date.now() + ttlSeconds * 1000;
  const exp = String(expMs);
  const fmt = params.asJpeg ? 'jpeg' : 'orig';
  const sig = computeSignature(params.assetId, params.workspaceId, exp, fmt);

  const url = `${baseCheck.baseUrl}/api/media/signed/${encodeURIComponent(
    params.assetId
  )}?exp=${encodeURIComponent(exp)}&fmt=${encodeURIComponent(fmt)}&sig=${encodeURIComponent(sig)}`;

  return { ok: true, url, expiresAt: new Date(expMs) };
}

export function verifySignedMediaParams(params: {
  assetId: string;
  workspaceId: string;
  exp: string;
  fmt: string;
  sig: string;
}): { valid: boolean; reason?: string } {
  if (!params.exp || !params.sig || (params.fmt !== 'jpeg' && params.fmt !== 'orig')) {
    return { valid: false, reason: 'Missing or invalid signature parameters.' };
  }
  const expNum = Number(params.exp);
  if (!Number.isFinite(expNum) || expNum <= Date.now()) {
    return { valid: false, reason: 'Signed media URL has expired.' };
  }
  const expected = computeSignature(params.assetId, params.workspaceId, params.exp, params.fmt);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(params.sig, 'utf8');
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return { valid: false, reason: 'Invalid media signature.' };
  }
  return { valid: true };
}

/**
 * Prepares an image buffer (loaded from Cloudflare R2 or local disk) as a Meta-compliant baseline sRGB JPEG.
 * Instagram Graph API strictly requires JPEG for feed image_url containers (PNG returns error 36001).
 */
export async function convertBufferToJpeg(params: {
  raw: Buffer;
  mimeType: string | null;
  fileName?: string;
}): Promise<{ buffer: Buffer; mimeType: 'image/jpeg' }> {
  const ext = path.extname(params.fileName || '').toLowerCase();
  const isAlreadyJpeg =
    params.mimeType === 'image/jpeg' ||
    params.mimeType === 'image/jpg' ||
    ext === '.jpg' ||
    ext === '.jpeg';

  // Verify magic bytes (0xFF 0xD8) when claiming JPEG; re-encode PNG/WebP/others via sharp
  if (isAlreadyJpeg && params.raw.length >= 2 && params.raw[0] === 0xff && params.raw[1] === 0xd8) {
    return { buffer: params.raw, mimeType: 'image/jpeg' };
  }

  const converted = await sharp(params.raw)
    .rotate()
    .flatten({ background: '#ffffff' })
    .toColorspace('srgb')
    .jpeg({ quality: 92, progressive: false })
    .toBuffer();

  return { buffer: converted, mimeType: 'image/jpeg' };
}

export async function readAssetAsJpegBuffer(params: {
  fullPath: string;
  mimeType: string | null;
}): Promise<{ buffer: Buffer; mimeType: 'image/jpeg' }> {
  const raw = fs.readFileSync(params.fullPath);
  return convertBufferToJpeg({
    raw,
    mimeType: params.mimeType,
    fileName: params.fullPath,
  });
}
