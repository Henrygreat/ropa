export const INSTAGRAM_DOWNLOAD_FRIENDLY_ERROR = "Instagram couldn’t download the image";

const SIGNED_URL_REGEX =
  /https?:\/\/[^\s"'<>)]*(?:X-Amz-Signature|X-Amz-Credential|X-Amz-Algorithm|X-Amz-Security-Token|r2\.cloudflarestorage\.com|\/api\/media\/signed\/|[?&]sig=|[?&]signature=|[?&]access_token=)[^\s"'<>)]*/gi;

const TOKEN_PARAM_REGEX =
  /([?&](?:X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token|sig|signature|access_token)=)[^&\s"'<>)]+/gi;

/**
 * Redacts presigned R2/S3 URLs, Rupa signed media URLs, and sensitive signature query params
 * from error messages before storage or UI display.
 */
export function redactSignedUrls(input: string | null | undefined): string | null {
  if (!input) return input ?? null;
  return input
    .replace(SIGNED_URL_REGEX, '[redacted media URL]')
    .replace(TOKEN_PARAM_REGEX, '$1[redacted]');
}

export function isInstagramMediaDownloadError(params: {
  platformId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  metaCode?: number;
  metaSubcode?: number;
}): boolean {
  const isIg = !params.platformId || params.platformId.toUpperCase() === 'INSTAGRAM';
  if (!isIg) return false;

  const code = (params.errorCode || '').toUpperCase();
  const msg = (params.errorMessage || '').toLowerCase();

  if (
    params.metaCode === 9004 ||
    params.metaCode === 36001 ||
    params.metaSubcode === 2207052 ||
    params.metaSubcode === 2207026 ||
    params.metaSubcode === 2207004
  ) {
    return true;
  }

  if (
    code.startsWith('META_9004') ||
    code.startsWith('META_36001') ||
    code === 'IG_CONTAINER_ERROR' ||
    code === 'IG_CONTAINER_EXPIRED'
  ) {
    return true;
  }

  if (
    msg.includes('only photo or video can be accepted as media type') ||
    msg.includes('media download has failed') ||
    msg.includes('image could not be downloaded') ||
    msg.includes('could not download') ||
    msg.includes('cannot download') ||
    msg.includes('failed to fetch') ||
    msg.includes('media container returned error') ||
    msg.includes('meta code 9004')
  ) {
    return true;
  }

  return false;
}

/**
 * Normalizes provider publish errors before storing in PostgreSQL and before displaying
 * previously stored errors in Calendar & Queue / Queue Jobs.
 */
export function sanitizePublishError(params: {
  platformId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  metaCode?: number;
  metaSubcode?: number;
}): string | null {
  if (!params.errorMessage) return null;
  if (isInstagramMediaDownloadError(params)) {
    return INSTAGRAM_DOWNLOAD_FRIENDLY_ERROR;
  }
  return redactSignedUrls(params.errorMessage);
}
