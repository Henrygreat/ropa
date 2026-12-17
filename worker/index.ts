import 'dotenv/config';
import http from 'node:http';
import os from 'node:os';
import { PlatformId, PrismaClient, PublishJob } from '@prisma/client';
import { decryptSecret } from '../server/crypto.js';
import {
  createProviderMediaDownloadUrl,
  mediaObjectExists,
} from '../server/mediaStorage.js';
import { evaluatePublishEligibility } from '../server/oauthProviders.js';
import {
  DispatchAssetSummary,
  evaluateAutoPublishDispatchSupport,
} from '../server/publishSupport.js';
import { sanitizePublishError } from '../server/errorSanitizer.js';
import { syncAllWorkspacesAnalytics } from '../server/analyticsSync.js';

const prisma = new PrismaClient();
const WORKER_ID = process.env.WORKER_ID || `rupa-worker-${os.hostname()}-${process.pid}`;
const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS || 15000);
const WORKER_CONCURRENCY = Math.max(1, Math.min(20, Number(process.env.WORKER_CONCURRENCY || 5)));
const HEALTH_PORT = Number(process.env.WORKER_HEALTH_PORT || 8090);
const ANALYTICS_SYNC_INTERVAL_MS = Math.max(
  60_000,
  Number(process.env.ANALYTICS_SYNC_INTERVAL_MS || 900_000)
);

let lastPollAt: Date | null = null;
let lastSuccessAt: Date | null = null;
let lastAnalyticsSyncCycleAt = 0;
let lastError: string | null = null;
let jobsProcessed = 0;
let shuttingDown = false;

// Injectable fetch hook strictly for NODE_ENV === 'test' deterministic live-provider pipeline tests
let testWorkerFetchOverride: typeof fetch | null = null;
export function setWorkerFetchForTests(fn: typeof fetch | null) {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('setWorkerFetchForTests may only be used when NODE_ENV === "test".');
  }
  testWorkerFetchOverride = fn;
}

function getWorkerFetch(): typeof fetch {
  if (process.env.NODE_ENV === 'test' && testWorkerFetchOverride) {
    return testWorkerFetchOverride;
  }
  return fetch;
}

function log(
  level: 'info' | 'warn' | 'error',
  message: string,
  meta: Record<string, unknown> = {}
) {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: 'rupa-worker',
      workerId: WORKER_ID,
      level,
      message,
      ...meta,
    })
  );
}

export interface ProviderDispatchParams {
  workspaceId: string;
  platformId: PlatformId;
  formatId: string;
  externalAccountId: string | null;
  accessToken: string;
  caption: string;
  hashtags: string[];
  targetUrl: string | null;
  attachedAssets: DispatchAssetSummary[];
}

export interface ProviderDispatchOutcome {
  kind: 'succeeded' | 'transient_failure' | 'uncertain_outcome' | 'permanent_failure';
  externalPostId?: string;
  externalPostUrl?: string;
  errorCode?: string;
  errorMessage?: string;
}

const META_TRANSIENT_ERROR_CODES = new Set([1, 2, 4, 17, 32, 341, 613, 2207001, 2207003, 2207032]);

function classifyMetaFailure(
  status: number,
  error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string },
  fallbackLabel = 'Meta Graph API rejected publish request',
  platformId?: PlatformId
): ProviderDispatchOutcome {
  const code = error?.code;
  const subcode = error?.error_subcode;
  const rawDetail = error?.error_user_msg || error?.message || fallbackLabel;
  const codeTag = code ? `META_${code}${subcode ? `_${subcode}` : ''}` : `HTTP_${status}`;
  const rawCombined = `${rawDetail} (Meta code ${code ?? status})`;
  const safeMessage =
    sanitizePublishError({
      platformId,
      errorCode: codeTag,
      errorMessage: rawCombined,
      metaCode: code,
      metaSubcode: subcode,
    }) || fallbackLabel;

  if (status === 429 || status >= 500 || (code !== undefined && META_TRANSIENT_ERROR_CODES.has(code))) {
    return {
      kind: 'transient_failure',
      errorCode: codeTag,
      errorMessage: safeMessage,
    };
  }
  return {
    kind: 'permanent_failure',
    errorCode: codeTag,
    errorMessage: safeMessage,
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonSafe(
  httpFetch: typeof fetch,
  url: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; json: Record<string, any>; rawText: string }> {
  const res = await httpFetch(url, init);
  const rawText = await res.text();
  let json: Record<string, any> = {};
  try {
    json = rawText ? (JSON.parse(rawText) as Record<string, any>) : {};
  } catch {
    json = {};
  }
  return { ok: res.ok, status: res.status, json, rawText };
}

/**
 * Dispatches a single approved post to the real provider API using the decrypted server-side token.
 * Distinguishes:
 * - succeeded: confirmed provider post ID & permalink (when exposed)
 * - transient_failure: HTTP 429 / 5xx / transient Meta error before final publish (safe exponential backoff retry)
 * - uncertain_outcome: network timeout/abort during final publish call (flags NEEDS_RECONCILIATION — never blindly retries!)
 * - permanent_failure: HTTP 400/401/403 validation, missing media, unsupported format, or auth failure
 */
export async function dispatchToLiveProvider(
  params: ProviderDispatchParams
): Promise<ProviderDispatchOutcome> {
  const fullCommentary = `${params.caption}${
    params.hashtags.length ? `\n\n${params.hashtags.join(' ')}` : ''
  }`;
  const httpFetch = getWorkerFetch();

  const support = evaluateAutoPublishDispatchSupport({
    platformId: params.platformId,
    formatId: params.formatId,
    attachedAssets: params.attachedAssets,
  });
  if (!support.supported) {
    return {
      kind: 'permanent_failure',
      errorCode: support.code || 'UNSUPPORTED_AUTO_PUBLISH_FORMAT',
      errorMessage: support.reason || `Auto-publishing is not supported for ${params.platformId} (${params.formatId}).`,
    };
  }

  // Verify required media object exists in Cloudflare R2 (or local storage) before calling Meta
  const requiredMediaAsset = support.primaryImageAsset || support.primaryVideoAsset;
  if (support.requiresSignedMediaUrl && requiredMediaAsset) {
    const exists = await mediaObjectExists({
      storageBackend: requiredMediaAsset.storageBackend,
      storageKey: requiredMediaAsset.storageKey,
    });
    if (!exists) {
      return {
        kind: 'permanent_failure',
        errorCode: 'MEDIA_OBJECT_MISSING',
        errorMessage: `Attached media "${requiredMediaAsset.fileName}" is missing from ${requiredMediaAsset.storageBackend} storage (${requiredMediaAsset.storageKey}). Replace the file in Content Bank before retrying.`,
      };
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  let publishAttemptStarted = false;

  try {
    if (params.platformId === 'LINKEDIN') {
      if (!params.externalAccountId) {
        return {
          kind: 'permanent_failure',
          errorCode: 'MISSING_AUTHOR_URN',
          errorMessage: 'LinkedIn account has no verified author URN.',
        };
      }
      publishAttemptStarted = true;
      const res = await httpFetch('https://api.linkedin.com/rest/posts', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
          'Linkedin-Version': '202601',
          'X-Restli-Protocol-Version': '2.0.0',
        },
        body: JSON.stringify({
          author: params.externalAccountId,
          commentary: fullCommentary,
          visibility: 'PUBLIC',
          distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByCreator: false,
        }),
      });
      if (res.ok) {
        const postUrn = res.headers.get('x-restli-id') || `urn:li:share:${Date.now()}`;
        return {
          kind: 'succeeded',
          externalPostId: postUrn,
          externalPostUrl: `https://www.linkedin.com/feed/update/${encodeURIComponent(postUrn)}`,
        };
      }
      const errText = await res.text();
      if (res.status === 429 || res.status >= 500) {
        return {
          kind: 'transient_failure',
          errorCode: `HTTP_${res.status}`,
          errorMessage: errText.slice(0, 300),
        };
      }
      return {
        kind: 'permanent_failure',
        errorCode: `HTTP_${res.status}`,
        errorMessage: errText.slice(0, 300),
      };
    }

    if (params.platformId === 'FACEBOOK') {
      if (!params.externalAccountId) {
        return {
          kind: 'permanent_failure',
          errorCode: 'MISSING_PAGE_ID',
          errorMessage: 'Facebook account has no verified Page ID.',
        };
      }

      if (support.primaryVideoAsset) {
        const signed = await createProviderMediaDownloadUrl({
          assetId: support.primaryVideoAsset.id,
          workspaceId: params.workspaceId,
          storageBackend: support.primaryVideoAsset.storageBackend,
          storageKey: support.primaryVideoAsset.storageKey,
          mimeType: support.primaryVideoAsset.mimeType,
          fileName: support.primaryVideoAsset.fileName,
          platformId: params.platformId,
          requireJpeg: false,
          ttlSeconds: 900,
        });
        if (!signed.ok) {
          return {
            kind: 'permanent_failure',
            errorCode: signed.errorCode,
            errorMessage: signed.errorMessage,
          };
        }
        const form = new URLSearchParams({
          file_url: signed.url,
          description: fullCommentary,
          published: 'true',
          access_token: params.accessToken,
        });
        publishAttemptStarted = true;
        const vidRes = await fetchJsonSafe(
          httpFetch,
          `https://graph.facebook.com/v21.0/${encodeURIComponent(params.externalAccountId)}/videos`,
          { method: 'POST', body: form, signal: controller.signal }
        );
        const videoId = String(vidRes.json.id || '');
        if (!vidRes.ok || !videoId) {
          return classifyMetaFailure(
            vidRes.status,
            vidRes.json.error,
            'Facebook Page video publish failed',
            'FACEBOOK'
          );
        }
        return {
          kind: 'succeeded',
          externalPostId: videoId,
          externalPostUrl: `https://www.facebook.com/${params.externalAccountId}/videos/${videoId}`,
        };
      }

      if (support.primaryImageAsset) {
        const signed = await createProviderMediaDownloadUrl({
          assetId: support.primaryImageAsset.id,
          workspaceId: params.workspaceId,
          storageBackend: support.primaryImageAsset.storageBackend,
          storageKey: support.primaryImageAsset.storageKey,
          mimeType: support.primaryImageAsset.mimeType,
          fileName: support.primaryImageAsset.fileName,
          platformId: params.platformId,
          requireJpeg: false,
          ttlSeconds: 900,
        });
        if (!signed.ok) {
          return {
            kind: 'permanent_failure',
            errorCode: signed.errorCode,
            errorMessage: signed.errorMessage,
          };
        }

        const photoCaption = params.targetUrl
          ? `${fullCommentary}\n\n${params.targetUrl}`
          : fullCommentary;
        const form = new URLSearchParams({
          url: signed.url,
          caption: photoCaption,
          published: 'true',
          access_token: params.accessToken,
        });
        publishAttemptStarted = true;
        const photoRes = await fetchJsonSafe(
          httpFetch,
          `https://graph.facebook.com/v21.0/${encodeURIComponent(params.externalAccountId)}/photos`,
          { method: 'POST', body: form, signal: controller.signal }
        );
        const postId = String(photoRes.json.post_id || photoRes.json.id || '');
        if (!photoRes.ok || !postId) {
          return classifyMetaFailure(
            photoRes.status,
            photoRes.json.error,
            'Facebook Page photo publish failed',
            'FACEBOOK'
          );
        }

        // Best-effort permalink lookup so Calendar & Queue shows the canonical View Live Post link
        let permalinkUrl = `https://www.facebook.com/${postId}`;
        try {
          const linkRes = await fetchJsonSafe(
            httpFetch,
            `https://graph.facebook.com/v21.0/${encodeURIComponent(
              postId
            )}?fields=permalink_url&access_token=${encodeURIComponent(params.accessToken)}`,
            { method: 'GET', signal: controller.signal }
          );
          if (linkRes.ok && typeof linkRes.json.permalink_url === 'string') {
            permalinkUrl = linkRes.json.permalink_url;
          }
        } catch {
          // Non-fatal: keep fallback Facebook post URL
        }

        return {
          kind: 'succeeded',
          externalPostId: postId,
          externalPostUrl: permalinkUrl,
        };
      }

      const form = new URLSearchParams({
        message: fullCommentary,
        access_token: params.accessToken,
      });
      if (params.targetUrl) form.set('link', params.targetUrl);
      publishAttemptStarted = true;
      const feedRes = await fetchJsonSafe(
        httpFetch,
        `https://graph.facebook.com/v21.0/${encodeURIComponent(params.externalAccountId)}/feed`,
        { method: 'POST', body: form, signal: controller.signal }
      );
      if (feedRes.ok && typeof feedRes.json.id === 'string') {
        const postId = feedRes.json.id;
        let permalinkUrl = `https://www.facebook.com/${postId}`;
        try {
          const linkRes = await fetchJsonSafe(
            httpFetch,
            `https://graph.facebook.com/v21.0/${encodeURIComponent(
              postId
            )}?fields=permalink_url&access_token=${encodeURIComponent(params.accessToken)}`,
            { method: 'GET', signal: controller.signal }
          );
          if (linkRes.ok && typeof linkRes.json.permalink_url === 'string') {
            permalinkUrl = linkRes.json.permalink_url;
          }
        } catch {
          // Non-fatal
        }
        return {
          kind: 'succeeded',
          externalPostId: postId,
          externalPostUrl: permalinkUrl,
        };
      }
      return classifyMetaFailure(
        feedRes.status,
        feedRes.json.error,
        'Facebook Page feed publish failed',
        'FACEBOOK'
      );
    }

    if (params.platformId === 'INSTAGRAM') {
      if (!params.externalAccountId) {
        return {
          kind: 'permanent_failure',
          errorCode: 'MISSING_IG_ACCOUNT_ID',
          errorMessage: 'Instagram account has no verified Instagram Business/Creator User ID.',
        };
      }
      if (!support.primaryImageAsset && !support.primaryVideoAsset) {
        return {
          kind: 'permanent_failure',
          errorCode: 'MISSING_IMAGE_ASSET',
          errorMessage: 'Instagram publishing requires 1 attached image or 1 vertical MP4 Reel video.',
        };
      }

      const isReelVideo = Boolean(support.primaryVideoAsset);
      const targetAsset = support.primaryVideoAsset || support.primaryImageAsset!;

      // Issue short-lived HTTPS download URL.
      // For Instagram, defaults to Rupa's signed HTTPS media proxy (`/api/media/signed/:id/image.jpg`)
      // backed by private Cloudflare R2 so Meta's crawler gets clean 200 baseline JPEG on both HEAD & GET
      // while R2 remains strictly private.
      const signed = await createProviderMediaDownloadUrl({
        assetId: targetAsset.id,
        workspaceId: params.workspaceId,
        storageBackend: targetAsset.storageBackend,
        storageKey: targetAsset.storageKey,
        mimeType: targetAsset.mimeType,
        fileName: targetAsset.fileName,
        platformId: params.platformId,
        requireJpeg: !isReelVideo,
        ttlSeconds: 900,
      });
      if (!signed.ok) {
        return {
          kind: 'permanent_failure',
          errorCode: signed.errorCode,
          errorMessage: signed.errorMessage,
        };
      }

      // Step 1: Create Instagram Media Container (Image or REELS video)
      const containerForm = new URLSearchParams(
        isReelVideo
          ? {
              media_type: 'REELS',
              video_url: signed.url,
              caption: fullCommentary,
              access_token: params.accessToken,
            }
          : {
              image_url: signed.url,
              caption: fullCommentary,
              access_token: params.accessToken,
            }
      );
      const containerRes = await fetchJsonSafe(
        httpFetch,
        `https://graph.facebook.com/v21.0/${encodeURIComponent(params.externalAccountId)}/media`,
        { method: 'POST', body: containerForm, signal: controller.signal }
      );
      const creationId =
        typeof containerRes.json.id === 'string' ? containerRes.json.id : '';
      if (!containerRes.ok || !creationId) {
        return classifyMetaFailure(
          containerRes.status,
          containerRes.json.error,
          'Instagram media container creation failed',
          'INSTAGRAM'
        );
      }

      // Step 2: Check Container Processing Status until FINISHED
      const maxStatusPolls = 10;
      const pollDelayMs = process.env.NODE_ENV === 'test' ? 10 : 1500;
      let containerReady = false;
      let lastContainerStatus = 'IN_PROGRESS';

      for (let attempt = 0; attempt < maxStatusPolls; attempt += 1) {
        const statusRes = await fetchJsonSafe(
          httpFetch,
          `https://graph.facebook.com/v21.0/${encodeURIComponent(
            creationId
          )}?fields=status_code,status&access_token=${encodeURIComponent(params.accessToken)}`,
          { method: 'GET', signal: controller.signal }
        );
        if (!statusRes.ok) {
          return classifyMetaFailure(
            statusRes.status,
            statusRes.json.error,
            'Failed checking Instagram media container status',
            'INSTAGRAM'
          );
        }

        const statusCode = String(statusRes.json.status_code || 'FINISHED').toUpperCase();
        lastContainerStatus = statusCode;

        if (statusCode === 'FINISHED' || statusCode === 'PUBLISHED') {
          containerReady = true;
          break;
        }
        if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
          const rawDetail =
            typeof statusRes.json.status === 'string' && statusRes.json.status
              ? statusRes.json.status
              : `Meta media container returned ${statusCode}.`;
          const errorCode = `IG_CONTAINER_${statusCode}`;
          return {
            kind: 'permanent_failure',
            errorCode,
            errorMessage:
              sanitizePublishError({
                platformId: 'INSTAGRAM',
                errorCode,
                errorMessage: rawDetail,
              }) || "Instagram couldn’t download the image",
          };
        }

        if (attempt < maxStatusPolls - 1) {
          await sleep(pollDelayMs);
        }
      }

      if (!containerReady) {
        return {
          kind: 'transient_failure',
          errorCode: 'IG_CONTAINER_NOT_READY',
          errorMessage: `Instagram media container ${creationId} stayed in "${lastContainerStatus}" after ${maxStatusPolls} checks. Will retry automatically.`,
        };
      }

      // Step 3: Publish the verified container
      publishAttemptStarted = true;
      const publishForm = new URLSearchParams({
        creation_id: creationId,
        access_token: params.accessToken,
      });
      const publishRes = await fetchJsonSafe(
        httpFetch,
        `https://graph.facebook.com/v21.0/${encodeURIComponent(
          params.externalAccountId
        )}/media_publish`,
        { method: 'POST', body: publishForm, signal: controller.signal }
      );
      const publishedMediaId =
        typeof publishRes.json.id === 'string' ? publishRes.json.id : '';
      if (!publishRes.ok || !publishedMediaId) {
        return classifyMetaFailure(
          publishRes.status,
          publishRes.json.error,
          'Instagram media_publish failed',
          'INSTAGRAM'
        );
      }

      // Step 4: Retrieve canonical Instagram permalink
      let permalink: string | undefined;
      try {
        const permalinkRes = await fetchJsonSafe(
          httpFetch,
          `https://graph.facebook.com/v21.0/${encodeURIComponent(
            publishedMediaId
          )}?fields=id,permalink&access_token=${encodeURIComponent(params.accessToken)}`,
          { method: 'GET', signal: controller.signal }
        );
        if (permalinkRes.ok && typeof permalinkRes.json.permalink === 'string') {
          permalink = permalinkRes.json.permalink;
        }
      } catch {
        // Non-fatal: post is already confirmed published with publishedMediaId
      }

      return {
        kind: 'succeeded',
        externalPostId: publishedMediaId,
        externalPostUrl: permalink,
      };
    }

    return {
      kind: 'permanent_failure',
      errorCode: 'UNSUPPORTED_AUTO_PUBLISH_PLATFORM',
      errorMessage: `${params.platformId} live auto-publishing is not enabled yet. Use Manual Handoff.`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error during provider call';
    if (!publishAttemptStarted) {
      // Failed before final publish call was sent -> safe transient failure
      return {
        kind: 'transient_failure',
        errorCode: 'NETWORK_ERROR_BEFORE_PUBLISH',
        errorMessage: `Network error before provider publish call (${message}). Safe to retry.`,
      };
    }
    // AbortError or mid-flight socket reset during publish leaves provider state unknown -> NEEDS_RECONCILIATION
    return {
      kind: 'uncertain_outcome',
      errorCode: 'UNCERTAIN_NETWORK_OUTCOME',
      errorMessage: `Provider call outcome uncertain (${message}). Reconcile on platform before retrying to prevent duplicates.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Atomically claims due jobs using PostgreSQL FOR UPDATE SKIP LOCKED so concurrent workers
 * can never claim or execute the same publishing job twice.
 */
export async function claimDueJobs(
  db: PrismaClient,
  workerId: string,
  limit = WORKER_CONCURRENCY
): Promise<PublishJob[]> {
  return db.$queryRaw<PublishJob[]>`
    UPDATE "PublishJob"
    SET "status" = 'CLAIMED'::"PublishJobStatus",
        "lockedAt" = NOW(),
        "lockedBy" = ${workerId},
        "attempts" = "attempts" + 1,
        "updatedAt" = NOW()
    WHERE "id" IN (
      SELECT "id"
      FROM "PublishJob"
      WHERE "status" IN ('QUEUED'::"PublishJobStatus", 'RETRY_SCHEDULED'::"PublishJobStatus")
        AND "nextAttemptAt" <= NOW()
      ORDER BY "nextAttemptAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *;
  `;
}

/**
 * Processes one claimed PublishJob with strict pre-dispatch checks:
 * - Re-reads variant approval + contentVersion right before provider dispatch!
 * - Re-checks account connectionState === CONNECTED && autoPublishEnabled === true!
 * - Always keeps ChannelVariant.status in sync so a cancelled/blocked job NEVER leaves a post falsely marked Scheduled!
 */
export async function processClaimedJob(
  db: PrismaClient,
  job: PublishJob,
  dispatcher: (params: ProviderDispatchParams) => Promise<ProviderDispatchOutcome> = dispatchToLiveProvider
): Promise<{ finalStatus: string; reason?: string }> {
  const variant = await db.channelVariant.findUnique({
    where: { id: job.variantId },
    include: { account: true },
  });

  if (!variant) {
    await db.publishJob.update({
      where: { id: job.id },
      data: {
        status: 'CANCELLED',
        lastErrorCode: 'VARIANT_DELETED',
        lastErrorMessage: 'Variant no longer exists.',
        lockedAt: null,
        lockedBy: null,
      },
    });
    return { finalStatus: 'CANCELLED', reason: 'VARIANT_DELETED' };
  }

  // CRITICAL SAFETY RECHECK: archived drafts or revoked/edited versions must NEVER dispatch
  if (
    variant.status === 'ARCHIVED' ||
    !variant.encifApproved ||
    variant.approvedVersion !== job.expectedContentVersion ||
    variant.contentVersion !== job.expectedContentVersion
  ) {
    const reason =
      variant.status === 'ARCHIVED'
        ? 'Draft was archived before dispatch.'
        : `Approval revoked or content edited (expected approved v${job.expectedContentVersion}, current v${variant.contentVersion}, approvedVersion=${variant.approvedVersion ?? 'none'}).`;
    const errCode =
      variant.status === 'ARCHIVED' ? 'VARIANT_ARCHIVED' : 'APPROVAL_VERSION_MISMATCH';
    await db.$transaction([
      db.publishJob.update({
        where: { id: job.id },
        data: {
          status: 'CANCELLED',
          lastErrorCode: errCode,
          lastErrorMessage: reason,
          lockedAt: null,
          lockedBy: null,
        },
      }),
      ...(variant.status === 'SCHEDULED'
        ? [
            db.channelVariant.update({
              where: { id: variant.id },
              data: {
                status: 'DRAFT',
                lastErrorCode: errCode,
                lastErrorDetail: reason,
              },
            }),
          ]
        : []),
    ]);
    return { finalStatus: 'CANCELLED', reason };
  }

  const eligibility = evaluatePublishEligibility(variant.account);
  if (!eligibility.eligibleForAutoPublish || !variant.account.encryptedAccessToken) {
    const reason = !variant.account.encryptedAccessToken
      ? 'No encrypted OAuth access token stored for this account. Reconnect the account in Channels.'
      : eligibility.reasons.join(' ');
    await db.$transaction([
      db.publishJob.update({
        where: { id: job.id },
        data: {
          status: 'CANCELLED',
          lastErrorCode: 'ACCOUNT_NOT_ELIGIBLE',
          lastErrorMessage: reason,
          lockedAt: null,
          lockedBy: null,
        },
      }),
      db.channelVariant.update({
        where: { id: variant.id },
        data: {
          status: 'FAILED',
          lastAttemptAt: new Date(),
          lastErrorCode: 'ACCOUNT_NOT_ELIGIBLE',
          lastErrorDetail: reason,
        },
      }),
    ]);
    return { finalStatus: 'CANCELLED', reason };
  }

  // Load workspace-scoped attached assets for media-capable providers (Instagram, Facebook)
  const attachedAssets = variant.assetIds.length
    ? await db.contentAsset.findMany({
        where: { workspaceId: variant.workspaceId, id: { in: variant.assetIds } },
        select: {
          id: true,
          mediaType: true,
          mimeType: true,
          storageBackend: true,
          storageKey: true,
          storageStatus: true,
          fileName: true,
        },
      })
    : [];

  let accessToken: string;
  try {
    accessToken = decryptSecret(variant.account.encryptedAccessToken);
  } catch (err) {
    const reason =
      'Failed to decrypt provider OAuth token. Confirm web and worker share the exact same TOKEN_ENCRYPTION_KEY.';
    await db.$transaction([
      db.publishJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          lastErrorCode: 'TOKEN_DECRYPT_FAILED',
          lastErrorMessage: reason,
          lockedAt: null,
          lockedBy: null,
        },
      }),
      db.channelVariant.update({
        where: { id: variant.id },
        data: {
          status: 'FAILED',
          lastAttemptAt: new Date(),
          lastErrorCode: 'TOKEN_DECRYPT_FAILED',
          lastErrorDetail: reason,
        },
      }),
    ]);
    return {
      finalStatus: 'FAILED',
      reason: err instanceof Error ? err.message : reason,
    };
  }

  const outcome = await dispatcher({
    workspaceId: variant.workspaceId,
    platformId: variant.platformId,
    formatId: variant.formatId,
    externalAccountId: variant.account.externalAccountId,
    accessToken,
    caption: variant.caption,
    hashtags: variant.hashtags,
    targetUrl: variant.targetUrl,
    attachedAssets,
  });

  if (outcome.kind === 'succeeded') {
    const now = new Date();
    await db.$transaction([
      db.publishJob.update({
        where: { id: job.id },
        data: {
          status: 'SUCCEEDED',
          externalPostId: outcome.externalPostId,
          externalPostUrl: outcome.externalPostUrl,
          completedAt: now,
          lastErrorCode: null,
          lastErrorMessage: null,
          lockedAt: null,
          lockedBy: null,
        },
      }),
      db.channelVariant.update({
        where: { id: variant.id },
        data: {
          status: 'PUBLISHED_AUTO',
          publishedAt: now,
          externalPostId: outcome.externalPostId,
          externalPostUrl: outcome.externalPostUrl,
          lastAttemptAt: now,
          attemptCount: { increment: 1 },
          lastErrorCode: null,
          lastErrorDetail: null,
        },
      }),
    ]);
    return { finalStatus: 'SUCCEEDED' };
  }

  const sanitizedOutcomeMessage = sanitizePublishError({
    platformId: variant.platformId,
    errorCode: outcome.errorCode,
    errorMessage: outcome.errorMessage,
  });

  if (outcome.kind === 'uncertain_outcome') {
    await db.$transaction([
      db.publishJob.update({
        where: { id: job.id },
        data: {
          status: 'NEEDS_RECONCILIATION',
          uncertainOutcome: true,
          lastErrorCode: outcome.errorCode,
          lastErrorMessage: sanitizedOutcomeMessage,
          lockedAt: null,
          lockedBy: null,
        },
      }),
      db.channelVariant.update({
        where: { id: variant.id },
        data: {
          status: 'FAILED',
          lastAttemptAt: new Date(),
          attemptCount: { increment: 1 },
          lastErrorCode: outcome.errorCode,
          lastErrorDetail: sanitizedOutcomeMessage,
        },
      }),
    ]);
    return { finalStatus: 'NEEDS_RECONCILIATION', reason: sanitizedOutcomeMessage || undefined };
  }

  if (outcome.kind === 'transient_failure' && job.attempts < job.maxAttempts) {
    const backoffSeconds = Math.min(3600, Math.pow(2, job.attempts) * 30);
    const nextAttemptAt = new Date(Date.now() + backoffSeconds * 1000);
    const retryMsg = `${sanitizedOutcomeMessage || 'Temporary provider error'} (retry ${job.attempts}/${job.maxAttempts} at ${nextAttemptAt.toISOString()})`;
    await db.$transaction([
      db.publishJob.update({
        where: { id: job.id },
        data: {
          status: 'RETRY_SCHEDULED',
          nextAttemptAt,
          lastErrorCode: outcome.errorCode,
          lastErrorMessage: retryMsg,
          lockedAt: null,
          lockedBy: null,
        },
      }),
      db.channelVariant.update({
        where: { id: variant.id },
        data: {
          lastAttemptAt: new Date(),
          attemptCount: { increment: 1 },
          lastErrorCode: outcome.errorCode,
          lastErrorDetail: retryMsg,
        },
      }),
    ]);
    return { finalStatus: 'RETRY_SCHEDULED', reason: sanitizedOutcomeMessage || undefined };
  }

  // Permanent failure or retries exhausted
  await db.$transaction([
    db.publishJob.update({
      where: { id: job.id },
      data: {
        status: 'FAILED',
        lastErrorCode: outcome.errorCode,
        lastErrorMessage: sanitizedOutcomeMessage,
        lockedAt: null,
        lockedBy: null,
      },
    }),
    db.channelVariant.update({
      where: { id: variant.id },
      data: {
        status: 'FAILED',
        lastAttemptAt: new Date(),
        attemptCount: { increment: 1 },
        lastErrorCode: outcome.errorCode,
        lastErrorDetail: sanitizedOutcomeMessage,
      },
    }),
  ]);
  return { finalStatus: 'FAILED', reason: sanitizedOutcomeMessage || undefined };
}

export async function runSinglePollCycle(
  db: PrismaClient = prisma,
  workerId: string = WORKER_ID,
  dispatcher: (params: ProviderDispatchParams) => Promise<ProviderDispatchOutcome> = dispatchToLiveProvider
) {
  const pollTime = new Date();
  lastPollAt = pollTime;
  try {
    const claimed = await claimDueJobs(db, workerId, WORKER_CONCURRENCY);
    for (const job of claimed) {
      const result = await processClaimedJob(db, job, dispatcher);
      jobsProcessed += 1;
      log('info', 'Processed publish job', {
        jobId: job.id,
        variantId: job.variantId,
        platformId: job.platformId,
        finalStatus: result.finalStatus,
        reason: result.reason,
      });
    }
    lastSuccessAt = new Date();
    lastError = null;

    // Periodically sync live Facebook/Instagram post metrics without blocking or failing publish polls
    if (
      process.env.NODE_ENV !== 'test' &&
      Date.now() - lastAnalyticsSyncCycleAt >= ANALYTICS_SYNC_INTERVAL_MS
    ) {
      lastAnalyticsSyncCycleAt = Date.now();
      syncAllWorkspacesAnalytics(db)
        .then((summary) => {
          if (summary.workspacesChecked > 0) {
            log('info', 'Completed scheduled analytics sync', summary);
          }
        })
        .catch((err) => {
          log('warn', 'Scheduled analytics sync failed', {
            error: err instanceof Error ? err.message : 'Unknown analytics sync error',
          });
        });
    }

    await db.workerHeartbeat.upsert({
      where: { workerId },
      create: {
        workerId,
        status: 'healthy',
        lastPollAt: pollTime,
        lastSuccessAt,
        lastError: null,
        jobsProcessed,
      },
      update: {
        status: 'healthy',
        lastPollAt: pollTime,
        lastSuccessAt,
        lastError: null,
        jobsProcessed,
      },
    });
    return { claimedCount: claimed.length };
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Worker poll failed';
    log('error', 'Worker poll cycle failed', { error: lastError });
    try {
      await db.workerHeartbeat.upsert({
        where: { workerId },
        create: {
          workerId,
          status: 'unhealthy',
          lastPollAt: pollTime,
          lastError,
          jobsProcessed,
        },
        update: {
          status: 'unhealthy',
          lastPollAt: pollTime,
          lastError,
          jobsProcessed,
        },
      });
    } catch {
      // DB itself unreachable
    }
    throw err;
  }
}

/**
 * Starts the durable PostgreSQL polling loop inside the web service when Coolify
 * deploys Rupa as a single Dockerfile container (ENABLE_EMBEDDED_WORKER=true).
 * Uses the exact same FOR UPDATE SKIP LOCKED locking as the standalone worker container.
 */
export function startEmbeddedWorkerLoop(db: PrismaClient, workerIdSuffix = 'embedded') {
  const embeddedId = `rupa-worker-${workerIdSuffix}-${os.hostname()}-${process.pid}`;
  let stopped = false;

  log('info', 'Starting embedded durable publishing worker loop', {
    workerId: embeddedId,
    pollIntervalMs: POLL_INTERVAL_MS,
    concurrency: WORKER_CONCURRENCY,
  });

  runSinglePollCycle(db, embeddedId).catch(() => {});
  const timer = setInterval(() => {
    if (!stopped) {
      runSinglePollCycle(db, embeddedId).catch(() => {});
    }
  }, POLL_INTERVAL_MS);

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('worker/index.ts') ||
    process.argv[1].endsWith('worker\\index.ts') ||
    process.argv[1].endsWith('worker/index.js') ||
    process.argv[1].endsWith('worker\\index.js'));

if (isDirectRun) {
  const server = http.createServer((req, res) => {
    if (req.url === '/healthz') {
      const stale =
        !lastSuccessAt ||
        Date.now() - lastSuccessAt.getTime() > Math.max(60000, POLL_INTERVAL_MS * 4);
      const healthy = !lastError && !stale;
      res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: healthy ? 'ok' : 'unhealthy',
          service: 'rupa-worker',
          workerId: WORKER_ID,
          pollIntervalMs: POLL_INTERVAL_MS,
          lastPollAt,
          lastSuccessAt,
          lastError,
          jobsProcessed,
        })
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(HEALTH_PORT, '0.0.0.0', () => {
    log('info', 'Rupa durable publishing worker started', {
      healthPort: HEALTH_PORT,
      pollIntervalMs: POLL_INTERVAL_MS,
      concurrency: WORKER_CONCURRENCY,
    });
  });

  runSinglePollCycle().catch(() => {});
  const timer = setInterval(() => {
    if (!shuttingDown) runSinglePollCycle().catch(() => {});
  }, POLL_INTERVAL_MS);

  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log('info', `Shutting down on ${signal}`);
    clearInterval(timer);
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
