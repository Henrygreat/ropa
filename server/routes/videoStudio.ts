import { Router } from 'express';
import { VariantStatus } from '@prisma/client';
import { z } from 'zod';
import { requireAuth, requireCsrf, requireWorkspaceCapability } from '../auth.js';
import { materializeMediaToTempFile } from '../mediaStorage.js';
import { prisma } from '../prisma.js';
import { validateVariantServerSide } from '../variantValidation.js';
import {
  assembleRoughCutEDL,
  computeEdlTotalDurationSec,
  probeMediaFile,
  TranscriptSegment,
  transcribeSpokenFootage,
  VideoEditDecisionList,
  VideoReviewChecklist,
} from '../videoStudioEngine.js';

export const videoStudioRouter = Router();

async function validateOwnedAssets(workspaceId: string, assetIds: string[]): Promise<boolean> {
  const unique = Array.from(new Set(assetIds.filter(Boolean)));
  if (unique.length === 0) return true;
  const count = await prisma.contentAsset.count({
    where: { workspaceId, id: { in: unique } },
  });
  return count === unique.length;
}

function collectEdlAssetIds(edl: VideoEditDecisionList): string[] {
  return [
    ...(edl.clips || []).map((c) => c.assetId),
    edl.logoOverlay?.assetId || '',
    edl.closingCard?.customCardAssetId || '',
    edl.audio?.musicAssetId || '',
  ].filter(Boolean);
}

// 1. List Video Studio projects for a workspace
videoStudioRouter.get(
  '/workspaces/:workspaceId/video-studio/projects',
  requireAuth,
  requireWorkspaceCapability('workspace:read'),
  async (req, res, next) => {
    try {
      const { workspaceId } = req.params;
      const projects = await prisma.videoStudioProject.findMany({
        where: { workspaceId },
        include: {
          renderJobs: { orderBy: { createdAt: 'desc' }, take: 5 },
        },
        orderBy: { updatedAt: 'desc' },
      });
      return res.json({ projects });
    } catch (err) {
      return next(err);
    }
  }
);

// 2. Open or Create a Video Studio Project (linked to a MonthlyPlanEntry or standalone)
const openProjectSchema = z.object({
  planEntryId: z.string().optional(),
  accountId: z.string().optional(),
  formatId: z.string().optional(),
  title: z.string().min(2).max(180).optional(),
  briefSummary: z.string().max(2000).optional(),
  targetDurationSec: z.number().int().min(10).max(90).optional().default(30),
});

videoStudioRouter.post(
  '/workspaces/:workspaceId/video-studio/projects',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const parsed = openProjectSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid Video Studio project payload.' });
      }
      const { workspaceId } = req.params;

      if (parsed.data.planEntryId) {
        const existing = await prisma.videoStudioProject.findFirst({
          where: { workspaceId, planEntryId: parsed.data.planEntryId },
          include: { renderJobs: { orderBy: { createdAt: 'desc' }, take: 8 } },
        });
        if (existing) {
          return res.status(200).json({ project: existing, reopened: true });
        }
      }

      const [ws, planEntry, wsAssets, accounts] = await Promise.all([
        prisma.clientWorkspace.findUnique({ where: { id: workspaceId } }),
        parsed.data.planEntryId
          ? prisma.monthlyPlanEntry.findFirst({
              where: { id: parsed.data.planEntryId, workspaceId },
            })
          : Promise.resolve(null),
        prisma.contentAsset.findMany({
          where: { workspaceId },
          orderBy: [{ approvedByEncif: 'desc' }, { createdAt: 'desc' }],
        }),
        prisma.connectedAccount.findMany({ where: { workspaceId } }),
      ]);

      if (!ws) return res.status(404).json({ error: 'Workspace not found.' });
      if (parsed.data.planEntryId && !planEntry) {
        return res.status(404).json({ error: 'Linked monthly plan entry not found in this workspace.' });
      }

      const targetAccountId = planEntry?.accountId || parsed.data.accountId || accounts[0]?.id;
      const targetAccount = accounts.find((a) => a.id === targetAccountId);
      if (!targetAccount) {
        return res.status(400).json({ error: 'Select a destination account in this workspace first.' });
      }

      const defaultFormatId =
        parsed.data.formatId ||
        (targetAccount.platformId === 'INSTAGRAM'
          ? 'ig_reel'
          : targetAccount.platformId === 'TIKTOK'
          ? 'tt_video_draft'
          : targetAccount.platformId === 'YOUTUBE'
          ? 'yt_short'
          : planEntry?.formatId || 'fb_page_update');

      const title = parsed.data.title || planEntry?.topic || `${ws.name} Short-Form Video`;
      const briefSummary =
        parsed.data.briefSummary || planEntry?.messageBrief || planEntry?.generatedCaption || '';
      const callToAction =
        planEntry?.generatedCta || planEntry?.callToAction || `Connect with ${ws.name}`;

      // Probe available workspace video clips to seed an intelligent first rough cut
      const videoAssets: Array<{ id: string; title: string; durationSec: number }> = [];
      for (const a of wsAssets.filter((x) => x.mediaType === 'VIDEO').slice(0, 4)) {
        let dur = a.durationSec || 0;
        if (!dur) {
          try {
            const mat = await materializeMediaToTempFile({
              storageBackend: a.storageBackend,
              storageKey: a.storageKey,
              fileName: a.fileName,
            });
            try {
              const info = await probeMediaFile(mat.filePath).catch(() => ({ durationSec: 15 }));
              dur = info.durationSec || 15;
            } finally {
              mat.cleanup();
            }
          } catch {
            dur = 15;
          }
        }
        videoAssets.push({ id: a.id, title: a.title, durationSec: dur });
      }
      const imageAssets = wsAssets
        .filter((x) => x.mediaType === 'IMAGE')
        .map((x) => ({ id: x.id, title: x.title }));
      const musicAsset =
        wsAssets.find((x) => x.mediaType === 'AUDIO' && x.approvedByEncif) ||
        wsAssets.find((x) => x.mediaType === 'AUDIO') ||
        null;

      const initialEdl = assembleRoughCutEDL({
        workspaceName: ws.name,
        brandLocation: ws.brandLocation,
        brandPrimaryColor: ws.brandPrimaryColor,
        brandSecondaryColor: ws.brandSecondaryColor,
        logoAssetId: ws.logoAssetId,
        approvedFacts: ws.approvedFacts,
        title,
        briefSummary,
        callToAction,
        targetDurationSec: parsed.data.targetDurationSec,
        videoAssets,
        imageAssets,
        musicAssetId: musicAsset?.id || null,
        transcript: [],
      });

      const initialChecklist: VideoReviewChecklist = {
        transcriptReviewed: false,
        namesVerified: false,
        quotesInContext: false,
        eventDetailsConfirmed: false,
        notes: '',
      };

      const project = await prisma.videoStudioProject.create({
        data: {
          workspaceId,
          planEntryId: planEntry?.id || null,
          linkedVariantId: planEntry?.linkedVariantId || null,
          accountId: targetAccount.id,
          platformId: targetAccount.platformId,
          formatId: defaultFormatId,
          title,
          briefSummary,
          targetDurationSec: parsed.data.targetDurationSec,
          aspectRatio: '9:16',
          width: 1080,
          height: 1920,
          status: initialEdl.clips.length > 0 ? 'ROUGH_CUT_READY' : 'DRAFT',
          transcript: [],
          reviewChecks: initialChecklist as unknown as object,
          editDecisionList: initialEdl as unknown as object,
          edlVersion: 1,
          createdByUserId: req.authUser!.id,
        },
        include: { renderJobs: { orderBy: { createdAt: 'desc' }, take: 8 } },
      });

      return res.status(201).json({ project, reopened: false });
    } catch (err) {
      return next(err);
    }
  }
);

// 3. Get single Video Studio project + render job progress
videoStudioRouter.get(
  '/workspaces/:workspaceId/video-studio/projects/:projectId',
  requireAuth,
  requireWorkspaceCapability('workspace:read'),
  async (req, res, next) => {
    try {
      const { workspaceId, projectId } = req.params;
      const project = await prisma.videoStudioProject.findFirst({
        where: { id: projectId, workspaceId },
        include: { renderJobs: { orderBy: { createdAt: 'desc' }, take: 10 } },
      });
      if (!project) return res.status(404).json({ error: 'Video project not found.' });
      return res.json({ project });
    } catch (err) {
      return next(err);
    }
  }
);

// 4. Transcribe spoken footage with timestamps & suggest contextual excerpts
videoStudioRouter.post(
  '/workspaces/:workspaceId/video-studio/projects/:projectId/transcribe',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, projectId } = req.params;
      const assetId = typeof req.body?.assetId === 'string' ? req.body.assetId : '';
      const speakerName = typeof req.body?.speakerName === 'string' ? req.body.speakerName : undefined;
      const spokenNotes = typeof req.body?.spokenNotes === 'string' ? req.body.spokenNotes : undefined;

      const [ws, project, asset] = await Promise.all([
        prisma.clientWorkspace.findUnique({ where: { id: workspaceId } }),
        prisma.videoStudioProject.findFirst({ where: { id: projectId, workspaceId } }),
        assetId
          ? prisma.contentAsset.findFirst({ where: { id: assetId, workspaceId } })
          : prisma.contentAsset.findFirst({
              where: { workspaceId, mediaType: 'VIDEO' },
              orderBy: { createdAt: 'desc' },
            }),
      ]);
      if (!ws || !project) return res.status(404).json({ error: 'Video project not found.' });
      if (!asset) {
        return res.status(400).json({
          error: 'Upload at least one video or spoken audio file before transcribing.',
        });
      }

      const mat = await materializeMediaToTempFile({
        storageBackend: asset.storageBackend,
        storageKey: asset.storageKey,
        fileName: asset.fileName,
      });
      let transcribeOutput;
      try {
        transcribeOutput = await transcribeSpokenFootage({
          assetId: asset.id,
          fullPath: mat.filePath,
          fileName: asset.fileName,
          speakerName,
          spokenNotes,
          workspaceName: ws.name,
          briefSummary: project.briefSummary,
          approvedFacts: ws.approvedFacts,
        });
      } finally {
        mat.cleanup();
      }
      const { segments, durationSec, providerLabel } = transcribeOutput;

      const updated = await prisma.videoStudioProject.update({
        where: { id: project.id },
        data: { transcript: segments as unknown as object },
        include: { renderJobs: { orderBy: { createdAt: 'desc' }, take: 8 } },
      });

      return res.json({
        project: updated,
        segments,
        durationSec,
        providerLabel,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// 5. Assemble or re-assemble a rough cut around brief, target duration, footage & transcript
videoStudioRouter.post(
  '/workspaces/:workspaceId/video-studio/projects/:projectId/rough-cut',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, projectId } = req.params;
      const targetDurationSec = Number(req.body?.targetDurationSec || 30);
      const selectedVideoAssetIds: string[] = Array.isArray(req.body?.videoAssetIds)
        ? req.body.videoAssetIds
        : [];
      const selectedImageAssetIds: string[] = Array.isArray(req.body?.imageAssetIds)
        ? req.body.imageAssetIds
        : [];
      const musicAssetId: string | null =
        typeof req.body?.musicAssetId === 'string' && req.body.musicAssetId
          ? req.body.musicAssetId
          : null;
      const closingGraphicAssetId: string | null =
        typeof req.body?.closingGraphicAssetId === 'string' && req.body.closingGraphicAssetId
          ? req.body.closingGraphicAssetId
          : null;

      const requestedIds = [
        ...selectedVideoAssetIds,
        ...selectedImageAssetIds,
        ...(musicAssetId ? [musicAssetId] : []),
        ...(closingGraphicAssetId ? [closingGraphicAssetId] : []),
      ];
      if (!(await validateOwnedAssets(workspaceId, requestedIds))) {
        return res.status(403).json({
          error: 'All Video Studio footage, music, and graphic assets must belong to the current workspace.',
        });
      }

      const [ws, project, planEntry, wsAssets] = await Promise.all([
        prisma.clientWorkspace.findUnique({ where: { id: workspaceId } }),
        prisma.videoStudioProject.findFirst({ where: { id: projectId, workspaceId } }),
        prisma.videoStudioProject
          .findFirst({ where: { id: projectId, workspaceId }, select: { planEntryId: true } })
          .then((p) =>
            p?.planEntryId
              ? prisma.monthlyPlanEntry.findUnique({ where: { id: p.planEntryId } })
              : null
          ),
        prisma.contentAsset.findMany({
          where: { workspaceId },
          orderBy: { createdAt: 'desc' },
        }),
      ]);
      if (!ws || !project) return res.status(404).json({ error: 'Video project not found.' });

      const assetById = new Map(wsAssets.map((a) => [a.id, a]));
      const chosenVideosRaw =
        selectedVideoAssetIds.length > 0
          ? selectedVideoAssetIds
              .map((id) => assetById.get(id))
              .filter((a): a is NonNullable<typeof a> => Boolean(a))
          : wsAssets.filter((a) => a.mediaType === 'VIDEO').slice(0, 3);

      const videoAssets: Array<{ id: string; title: string; durationSec: number }> = [];
      for (const a of chosenVideosRaw) {
        let dur = a.durationSec || 0;
        if (!dur) {
          try {
            const mat = await materializeMediaToTempFile({
              storageBackend: a.storageBackend,
              storageKey: a.storageKey,
              fileName: a.fileName,
            });
            try {
              const info = await probeMediaFile(mat.filePath).catch(() => ({ durationSec: 15 }));
              dur = info.durationSec || 15;
            } finally {
              mat.cleanup();
            }
          } catch {
            dur = 15;
          }
        }
        videoAssets.push({
          id: a.id,
          title: a.title,
          durationSec: dur || 15,
        });
      }

      const imageAssets =
        selectedImageAssetIds.length > 0
          ? selectedImageAssetIds
              .map((id) => assetById.get(id))
              .filter((a): a is NonNullable<typeof a> => Boolean(a))
              .map((a) => ({ id: a.id, title: a.title }))
          : wsAssets
              .filter((a) => a.mediaType === 'IMAGE' && a.id !== ws.logoAssetId)
              .map((a) => ({ id: a.id, title: a.title }));

      const transcript = Array.isArray(project.transcript)
        ? (project.transcript as unknown as TranscriptSegment[])
        : [];

      const edl = assembleRoughCutEDL({
        workspaceName: ws.name,
        brandLocation: ws.brandLocation,
        brandPrimaryColor: ws.brandPrimaryColor,
        brandSecondaryColor: ws.brandSecondaryColor,
        logoAssetId: ws.logoAssetId,
        approvedFacts: ws.approvedFacts,
        title: typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim() : project.title,
        briefSummary:
          typeof req.body?.briefSummary === 'string' ? req.body.briefSummary : project.briefSummary,
        callToAction: planEntry?.generatedCta || planEntry?.callToAction || `Join ${ws.name}`,
        targetDurationSec,
        videoAssets,
        imageAssets,
        musicAssetId,
        transcript,
        closingGraphicAssetId,
      });

      const nextEdlVersion = project.edlVersion + 1;
      edl.version = nextEdlVersion;

      const updated = await prisma.videoStudioProject.update({
        where: { id: project.id },
        data: {
          title:
            typeof req.body?.title === 'string' && req.body.title.trim()
              ? req.body.title.trim()
              : project.title,
          briefSummary:
            typeof req.body?.briefSummary === 'string' ? req.body.briefSummary : project.briefSummary,
          targetDurationSec: edl.targetDurationSec,
          editDecisionList: edl as unknown as object,
          edlVersion: nextEdlVersion,
          status: edl.clips.length > 0 ? 'ROUGH_CUT_READY' : 'DRAFT',
        },
        include: { renderJobs: { orderBy: { createdAt: 'desc' }, take: 8 } },
      });

      return res.json({
        project: updated,
        totalDurationSec: computeEdlTotalDurationSec(edl),
      });
    } catch (err) {
      return next(err);
    }
  }
);

// 6. Save non-destructive EDL / transcript / review edits (never mutates original uploaded assets!)
videoStudioRouter.patch(
  '/workspaces/:workspaceId/video-studio/projects/:projectId',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, projectId } = req.params;
      const existing = await prisma.videoStudioProject.findFirst({
        where: { id: projectId, workspaceId },
      });
      if (!existing) return res.status(404).json({ error: 'Video project not found.' });

      const data: Record<string, unknown> = {};
      if (typeof req.body?.title === 'string' && req.body.title.trim()) {
        data.title = req.body.title.trim();
      }
      if (typeof req.body?.briefSummary === 'string') {
        data.briefSummary = req.body.briefSummary;
      }
      if (typeof req.body?.formatId === 'string' && req.body.formatId.trim()) {
        data.formatId = req.body.formatId.trim();
      }
      if (typeof req.body?.targetDurationSec === 'number') {
        data.targetDurationSec = Math.max(10, Math.min(90, Math.round(req.body.targetDurationSec)));
      }
      if (Array.isArray(req.body?.transcript)) {
        data.transcript = req.body.transcript;
      }
      if (req.body?.reviewChecks && typeof req.body.reviewChecks === 'object') {
        data.reviewChecks = req.body.reviewChecks;
      }

      if (req.body?.editDecisionList && typeof req.body.editDecisionList === 'object') {
        const edl = req.body.editDecisionList as VideoEditDecisionList;
        const referencedIds = collectEdlAssetIds(edl);
        if (!(await validateOwnedAssets(workspaceId, referencedIds))) {
          return res.status(403).json({
            error: 'Video Studio timeline assets (clips, logo, closing card, music) must belong to this workspace.',
          });
        }
        const nextVersion = existing.edlVersion + 1;
        edl.version = nextVersion;
        data.editDecisionList = edl as unknown as object;
        data.edlVersion = nextVersion;
        if (edl.targetDurationSec) {
          data.targetDurationSec = edl.targetDurationSec;
        }
      }

      const updated = await prisma.videoStudioProject.update({
        where: { id: existing.id },
        data,
        include: { renderJobs: { orderBy: { createdAt: 'desc' }, take: 8 } },
      });

      return res.json({ project: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// 7. Queue a background MP4 render job (or retry a failed render without losing edits!)
videoStudioRouter.post(
  '/workspaces/:workspaceId/video-studio/projects/:projectId/render',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, projectId } = req.params;
      const project = await prisma.videoStudioProject.findFirst({
        where: { id: projectId, workspaceId },
      });
      if (!project) return res.status(404).json({ error: 'Video project not found.' });

      const edl = project.editDecisionList as unknown as VideoEditDecisionList;
      if (!edl || !Array.isArray(edl.clips) || edl.clips.length === 0) {
        return res.status(400).json({
          error: 'Add at least one video or image clip to the timeline before rendering MP4.',
        });
      }

      const job = await prisma.$transaction(async (tx) => {
        // Cancel any stale QUEUED jobs for older EDL versions on this project
        await tx.videoRenderJob.updateMany({
          where: { projectId: project.id, status: 'QUEUED' },
          data: { status: 'CANCELLED', stageLabel: 'Superseded by newer render request' },
        });

        const created = await tx.videoRenderJob.create({
          data: {
            projectId: project.id,
            workspaceId,
            expectedEdlVersion: project.edlVersion,
            status: 'QUEUED',
            progressPct: 0,
            stageLabel: `Queued for background 9:16 MP4 render (EDL v${project.edlVersion})`,
          },
        });

        await tx.videoStudioProject.update({
          where: { id: project.id },
          data: { status: 'RENDERING', latestRenderJobId: created.id },
        });

        return created;
      });

      return res.status(201).json({ job });
    } catch (err) {
      return next(err);
    }
  }
);

// 8. Attach Finished MP4 Render to the Original Planned Post & Calendar Variant
// Enforces fresh ENCIF approval if the linked post was already approved and the video changed!
videoStudioRouter.post(
  '/workspaces/:workspaceId/video-studio/projects/:projectId/attach',
  requireAuth,
  requireCsrf,
  requireWorkspaceCapability('content:manage_drafts'),
  async (req, res, next) => {
    try {
      const { workspaceId, projectId } = req.params;
      const project = await prisma.videoStudioProject.findFirst({
        where: { id: projectId, workspaceId },
        include: { planEntry: { include: { plan: true } } },
      });
      if (!project) return res.status(404).json({ error: 'Video project not found.' });
      if (!project.latestRenderAssetId) {
        return res.status(409).json({
          error: 'Render the 9:16 MP4 first before attaching it to the planned post.',
        });
      }

      const renderedAsset = await prisma.contentAsset.findFirst({
        where: { id: project.latestRenderAssetId, workspaceId },
        select: { id: true, mediaType: true, aspectRatio: true, hasLicensedAudio: true },
      });
      if (!renderedAsset) {
        return res.status(404).json({ error: 'Rendered MP4 asset not found in this workspace.' });
      }

      const account = await prisma.connectedAccount.findFirst({
        where: { id: project.accountId, workspaceId },
      });
      if (!account) {
        return res.status(409).json({
          error: 'Destination account for this video project no longer exists in this workspace.',
        });
      }

      const entry = project.planEntry;
      const caption = (
        entry?.generatedCaption ||
        entry?.messageBrief ||
        project.briefSummary ||
        project.title
      ).trim();
      const hashtags = entry?.generatedHashtags || [];
      const targetFormatId =
        project.formatId ||
        (account.platformId === 'INSTAGRAM'
          ? 'ig_reel'
          : account.platformId === 'TIKTOK'
          ? 'tt_video_draft'
          : account.platformId === 'YOUTUBE'
          ? 'yt_short'
          : 'fb_page_update');

      const validation = validateVariantServerSide({
        platformId: account.platformId,
        formatId: targetFormatId,
        caption,
        hashtags,
        attachedAssets: [renderedAsset],
      });

      const result = await prisma.$transaction(async (tx) => {
        const existingVariantId = project.linkedVariantId || entry?.linkedVariantId || null;
        let approvalRevoked = false;
        let cancelledJobsCount = 0;

        if (existingVariantId) {
          const existingVar = await tx.channelVariant.findFirst({
            where: { id: existingVariantId, workspaceId },
          });
          if (existingVar) {
            const mediaChanged =
              JSON.stringify(existingVar.assetIds) !== JSON.stringify([renderedAsset.id]) ||
              existingVar.formatId !== validation.format.id;
            const nextVersion = mediaChanged
              ? existingVar.contentVersion + 1
              : existingVar.contentVersion;
            approvalRevoked = mediaChanged && existingVar.encifApproved;

            if (approvalRevoked || mediaChanged) {
              const cancelled = await tx.publishJob.updateMany({
                where: {
                  variantId: existingVar.id,
                  status: { in: ['QUEUED', 'RETRY_SCHEDULED'] },
                },
                data: {
                  status: 'CANCELLED',
                  lastErrorCode: 'APPROVAL_REVOKED_ON_VIDEO_UPDATE',
                  lastErrorMessage: `Cancelled automatically because rendered video changed to EDL v${project.edlVersion} by ${req.authUser!.name}.`,
                },
              });
              cancelledJobsCount = cancelled.count;
            }

            const nextStatus: VariantStatus = !validation.isValid
              ? 'NEEDS_PRODUCTION'
              : approvalRevoked
              ? 'DRAFT'
              : 'PENDING_ENCIF_APPROVAL';

            const variant = await tx.channelVariant.update({
              where: { id: existingVar.id },
              data: {
                headline: existingVar.headline || project.title,
                formatId: validation.format.id,
                assetIds: [renderedAsset.id],
                productionFlags: validation.flags as unknown as object,
                contentVersion: nextVersion,
                encifApproved: approvalRevoked ? false : existingVar.encifApproved,
                approvedVersion: approvalRevoked ? null : existingVar.approvedVersion,
                encifApprovedBy: approvalRevoked ? null : existingVar.encifApprovedBy,
                encifApprovedAt: approvalRevoked ? null : existingVar.encifApprovedAt,
                approvedByUserId: approvalRevoked ? null : existingVar.approvedByUserId,
                status: nextStatus,
              },
            });

            if (approvalRevoked) {
              await tx.variantComment.create({
                data: {
                  variantId: existingVar.id,
                  workspaceId,
                  authorUserId: req.authUser!.id,
                  kind: 'APPROVAL_AUDIT',
                  body: `Approval revoked automatically because attached Video Studio render changed (v${existingVar.contentVersion} -> v${nextVersion}, EDL v${project.edlVersion}). ${cancelledJobsCount} queued job(s) cancelled. Fresh ENCIF approval is required.`,
                },
              });
            }

            if (entry) {
              await tx.monthlyPlanEntry.update({
                where: { id: entry.id },
                data: {
                  renderedAssetId: renderedAsset.id,
                  linkedVariantId: variant.id,
                  formatId: validation.format.id,
                  status: 'SENT_TO_CALENDAR',
                },
              });
            }

            await tx.videoStudioProject.update({
              where: { id: project.id },
              data: { linkedVariantId: variant.id },
            });

            return { variant, approvalRevoked, cancelledJobsCount, deduplicated: true };
          }
        }

        // Create a linked CampaignBrief + ChannelVariant in Calendar & Queue
        const utmKey = entry?.plan?.monthKey ? `studio_${entry.plan.monthKey}` : `video_studio`;
        let campaign = await tx.campaignBrief.findFirst({
          where: { workspaceId, utmCampaign: utmKey },
        });
        if (!campaign) {
          campaign = await tx.campaignBrief.create({
            data: {
              workspaceId,
              title: entry?.plan?.monthKey
                ? `Content Studio · ${entry.plan.monthKey}`
                : `Video Studio · ${project.title}`,
              objective: entry?.objective || 'Short-form video campaign',
              coreIdea: project.briefSummary || project.title,
              targetAudience: 'Workspace target audience',
              keyTakeaways: [],
              callToAction: entry?.callToAction || 'Watch & connect',
              utmCampaign: utmKey,
              createdBy: req.authUser!.name,
            },
          });
        }

        const scheduledFor = entry?.scheduledFor || new Date(Date.now() + 2 * 3600 * 1000);
        const status: VariantStatus = !validation.isValid
          ? 'NEEDS_PRODUCTION'
          : 'PENDING_ENCIF_APPROVAL';

        const variant = await tx.channelVariant.create({
          data: {
            campaignId: campaign.id,
            workspaceId,
            accountId: account.id,
            platformId: account.platformId,
            formatId: validation.format.id,
            headline: entry?.generatedHook || project.title,
            caption,
            hashtags,
            ctaText: entry?.generatedCta || entry?.callToAction || null,
            assetIds: [renderedAsset.id],
            scheduledFor,
            status,
            contentVersion: 1,
            approvedVersion: null,
            encifApproved: false,
            productionFlags: validation.flags as unknown as object,
            idempotencyKey: `rupa:video:${project.id}:${account.id}`,
          },
        });

        if (entry) {
          await tx.monthlyPlanEntry.update({
            where: { id: entry.id },
            data: {
              renderedAssetId: renderedAsset.id,
              linkedVariantId: variant.id,
              formatId: validation.format.id,
              status: 'SENT_TO_CALENDAR',
            },
          });
        }

        await tx.videoStudioProject.update({
          where: { id: project.id },
          data: { linkedVariantId: variant.id },
        });

        return { variant, approvalRevoked: false, cancelledJobsCount: 0, deduplicated: false };
      });

      return res.status(201).json(result);
    } catch (err) {
      return next(err);
    }
  }
);
