import 'dotenv/config';
import http from 'node:http';
import os from 'node:os';
import { PrismaClient, PublishJob } from '@prisma/client';
import { decryptSecret } from '../server/crypto.js';
import { evaluatePublishEligibility } from '../server/oauthProviders.js';

const prisma = new PrismaClient();
const WORKER_ID = process.env.WORKER_ID || `rupa-worker-${os.hostname()}-${process.pid}`;
const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_INTERVAL_MS || 15000);
const WORKER_CONCURRENCY = Math.max(1, Math.min(20, Number(process.env.WORKER_CONCURRENCY || 5)));
const HEALTH_PORT = Number(process.env.WORKER_HEALTH_PORT || 8090);

let lastPollAt: Date | null = null;
let lastSuccessAt: Date | null = null;
let lastError: string | null = null;
let jobsProcessed = 0;
let shuttingDown = false;

function log(level: 'info' | 'warn' | 'error', message: string, meta: Record<string, unknown> = {}) {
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

export interface ProviderDispatchOutcome {
  kind: 'succeeded' | 'transient_failure' | 'uncertain_outcome' | 'permanent_failure';
  externalPostId?: string;
  externalPostUrl?: string;
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Dispatches a single approved post to the real provider API using the decrypted server-side token.
 * Distinguishes:
 * - succeeded: confirmed provider post ID
 * - transient_failure: HTTP 429 / 5xx before acceptance (safe for exponential backoff retry)
 * - uncertain_outcome: network timeout/abort after request sent (flags NEEDS_RECONCILIATION — never blindly retries!)
 * - permanent_failure: HTTP 400/401/403 validation or auth failure
 */
async function dispatchToLiveProvider(params: {
  platformId: string;
  externalAccountId: string | null;
  accessToken: string;
  caption: string;
  hashtags: string[];
  targetUrl: string | null;
}): Promise<ProviderDispatchOutcome> {
  const fullCommentary = `${params.caption}${
    params.hashtags.length ? `\n\n${params.hashtags.join(' ')}` : ''
  }`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    if (params.platformId === 'LINKEDIN') {
      if (!params.externalAccountId) {
        return {
          kind: 'permanent_failure',
          errorCode: 'MISSING_AUTHOR_URN',
          errorMessage: 'LinkedIn account has no verified author URN.',
        };
      }
      const res = await fetch('https://api.linkedin.com/rest/posts', {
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
      const form = new URLSearchParams({
        message: fullCommentary,
        access_token: params.accessToken,
      });
      if (params.targetUrl) form.set('link', params.targetUrl);
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(params.externalAccountId)}/feed`,
        { method: 'POST', body: form, signal: controller.signal }
      );
      const json = (await res.json()) as { id?: string; error?: { message?: string; code?: number } };
      if (res.ok && json.id) {
        return {
          kind: 'succeeded',
          externalPostId: json.id,
          externalPostUrl: `https://www.facebook.com/${json.id}`,
        };
      }
      if (res.status === 429 || res.status >= 500) {
        return {
          kind: 'transient_failure',
          errorCode: `HTTP_${res.status}`,
          errorMessage: json.error?.message || 'Meta temporary error',
        };
      }
      return {
        kind: 'permanent_failure',
        errorCode: `HTTP_${res.status}`,
        errorMessage: json.error?.message || 'Meta publish rejected',
      };
    }

    // Instagram & TikTok require publicly reachable media URLs (e.g. S3/R2 signed URL) for container/pull publishing.
    return {
      kind: 'permanent_failure',
      errorCode: 'MEDIA_URL_REQUIRED',
      errorMessage: `${params.platformId} live dispatch requires a publicly accessible HTTPS media URL (configure S3/R2 public/signed URLs for container/video pull).`,
    };
  } catch (err) {
    // AbortError or mid-flight socket reset leaves provider state unknown -> NEEDS_RECONCILIATION
    const message = err instanceof Error ? err.message : 'Network error during provider call';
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
 */
export async function processClaimedJob(
  db: PrismaClient,
  job: PublishJob,
  dispatcher: typeof dispatchToLiveProvider = dispatchToLiveProvider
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
    await db.publishJob.update({
      where: { id: job.id },
      data: {
        status: 'CANCELLED',
        lastErrorCode: variant.status === 'ARCHIVED' ? 'VARIANT_ARCHIVED' : 'APPROVAL_VERSION_MISMATCH',
        lastErrorMessage: reason,
        lockedAt: null,
        lockedBy: null,
      },
    });
    return { finalStatus: 'CANCELLED', reason };
  }

  const eligibility = evaluatePublishEligibility(variant.account);
  if (!eligibility.eligibleForAutoPublish || !variant.account.encryptedAccessToken) {
    const reason = !variant.account.encryptedAccessToken
      ? 'No encrypted OAuth access token stored for this account.'
      : eligibility.reasons.join(' ');
    await db.publishJob.update({
      where: { id: job.id },
      data: {
        status: 'CANCELLED',
        lastErrorCode: 'ACCOUNT_NOT_ELIGIBLE',
        lastErrorMessage: reason,
        lockedAt: null,
        lockedBy: null,
      },
    });
    return { finalStatus: 'CANCELLED', reason };
  }

  const accessToken = decryptSecret(variant.account.encryptedAccessToken);
  const outcome = await dispatcher({
    platformId: variant.platformId,
    externalAccountId: variant.account.externalAccountId,
    accessToken,
    caption: variant.caption,
    hashtags: variant.hashtags,
    targetUrl: variant.targetUrl,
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

  if (outcome.kind === 'uncertain_outcome') {
    await db.$transaction([
      db.publishJob.update({
        where: { id: job.id },
        data: {
          status: 'NEEDS_RECONCILIATION',
          uncertainOutcome: true,
          lastErrorCode: outcome.errorCode,
          lastErrorMessage: outcome.errorMessage,
          lockedAt: null,
          lockedBy: null,
        },
      }),
      db.channelVariant.update({
        where: { id: variant.id },
        data: {
          status: 'FAILED',
          lastAttemptAt: new Date(),
          lastErrorCode: outcome.errorCode,
          lastErrorDetail: outcome.errorMessage,
        },
      }),
    ]);
    return { finalStatus: 'NEEDS_RECONCILIATION', reason: outcome.errorMessage };
  }

  if (outcome.kind === 'transient_failure' && job.attempts < job.maxAttempts) {
    const backoffSeconds = Math.min(3600, Math.pow(2, job.attempts) * 30);
    const nextAttemptAt = new Date(Date.now() + backoffSeconds * 1000);
    await db.publishJob.update({
      where: { id: job.id },
      data: {
        status: 'RETRY_SCHEDULED',
        nextAttemptAt,
        lastErrorCode: outcome.errorCode,
        lastErrorMessage: `${outcome.errorMessage} (retry ${job.attempts}/${job.maxAttempts} at ${nextAttemptAt.toISOString()})`,
        lockedAt: null,
        lockedBy: null,
      },
    });
    return { finalStatus: 'RETRY_SCHEDULED', reason: outcome.errorMessage };
  }

  // Permanent failure or retries exhausted
  await db.$transaction([
    db.publishJob.update({
      where: { id: job.id },
      data: {
        status: 'FAILED',
        lastErrorCode: outcome.errorCode,
        lastErrorMessage: outcome.errorMessage,
        lockedAt: null,
        lockedBy: null,
      },
    }),
    db.channelVariant.update({
      where: { id: variant.id },
      data: {
        status: 'FAILED',
        lastAttemptAt: new Date(),
        lastErrorCode: outcome.errorCode,
        lastErrorDetail: outcome.errorMessage,
      },
    }),
  ]);
  return { finalStatus: 'FAILED', reason: outcome.errorMessage };
}

export async function runSinglePollCycle(
  db: PrismaClient = prisma,
  workerId: string = WORKER_ID,
  dispatcher: typeof dispatchToLiveProvider = dispatchToLiveProvider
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
      });
    }
    lastSuccessAt = new Date();
    lastError = null;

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
