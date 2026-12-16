import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageBackend } from '@prisma/client';
import { createSignedMediaUrl } from './mediaSigning.js';

export class MediaObjectMissingError extends Error {
  code = 'MEDIA_OBJECT_MISSING';
  constructor(message: string) {
    super(message);
    this.name = 'MediaObjectMissingError';
  }
}

export interface R2ResolvedConfig {
  configured: boolean;
  activeBackend: StorageBackend;
  endpoint: string | null;
  bucket: string | null;
  region: string;
  accessKeyId: string | null;
  secretAccessKey: string | null;
  forcePathStyle: boolean;
  signedUrlTtlSeconds: number;
  missingEnvVars: string[];
}

export function getLocalUploadDir(): string {
  return path.resolve(process.env.UPLOAD_DIR || './storage/uploads');
}

export function getR2Config(): R2ResolvedConfig {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() || '';
  const explicitEndpoint =
    process.env.R2_ENDPOINT?.trim() || process.env.S3_ENDPOINT?.trim() || '';
  const endpoint =
    explicitEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const bucket = process.env.R2_BUCKET?.trim() || process.env.S3_BUCKET?.trim() || '';
  const accessKeyId =
    process.env.R2_ACCESS_KEY_ID?.trim() || process.env.S3_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey =
    process.env.R2_SECRET_ACCESS_KEY?.trim() || process.env.S3_SECRET_ACCESS_KEY?.trim() || '';
  const region = process.env.R2_REGION?.trim() || process.env.S3_REGION?.trim() || 'auto';
  const requested = (process.env.STORAGE_BACKEND || '').trim().toLowerCase();
  const forcePathStyle = (process.env.R2_FORCE_PATH_STYLE || 'true').trim().toLowerCase() !== 'false';
  const signedUrlTtlSeconds = Math.max(
    60,
    Math.min(3600, Number(process.env.R2_SIGNED_URL_TTL_SECONDS || 900))
  );

  const missing: string[] = [];
  if (!endpoint) missing.push('R2_ACCOUNT_ID (or R2_ENDPOINT)');
  if (!bucket) missing.push('R2_BUCKET');
  if (!accessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!secretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');

  const configured = missing.length === 0;
  const activeBackend: StorageBackend =
    requested === 'local' ? 'LOCAL' : configured ? 'R2' : 'LOCAL';

  return {
    configured,
    activeBackend,
    endpoint: endpoint || null,
    bucket: bucket || null,
    region,
    accessKeyId: accessKeyId || null,
    secretAccessKey: secretAccessKey || null,
    forcePathStyle,
    signedUrlTtlSeconds,
    missingEnvVars: missing,
  };
}

export function getStorageRuntimeStatus() {
  const cfg = getR2Config();
  let endpointHost: string | null = null;
  if (cfg.endpoint) {
    try {
      endpointHost = new URL(cfg.endpoint).host;
    } catch {
      endpointHost = null;
    }
  }
  return {
    activeBackend: cfg.activeBackend,
    r2Configured: cfg.configured,
    bucket: cfg.bucket,
    endpointHost,
    signedUrlTtlSeconds: cfg.signedUrlTtlSeconds,
    missingEnvVars: cfg.missingEnvVars,
  };
}

let cachedClientKey = '';
let cachedS3Client: S3Client | null = null;

function getS3Client(): { client: S3Client; cfg: R2ResolvedConfig } {
  const cfg = getR2Config();
  if (!cfg.configured || !cfg.endpoint || !cfg.bucket || !cfg.accessKeyId || !cfg.secretAccessKey) {
    throw new Error(
      `Cloudflare R2 is not fully configured. Missing: ${cfg.missingEnvVars.join(', ')}`
    );
  }
  const cacheKey = `${cfg.endpoint}|${cfg.bucket}|${cfg.region}|${cfg.accessKeyId}|${cfg.forcePathStyle}`;
  if (!cachedS3Client || cachedClientKey !== cacheKey) {
    cachedS3Client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      forcePathStyle: cfg.forcePathStyle,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
      // Disable automatic flexible CRC32 checksum headers for broad S3/R2 compatibility
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
    cachedClientKey = cacheKey;
  }
  return { client: cachedS3Client, cfg };
}

export function buildMediaObjectKey(params: {
  workspaceId: string;
  fileName: string;
  prefix?: string;
}): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const safeName = params.fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file.bin';
  const rand = crypto.randomBytes(6).toString('hex');
  const sub = params.prefix ? `${params.prefix.replace(/^\/+|\/+$/g, '')}/` : '';
  return `workspaces/${params.workspaceId}/${sub}${yyyy}/${mm}/${Date.now()}-${rand}-${safeName}`;
}

function resolveLocalPathForKey(storageKey: string): string {
  const uploadDir = getLocalUploadDir();
  // Support both legacy flat filenames and nested workspace keys safely inside UPLOAD_DIR
  const normalized = storageKey.replace(/\\/g, '/').replace(/^\/+/, '');
  const full = path.resolve(uploadDir, normalized);
  if (!full.startsWith(uploadDir)) {
    throw new Error('Invalid local storage key path.');
  }
  if (fs.existsSync(full)) return full;
  // Legacy fallback: flat basename in UPLOAD_DIR
  const flat = path.join(uploadDir, path.basename(normalized));
  return flat;
}

export async function putMediaObject(params: {
  workspaceId: string;
  fileName: string;
  buffer: Buffer;
  contentType: string;
  prefix?: string;
  forceBackend?: StorageBackend;
  explicitKey?: string;
}): Promise<{ storageBackend: StorageBackend; storageKey: string; sizeBytes: number }> {
  const cfg = getR2Config();
  const targetBackend: StorageBackend = params.forceBackend || cfg.activeBackend;
  const storageKey =
    params.explicitKey ||
    buildMediaObjectKey({
      workspaceId: params.workspaceId,
      fileName: params.fileName,
      prefix: params.prefix,
    });

  if (targetBackend === 'R2') {
    const { client, cfg: r2 } = getS3Client();
    await client.send(
      new PutObjectCommand({
        Bucket: r2.bucket!,
        Key: storageKey,
        Body: params.buffer,
        ContentType: params.contentType || 'application/octet-stream',
        ContentLength: params.buffer.length,
        Metadata: {
          workspaceid: params.workspaceId,
        },
      })
    );
    return {
      storageBackend: 'R2',
      storageKey,
      sizeBytes: params.buffer.length,
    };
  }

  // Local disk storage fallback
  const uploadDir = getLocalUploadDir();
  const safeFlatName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${params.fileName.replace(
    /[^a-zA-Z0-9._-]/g,
    '_'
  )}`;
  fs.mkdirSync(uploadDir, { recursive: true });
  const destPath = path.join(uploadDir, safeFlatName);
  fs.writeFileSync(destPath, params.buffer);
  return {
    storageBackend: 'LOCAL',
    storageKey: safeFlatName,
    sizeBytes: params.buffer.length,
  };
}

function isNotFoundS3Error(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e.name === 'NotFound' ||
    e.name === 'NoSuchKey' ||
    e.Code === 'NoSuchKey' ||
    e.$metadata?.httpStatusCode === 404
  );
}

export async function mediaObjectExists(params: {
  storageBackend: StorageBackend;
  storageKey: string;
}): Promise<boolean> {
  if (params.storageBackend === 'R2') {
    try {
      const { client, cfg } = getS3Client();
      await client.send(
        new HeadObjectCommand({
          Bucket: cfg.bucket!,
          Key: params.storageKey,
        })
      );
      return true;
    } catch (err) {
      if (isNotFoundS3Error(err)) return false;
      throw err;
    }
  }

  const localPath = resolveLocalPathForKey(params.storageKey);
  return fs.existsSync(localPath);
}

/**
 * Deletes an exact stored object from private Cloudflare R2 or local disk.
 * - Treats already-missing objects (404/NoSuchKey or ENOENT) as idempotent success so stale entries
 *   and interrupted deletion retries can always finish cleanly.
 * - Rethrows real storage/network/permission failures so the caller keeps the DB row intact & retriable.
 */
export async function deleteMediaObject(params: {
  storageBackend: StorageBackend;
  storageKey: string;
}): Promise<{ deleted: boolean; alreadyMissing: boolean }> {
  if (params.storageBackend === 'R2') {
    const { client, cfg } = getS3Client();
    const existed = await mediaObjectExists(params);
    if (!existed) {
      return { deleted: false, alreadyMissing: true };
    }
    try {
      await client.send(
        new DeleteObjectCommand({
          Bucket: cfg.bucket!,
          Key: params.storageKey,
        })
      );
      return { deleted: true, alreadyMissing: false };
    } catch (err) {
      if (isNotFoundS3Error(err)) {
        return { deleted: false, alreadyMissing: true };
      }
      throw err;
    }
  }

  const localPath = resolveLocalPathForKey(params.storageKey);
  if (!fs.existsSync(localPath)) {
    return { deleted: false, alreadyMissing: true };
  }
  try {
    fs.unlinkSync(localPath);
    return { deleted: true, alreadyMissing: false };
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { deleted: false, alreadyMissing: true };
    }
    throw err;
  }
}

async function bodyToBuffer(body: unknown): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (typeof (body as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray === 'function') {
    const arr = await (body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
    return Buffer.from(arr);
  }
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Buffer | Uint8Array>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function getMediaObjectBuffer(params: {
  storageBackend: StorageBackend;
  storageKey: string;
}): Promise<{ buffer: Buffer; contentType: string | null; sizeBytes: number }> {
  if (params.storageBackend === 'R2') {
    try {
      const { client, cfg } = getS3Client();
      const out = await client.send(
        new GetObjectCommand({
          Bucket: cfg.bucket!,
          Key: params.storageKey,
        })
      );
      const buffer = await bodyToBuffer(out.Body);
      return {
        buffer,
        contentType: out.ContentType || null,
        sizeBytes: buffer.length,
      };
    } catch (err) {
      if (isNotFoundS3Error(err)) {
        throw new MediaObjectMissingError(`R2 object "${params.storageKey}" not found.`);
      }
      throw err;
    }
  }

  const localPath = resolveLocalPathForKey(params.storageKey);
  if (!fs.existsSync(localPath)) {
    throw new MediaObjectMissingError(`Local file "${params.storageKey}" is missing from UPLOAD_DIR.`);
  }
  const buffer = fs.readFileSync(localPath);
  return {
    buffer,
    contentType: null,
    sizeBytes: buffer.length,
  };
}

/**
 * Materializes a media object to a local file path for FFmpeg/ffprobe processing.
 * For LOCAL assets, returns the existing read-only path (cleanup is a no-op).
 * For R2 assets, downloads to an isolated temp file and deletes it in cleanup().
 */
export async function materializeMediaToTempFile(params: {
  storageBackend: StorageBackend;
  storageKey: string;
  fileName: string;
}): Promise<{ filePath: string; cleanup: () => void }> {
  if (params.storageBackend === 'LOCAL') {
    const localPath = resolveLocalPathForKey(params.storageKey);
    if (!fs.existsSync(localPath)) {
      throw new MediaObjectMissingError(`Local file "${params.storageKey}" is missing from UPLOAD_DIR.`);
    }
    return { filePath: localPath, cleanup: () => {} };
  }

  const { buffer } = await getMediaObjectBuffer(params);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rupa-r2-tmp-'));
  const safeExt = path.extname(params.fileName || params.storageKey) || '.bin';
  const filePath = path.join(tmpDir, `media${safeExt}`);
  fs.writeFileSync(filePath, buffer);
  return {
    filePath,
    cleanup: () => {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      } catch {
        // ignore temp cleanup delay
      }
    },
  };
}

/**
 * Issues a short-lived presigned HTTPS GET URL directly from private Cloudflare R2.
 */
export async function createPresignedR2GetUrl(params: {
  storageKey: string;
  expiresInSeconds?: number;
  responseContentType?: string;
}): Promise<
  | { ok: true; url: string; expiresAt: Date }
  | { ok: false; errorCode: string; errorMessage: string }
> {
  try {
    const { client, cfg } = getS3Client();
    const ttl = Math.max(60, Math.min(3600, params.expiresInSeconds ?? cfg.signedUrlTtlSeconds));
    const cmd = new GetObjectCommand({
      Bucket: cfg.bucket!,
      Key: params.storageKey,
      ...(params.responseContentType ? { ResponseContentType: params.responseContentType } : {}),
    });
    const url = await getSignedUrl(client, cmd, { expiresIn: ttl });
    if (process.env.NODE_ENV !== 'test' && !url.startsWith('https://')) {
      return {
        ok: false,
        errorCode: 'R2_HTTPS_ENDPOINT_REQUIRED',
        errorMessage:
          'Cloudflare R2 endpoint must use HTTPS in production so publishing providers can fetch presigned media URLs.',
      };
    }
    return {
      ok: true,
      url,
      expiresAt: new Date(Date.now() + ttl * 1000),
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'R2_PRESIGN_FAILED',
      errorMessage: err instanceof Error ? err.message : 'Could not presign R2 media URL.',
    };
  }
}

export function isNativeJpegAsset(mimeType: string | null, fileName: string): boolean {
  const ext = path.extname(fileName || '').toLowerCase();
  return mimeType === 'image/jpeg' || mimeType === 'image/jpg' || ext === '.jpg' || ext === '.jpeg';
}

/**
 * Issues a short-lived HTTPS download URL for an external publishing provider (Meta IG/FB):
 * - When stored in private R2 and already provider-compatible (native JPEG, Facebook photo, or MP4 Reel),
 *   issues a direct short-lived presigned Cloudflare R2 HTTPS GET URL (no public bucket needed!).
 * - When Instagram requires PNG/WebP -> JPEG transcoding (or asset is still LOCAL), issues Rupa's
 *   short-lived HMAC-signed HTTPS endpoint (/api/media/signed/:assetId?fmt=jpeg) which reads from R2/local
 *   and transcodes on the fly.
 */
export async function createProviderMediaDownloadUrl(params: {
  assetId: string;
  workspaceId: string;
  platformId?: string;
  storageBackend: StorageBackend;
  storageKey: string;
  mimeType: string | null;
  fileName: string;
  requireJpeg: boolean;
  ttlSeconds?: number;
}): Promise<
  | { ok: true; url: string; expiresAt: Date; deliveryMode: 'r2_presigned' | 'rupa_signed_proxy' }
  | { ok: false; errorCode: string; errorMessage: string }
> {
  const isInstagram = params.platformId?.toUpperCase() === 'INSTAGRAM' || params.requireJpeg;
  const igDeliveryMode = (process.env.INSTAGRAM_MEDIA_DELIVERY_MODE || 'rupa_signed_proxy')
    .trim()
    .toLowerCase();

  // Instagram Graph API crawlers frequently return error 9004 on direct Cloudflare R2 S3 API
  // presigned URLs (e.g. SigV4 GET-only URLs rejecting HEAD probes or query-param stripping).
  // Route Instagram media (including native JPEGs) through Rupa's signed HTTPS media endpoint
  // (/api/media/signed/:assetId/image.jpg), which reads from the private R2 bucket server-side,
  // supports both HEAD and GET, and serves normalized baseline sRGB JPEG.
  const forceRupaSignedProxy = isInstagram && igDeliveryMode !== 'r2_presigned';
  const needsTranscode = params.requireJpeg && !isNativeJpegAsset(params.mimeType, params.fileName);

  if (params.storageBackend === 'R2' && !needsTranscode && !forceRupaSignedProxy) {
    const presigned = await createPresignedR2GetUrl({
      storageKey: params.storageKey,
      expiresInSeconds: params.ttlSeconds,
    });
    if (!presigned.ok) return presigned;
    return { ...presigned, deliveryMode: 'r2_presigned' };
  }

  const signed = createSignedMediaUrl({
    assetId: params.assetId,
    workspaceId: params.workspaceId,
    ttlSeconds: params.ttlSeconds ?? 900,
    asJpeg: params.requireJpeg,
    fileName: params.fileName,
  });
  if (!signed.ok) return signed;
  return { ...signed, deliveryMode: 'rupa_signed_proxy' };
}
