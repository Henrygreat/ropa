import { adapterRegistry } from '../adapters/registry';
import { RupaAppState } from '../data/demoSeed';
import { ChannelVariant, PlatformId } from '../types/rupa';

export interface QueueRunSummary {
  succeeded: number;
  manualHandoff: number;
  failed: number;
  skippedDuplicate: number;
  blockedByApproval: number;
  blockedByProduction: number;
}

/**
 * Executes independent per-account publishing for the specified variant IDs.
 * Guarantees:
 * 1. Mandatory ENCIF final approval before any live dispatch.
 * 2. Fault isolation: a failure on one channel never aborts other accounts.
 * 3. Idempotency: if an idempotencyKey already exists in publishedIdempotencyLedger,
 *    retrying NEVER publishes a duplicate post.
 * 4. Automatic routing to Manual Handoff for accounts without auto-publish permissions.
 */
export function executeIndependentPublishingQueue(
  state: RupaAppState,
  targetVariantIds: string[]
): { nextState: RupaAppState; summary: QueueRunSummary } {
  const summary: QueueRunSummary = {
    succeeded: 0,
    manualHandoff: 0,
    failed: 0,
    skippedDuplicate: 0,
    blockedByApproval: 0,
    blockedByProduction: 0,
  };

  const nowIso = new Date().toISOString();
  const nextLedger = { ...state.publishedIdempotencyLedger };
  const newLogs = [...state.queueLogs];

  const pushLog = (level: 'info' | 'success' | 'warning' | 'error', message: string) => {
    newLogs.unshift({
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowIso,
      level,
      message,
    });
  };

  const nextVariants: ChannelVariant[] = state.variants.map((variant) => {
    if (!targetVariantIds.includes(variant.id)) return variant;

    const account = state.accounts.find((a) => a.id === variant.accountId);
    if (!account) return variant;

    const adapter = adapterRegistry.get(variant.platformId);
    const attachedAssets = state.assets.filter((a) => variant.assetIds.includes(a.id));
    const validation = adapter.validateVariant(variant, account, attachedAssets);

    // Gate 1: ENCIF Final Approval is mandatory
    if (!variant.encifApproved) {
      summary.blockedByApproval += 1;
      pushLog(
        'warning',
        `Blocked [${adapter.name} · ${account.displayName}]: ENCIF final approval is required before publishing.`
      );
      return variant;
    }

    // Gate 2: Production blockers prevent scheduling/publishing
    if (!validation.isValidForScheduling) {
      summary.blockedByProduction += 1;
      pushLog(
        'warning',
        `Blocked [${adapter.name} · ${account.displayName}]: ${validation.errors[0]}`
      );
      return {
        ...variant,
        status: 'needs_production',
        productionFlags: validation.productionFlags,
      };
    }

    // Gate 3: Idempotency check (prevents duplicate posts on retry!)
    const existingRecord = nextLedger[variant.queue.idempotencyKey];
    if (existingRecord) {
      summary.skippedDuplicate += 1;
      pushLog(
        'info',
        `Idempotency guard [${adapter.name} · ${account.displayName}]: key ${variant.queue.idempotencyKey} already published (${existingRecord.externalPostId}) — skipped duplicate.`
      );
      return {
        ...variant,
        status: 'published_auto',
        queue: {
          ...variant.queue,
          externalPostId: existingRecord.externalPostId,
          externalPostUrl: existingRecord.externalPostUrl,
          succeededAt: existingRecord.publishedAt,
          errorCode: undefined,
          errorMessage: undefined,
        },
      };
    }

    // Gate 4: Manual Publishing Route
    if (validation.effectivePublishingMode !== 'auto_publish') {
      summary.manualHandoff += 1;
      pushLog(
        'info',
        `Manual Handoff Ready [${adapter.name} · ${account.displayName}]: final caption & assets packaged for ENCIF manual posting.`
      );
      return {
        ...variant,
        status: 'manual_handoff_ready',
      };
    }

    // Gate 5: Independent Channel Execution (supports simulated single-channel fault isolation)
    if (state.simulatedFailurePlatformId === variant.platformId) {
      summary.failed += 1;
      pushLog(
        'error',
        `Failed [${adapter.name} · ${account.displayName}]: Simulated API 429/Token error. Other channels continue independently. Safe to retry with idempotency key.`
      );
      return {
        ...variant,
        status: 'failed',
        queue: {
          ...variant.queue,
          attemptCount: variant.queue.attemptCount + 1,
          lastAttemptAt: nowIso,
          errorCode: 'API_TEMP_UNAVAILABLE',
          errorMessage: `${adapter.apiProviderLabel} returned temporary 429 rate-limit. Retry safely — already-published accounts will be skipped.`,
        },
      };
    }

    // Success!
    const externalPostId = `${variant.platformId}_${Math.random().toString(36).slice(2, 11)}`;
    const externalPostUrl = buildDemoLiveUrl(variant.platformId, account.handle, externalPostId);
    nextLedger[variant.queue.idempotencyKey] = {
      variantId: variant.id,
      accountId: account.id,
      platformId: variant.platformId,
      externalPostId,
      externalPostUrl,
      publishedAt: nowIso,
    };

    summary.succeeded += 1;
    pushLog(
      'success',
      `Published [${adapter.name} · ${account.displayName}] via ${adapter.apiProviderLabel} (ID: ${externalPostId}).`
    );

    const baseReach = Math.max(1200, Math.round(account.followersCount * (0.28 + Math.random() * 0.25)));
    const engagement = Math.round(baseReach * (0.045 + Math.random() * 0.04));
    const clicks = Math.round(engagement * 0.28);
    const trackedEnquiries = Math.max(1, Math.round(clicks * 0.045));

    return {
      ...variant,
      status: 'published_auto',
      queue: {
        ...variant.queue,
        attemptCount: variant.queue.attemptCount + 1,
        lastAttemptAt: nowIso,
        succeededAt: nowIso,
        externalPostId,
        externalPostUrl,
        errorCode: undefined,
        errorMessage: undefined,
      },
      metrics: variant.metrics ?? {
        reach: baseReach,
        engagement,
        clicks,
        trackedEnquiries,
        metricSource: adapter.analyticsSourceLabel,
        enquirySource: 'ENCIF UTM Attribution',
        lastSyncedAt: nowIso,
      },
    };
  });

  return {
    nextState: {
      ...state,
      variants: nextVariants,
      publishedIdempotencyLedger: nextLedger,
      queueLogs: newLogs.slice(0, 40),
    },
    summary,
  };
}

function buildDemoLiveUrl(platformId: PlatformId, handle: string, postId: string): string {
  const cleanHandle = handle.replace(/^@/, '').replace(/.*\//, '');
  switch (platformId) {
    case 'linkedin':
      return `https://www.linkedin.com/feed/update/urn:li:share:${postId}`;
    case 'instagram':
      return `https://www.instagram.com/p/${postId}/`;
    case 'facebook':
      return `https://www.facebook.com/${cleanHandle}/posts/${postId}`;
    case 'tiktok':
      return `https://www.tiktok.com/@${cleanHandle}/video/${postId}`;
    case 'youtube':
      return `https://youtube.com/shorts/${postId}`;
    case 'x':
      return `https://x.com/${cleanHandle}/status/${postId}`;
    case 'threads':
      return `https://www.threads.net/@${cleanHandle}/post/${postId}`;
    case 'pinterest':
      return `https://www.pinterest.com/pin/${postId}/`;
    case 'bluesky':
      return `https://bsky.app/profile/${cleanHandle}/post/${postId}`;
    case 'snapchat':
      return `https://www.snapchat.com/add/${cleanHandle}`;
    case 'google_business':
      return `https://business.google.com/posts/${postId}`;
  }
}

export function downloadManualHandoffKit(
  variant: ChannelVariant,
  platformName: string,
  accountName: string,
  assetNames: string[]
): void {
  const content = [
    `RUPA BY ENCIF — MANUAL PUBLISHING HANDOFF KIT`,
    `==================================================`,
    `Platform: ${platformName}`,
    `Account: ${accountName}`,
    `Format: ${variant.formatId}`,
    `Scheduled For: ${variant.scheduledFor}`,
    `ENCIF Approved: ${variant.encifApproved ? `Yes (${variant.encifApprovedBy})` : 'NO — HOLD'}`,
    `Idempotency Key: ${variant.queue.idempotencyKey}`,
    ``,
    `HEADLINE / TITLE:`,
    variant.headline || '(None)',
    ``,
    `FINAL CAPTION:`,
    variant.caption,
    ``,
    `HASHTAGS:`,
    variant.hashtags.join(' ') || '(None)',
    ``,
    `TRACKED CTA URL:`,
    variant.targetUrl || '(None)',
    ``,
    `ATTACHED APPROVED ASSETS:`,
    assetNames.length ? assetNames.map((n) => `- ${n}`).join('\n') : '- Text-only post',
    ``,
    `REMINDER NOTE:`,
    variant.manualHandoff.reminderNote || 'Paste the live post URL back into Rupa once published.',
  ].join('\n');

  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rupa-handoff-${variant.platformId}-${variant.id}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
