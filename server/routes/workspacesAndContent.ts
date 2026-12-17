import { Router } from 'express';
import multer from 'multer';
import { MediaType, PlatformId, PublishJobStatus, VariantStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import {
  requireAuth,
  requireCsrf,
  requireSystemAdmin,
  requireWorkspaceCapability,
} from '../auth.js';
import { resolveWorkspaceAccess } from '../rbac.js';
import {
  evaluateInsightsEligibility,
  evaluatePublishEligibility,
  PROVIDER_CATALOG,
} from '../oauthProviders.js';
import { PROVIDER_POST_METRIC_DOCS, syncWorkspaceAnalytics } from '../analyticsSync.js';
import { convertBufferToJpeg, verifySignedMediaParams } from '../mediaSigning.js';
import {
  deleteMediaObject,
  getMediaObjectBuffer,
  MediaObjectMissingError,
  mediaObjectExists,
  putMediaObject,
} from '../mediaStorage.js';
import { evaluateAutoPublishDispatchSupport } from '../publishSupport.js';
import { sanitizePublishError } from '../errorSanitizer.js';
import { validateVariantServerSide } from '../variantValidation.js';

export const workspacesAndContentRouter = Router();

// All uploads route through the unified storage module (Cloudflare R2 in production, local fallback in dev)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 }, // 100MB max
});

const PLATFORM_ID_VALUES = Object.keys(PROVIDER_CATALOG) as [PlatformId, ...PlatformId[]];

// --- Workspaces ---

workspacesAndContentRouter.get('/workspaces', requireAuth, async (req, res, next) => {
  try {
    const user = req.authUser!;
    const workspaces =
      user.systemRole === 'ENCIF_ADMIN'
        ? await prisma.clientWorkspace.findMany({ orderBy: { createdAt: 'asc' } })
        : (
            await prisma.workspaceMembership.findMany({
              where: { userId: user.id },
              include: { workspace: true },
              orderBy: { createdAt: 'asc' },
            })
          ).map((m) => m.workspace);

    return res.json({ workspaces });
  } catch (err) {
    return next(err);
  }
});

const createWorkspaceSchema = z.object({
  name: z.string().min(2).max(120),
  industry: z.string().min(2).max(120),
  website: z.string().url().optional().or(z.literal('')),
  timezone: z.string().min(2).max(80).optional().default('Europe/London'),
  brandTone: z.string().max(400).optional().default(''),
  brandAudience: z.string().max(400).optional().default(''),
  brandLocation: z.string().max(240).optional().default(''),
  approvedFacts: z.array(z.string().max(300)).max(25).optional().default([]),
  examplePosts: z.array(z.string().max(1500)).max(10).optional().default([]),
  tier: z.enum(['TIER_400', 'TIER_550']).default('TIER_400'),
  encifApprovalLead: z.string().min(2).max(120).optional(),
});

workspacesAndContentRouter.post(
  '/workspaces',
  requireAuth,
  requireCsrf,
  requireSystemAdmin,
  async (req, res, next) => {
    try {
      const parsed = createWorkspaceSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid workspace fields.', details: parsed.error.flatten() });
      }
      const tier = parsed.data.tier;
      const allowance = tier === 'TIER_550' ? 24 : 12;
      const workspace = await prisma.clientWorkspace.create({
        data: {
          name: parsed.data.name.trim(),
          industry: parsed.data.industry.trim(),
          website: parsed.data.website?.trim() || null,
          timezone: parsed.data.timezone.trim() || 'Europe/London',
          brandTone: parsed.data.brandTone.trim() || null,
          brandAudience: parsed.data.brandAudience.trim() || null,
          brandLocation: parsed.data.brandLocation.trim() || null,
          approvedFacts: parsed.data.approvedFacts.map((s) => s.trim()).filter(Boolean),
          examplePosts: parsed.data.examplePosts.map((s) => s.trim()).filter(Boolean),
          tier,
          monthlyPostAllowance: allowance,
          encifApprovalMandatory: true,
          encifApprovalLead: parsed.data.encifApprovalLead?.trim() || req.authUser!.name,
          isDemo: false,
          memberships: {
            create: {
              userId: req.authUser!.id,
              role: 'ENCIF_ADMIN',
              canFinalApprove: true,
              canPublish: true,
            },
          },
        },
      });
      return res.status(201).json({ workspace });
    } catch (err) {
      return next(err);
    }
  }
);

const updateWorkspaceSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  industry: z.string().min(2).max(120).optional(),
  website: z.string().url().optional().or(z.literal('')),
  timezone: z.string().min(2).max(80).optional(),
  brandTone: z.string().max(400).optional(),
  brandAudience: z.string().max(400).optional(),
  brandLocation: z.string().max(240).optional(),
  approvedFacts: z.array(z.string().max(300)).max(25).optional(),
  examplePosts: z.array(z.string().max(1500)).max(10).optional(),
  tier: z.enum(['TIER_400', 'TIER_550']).optional(),
});

workspacesAndContentRouter.patch(
  '/workspaces/:workspaceId',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('workspace:manage_settings'),
  async (req, res, next) => {
    try {
      const parsed = updateWorkspaceSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid workspace update payload.' });
      }
      const data: Record<string, unknown> = {};
      if (parsed.data.name) data.name = parsed.data.name.trim();
      if (parsed.data.industry) data.industry = parsed.data.industry.trim();
      if (parsed.data.website !== undefined) data.website = parsed.data.website.trim() || null;
      if (parsed.data.timezone) data.timezone = parsed.data.timezone.trim();
      if (parsed.data.brandTone !== undefined) data.brandTone = parsed.data.brandTone.trim() || null;
      if (parsed.data.brandAudience !== undefined)
        data.brandAudience = parsed.data.brandAudience.trim() || null;
      if (parsed.data.brandLocation !== undefined)
        data.brandLocation = parsed.data.brandLocation.trim() || null;
      if (parsed.data.approvedFacts !== undefined)
        data.approvedFacts = parsed.data.approvedFacts.map((s) => s.trim()).filter(Boolean);
      if (parsed.data.examplePosts !== undefined)
        data.examplePosts = parsed.data.examplePosts.map((s) => s.trim()).filter(Boolean);
      if (parsed.data.tier) {
        data.tier = parsed.data.tier;
        data.monthlyPostAllowance = parsed.data.tier === 'TIER_550' ? 24 : 12;
      }

      const workspace = await prisma.clientWorkspace.update({
        where: { id: req.params.workspaceId },
        data,
      });
      return res.json({ workspace });
    } catch (err) {
      return next(err);
    }
  }
);

const brandProfileSchema = z.object({
  industry: z.string().min(2).max(120).optional(),
  timezone: z.string().min(2).max(80).optional(),
  spellingLocale: z.enum(['en-GB', 'en-US']).optional(),
  logoAssetId: z.string().nullable().optional(),
  brandPrimaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  brandSecondaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  brandTone: z.string().max(400).optional(),
  brandAudience: z.string().max(400).optional(),
  brandLocation: z.string().max(240).optional(),
  approvedFacts: z.array(z.string().max(300)).max(25).optional(),
  confirmedEvents: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().min(2).max(140),
        dateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        timeLabel: z.string().max(60).optional(),
        location: z.string().max(180).optional(),
        notes: z.string().max(300).optional(),
      })
    )
    .max(30)
    .optional(),
  examplePosts: z.array(z.string().max(1500)).max(10).optional(),
});

// Authorised ENCIF Admins & Account Managers can update the client Brand Profile, Logo & Time Zone
workspacesAndContentRouter.patch(
  '/workspaces/:workspaceId/brand-profile',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const parsed = brandProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid brand profile payload.' });
      }
      const { workspaceId } = req.params;
      const data: Record<string, unknown> = {};
      if (parsed.data.industry) data.industry = parsed.data.industry.trim();
      if (parsed.data.timezone) data.timezone = parsed.data.timezone.trim();
      if (parsed.data.spellingLocale) data.spellingLocale = parsed.data.spellingLocale;
      if (parsed.data.brandPrimaryColor) data.brandPrimaryColor = parsed.data.brandPrimaryColor;
      if (parsed.data.brandSecondaryColor)
        data.brandSecondaryColor = parsed.data.brandSecondaryColor;
      if (parsed.data.logoAssetId !== undefined) {
        if (parsed.data.logoAssetId) {
          const ownedLogo = await prisma.contentAsset.findFirst({
            where: { id: parsed.data.logoAssetId, workspaceId },
            select: { id: true },
          });
          if (!ownedLogo) {
            return res.status(403).json({
              error: 'Workspace logo must be an asset uploaded to this workspace.',
            });
          }
        }
        data.logoAssetId = parsed.data.logoAssetId;
      }
      if (parsed.data.brandTone !== undefined) data.brandTone = parsed.data.brandTone.trim() || null;
      if (parsed.data.brandAudience !== undefined)
        data.brandAudience = parsed.data.brandAudience.trim() || null;
      if (parsed.data.brandLocation !== undefined)
        data.brandLocation = parsed.data.brandLocation.trim() || null;
      if (parsed.data.approvedFacts !== undefined)
        data.approvedFacts = parsed.data.approvedFacts.map((s) => s.trim()).filter(Boolean);
      if (parsed.data.confirmedEvents !== undefined)
        data.confirmedEvents = parsed.data.confirmedEvents as unknown as object;
      if (parsed.data.examplePosts !== undefined)
        data.examplePosts = parsed.data.examplePosts.map((s) => s.trim()).filter(Boolean);

      const workspace = await prisma.clientWorkspace.update({
        where: { id: workspaceId },
        data,
      });
      return res.json({ workspace });
    } catch (err) {
      return next(err);
    }
  }
);

// --- Full Workspace Snapshot (strictly scoped to authorized workspace, zero secret leakage) ---

workspacesAndContentRouter.get(
  '/workspaces/:workspaceId/snapshot',
  requireAuth,
  requireWorkspaceCapability('workspace:read'),
  async (req, res, next) => {
    try {
      const { workspaceId } = req.params;
      const [
        workspace,
        accounts,
        assets,
        campaigns,
        variants,
        publishJobs,
        interactions,
        enquiries,
        workerHeartbeats,
      ] = await Promise.all([
        prisma.clientWorkspace.findUnique({ where: { id: workspaceId } }),
        prisma.connectedAccount.findMany({
          where: { workspaceId },
          orderBy: { createdAt: 'asc' },
          // Explicitly omit encryptedAccessToken / encryptedRefreshToken
          select: {
            id: true,
            workspaceId: true,
            platformId: true,
            displayName: true,
            handle: true,
            accountType: true,
            connected: true,
            verifiedLiveApi: true,
            publishingMode: true,
            connectionState: true,
            externalAccountId: true,
            externalUsername: true,
            autoPublishEnabled: true,
            isTestAccount: true,
            grantedScopes: true,
            providerMetadata: true,
            blockerReason: true,
            tokenExpiresAt: true,
            lastCheckedAt: true,
            lastVerifiedAt: true,
            createdAt: true,
          },
        }),
        prisma.contentAsset.findMany({
          where: { workspaceId },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.campaignBrief.findMany({
          where: { workspaceId },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.channelVariant.findMany({
          where: { workspaceId },
          include: {
            metrics: { orderBy: { lastAttemptedAt: 'desc' }, take: 1 },
            comments: {
              orderBy: { createdAt: 'asc' },
              include: {
                author: { select: { id: true, name: true, email: true, systemRole: true } },
              },
            },
            publishJobs: {
              orderBy: { createdAt: 'desc' },
              take: 5,
            },
          },
          orderBy: { scheduledFor: 'asc' },
        }),
        prisma.publishJob.findMany({
          where: { workspaceId },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        prisma.inboxInteraction.findMany({
          where: { workspaceId },
          orderBy: { receivedAt: 'desc' },
        }),
        prisma.trackedEnquiry.findMany({
          where: { workspaceId },
          orderBy: { occurredAt: 'desc' },
          take: 200,
        }),
        prisma.workerHeartbeat.findMany({
          orderBy: { lastPollAt: 'desc' },
          take: 3,
        }),
      ]);

      if (!workspace) {
        return res.status(404).json({ error: 'Workspace not found.' });
      }

      const accountsWithEligibility = accounts.map((acc) => ({
        ...acc,
        eligibility: evaluatePublishEligibility(acc),
        insightsEligibility: evaluateInsightsEligibility(acc),
      }));

      const latestWorker = workerHeartbeats[0] || null;
      const pollIntervalMs = Number(process.env.WORKER_POLL_INTERVAL_MS || 15000);
      const workerHealthy = latestWorker
        ? Date.now() - latestWorker.lastPollAt.getTime() < Math.max(60000, pollIntervalMs * 4) &&
          latestWorker.status === 'healthy'
        : false;
      const workerStatus = latestWorker
        ? {
            healthy: workerHealthy,
            status: workerHealthy ? 'healthy' : latestWorker.status === 'healthy' ? 'stale' : latestWorker.status,
            workerId: latestWorker.workerId,
            lastPollAt: latestWorker.lastPollAt,
            lastError: latestWorker.lastError,
            jobsProcessed: latestWorker.jobsProcessed,
          }
        : {
            healthy: false,
            status: 'no_heartbeat_recorded',
            workerId: null,
            lastPollAt: null,
            lastError: 'No publishing worker heartbeat has been recorded in PostgreSQL.',
            jobsProcessed: 0,
          };

      const assetById = new Map(assets.map((a) => [a.id, a]));
      const sanitizedPublishJobs = publishJobs.map((j) => ({
        ...j,
        lastErrorMessage: sanitizePublishError({
          platformId: j.platformId,
          errorCode: j.lastErrorCode,
          errorMessage: j.lastErrorMessage,
        }),
      }));

      const variantsWithHealth = variants.map((v) => {
        const sanitizedVariantJobs = v.publishJobs.map((j) => ({
          ...j,
          lastErrorMessage: sanitizePublishError({
            platformId: j.platformId,
            errorCode: j.lastErrorCode,
            errorMessage: j.lastErrorMessage,
          }),
        }));
        const sanitizedVariantErrorDetail = sanitizePublishError({
          platformId: v.platformId,
          errorCode: v.lastErrorCode,
          errorMessage: v.lastErrorDetail,
        });
        const attached = v.assetIds
          .map((id) => assetById.get(id))
          .filter((a): a is NonNullable<typeof a> => Boolean(a));
        const autoPublishSupport = evaluateAutoPublishDispatchSupport({
          platformId: v.platformId,
          formatId: v.formatId,
          attachedAssets: attached,
        });
        const latestJob = sanitizedVariantJobs[0] || null;
        const activeJob =
          sanitizedVariantJobs.find(
            (j) =>
              (j.status === 'QUEUED' || j.status === 'RETRY_SCHEDULED' || j.status === 'CLAIMED') &&
              j.expectedContentVersion === v.contentVersion
          ) || null;
        const isOrphanedScheduled = v.status === 'SCHEDULED' && !activeJob;
        const isOverdue =
          v.status === 'SCHEDULED' && new Date(v.scheduledFor).getTime() < Date.now() - 60_000;

        let actionableIssue: string | null = null;
        if (v.status === 'FAILED') {
          actionableIssue =
            sanitizedVariantErrorDetail ||
            latestJob?.lastErrorMessage ||
            'Publishing failed. Inspect the error details, fix the issue, or switch to Manual Handoff.';
        } else if (latestJob?.status === 'NEEDS_RECONCILIATION') {
          actionableIssue =
            latestJob.lastErrorMessage ||
            'Provider response timed out during publish. Check the destination account before retrying to avoid duplicate posts.';
        } else if (isOrphanedScheduled) {
          actionableIssue =
            latestJob?.lastErrorMessage ||
            'Marked Scheduled without an active publishing job. Review the draft and re-queue Auto-Publish or use Manual Handoff.';
        } else if (activeJob?.status === 'RETRY_SCHEDULED') {
          actionableIssue =
            activeJob.lastErrorMessage ||
            `Temporary provider error; automatic retry scheduled for ${activeJob.nextAttemptAt.toISOString()}.`;
        } else if (isOverdue && !workerHealthy) {
          actionableIssue =
            'Scheduled time has passed, but the background publishing worker is offline (no recent worker heartbeat in PostgreSQL). Start/verify the worker service in Coolify.';
        } else if (isOverdue && activeJob) {
          actionableIssue =
            'Scheduled time has passed and the job is waiting for worker pickup. Check worker health and logs.';
        }

        const sanitizedActionableIssue = sanitizePublishError({
          platformId: v.platformId,
          errorCode: latestJob?.lastErrorCode || v.lastErrorCode,
          errorMessage: actionableIssue,
        });

        return {
          ...v,
          lastErrorDetail: sanitizedVariantErrorDetail,
          publishJobs: sanitizedVariantJobs,
          queueHealth: {
            hasActiveJob: Boolean(activeJob),
            activeJobId: activeJob?.id || null,
            activeJobStatus: activeJob?.status || null,
            latestJobStatus: latestJob?.status || null,
            latestJobErrorCode: latestJob?.lastErrorCode || v.lastErrorCode || null,
            latestJobErrorMessage:
              latestJob?.lastErrorMessage || sanitizedVariantErrorDetail || null,
            isOrphanedScheduled,
            isOverdue,
            workerHealthy,
            autoPublishSupported: autoPublishSupport.supported,
            autoPublishUnsupportedCode: autoPublishSupport.code || null,
            autoPublishUnsupportedReason: autoPublishSupport.reason || null,
            actionableIssue: sanitizedActionableIssue,
          },
        };
      });

      const syncedVariants = variants.filter((v) => v.metrics[0]?.syncStatus === 'SYNCED');
      const failedMetricVariants = variants.filter((v) => v.metrics[0]?.syncStatus === 'FAILED');
      const eligiblePublishedVariants = variants.filter(
        (v) =>
          (v.status === 'PUBLISHED_AUTO' || v.status === 'PUBLISHED_MANUAL') &&
          (v.platformId === 'INSTAGRAM' || v.platformId === 'FACEBOOK') &&
          Boolean(v.externalPostId)
      );

      const permissionIssueMap = new Map<
        string,
        {
          accountId: string;
          accountDisplayName: string;
          platformId: PlatformId;
          missingPermissions: string[];
          needsReconnect: boolean;
          reason: string;
        }
      >();
      for (const v of failedMetricVariants) {
        const m = v.metrics[0];
        const acc = accountsWithEligibility.find((a) => a.id === v.accountId);
        if (m && (m.missingPermissions.length > 0 || m.needsReconnect)) {
          permissionIssueMap.set(v.accountId, {
            accountId: v.accountId,
            accountDisplayName: acc?.displayName || v.platformId,
            platformId: v.platformId,
            missingPermissions: m.missingPermissions,
            needsReconnect: m.needsReconnect,
            reason: m.lastErrorMessage || 'Provider denied insights access.',
          });
        }
      }
      for (const acc of accountsWithEligibility) {
        if (
          !permissionIssueMap.has(acc.id) &&
          acc.connectionState === 'CONNECTED' &&
          acc.insightsEligibility.supported &&
          !acc.insightsEligibility.eligibleForInsights &&
          eligiblePublishedVariants.some((v) => v.accountId === acc.id)
        ) {
          permissionIssueMap.set(acc.id, {
            accountId: acc.id,
            accountDisplayName: acc.displayName,
            platformId: acc.platformId,
            missingPermissions: acc.insightsEligibility.missingPermissions,
            needsReconnect: acc.insightsEligibility.needsReconnect,
            reason: acc.insightsEligibility.reason || 'Missing provider insights permissions.',
          });
        }
      }

      const latestSyncedAt =
        workspace.lastAnalyticsSyncAt ||
        syncedVariants
          .map((v) => v.metrics[0]?.syncedAt)
          .filter((d): d is Date => Boolean(d))
          .sort((a, b) => b.getTime() - a.getTime())[0] ||
        null;

      const derivedSyncStatus: 'AWAITING_FIRST_SYNC' | 'SYNCED' | 'FAILED' =
        workspace.analyticsSyncStatus === 'FAILED' ||
        (failedMetricVariants.length > 0 && syncedVariants.length === 0)
          ? 'FAILED'
          : workspace.analyticsSyncStatus === 'SYNCED' || syncedVariants.length > 0
          ? 'SYNCED'
          : 'AWAITING_FIRST_SYNC';

      return res.json({
        workspace,
        permissions: req.workspacePerms,
        accounts: accountsWithEligibility,
        assets: assets.map((a) => ({
          ...a,
          downloadUrl: `/api/media/${a.id}/file`,
        })),
        campaigns,
        variants: variantsWithHealth,
        publishJobs: sanitizedPublishJobs,
        interactions,
        enquiries,
        workerHeartbeats,
        workerStatus,
        reportingStatus: {
          mode: workspace.isDemo ? 'demo_environment' : 'production_postgresql',
          syncStatus: derivedSyncStatus,
          lastSyncedAt: latestSyncedAt ? latestSyncedAt.toISOString() : null,
          lastAttemptedAt: workspace.lastAnalyticsAttemptAt
            ? workspace.lastAnalyticsAttemptAt.toISOString()
            : null,
          lastError: workspace.lastAnalyticsSyncError || failedMetricVariants[0]?.metrics[0]?.lastErrorMessage || null,
          liveMetricsSyncedCount: syncedVariants.length,
          failedMetricsCount: failedMetricVariants.length,
          eligiblePublishedCount: eligiblePublishedVariants.length,
          enquiryCount: enquiries.length,
          permissionIssues: Array.from(permissionIssueMap.values()),
          providerMetricDocs: PROVIDER_POST_METRIC_DOCS,
          note:
            derivedSyncStatus === 'FAILED'
              ? workspace.lastAnalyticsSyncError ||
                failedMetricVariants[0]?.metrics[0]?.lastErrorMessage ||
                'Analytics sync failed. Inspect missing provider permissions below.'
              : syncedVariants.length === 0
              ? 'Awaiting first sync. Published Facebook and Instagram posts sync automatically in the background or when an ENCIF admin clicks Sync Now.'
              : `Synced live metrics for ${syncedVariants.length} published post${
                  syncedVariants.length === 1 ? '' : 's'
                } from verified Meta Graph API snapshots.`,
        },
        inboxStatus: {
          liveSyncedCount: interactions.length,
          note:
            interactions.length === 0
              ? 'No provider comments or messages synced yet. Connect a verified provider with comment/inbox scopes to sync live interactions.'
              : 'Interactions shown are persisted workspace records; direct API replies are enabled only when verified provider scopes exist.',
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

// --- Live Analytics Sync (Admin-triggered "Sync Now") & Tracked Enquiries ---

const syncAnalyticsSchema = z.object({
  variantId: z.string().min(1).optional(),
});

workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/analytics/sync',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('workspace:manage_settings'),
  async (req, res, next) => {
    try {
      const parsed = syncAnalyticsSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid analytics sync request.' });
      }
      const { workspaceId } = req.params;
      const result = await syncWorkspaceAnalytics(prisma, workspaceId, {
        variantId: parsed.data.variantId,
      });
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  }
);

const createEnquirySchema = z.object({
  variantId: z.string().min(1).nullable().optional(),
  campaignId: z.string().min(1).nullable().optional(),
  source: z.string().min(2).max(80).default('manual_enquiry'),
  contactName: z.string().max(120).optional(),
  summary: z.string().min(3).max(500),
  occurredAt: z.string().optional(),
});

workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/enquiries',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const parsed = createEnquirySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Provide a valid enquiry source and summary.' });
      }
      const { workspaceId } = req.params;
      let validVariantId: string | null = null;
      if (parsed.data.variantId) {
        const owned = await prisma.channelVariant.findFirst({
          where: { id: parsed.data.variantId, workspaceId },
          select: { id: true },
        });
        if (!owned) {
          return res.status(404).json({ error: 'Referenced post not found in this workspace.' });
        }
        validVariantId = owned.id;
      }

      const occurredDate = parsed.data.occurredAt ? new Date(parsed.data.occurredAt) : new Date();
      const safeOccurred = Number.isNaN(occurredDate.getTime()) ? new Date() : occurredDate;

      const enquiry = await prisma.trackedEnquiry.create({
        data: {
          workspaceId,
          variantId: validVariantId,
          campaignId: parsed.data.campaignId || null,
          source: parsed.data.source.trim(),
          contactName: parsed.data.contactName?.trim() || null,
          summary: parsed.data.summary.trim(),
          occurredAt: safeOccurred,
        },
      });
      return res.status(201).json({ enquiry });
    } catch (err) {
      return next(err);
    }
  }
);

// --- Content Bank Media Uploads & Authenticated Downloads ---

workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/assets',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:upload_media'),
  upload.single('file'),
  async (req, res, next) => {
    try {
      const { workspaceId } = req.params;
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'A media file is required (multipart field "file").' });
      }
      const isVideo = file.mimetype.startsWith('video/');
      const isAudio = file.mimetype.startsWith('audio/');
      const mediaType: MediaType = isVideo
        ? 'VIDEO'
        : isAudio
        ? 'AUDIO'
        : file.mimetype === 'application/pdf'
        ? 'DOCUMENT'
        : 'IMAGE';

      const title =
        typeof req.body?.title === 'string' && req.body.title.trim()
          ? req.body.title.trim()
          : file.originalname.replace(/\.[^.]+$/, '');
      const aspectRatio =
        typeof req.body?.aspectRatio === 'string' && req.body.aspectRatio.trim()
          ? req.body.aspectRatio.trim()
          : isVideo
          ? '9:16'
          : '4:5';
      const hasLicensedAudio =
        req.body?.hasLicensedAudio === 'true' || req.body?.hasLicensedAudio === true;
      const notes =
        typeof req.body?.notes === 'string' && req.body.notes.trim()
          ? req.body.notes.trim()
          : `Uploaded by ${req.authUser!.name}`;

      const stored = await putMediaObject({
        workspaceId,
        fileName: file.originalname,
        buffer: file.buffer,
        contentType: file.mimetype || 'application/octet-stream',
        prefix: 'content-bank',
      });

      const asset = await prisma.contentAsset.create({
        data: {
          workspaceId,
          title,
          mediaType,
          aspectRatio,
          resolution: typeof req.body?.resolution === 'string' ? req.body.resolution : 'Original',
          durationSec: req.body?.durationSec ? Number(req.body.durationSec) : null,
          hasLicensedAudio,
          storageBackend: stored.storageBackend,
          storageKey: stored.storageKey,
          storageStatus: 'AVAILABLE',
          fileName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: stored.sizeBytes,
          approvedByEncif: false,
          uploadedByUserId: req.authUser!.id,
          tags: [mediaType, aspectRatio],
          notes,
        },
      });

      return res.status(201).json({
        asset: {
          ...asset,
          downloadUrl: `/api/media/${asset.id}/file`,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Replace a missing or obsolete asset file in place (preserves assetId references & restores storageStatus=AVAILABLE)
workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/assets/:assetId/replace',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:upload_media'),
  upload.single('file'),
  async (req, res, next) => {
    try {
      const { workspaceId, assetId } = req.params;
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'A replacement media file is required (multipart field "file").' });
      }
      const existing = await prisma.contentAsset.findFirst({
        where: { id: assetId, workspaceId },
      });
      if (!existing) {
        return res.status(404).json({ error: 'Asset not found in this workspace.' });
      }

      const stored = await putMediaObject({
        workspaceId,
        fileName: file.originalname,
        buffer: file.buffer,
        contentType: file.mimetype || 'application/octet-stream',
        prefix: 'content-bank',
      });

      const updated = await prisma.contentAsset.update({
        where: { id: existing.id },
        data: {
          storageBackend: stored.storageBackend,
          storageKey: stored.storageKey,
          storageStatus: 'AVAILABLE',
          fileName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: stored.sizeBytes,
          notes: `Replaced by ${req.authUser!.name} (${stored.storageBackend})`,
        },
      });

      return res.json({
        asset: {
          ...updated,
          downloadUrl: `/api/media/${updated.id}/file`,
        },
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Short-lived HMAC-SHA256 signed media fetch endpoint (used for Instagram delivery, JPEG normalization, and LOCAL fallback).
// Supports both `/media/signed/:assetId` and `/media/signed/:assetId/:fileHint` (e.g. `/image.jpg`) on GET and HEAD.
// Reads from unified storage (private Cloudflare R2 or local disk) and never requires user session cookies.
workspacesAndContentRouter.get(
  ['/media/signed/:assetId', '/media/signed/:assetId/:fileHint'],
  async (req, res, next) => {
  try {
    const assetId = req.params.assetId;
    const exp = typeof req.query.exp === 'string' ? req.query.exp : '';
    const fmt = typeof req.query.fmt === 'string' ? req.query.fmt : 'orig';
    const sig = typeof req.query.sig === 'string' ? req.query.sig : '';

    const asset = await prisma.contentAsset.findUnique({
      where: { id: assetId },
    });
    if (!asset || (asset.mediaType !== 'IMAGE' && asset.mediaType !== 'VIDEO')) {
      return res.status(404).json({ error: 'Media asset not found.' });
    }

    const verified = verifySignedMediaParams({
      assetId: asset.id,
      workspaceId: asset.workspaceId,
      exp,
      fmt,
      sig,
    });
    if (!verified.valid) {
      return res.status(403).json({ error: verified.reason || 'Invalid or expired media signature.' });
    }

    let obj: { buffer: Buffer; contentType: string | null; sizeBytes: number };
    try {
      obj = await getMediaObjectBuffer({
        storageBackend: asset.storageBackend,
        storageKey: asset.storageKey,
      });
    } catch (err) {
      if (err instanceof MediaObjectMissingError) {
        await prisma.contentAsset
          .update({
            where: { id: asset.id },
            data: { storageStatus: 'MISSING_REPLACEMENT_REQUIRED' },
          })
          .catch(() => {});
        return res.status(404).json({
          error: 'Stored media file is missing and has been flagged for replacement.',
        });
      }
      throw err;
    }

    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'private, max-age=300');

    if (fmt === 'jpeg' && asset.mediaType === 'IMAGE') {
      try {
        const converted = await convertBufferToJpeg({
          raw: obj.buffer,
          mimeType: asset.mimeType,
          fileName: asset.fileName,
        });
        res.setHeader('Content-Type', converted.mimeType);
        res.setHeader('Content-Length', String(converted.buffer.length));
        res.setHeader(
          'Content-Disposition',
          `inline; filename="${asset.fileName.replace(/\.[^.]+$/, '').replace(/"/g, '')}.jpg"`
        );
        return res.status(200).send(converted.buffer);
      } catch {
        return res.status(422).json({
          error:
            'Image file could not be decoded into JPEG for Instagram publishing. Re-upload a valid JPEG or PNG image.',
        });
      }
    }

    res.setHeader('Content-Type', asset.mimeType || obj.contentType || 'application/octet-stream');
    res.setHeader('Content-Length', String(obj.buffer.length));
    res.setHeader('Content-Disposition', `inline; filename="${asset.fileName.replace(/"/g, '')}"`);
    return res.status(200).send(obj.buffer);
  } catch (err) {
    return next(err);
  }
});

// Authenticated, workspace-RBAC-enforced preview & download (supports HTTP Range for MP4 video seeking)
workspacesAndContentRouter.get('/media/:assetId/file', requireAuth, async (req, res, next) => {
  try {
    const asset = await prisma.contentAsset.findUnique({
      where: { id: req.params.assetId },
    });
    if (!asset) {
      return res.status(404).json({ error: 'Media asset not found.' });
    }
    const access = await resolveWorkspaceAccess(
      req.authUser!.id,
      req.authUser!.systemRole,
      asset.workspaceId
    );
    if (!access) {
      return res.status(403).json({ error: 'Access denied to this workspace media.' });
    }

    let obj: { buffer: Buffer; contentType: string | null; sizeBytes: number };
    try {
      obj = await getMediaObjectBuffer({
        storageBackend: asset.storageBackend,
        storageKey: asset.storageKey,
      });
    } catch (err) {
      if (err instanceof MediaObjectMissingError) {
        await prisma.contentAsset
          .update({
            where: { id: asset.id },
            data: { storageStatus: 'MISSING_REPLACEMENT_REQUIRED' },
          })
          .catch(() => {});
        return res.status(404).json({
          error:
            'Stored file is missing from storage and has been flagged for replacement. Upload a replacement file in Content Bank.',
        });
      }
      throw err;
    }

    const contentType = asset.mimeType || obj.contentType || 'application/octet-stream';
    const total = obj.buffer.length;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', `inline; filename="${asset.fileName.replace(/"/g, '')}"`);

    const range = req.headers.range;
    if (range && range.startsWith('bytes=')) {
      const [startStr, endStr] = range.replace('bytes=', '').split('-');
      const start = Math.max(0, Number(startStr || 0));
      const end = endStr ? Math.min(total - 1, Number(endStr)) : total - 1;
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < total) {
        const chunk = obj.buffer.subarray(start, end + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(chunk.length));
        return res.send(chunk);
      }
    }

    res.setHeader('Content-Length', String(total));
    return res.status(200).send(obj.buffer);
  } catch (err) {
    return next(err);
  }
});

workspacesAndContentRouter.patch(
  '/workspaces/:workspaceId/assets/:assetId/approval',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:approve_media'),
  async (req, res, next) => {
    try {
      const { workspaceId, assetId } = req.params;
      const existing = await prisma.contentAsset.findFirst({
        where: { id: assetId, workspaceId },
      });
      if (!existing) {
        return res.status(404).json({ error: 'Asset not found in this workspace.' });
      }
      const nextApproved =
        typeof req.body?.approvedByEncif === 'boolean'
          ? req.body.approvedByEncif
          : !existing.approvedByEncif;

      const updated = await prisma.contentAsset.update({
        where: { id: existing.id },
        data: {
          approvedByEncif: nextApproved,
          approvedAt: nextApproved ? new Date() : null,
        },
      });
      return res.json({ asset: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Delete a Content Bank file:
// 1. Verifies workspace permission (`content:delete_media`).
// 2. Blocks deletion if any draft, scheduled job, active post, Content Studio plan, Video Studio project, or workspace logo still needs it (returns actionable links).
// 3. Deletes the exact stored R2/local object ONLY if no other ContentAsset row shares (storageBackend, storageKey).
// 4. Performs storage cleanup BEFORE DB deletion so storage failures keep the operation safely retriable and stale/missing files delete cleanly.
workspacesAndContentRouter.delete(
  '/workspaces/:workspaceId/assets/:assetId',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:delete_media'),
  async (req, res, next) => {
    try {
      const { workspaceId, assetId } = req.params;
      const asset = await prisma.contentAsset.findFirst({
        where: { id: assetId, workspaceId },
      });
      if (!asset) {
        return res.status(404).json({ error: 'Media asset not found in this workspace.' });
      }

      const [workspace, variants, studioEntries, videoProjects] = await Promise.all([
        prisma.clientWorkspace.findUnique({
          where: { id: workspaceId },
          select: { id: true, name: true, logoAssetId: true },
        }),
        prisma.channelVariant.findMany({
          where: {
            workspaceId,
            assetIds: { has: asset.id },
          },
          include: {
            campaign: { select: { title: true } },
            account: { select: { displayName: true } },
            publishJobs: {
              where: { status: { in: ['QUEUED', 'CLAIMED', 'RETRY_SCHEDULED'] } },
              select: { id: true, status: true, scheduledFor: true },
            },
          },
        }),
        prisma.monthlyPlanEntry.findMany({
          where: {
            workspaceId,
            status: { notIn: ['REMOVED', 'SENT_TO_CALENDAR'] },
          },
          select: {
            id: true,
            topic: true,
            dayNumber: true,
            platformId: true,
            status: true,
            renderedAssetId: true,
            graphicSpec: true,
          },
        }),
        prisma.videoStudioProject.findMany({
          where: { workspaceId },
          include: {
            renderJobs: {
              where: { status: { in: ['QUEUED', 'CLAIMED', 'RENDERING'] } },
              select: { id: true, status: true },
            },
          },
        }),
      ]);

      const references: Array<{
        kind: 'variant' | 'studio_entry' | 'video_project' | 'workspace_logo';
        id: string;
        title: string;
        status: string;
        platformId?: string;
        accountName?: string;
        navTab: 'calendar' | 'studio' | 'content';
      }> = [];

      // 1. Drafts, pending approvals, manual handoffs, failed posts, and scheduled posts/jobs
      for (const v of variants) {
        const hasActiveJob = v.publishJobs.length > 0;
        const stillNeedsMedia =
          hasActiveJob ||
          (v.status !== 'ARCHIVED' &&
            v.status !== 'PUBLISHED_AUTO' &&
            v.status !== 'PUBLISHED_MANUAL');
        if (stillNeedsMedia) {
          references.push({
            kind: 'variant',
            id: v.id,
            title: v.headline || v.campaign?.title || 'Untitled Post',
            status: hasActiveJob ? 'SCHEDULED' : v.status,
            platformId: v.platformId,
            accountName: v.account?.displayName,
            navTab: 'calendar',
          });
        }
      }

      // 2. Active Content Studio monthly plan entries (rendered graphic, photo layer, or logo layer)
      for (const entry of studioEntries) {
        const spec = entry.graphicSpec as
          | { photoLayer?: { assetId?: string | null }; logoLayer?: { assetId?: string | null } }
          | null;
        const usesAsset =
          entry.renderedAssetId === asset.id ||
          spec?.photoLayer?.assetId === asset.id ||
          spec?.logoLayer?.assetId === asset.id;
        if (usesAsset) {
          references.push({
            kind: 'studio_entry',
            id: entry.id,
            title: `Day ${entry.dayNumber}: ${entry.topic}`,
            status: entry.status,
            platformId: entry.platformId,
            navTab: 'studio',
          });
        }
      }

      // 3. Video Studio projects (timeline clips, closing card, logo, music, latest render, or active render job)
      for (const proj of videoProjects) {
        const edl = proj.editDecisionList as
          | {
              clips?: Array<{ assetId?: string }>;
              logoOverlay?: { assetId?: string | null };
              closingCard?: { customCardAssetId?: string | null };
              audio?: { musicAssetId?: string | null };
            }
          | null;
        const edlRefs = [
          ...(edl?.clips || []).map((c) => c.assetId || ''),
          edl?.logoOverlay?.assetId || '',
          edl?.closingCard?.customCardAssetId || '',
          edl?.audio?.musicAssetId || '',
        ];
        if (proj.latestRenderAssetId === asset.id || edlRefs.includes(asset.id)) {
          references.push({
            kind: 'video_project',
            id: proj.id,
            title: proj.title,
            status: proj.renderJobs.length > 0 ? 'RENDERING' : proj.status,
            platformId: proj.platformId,
            navTab: 'studio',
          });
        }
      }

      // 4. Workspace Brand Profile Logo
      if (workspace?.logoAssetId === asset.id) {
        references.push({
          kind: 'workspace_logo',
          id: workspace.id,
          title: `${workspace.name} Brand Profile Logo`,
          status: 'ACTIVE_BRAND_LOGO',
          navTab: 'content',
        });
      }

      if (references.length > 0) {
        return res.status(409).json({
          error: `Cannot delete "${asset.title}" because it is still used by ${references.length} item${
            references.length === 1 ? '' : 's'
          }. Replace or detach the file from the affected post(s) first.`,
          code: 'ASSET_IN_USE',
          references,
        });
      }

      // Check whether any other ContentAsset entry shares the exact same stored object
      const sharedCount = await prisma.contentAsset.count({
        where: {
          id: { not: asset.id },
          storageBackend: asset.storageBackend,
          storageKey: asset.storageKey,
        },
      });

      let storageDeleted = false;
      let alreadyMissing = false;
      const sharedObjectPreserved = sharedCount > 0;

      if (!sharedObjectPreserved) {
        try {
          const delResult = await deleteMediaObject({
            storageBackend: asset.storageBackend,
            storageKey: asset.storageKey,
          });
          storageDeleted = delResult.deleted;
          alreadyMissing = delResult.alreadyMissing;
        } catch (err) {
          const detail = err instanceof Error ? err.message : 'Storage cleanup failed.';
          return res.status(502).json({
            error: `Could not delete stored file from ${asset.storageBackend} storage (${detail}). The Content Bank entry was kept so you can safely retry deletion.`,
            code: 'STORAGE_DELETE_FAILED',
            retriable: true,
          });
        }
      }

      await prisma.contentAsset.delete({
        where: { id: asset.id },
      });

      return res.json({
        deleted: true,
        assetId: asset.id,
        storageBackend: asset.storageBackend,
        storageKey: asset.storageKey,
        storageDeleted,
        alreadyMissing,
        sharedObjectPreserved,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// --- Campaigns & Versioned Channel Variants ---

const createCampaignSchema = z.object({
  title: z.string().min(2).max(160),
  objective: z.string().max(240).default('Brand awareness & enquiries'),
  coreIdea: z.string().min(3),
  targetAudience: z.string().max(200).default('Target audience'),
  keyTakeaways: z.array(z.string()).default([]),
  callToAction: z.string().max(200).default('Learn more'),
  landingUrl: z.string().optional().default(''),
  utmCampaign: z.string().max(80).default('rupa_campaign'),
  variants: z
    .array(
      z.object({
        accountId: z.string().min(1),
        platformId: z.enum(PLATFORM_ID_VALUES),
        formatId: z.string().min(1),
        headline: z.string().optional().default(''),
        caption: z.string().min(1),
        hashtags: z.array(z.string()).default([]),
        ctaText: z.string().optional().default(''),
        targetUrl: z.string().optional().default(''),
        assetIds: z.array(z.string()).default([]),
        scheduledFor: z.string().min(1),
        productionFlags: z.array(z.any()).default([]),
        submitForApproval: z.boolean().optional().default(false),
      })
    )
    .min(1),
});

workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/campaigns',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const parsed = createCampaignSchema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: 'Invalid campaign or variant payload.', details: parsed.error.flatten() });
      }
      const { workspaceId } = req.params;

      // Verify all target accounts belong to this workspace
      const accountIds = Array.from(new Set(parsed.data.variants.map((v) => v.accountId)));
      const validAccounts = await prisma.connectedAccount.findMany({
        where: { workspaceId, id: { in: accountIds } },
        select: { id: true },
      });
      if (validAccounts.length !== accountIds.length) {
        return res.status(400).json({ error: 'One or more target accounts do not belong to this workspace.' });
      }

      const result = await prisma.$transaction(async (tx) => {
        const campaign = await tx.campaignBrief.create({
          data: {
            workspaceId,
            title: parsed.data.title.trim(),
            objective: parsed.data.objective.trim(),
            coreIdea: parsed.data.coreIdea.trim(),
            targetAudience: parsed.data.targetAudience.trim(),
            keyTakeaways: parsed.data.keyTakeaways,
            callToAction: parsed.data.callToAction.trim(),
            landingUrl: parsed.data.landingUrl?.trim() || null,
            utmCampaign: parsed.data.utmCampaign.trim(),
            createdBy: req.authUser!.name,
          },
        });

        const allAssetIds = Array.from(
          new Set(parsed.data.variants.flatMap((v) => v.assetIds))
        );
        const workspaceAssets = allAssetIds.length
          ? await tx.contentAsset.findMany({
              where: { workspaceId, id: { in: allAssetIds } },
              select: { id: true, mediaType: true, aspectRatio: true, hasLicensedAudio: true },
            })
          : [];
        const assetMap = new Map(workspaceAssets.map((a) => [a.id, a]));

        const createdVariants = [];
        for (const v of parsed.data.variants) {
          const attachedAssets = v.assetIds
            .map((id) => assetMap.get(id))
            .filter((a): a is NonNullable<typeof a> => Boolean(a));

          const validation = validateVariantServerSide({
            platformId: v.platformId,
            formatId: v.formatId,
            caption: v.caption,
            hashtags: v.hashtags,
            attachedAssets,
          });

          const status: VariantStatus = !validation.isValid
            ? 'NEEDS_PRODUCTION'
            : v.submitForApproval
            ? 'PENDING_ENCIF_APPROVAL'
            : 'DRAFT';

          const scheduledDate = new Date(v.scheduledFor);
          const safeDate = Number.isNaN(scheduledDate.getTime())
            ? new Date(Date.now() + 3600 * 1000)
            : scheduledDate;

          const created = await tx.channelVariant.create({
            data: {
              campaignId: campaign.id,
              workspaceId,
              accountId: v.accountId,
              platformId: v.platformId,
              formatId: validation.format.id,
              headline: v.headline || null,
              caption: v.caption,
              hashtags: v.hashtags,
              ctaText: v.ctaText || null,
              targetUrl: v.targetUrl || null,
              assetIds: attachedAssets.map((a) => a.id),
              scheduledFor: safeDate,
              status,
              contentVersion: 1,
              approvedVersion: null,
              encifApproved: false,
              productionFlags: validation.flags as unknown as object,
              idempotencyKey: `rupa:${campaign.id}:${v.accountId}:${validation.format.id}:v1:${Date.now()}-${Math.random()
                .toString(36)
                .slice(2, 6)}`,
            },
          });
          createdVariants.push(created);
        }

        return { campaign, variants: createdVariants };
      });

      return res.status(201).json(result);
    } catch (err) {
      return next(err);
    }
  }
);

const updateVariantSchema = z.object({
  headline: z.string().optional(),
  caption: z.string().min(1).optional(),
  hashtags: z.array(z.string()).optional(),
  ctaText: z.string().optional(),
  targetUrl: z.string().optional(),
  formatId: z.string().optional(),
  assetIds: z.array(z.string()).optional(),
  scheduledFor: z.string().optional(),
  productionFlags: z.array(z.any()).optional(),
  submitForApproval: z.boolean().optional(),
});

/**
 * Editing approved copy or media:
 * 1. Increments contentVersion.
 * 2. Revokes encifApproved & clears approvedVersion.
 * 3. Cancels any queued or retry-scheduled PublishJob for this variant.
 * 4. Writes an APPROVAL_AUDIT record explaining the revocation.
 */
workspacesAndContentRouter.patch(
  '/workspaces/:workspaceId/variants/:variantId',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const parsed = updateVariantSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid variant update payload.' });
      }
      const { workspaceId, variantId } = req.params;
      const existing = await prisma.channelVariant.findFirst({
        where: { id: variantId, workspaceId },
      });
      if (!existing) {
        return res.status(404).json({ error: 'Draft variant not found in this workspace.' });
      }
      if (
        existing.status === 'PUBLISHED_AUTO' ||
        existing.status === 'PUBLISHED_MANUAL' ||
        existing.status === 'ARCHIVED'
      ) {
        return res.status(409).json({
          error:
            existing.status === 'ARCHIVED'
              ? 'Archived drafts cannot be edited.'
              : 'Published posts cannot be modified.',
        });
      }

      const nextCaption = parsed.data.caption ?? existing.caption;
      const nextHashtags = parsed.data.hashtags ?? existing.hashtags;
      const nextFormatId = parsed.data.formatId ?? existing.formatId;
      const nextAssetIds = parsed.data.assetIds ?? existing.assetIds;

      const attachedAssets = nextAssetIds.length
        ? await prisma.contentAsset.findMany({
            where: { workspaceId, id: { in: nextAssetIds } },
            select: { id: true, mediaType: true, aspectRatio: true, hasLicensedAudio: true },
          })
        : [];
      if (attachedAssets.length !== new Set(nextAssetIds).size) {
        return res.status(400).json({
          error: 'One or more attached media assets do not belong to this workspace.',
        });
      }

      // Authoritative server-side revalidation after edit
      const validation = validateVariantServerSide({
        platformId: existing.platformId,
        formatId: nextFormatId,
        caption: nextCaption,
        hashtags: nextHashtags,
        attachedAssets,
      });

      const contentChanged =
        (parsed.data.caption !== undefined && parsed.data.caption !== existing.caption) ||
        (parsed.data.headline !== undefined && (parsed.data.headline || null) !== existing.headline) ||
        (parsed.data.formatId !== undefined && validation.format.id !== existing.formatId) ||
        (parsed.data.hashtags !== undefined &&
          JSON.stringify(parsed.data.hashtags) !== JSON.stringify(existing.hashtags)) ||
        (parsed.data.assetIds !== undefined &&
          JSON.stringify(parsed.data.assetIds) !== JSON.stringify(existing.assetIds)) ||
        (parsed.data.targetUrl !== undefined && (parsed.data.targetUrl || null) !== existing.targetUrl);

      const updated = await prisma.$transaction(async (tx) => {
        const nextVersion = contentChanged ? existing.contentVersion + 1 : existing.contentVersion;
        const shouldRevokeApproval = contentChanged && existing.encifApproved;

        let cancelledJobsCount = 0;
        if (shouldRevokeApproval || contentChanged) {
          const cancelled = await tx.publishJob.updateMany({
            where: {
              variantId: existing.id,
              status: { in: ['QUEUED', 'RETRY_SCHEDULED'] },
            },
            data: {
              status: 'CANCELLED',
              lastErrorCode: 'APPROVAL_REVOKED_ON_EDIT',
              lastErrorMessage: `Cancelled automatically when variant was edited to v${nextVersion} by ${req.authUser!.name}.`,
            },
          });
          cancelledJobsCount = cancelled.count;
        }

        const nextScheduledFor = parsed.data.scheduledFor
          ? new Date(parsed.data.scheduledFor)
          : existing.scheduledFor;
        const safeScheduledFor = Number.isNaN(nextScheduledFor.getTime())
          ? existing.scheduledFor
          : nextScheduledFor;

        // Prevent a variant from remaining SCHEDULED without an active PublishJob,
        // and keep active PublishJob schedule in sync when only scheduledFor changes.
        let effectiveExistingStatus = existing.status;
        if (!contentChanged && existing.status === 'SCHEDULED') {
          const activeJobs = await tx.publishJob.findMany({
            where: {
              variantId: existing.id,
              status: { in: ['QUEUED', 'RETRY_SCHEDULED'] },
              expectedContentVersion: existing.contentVersion,
            },
            select: { id: true },
          });
          if (activeJobs.length === 0) {
            effectiveExistingStatus =
              existing.encifApproved && existing.approvedVersion === existing.contentVersion
                ? 'ENCIF_APPROVED'
                : 'DRAFT';
          } else if (parsed.data.scheduledFor) {
            await tx.publishJob.updateMany({
              where: { id: { in: activeJobs.map((j) => j.id) } },
              data: {
                scheduledFor: safeScheduledFor,
                nextAttemptAt: safeScheduledFor,
              },
            });
          }
        }

        const nextStatus: VariantStatus = !validation.isValid
          ? 'NEEDS_PRODUCTION'
          : shouldRevokeApproval
          ? 'DRAFT'
          : parsed.data.submitForApproval
          ? 'PENDING_ENCIF_APPROVAL'
          : existing.status === 'NEEDS_PRODUCTION'
          ? 'DRAFT'
          : contentChanged
          ? 'DRAFT'
          : effectiveExistingStatus;

        const variant = await tx.channelVariant.update({
          where: { id: existing.id },
          data: {
            headline: parsed.data.headline !== undefined ? parsed.data.headline || null : existing.headline,
            caption: nextCaption,
            hashtags: nextHashtags,
            ctaText: parsed.data.ctaText !== undefined ? parsed.data.ctaText || null : existing.ctaText,
            targetUrl: parsed.data.targetUrl !== undefined ? parsed.data.targetUrl || null : existing.targetUrl,
            formatId: validation.format.id,
            assetIds: attachedAssets.map((a) => a.id),
            scheduledFor: safeScheduledFor,
            productionFlags: validation.flags as unknown as object,
            contentVersion: nextVersion,
            approvedVersion: shouldRevokeApproval ? null : existing.approvedVersion,
            encifApproved: shouldRevokeApproval ? false : existing.encifApproved,
            encifApprovedBy: shouldRevokeApproval ? null : existing.encifApprovedBy,
            encifApprovedAt: shouldRevokeApproval ? null : existing.encifApprovedAt,
            approvedByUserId: shouldRevokeApproval ? null : existing.approvedByUserId,
            status: nextStatus,
          },
        });

        if (shouldRevokeApproval) {
          await tx.variantComment.create({
            data: {
              variantId: existing.id,
              workspaceId,
              authorUserId: req.authUser!.id,
              kind: 'APPROVAL_AUDIT',
              body: `Approval revoked automatically because copy/media was edited (v${existing.contentVersion} -> v${nextVersion}). ${cancelledJobsCount} queued publishing job(s) cancelled. Fresh ENCIF approval is required.`,
            },
          });
        }

        return {
          variant,
          validation: {
            isValid: validation.isValid,
            blockers: validation.blockers,
            flags: validation.flags,
          },
          approvalRevoked: shouldRevokeApproval,
          cancelledJobsCount,
        };
      });

      return res.json(updated);
    } catch (err) {
      return next(err);
    }
  }
);

// --- Comments & Change Requests (Client Reviewer + AM + ENCIF Admin) ---

const commentSchema = z.object({
  body: z.string().min(1).max(2000),
  requestChanges: z.boolean().optional().default(false),
});

workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/variants/:variantId/comments',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:comment_or_request_changes'),
  async (req, res, next) => {
    try {
      const parsed = commentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Comment text is required.' });
      }
      const { workspaceId, variantId } = req.params;
      const variant = await prisma.channelVariant.findFirst({
        where: { id: variantId, workspaceId },
      });
      if (!variant) {
        return res.status(404).json({ error: 'Variant not found in this workspace.' });
      }

      const result = await prisma.$transaction(async (tx) => {
        const comment = await tx.variantComment.create({
          data: {
            variantId: variant.id,
            workspaceId,
            authorUserId: req.authUser!.id,
            kind: parsed.data.requestChanges ? 'CHANGE_REQUEST' : 'COMMENT',
            body: parsed.data.body.trim(),
          },
          include: {
            author: { select: { id: true, name: true, email: true, systemRole: true } },
          },
        });

        if (parsed.data.requestChanges) {
          await tx.channelVariant.update({
            where: { id: variant.id },
            data: {
              changeRequestedNote: parsed.data.body.trim(),
              changeRequestedByUserId: req.authUser!.id,
              changeRequestedAt: new Date(),
              status:
                variant.status === 'PUBLISHED_AUTO' || variant.status === 'PUBLISHED_MANUAL'
                  ? variant.status
                  : 'DRAFT',
            },
          });
        }

        return comment;
      });

      return res.status(201).json({ comment: result });
    } catch (err) {
      return next(err);
    }
  }
);

// --- Final Approval (ENCIF Admin or explicitly permitted Account Manager; Client Reviewer 403) ---

workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/variants/:variantId/approve',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:final_approve'),
  async (req, res, next) => {
    try {
      const { workspaceId, variantId } = req.params;
      const variant = await prisma.channelVariant.findFirst({
        where: { id: variantId, workspaceId },
        include: { account: true },
      });
      if (!variant) {
        return res.status(404).json({ error: 'Variant not found in this workspace.' });
      }
      if (variant.status === 'ARCHIVED') {
        return res.status(409).json({ error: 'Archived drafts cannot be approved.' });
      }

      const attachedAssets = variant.assetIds.length
        ? await prisma.contentAsset.findMany({
            where: { workspaceId, id: { in: variant.assetIds } },
            select: { id: true, mediaType: true, aspectRatio: true, hasLicensedAudio: true },
          })
        : [];
      const validation = validateVariantServerSide({
        platformId: variant.platformId,
        formatId: variant.formatId,
        caption: variant.caption,
        hashtags: variant.hashtags,
        attachedAssets,
      });

      if (!validation.isValid) {
        await prisma.channelVariant.update({
          where: { id: variant.id },
          data: {
            status: 'NEEDS_PRODUCTION',
            productionFlags: validation.flags as unknown as object,
          },
        });
        return res.status(409).json({
          error: `Resolve production blockers before approval: ${validation.blockers
            .map((b) => `${b.label} (${b.fixLabel})`)
            .join('; ')}`,
          blockers: validation.blockers,
        });
      }

      const now = new Date();
      const eligibility = evaluatePublishEligibility(variant.account);
      const nextStatus: VariantStatus =
        variant.account.connectionState === 'MANUAL_ONLY' || !eligibility.eligibleForAutoPublish
          ? 'MANUAL_HANDOFF_READY'
          : 'ENCIF_APPROVED';

      const updated = await prisma.$transaction(async (tx) => {
        const v = await tx.channelVariant.update({
          where: { id: variant.id },
          data: {
            encifApproved: true,
            approvedVersion: variant.contentVersion,
            approvedByUserId: req.authUser!.id,
            encifApprovedBy: req.authUser!.name,
            encifApprovedAt: now,
            changeRequestedNote: null,
            status: nextStatus,
          },
        });
        await tx.variantComment.create({
          data: {
            variantId: variant.id,
            workspaceId,
            authorUserId: req.authUser!.id,
            kind: 'APPROVAL_AUDIT',
            body: `Final ENCIF approval granted for content v${variant.contentVersion} by ${req.authUser!.name}.`,
          },
        });
        return v;
      });

      return res.json({ variant: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// --- Durable Job Queueing (ENCIF Admin or explicitly permitted Account Manager; Client Reviewer 403) ---

workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/variants/:variantId/queue',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:publish_or_queue'),
  async (req, res, next) => {
    try {
      const { workspaceId, variantId } = req.params;
      const variant = await prisma.channelVariant.findFirst({
        where: { id: variantId, workspaceId },
        include: { account: true },
      });
      if (!variant) {
        return res.status(404).json({ error: 'Variant not found in this workspace.' });
      }
      if (!variant.encifApproved || variant.approvedVersion !== variant.contentVersion) {
        return res.status(409).json({
          error: `Final ENCIF approval for current version v${variant.contentVersion} is required before queueing.`,
        });
      }
      if (variant.status === 'ARCHIVED') {
        return res.status(409).json({ error: 'Archived drafts cannot be queued for publishing.' });
      }
      if (variant.status === 'PUBLISHED_AUTO' || variant.status === 'PUBLISHED_MANUAL') {
        return res.status(409).json({ error: 'This post is already published.' });
      }

      const attachedAssets = variant.assetIds.length
        ? await prisma.contentAsset.findMany({
            where: { workspaceId, id: { in: variant.assetIds } },
            select: {
              id: true,
              mediaType: true,
              aspectRatio: true,
              hasLicensedAudio: true,
              mimeType: true,
              storageBackend: true,
              storageKey: true,
              storageStatus: true,
              fileName: true,
            },
          })
        : [];

      const validation = validateVariantServerSide({
        platformId: variant.platformId,
        formatId: variant.formatId,
        caption: variant.caption,
        hashtags: variant.hashtags,
        attachedAssets,
      });
      if (!validation.isValid) {
        return res.status(409).json({
          error: `Cannot schedule auto-publish until production blockers are resolved: ${validation.blockers
            .map((b) => `${b.label} (${b.fixLabel})`)
            .join('; ')}`,
          blockers: validation.blockers,
        });
      }

      const eligibility = evaluatePublishEligibility(variant.account);
      if (!eligibility.eligibleForAutoPublish) {
        return res.status(409).json({
          error: `Cannot queue automatic publishing for ${variant.account.displayName}: ${eligibility.reasons.join(' ')}`,
          eligibility,
        });
      }

      const support = evaluateAutoPublishDispatchSupport({
        platformId: variant.platformId,
        formatId: variant.formatId,
        attachedAssets,
      });
      if (!support.supported) {
        return res.status(409).json({
          error: support.reason || 'This format or channel is not supported for live auto-publishing.',
          code: support.code,
        });
      }

      const requiredMedia = support.primaryImageAsset || support.primaryVideoAsset;
      if (support.requiresSignedMediaUrl && requiredMedia) {
        const exists = await mediaObjectExists({
          storageBackend: requiredMedia.storageBackend,
          storageKey: requiredMedia.storageKey,
        });
        if (!exists) {
          await prisma.contentAsset
            .update({
              where: { id: requiredMedia.id },
              data: { storageStatus: 'MISSING_REPLACEMENT_REQUIRED' },
            })
            .catch(() => {});
          return res.status(409).json({
            error: `Cannot schedule auto-publish because attached media "${requiredMedia.fileName}" is missing from ${requiredMedia.storageBackend} storage and has been flagged for replacement. Replace the file in Content Bank before scheduling.`,
            code: 'MEDIA_REPLACEMENT_REQUIRED',
          });
        }
      }

      const scheduledFor = req.body?.scheduledFor
        ? new Date(req.body.scheduledFor)
        : variant.scheduledFor;
      const safeSchedule = Number.isNaN(scheduledFor.getTime()) ? new Date() : scheduledFor;

      const idempotencyKey = `job:${variant.id}:v${variant.contentVersion}:${variant.accountId}`;

      const existingJob = await prisma.publishJob.findUnique({ where: { idempotencyKey } });
      if (existingJob) {
        if (existingJob.status === 'SUCCEEDED') {
          return res.status(409).json({
            error: 'This approved version has already been published.',
            job: existingJob,
          });
        }
        if (existingJob.status === 'NEEDS_RECONCILIATION') {
          return res.status(409).json({
            error:
              'A previous publish attempt had an uncertain network outcome. Verify whether the post appeared on the platform before editing or re-queueing to prevent duplicates.',
            job: existingJob,
          });
        }
        if (
          existingJob.status === 'QUEUED' ||
          existingJob.status === 'RETRY_SCHEDULED' ||
          existingJob.status === 'CLAIMED'
        ) {
          // Ensure variant is cleanly synced to SCHEDULED only when an active job genuinely exists
          if (variant.status !== 'SCHEDULED') {
            await prisma.channelVariant.update({
              where: { id: variant.id },
              data: { status: 'SCHEDULED', scheduledFor: existingJob.scheduledFor },
            });
          }
          return res.status(200).json({
            job: existingJob,
            deduplicated: true,
          });
        }
      }

      const result = await prisma.$transaction(async (tx) => {
        // Cancel any older active jobs for previous versions
        await tx.publishJob.updateMany({
          where: {
            variantId: variant.id,
            status: { in: ['QUEUED', 'RETRY_SCHEDULED'] },
          },
          data: { status: 'CANCELLED', lastErrorMessage: 'Superseded by newer publish job.' },
        });

        const job = existingJob
          ? await tx.publishJob.update({
              where: { id: existingJob.id },
              data: {
                status: 'QUEUED' as PublishJobStatus,
                scheduledFor: safeSchedule,
                nextAttemptAt: safeSchedule,
                attempts: 0,
                expectedContentVersion: variant.contentVersion,
                lastErrorCode: null,
                lastErrorMessage: null,
                uncertainOutcome: false,
                lockedAt: null,
                lockedBy: null,
              },
            })
          : await tx.publishJob.create({
              data: {
                variantId: variant.id,
                workspaceId,
                accountId: variant.accountId,
                platformId: variant.platformId,
                expectedContentVersion: variant.contentVersion,
                idempotencyKey,
                status: 'QUEUED',
                scheduledFor: safeSchedule,
                nextAttemptAt: safeSchedule,
                maxAttempts: Number(process.env.MAX_PUBLISH_RETRIES || 4),
              },
            });

        const updatedVariant = await tx.channelVariant.update({
          where: { id: variant.id },
          data: {
            scheduledFor: safeSchedule,
            status: 'SCHEDULED',
            lastErrorCode: null,
            lastErrorDetail: null,
          },
        });

        return { job, variant: updatedVariant };
      });

      return res.status(201).json(result);
    } catch (err) {
      return next(err);
    }
  }
);

// --- Manual Handoff Logging (Preserves full manual publishing workflow across all 11 channels) ---

const manualHandoffSchema = z.object({
  reminderAt: z.string().optional(),
  reminderNote: z.string().max(500).optional(),
  livePostUrl: z.string().url().optional().or(z.literal('')),
  publishedAt: z.string().optional(),
  markAsPublished: z.boolean().optional().default(false),
});

workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/variants/:variantId/manual-handoff',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manual_handoff'),
  async (req, res, next) => {
    try {
      const parsed = manualHandoffSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Provide a valid live post URL or reminder details.' });
      }
      const { workspaceId, variantId } = req.params;
      const variant = await prisma.channelVariant.findFirst({
        where: { id: variantId, workspaceId },
      });
      if (!variant) {
        return res.status(404).json({ error: 'Variant not found in this workspace.' });
      }
      if (variant.status === 'ARCHIVED') {
        return res.status(409).json({ error: 'Archived drafts cannot be marked published.' });
      }

      const liveUrl = parsed.data.livePostUrl?.trim() || null;
      const shouldMarkPublished = Boolean(liveUrl) || parsed.data.markAsPublished;

      if (shouldMarkPublished) {
        if (!liveUrl) {
          return res.status(400).json({
            error: 'A live post URL is required to mark a manual post as Published.',
          });
        }
        if (!variant.encifApproved || variant.approvedVersion !== variant.contentVersion) {
          return res.status(409).json({
            error: 'Current content version must have ENCIF final approval before marking as Published.',
          });
        }
      }

      const reminderDate = parsed.data.reminderAt ? new Date(parsed.data.reminderAt) : null;
      const actualPubDate = shouldMarkPublished
        ? parsed.data.publishedAt && !Number.isNaN(new Date(parsed.data.publishedAt).getTime())
          ? new Date(parsed.data.publishedAt)
          : new Date()
        : variant.publishedAt;

      const updated = await prisma.channelVariant.update({
        where: { id: variant.id },
        data: {
          manualReminderAt:
            reminderDate && !Number.isNaN(reminderDate.getTime())
              ? reminderDate
              : variant.manualReminderAt,
          manualNote: parsed.data.reminderNote ?? variant.manualNote,
          liveManualUrl: liveUrl ?? variant.liveManualUrl,
          externalPostUrl: liveUrl ?? variant.externalPostUrl,
          publishedAt: actualPubDate,
          status: shouldMarkPublished
            ? 'PUBLISHED_MANUAL'
            : variant.encifApproved
            ? 'MANUAL_HANDOFF_READY'
            : variant.status,
        },
      });

      return res.json({ variant: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// --- Archive Unpublished Draft (removes obsolete entries cleanly from active queue) ---

workspacesAndContentRouter.post(
  '/workspaces/:workspaceId/variants/:variantId/archive',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, variantId } = req.params;
      const existing = await prisma.channelVariant.findFirst({
        where: { id: variantId, workspaceId },
      });
      if (!existing) {
        return res.status(404).json({ error: 'Draft variant not found in this workspace.' });
      }
      if (existing.status === 'PUBLISHED_AUTO' || existing.status === 'PUBLISHED_MANUAL') {
        return res.status(409).json({
          error: 'Published posts cannot be archived.',
        });
      }
      if (existing.status === 'ARCHIVED') {
        return res.json({ variant: existing, cancelledJobsCount: 0 });
      }

      const result = await prisma.$transaction(async (tx) => {
        const cancelled = await tx.publishJob.updateMany({
          where: {
            variantId: existing.id,
            status: { in: ['QUEUED', 'RETRY_SCHEDULED'] },
          },
          data: {
            status: 'CANCELLED',
            lastErrorCode: 'VARIANT_ARCHIVED',
            lastErrorMessage: `Cancelled automatically when draft was archived by ${req.authUser!.name}.`,
          },
        });

        const variant = await tx.channelVariant.update({
          where: { id: existing.id },
          data: {
            status: 'ARCHIVED',
            encifApproved: false,
            approvedVersion: null,
            encifApprovedBy: null,
            encifApprovedAt: null,
            approvedByUserId: null,
          },
        });

        await tx.variantComment.create({
          data: {
            variantId: existing.id,
            workspaceId,
            authorUserId: req.authUser!.id,
            kind: 'APPROVAL_AUDIT',
            body: `Draft archived by ${req.authUser!.name} and removed from the active queue (${cancelled.count} queued job(s) cancelled).`,
          },
        });

        return { variant, cancelledJobsCount: cancelled.count };
      });

      return res.json(result);
    } catch (err) {
      return next(err);
    }
  }
);
