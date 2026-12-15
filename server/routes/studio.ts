import { Router } from 'express';
import { PlanEntryStatus, ProductionItemType, VariantStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { requireAuth, requireCsrf, requireWorkspaceCapability } from '../auth.js';
import {
  buildDefaultGraphicSpec,
  GraphicDesignSpec,
  runGraphicPreflightChecks,
} from '../studioGraphics.js';
import {
  computePlannedPostCount,
  ConfirmedEventItem,
  generateMonthlyPlanEntries,
  PlannerWorkspaceContext,
} from '../studioPlanner.js';
import {
  estimateBatchUsage,
  generateStudioCopy,
  RegenerateField,
} from '../studioWriter.js';
import { validateVariantServerSide } from '../variantValidation.js';

export const studioRouter = Router();

function toPlannerWorkspace(ws: {
  id: string;
  name: string;
  industry: string;
  timezone: string;
  spellingLocale: string;
  logoAssetId: string | null;
  brandPrimaryColor: string;
  brandSecondaryColor: string;
  brandTone: string | null;
  brandAudience: string | null;
  brandLocation: string | null;
  approvedFacts: string[];
  confirmedEvents: unknown;
  examplePosts: string[];
}): PlannerWorkspaceContext {
  return {
    id: ws.id,
    name: ws.name,
    industry: ws.industry,
    timezone: ws.timezone || 'Europe/London',
    spellingLocale: ws.spellingLocale || 'en-GB',
    logoAssetId: ws.logoAssetId,
    brandPrimaryColor: ws.brandPrimaryColor || '#EE4216',
    brandSecondaryColor: ws.brandSecondaryColor || '#F5C518',
    brandTone: ws.brandTone,
    brandAudience: ws.brandAudience,
    brandLocation: ws.brandLocation,
    approvedFacts: ws.approvedFacts || [],
    confirmedEvents: Array.isArray(ws.confirmedEvents)
      ? (ws.confirmedEvents as ConfirmedEventItem[])
      : [],
    examplePosts: ws.examplePosts || [],
  };
}

// 1. List Monthly Plans, Entries & Production Jobs for this workspace ONLY
studioRouter.get(
  '/workspaces/:workspaceId/studio/plans',
  requireAuth,
  requireWorkspaceCapability('workspace:read'),
  async (req, res, next) => {
    try {
      const { workspaceId } = req.params;
      const plans = await prisma.monthlyContentPlan.findMany({
        where: { workspaceId },
        include: {
          entries: {
            where: { status: { not: 'REMOVED' } },
            orderBy: [{ dayNumber: 'asc' }, { slotIndex: 'asc' }],
          },
          productionJobs: {
            orderBy: { createdAt: 'desc' },
            take: 15,
          },
        },
        orderBy: { createdAt: 'desc' },
      });
      return res.json({ plans });
    } catch (err) {
      return next(err);
    }
  }
);

const planConfigSchema = z.object({
  monthKey: z.string().regex(/^\d{4}-\d{2}$/),
  postsPerDay: z.number().int().min(1).max(4).default(2),
  campaignGoals: z.array(z.string().max(180)).default([]),
  briefSummary: z.string().max(3000).optional().default(''),
  destinationAccountIds: z.array(z.string().min(1)).min(1),
  channelOverrides: z
    .record(
      z.string(),
      z.object({
        formatId: z.string().optional(),
        weight: z.number().int().min(1).max(4).optional(),
      })
    )
    .optional()
    .default({}),
  dayOverrides: z.record(z.string(), z.number().int().min(0).max(6)).optional().default({}),
});

// 2. Preview exact planned post count & cadence BEFORE creating a monthly plan
studioRouter.post(
  '/workspaces/:workspaceId/studio/plans/preview',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const parsed = planConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: 'Invalid monthly plan configuration.', details: parsed.error.flatten() });
      }
      const { workspaceId } = req.params;
      const ws = await prisma.clientWorkspace.findUnique({ where: { id: workspaceId } });
      if (!ws) return res.status(404).json({ error: 'Workspace not found.' });

      const { daysInMonth, plannedPostCount } = computePlannedPostCount(
        parsed.data.monthKey,
        parsed.data.postsPerDay,
        parsed.data.dayOverrides
      );
      const usageEstimate = estimateBatchUsage(plannedPostCount, 'BOTH');

      return res.json({
        monthKey: parsed.data.monthKey,
        daysInMonth,
        postsPerDay: parsed.data.postsPerDay,
        plannedPostCount,
        timezone: ws.timezone,
        usageEstimate,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// 3. Create Persisted Monthly Plan (editable plan BEFORE copy & graphics generation)
studioRouter.post(
  '/workspaces/:workspaceId/studio/plans',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const parsed = planConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: 'Invalid monthly plan payload.', details: parsed.error.flatten() });
      }
      const { workspaceId } = req.params;
      const [ws, accounts, assets, recentVariants] = await Promise.all([
        prisma.clientWorkspace.findUnique({ where: { id: workspaceId } }),
        prisma.connectedAccount.findMany({
          where: { workspaceId, id: { in: parsed.data.destinationAccountIds } },
          select: {
            id: true,
            platformId: true,
            displayName: true,
            handle: true,
            connectionState: true,
          },
        }),
        prisma.contentAsset.findMany({
          where: { workspaceId },
          select: { id: true, mediaType: true, title: true, approvedByEncif: true },
        }),
        prisma.channelVariant.findMany({
          where: { workspaceId, status: { not: 'ARCHIVED' } },
          select: { headline: true },
          orderBy: { createdAt: 'desc' },
          take: 40,
        }),
      ]);

      if (!ws) return res.status(404).json({ error: 'Workspace not found.' });
      if (accounts.length !== new Set(parsed.data.destinationAccountIds).size) {
        return res.status(400).json({
          error: 'One or more selected destination accounts do not belong to this workspace.',
        });
      }

      const generated = generateMonthlyPlanEntries({
        workspace: toPlannerWorkspace(ws),
        input: {
          monthKey: parsed.data.monthKey,
          postsPerDay: parsed.data.postsPerDay,
          campaignGoals: parsed.data.campaignGoals,
          briefSummary: parsed.data.briefSummary,
          accounts,
          channelOverrides: parsed.data.channelOverrides,
          dayOverrides: parsed.data.dayOverrides,
        },
        approvedAssets: assets,
        recentTopics: recentVariants.map((v) => v.headline || '').filter(Boolean),
      });

      const createdPlan = await prisma.monthlyContentPlan.create({
        data: {
          workspaceId,
          monthKey: parsed.data.monthKey,
          daysInMonth: generated.daysInMonth,
          postsPerDay: parsed.data.postsPerDay,
          plannedPostCount: generated.plannedPostCount,
          timezone: ws.timezone,
          campaignGoals: parsed.data.campaignGoals,
          briefSummary: parsed.data.briefSummary || null,
          destinationAccountIds: accounts.map((a) => a.id),
          channelOverrides: parsed.data.channelOverrides as object,
          status: 'DRAFT',
          createdByUserId: req.authUser!.id,
          entries: {
            create: generated.entries.map((e) => ({
              workspaceId,
              dayNumber: e.dayNumber,
              weekNumber: e.weekNumber,
              slotIndex: e.slotIndex,
              scheduledFor: e.scheduledFor,
              accountId: e.accountId,
              platformId: e.platformId,
              formatId: e.formatId,
              objective: e.objective,
              theme: e.theme,
              topic: e.topic,
              messageBrief: e.messageBrief,
              callToAction: e.callToAction,
              requiredMediaKind: e.requiredMediaKind,
              missingFacts: e.missingFacts,
              missingAssets: e.missingAssets,
              status: 'PROPOSED',
            })),
          },
        },
        include: {
          entries: { orderBy: [{ dayNumber: 'asc' }, { slotIndex: 'asc' }] },
          productionJobs: true,
        },
      });

      return res.status(201).json({
        plan: createdPlan,
        themeSummary: generated.themeSummary,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// 4. Edit, Move, Replace, Remove, or Approve an individual plan entry (or edit its Copy / Layered GraphicSpec)
const updateEntrySchema = z.object({
  dayNumber: z.number().int().min(1).max(31).optional(),
  scheduledFor: z.string().optional(),
  accountId: z.string().optional(),
  formatId: z.string().optional(),
  topic: z.string().min(2).max(200).optional(),
  theme: z.string().max(120).optional(),
  objective: z.string().max(240).optional(),
  messageBrief: z.string().max(1200).optional(),
  callToAction: z.string().max(240).optional(),
  requiredMediaKind: z.string().optional(),
  status: z.enum(['PROPOSED', 'APPROVED', 'REMOVED']).optional(),
  generatedHook: z.string().optional(),
  generatedCaption: z.string().optional(),
  generatedCta: z.string().optional(),
  generatedHashtags: z.array(z.string()).optional(),
  graphicSpec: z.any().optional(),
  renderedAssetId: z.string().nullable().optional(),
});

studioRouter.patch(
  '/workspaces/:workspaceId/studio/entries/:entryId',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const parsed = updateEntrySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid plan entry update.' });
      }
      const { workspaceId, entryId } = req.params;
      const existing = await prisma.monthlyPlanEntry.findFirst({
        where: { id: entryId, workspaceId },
      });
      if (!existing) return res.status(404).json({ error: 'Plan entry not found.' });

      const data: Record<string, unknown> = {};
      if (parsed.data.dayNumber !== undefined) {
        data.dayNumber = parsed.data.dayNumber;
        data.weekNumber = Math.min(5, Math.floor((parsed.data.dayNumber - 1) / 7) + 1);
      }
      if (parsed.data.scheduledFor) {
        const dt = new Date(parsed.data.scheduledFor);
        if (!Number.isNaN(dt.getTime())) data.scheduledFor = dt;
      }
      if (parsed.data.accountId && parsed.data.accountId !== existing.accountId) {
        const acc = await prisma.connectedAccount.findFirst({
          where: { id: parsed.data.accountId, workspaceId },
        });
        if (!acc) {
          return res.status(400).json({ error: 'Destination account does not belong to this workspace.' });
        }
        data.accountId = acc.id;
        data.platformId = acc.platformId;
      }
      if (parsed.data.formatId) data.formatId = parsed.data.formatId;
      if (parsed.data.topic) data.topic = parsed.data.topic.trim();
      if (parsed.data.theme) data.theme = parsed.data.theme.trim();
      if (parsed.data.objective) data.objective = parsed.data.objective.trim();
      if (parsed.data.messageBrief !== undefined) data.messageBrief = parsed.data.messageBrief;
      if (parsed.data.callToAction !== undefined) data.callToAction = parsed.data.callToAction;
      if (parsed.data.requiredMediaKind) data.requiredMediaKind = parsed.data.requiredMediaKind;

      if (parsed.data.status) {
        data.status = parsed.data.status as PlanEntryStatus;
        if (parsed.data.status === 'APPROVED') {
          data.approvedByUserId = req.authUser!.id;
          data.approvedAt = new Date();
        }
      }

      // Mark copyUserEdited=true when a user edits copy so retries never clobber human edits
      if (
        parsed.data.generatedHook !== undefined ||
        parsed.data.generatedCaption !== undefined ||
        parsed.data.generatedCta !== undefined ||
        parsed.data.generatedHashtags !== undefined
      ) {
        if (parsed.data.generatedHook !== undefined) data.generatedHook = parsed.data.generatedHook;
        if (parsed.data.generatedCaption !== undefined)
          data.generatedCaption = parsed.data.generatedCaption;
        if (parsed.data.generatedCta !== undefined) data.generatedCta = parsed.data.generatedCta;
        if (parsed.data.generatedHashtags !== undefined)
          data.generatedHashtags = parsed.data.generatedHashtags;
        data.copyUserEdited = true;
        data.copyStatus = 'ready';
      }

      // Validate graphicSpec references ONLY assets belonging to this workspace & recompute preflight checks
      if (parsed.data.graphicSpec) {
        const spec = parsed.data.graphicSpec as GraphicDesignSpec;
        const referencedAssetIds = [spec.photoLayer?.assetId, spec.logoLayer?.assetId].filter(
          (id): id is string => Boolean(id)
        );
        if (referencedAssetIds.length > 0) {
          const ownedAssets = await prisma.contentAsset.findMany({
            where: { workspaceId, id: { in: referencedAssetIds } },
            select: { id: true },
          });
          if (ownedAssets.length !== new Set(referencedAssetIds).size) {
            return res.status(403).json({
              error: 'Graphics Studio assets (photo/logo) must belong to the current workspace.',
            });
          }
        }
        const requiresPhoto =
          spec.layoutId === 'hero_flyer' || spec.layoutId === 'editorial_split';
        spec.checks = runGraphicPreflightChecks(spec, requiresPhoto);
        data.graphicSpec = spec as unknown as object;
        data.graphicStatus = 'ready';
      }

      if (parsed.data.renderedAssetId !== undefined) {
        if (parsed.data.renderedAssetId) {
          const owned = await prisma.contentAsset.findFirst({
            where: { id: parsed.data.renderedAssetId, workspaceId },
            select: { id: true },
          });
          if (!owned) {
            return res.status(403).json({ error: 'Rendered artwork does not belong to this workspace.' });
          }
        }
        data.renderedAssetId = parsed.data.renderedAssetId;
      }

      const updated = await prisma.monthlyPlanEntry.update({
        where: { id: existing.id },
        data,
      });

      return res.json({ entry: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// 5. Batch-Approve a Week (1..5) in one click
studioRouter.post(
  '/workspaces/:workspaceId/studio/plans/:planId/approve-week',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const weekNumber = Number(req.body?.weekNumber);
      if (!Number.isInteger(weekNumber) || weekNumber < 1 || weekNumber > 5) {
        return res.status(400).json({ error: 'weekNumber must be an integer between 1 and 5.' });
      }
      const { workspaceId, planId } = req.params;
      const result = await prisma.monthlyPlanEntry.updateMany({
        where: {
          planId,
          workspaceId,
          weekNumber,
          status: 'PROPOSED',
        },
        data: {
          status: 'APPROVED',
          approvedByUserId: req.authUser!.id,
          approvedAt: new Date(),
        },
      });
      return res.json({ approvedCount: result.count, weekNumber });
    } catch (err) {
      return next(err);
    }
  }
);

// 6. Estimate Batch Generation Usage BEFORE running a production job
studioRouter.post(
  '/workspaces/:workspaceId/studio/plans/:planId/estimate',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, planId } = req.params;
      const weekNumber = req.body?.weekNumber ? Number(req.body.weekNumber) : undefined;
      const itemType = (req.body?.itemType || 'BOTH') as ProductionItemType;
      const entryIds = Array.isArray(req.body?.entryIds) ? (req.body.entryIds as string[]) : undefined;

      const entries = await prisma.monthlyPlanEntry.findMany({
        where: {
          planId,
          workspaceId,
          status: { not: 'REMOVED' },
          ...(weekNumber ? { weekNumber } : {}),
          ...(entryIds?.length ? { id: { in: entryIds } } : {}),
        },
        select: { id: true },
      });

      const estimate = estimateBatchUsage(entries.length, itemType);
      return res.json({ estimate, entryIds: entries.map((e) => e.id) });
    } catch (err) {
      return next(err);
    }
  }
);

async function produceEntriesInternal(params: {
  workspaceId: string;
  planId: string;
  entryIds: string[];
  itemType: ProductionItemType;
  scopeLabel: string;
  userId: string;
  forceOverwriteCopy?: boolean;
}) {
  const { workspaceId, planId, entryIds, itemType, scopeLabel, userId, forceOverwriteCopy } = params;
  const [ws, entries, suppliedPhotos] = await Promise.all([
    prisma.clientWorkspace.findUnique({ where: { id: workspaceId } }),
    prisma.monthlyPlanEntry.findMany({
      where: { planId, workspaceId, id: { in: entryIds }, status: { not: 'REMOVED' } },
      orderBy: [{ dayNumber: 'asc' }, { slotIndex: 'asc' }],
    }),
    prisma.contentAsset.findMany({
      where: { workspaceId, mediaType: 'IMAGE' },
      select: { id: true, title: true },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  if (!ws) throw new Error('Workspace not found.');

  // Exclude workspace logo from general photo pool when other photos exist
  const photoPool = suppliedPhotos.filter((a) => a.id !== ws.logoAssetId);
  const effectivePhotos = photoPool.length > 0 ? photoPool : suppliedPhotos;

  const estimate = estimateBatchUsage(entries.length, itemType);
  const job = await prisma.studioProductionJob.create({
    data: {
      planId,
      workspaceId,
      scopeLabel,
      entryIds: entries.map((e) => e.id),
      itemType,
      status: 'RUNNING',
      totalItems: entries.length,
      completedItems: 0,
      failedItems: 0,
      estimatedTokens: estimate.estimatedTokens,
      estimatedCostUsd: estimate.estimatedCostUsd,
      providerLabel: estimate.textProvider,
      createdByUserId: userId,
      startedAt: new Date(),
    },
  });

  const plannerWs = toPlannerWorkspace(ws);
  let completedItems = 0;
  let failedItems = 0;

  for (const entry of entries) {
    try {
      const patch: Record<string, unknown> = {};

      if (itemType === 'COPY' || itemType === 'BOTH') {
        // Preserve user-edited copy on retry unless explicitly forced!
        if (!entry.copyUserEdited || forceOverwriteCopy) {
          const written = await generateStudioCopy({
            workspace: plannerWs,
            entry: {
              platformId: entry.platformId,
              formatId: entry.formatId,
              objective: entry.objective,
              theme: entry.theme,
              topic: entry.topic,
              messageBrief: entry.messageBrief,
              callToAction: entry.callToAction,
              requiredMediaKind: entry.requiredMediaKind,
              scheduledFor: entry.scheduledFor,
            },
            variantSeed: entry.dayNumber + entry.slotIndex,
          });
          patch.generatedHook = written.hook;
          patch.generatedCaption = written.caption;
          patch.generatedCta = written.cta;
          patch.generatedHashtags = written.hashtags;
          patch.factSources = written.factSources;
          patch.missingFacts = Array.from(new Set([...entry.missingFacts, ...written.missingFacts]));
          patch.copyStatus = 'ready';
          patch.copyError = null;
        }
      }

      if (itemType === 'GRAPHIC' || itemType === 'BOTH') {
        // Preserve existing user-edited graphicSpec photo/logo if present on retry
        const existingSpec = entry.graphicSpec as GraphicDesignSpec | null;
        const spec = existingSpec
          ? {
              ...existingSpec,
              checks: runGraphicPreflightChecks(
                existingSpec,
                existingSpec.layoutId === 'hero_flyer' ||
                  existingSpec.layoutId === 'editorial_split'
              ),
            }
          : buildDefaultGraphicSpec({
              workspace: plannerWs,
              platformId: entry.platformId,
              requiredMediaKind: entry.requiredMediaKind,
              theme: entry.theme,
              topic: entry.topic,
              messageBrief: entry.messageBrief,
              callToAction: entry.callToAction,
              dayNumber: entry.dayNumber,
              suppliedPhotos: effectivePhotos,
            });
        patch.graphicSpec = spec as unknown as object;
        patch.graphicStatus = 'ready';
        patch.graphicError = null;
      }

      if (entry.status !== 'SENT_TO_CALENDAR') {
        patch.status = 'READY_FOR_REVIEW';
      }

      await prisma.monthlyPlanEntry.update({
        where: { id: entry.id },
        data: patch,
      });
      completedItems += 1;
    } catch (err) {
      failedItems += 1;
      const msg = err instanceof Error ? err.message : 'Production failed';
      await prisma.monthlyPlanEntry.update({
        where: { id: entry.id },
        data: {
          status: 'FAILED',
          ...(itemType !== 'GRAPHIC' ? { copyStatus: 'failed', copyError: msg } : {}),
          ...(itemType !== 'COPY' ? { graphicStatus: 'failed', graphicError: msg } : {}),
        },
      });
    }
  }

  const finalJobStatus =
    failedItems === 0 ? 'COMPLETED' : completedItems > 0 ? 'PARTIAL_FAILURE' : 'FAILED';

  const finishedJob = await prisma.studioProductionJob.update({
    where: { id: job.id },
    data: {
      status: finalJobStatus,
      completedItems,
      failedItems,
      completedAt: new Date(),
    },
  });

  await prisma.monthlyContentPlan.update({
    where: { id: planId },
    data: { status: 'IN_PRODUCTION' },
  });

  return finishedJob;
}

// 7. Run Batch Production Job (supports single week, custom selection, or full approved plan)
studioRouter.post(
  '/workspaces/:workspaceId/studio/plans/:planId/produce',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, planId } = req.params;
      const weekNumber = req.body?.weekNumber ? Number(req.body.weekNumber) : undefined;
      const itemType = (req.body?.itemType || 'BOTH') as ProductionItemType;
      const entryIdsParam = Array.isArray(req.body?.entryIds)
        ? (req.body.entryIds as string[])
        : undefined;

      const targetEntries = await prisma.monthlyPlanEntry.findMany({
        where: {
          planId,
          workspaceId,
          status: { not: 'REMOVED' },
          ...(weekNumber ? { weekNumber } : {}),
          ...(entryIdsParam?.length ? { id: { in: entryIdsParam } } : {}),
        },
        select: { id: true },
      });

      if (targetEntries.length === 0) {
        return res.status(400).json({ error: 'No eligible entries found for production.' });
      }

      const scopeLabel = weekNumber
        ? `Week ${weekNumber} (${targetEntries.length} posts)`
        : `Batch (${targetEntries.length} posts)`;

      const job = await produceEntriesInternal({
        workspaceId,
        planId,
        entryIds: targetEntries.map((e) => e.id),
        itemType,
        scopeLabel,
        userId: req.authUser!.id,
      });

      return res.status(201).json({ job });
    } catch (err) {
      return next(err);
    }
  }
);

// 8. Retry a Single Entry's Copy or Graphic (preserves user edits & prevents duplicates!)
studioRouter.post(
  '/workspaces/:workspaceId/studio/entries/:entryId/retry',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, entryId } = req.params;
      const itemType = (req.body?.itemType || 'BOTH') as ProductionItemType;
      const entry = await prisma.monthlyPlanEntry.findFirst({
        where: { id: entryId, workspaceId },
      });
      if (!entry) return res.status(404).json({ error: 'Plan entry not found.' });

      const job = await produceEntriesInternal({
        workspaceId,
        planId: entry.planId,
        entryIds: [entry.id],
        itemType,
        scopeLabel: `Retry ${itemType} · Day ${entry.dayNumber}`,
        userId: req.authUser!.id,
        forceOverwriteCopy: false,
      });
      const updated = await prisma.monthlyPlanEntry.findUnique({ where: { id: entry.id } });
      return res.json({ job, entry: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// 9. Regenerate ONLY One Copy Element (hook | caption | cta | hashtags) without resetting approved entries
studioRouter.post(
  '/workspaces/:workspaceId/studio/entries/:entryId/regenerate',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, entryId } = req.params;
      const field = (req.body?.field || 'hook') as RegenerateField;
      if (!['hook', 'caption', 'cta', 'hashtags', 'all'].includes(field)) {
        return res.status(400).json({ error: 'Invalid regenerate field.' });
      }
      const [ws, entry] = await Promise.all([
        prisma.clientWorkspace.findUnique({ where: { id: workspaceId } }),
        prisma.monthlyPlanEntry.findFirst({ where: { id: entryId, workspaceId } }),
      ]);
      if (!ws || !entry) return res.status(404).json({ error: 'Entry not found.' });

      const written = await generateStudioCopy({
        workspace: toPlannerWorkspace(ws),
        entry: {
          platformId: entry.platformId,
          formatId: entry.formatId,
          objective: entry.objective,
          theme: entry.theme,
          topic: entry.topic,
          messageBrief: entry.messageBrief,
          callToAction: entry.callToAction,
          requiredMediaKind: entry.requiredMediaKind,
          scheduledFor: entry.scheduledFor,
          existingHook: entry.generatedHook,
          existingCaption: entry.generatedCaption,
          existingCta: entry.generatedCta,
          existingHashtags: entry.generatedHashtags,
        },
        regenerateField: field,
        variantSeed: Math.floor(Date.now() / 1000) % 7,
      });

      const updated = await prisma.monthlyPlanEntry.update({
        where: { id: entry.id },
        data: {
          generatedHook: written.hook,
          generatedCaption: written.caption,
          generatedCta: written.cta,
          generatedHashtags: written.hashtags,
          factSources: written.factSources,
          copyStatus: 'ready',
        },
      });
      return res.json({ entry: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// 10. Send Produced Entry to Calendar & Queue (exact destination, zero duplicates on retry!)
studioRouter.post(
  '/workspaces/:workspaceId/studio/entries/:entryId/send-to-calendar',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, entryId } = req.params;
      const entry = await prisma.monthlyPlanEntry.findFirst({
        where: { id: entryId, workspaceId },
        include: { plan: true },
      });
      if (!entry) return res.status(404).json({ error: 'Plan entry not found.' });

      // Never silently fall back to another destination account!
      const account = await prisma.connectedAccount.findFirst({
        where: { id: entry.accountId, workspaceId },
      });
      if (!account) {
        return res.status(409).json({
          error:
            'The destination account for this entry is no longer present in this workspace. Choose a valid destination explicitly before sending to Calendar & Queue.',
        });
      }

      const caption = (entry.generatedCaption || entry.messageBrief).trim();
      const spec = entry.graphicSpec as GraphicDesignSpec | null;
      const candidateAssetId = entry.renderedAssetId || spec?.photoLayer?.assetId || null;
      const assetIds = candidateAssetId ? [candidateAssetId] : [];

      const attachedAssets = assetIds.length
        ? await prisma.contentAsset.findMany({
            where: { workspaceId, id: { in: assetIds } },
            select: { id: true, mediaType: true, aspectRatio: true, hasLicensedAudio: true },
          })
        : [];

      const validation = validateVariantServerSide({
        platformId: account.platformId,
        formatId: entry.formatId,
        caption,
        hashtags: entry.generatedHashtags,
        attachedAssets,
      });

      const status: VariantStatus = !validation.isValid
        ? 'NEEDS_PRODUCTION'
        : 'PENDING_ENCIF_APPROVAL';

      const result = await prisma.$transaction(async (tx) => {
        // If already linked to a ChannelVariant, update IN PLACE (zero duplicates!)
        if (entry.linkedVariantId) {
          const existingVar = await tx.channelVariant.findFirst({
            where: { id: entry.linkedVariantId, workspaceId },
          });
          if (existingVar) {
            const contentChanged =
              existingVar.caption !== caption ||
              JSON.stringify(existingVar.assetIds) !== JSON.stringify(attachedAssets.map((a) => a.id));
            const nextVersion = contentChanged
              ? existingVar.contentVersion + 1
              : existingVar.contentVersion;
            const revoke = contentChanged && existingVar.encifApproved;
            if (revoke) {
              await tx.publishJob.updateMany({
                where: { variantId: existingVar.id, status: { in: ['QUEUED', 'RETRY_SCHEDULED'] } },
                data: { status: 'CANCELLED', lastErrorCode: 'APPROVAL_REVOKED_ON_STUDIO_SYNC' },
              });
            }
            const variant = await tx.channelVariant.update({
              where: { id: existingVar.id },
              data: {
                headline: entry.generatedHook || entry.topic,
                caption,
                hashtags: entry.generatedHashtags,
                ctaText: entry.generatedCta || entry.callToAction,
                assetIds: attachedAssets.map((a) => a.id),
                scheduledFor: entry.scheduledFor,
                productionFlags: validation.flags as unknown as object,
                contentVersion: nextVersion,
                encifApproved: revoke ? false : existingVar.encifApproved,
                approvedVersion: revoke ? null : existingVar.approvedVersion,
                status,
              },
            });
            const updatedEntry = await tx.monthlyPlanEntry.update({
              where: { id: entry.id },
              data: { status: 'SENT_TO_CALENDAR', linkedVariantId: variant.id },
            });
            return { variant, entry: updatedEntry, deduplicated: true };
          }
        }

        // Reuse or create one CampaignBrief per MonthlyContentPlan
        let campaign = await tx.campaignBrief.findFirst({
          where: { workspaceId, utmCampaign: `studio_${entry.plan.monthKey}` },
        });
        if (!campaign) {
          campaign = await tx.campaignBrief.create({
            data: {
              workspaceId,
              title: `Content Studio · ${entry.plan.monthKey}`,
              objective: entry.plan.campaignGoals.join(', ') || 'Monthly content plan',
              coreIdea: entry.plan.briefSummary || `Monthly plan for ${entry.plan.monthKey}`,
              targetAudience: 'Workspace target audience',
              keyTakeaways: entry.plan.campaignGoals,
              callToAction: entry.callToAction,
              utmCampaign: `studio_${entry.plan.monthKey}`,
              createdBy: req.authUser!.name,
            },
          });
        }

        const variant = await tx.channelVariant.create({
          data: {
            campaignId: campaign.id,
            workspaceId,
            accountId: account.id,
            platformId: account.platformId,
            formatId: validation.format.id,
            headline: entry.generatedHook || entry.topic,
            caption,
            hashtags: entry.generatedHashtags,
            ctaText: entry.generatedCta || entry.callToAction,
            assetIds: attachedAssets.map((a) => a.id),
            scheduledFor: entry.scheduledFor,
            status,
            contentVersion: 1,
            approvedVersion: null,
            encifApproved: false,
            productionFlags: validation.flags as unknown as object,
            idempotencyKey: `rupa:studio:${entry.id}:${account.id}`,
          },
        });

        const updatedEntry = await tx.monthlyPlanEntry.update({
          where: { id: entry.id },
          data: { status: 'SENT_TO_CALENDAR', linkedVariantId: variant.id },
        });

        return { variant, entry: updatedEntry, deduplicated: false };
      });

      return res.status(201).json(result);
    } catch (err) {
      return next(err);
    }
  }
);
