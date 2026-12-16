import 'dotenv/config';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PrismaClient, VideoRenderJob } from '@prisma/client';
import sharp from 'sharp';
import {
  materializeMediaToTempFile,
  putMediaObject,
} from '../server/mediaStorage.js';
import {
  computeEdlTotalDurationSec,
  probeMediaFile,
  resolveFfmpegBinaries,
  VideoCaptionItem,
  VideoClosingCardSpec,
  VideoEditDecisionList,
  VideoOpeningTitleSpec,
} from '../server/videoStudioEngine.js';

const execFileAsync = promisify(execFile);
const prisma = new PrismaClient();

const VIDEO_WORKER_ID =
  process.env.VIDEO_WORKER_ID || `rupa-video-worker-${os.hostname()}-${process.pid}`;
const POLL_INTERVAL_MS = Number(process.env.VIDEO_WORKER_POLL_INTERVAL_MS || 5000);
const HEALTH_PORT = Number(process.env.VIDEO_WORKER_HEALTH_PORT || 8091);

let lastPollAt: Date | null = null;
let lastSuccessAt: Date | null = null;
let lastError: string | null = null;
let rendersCompleted = 0;
let shuttingDown = false;

function log(
  level: 'info' | 'warn' | 'error',
  message: string,
  meta: Record<string, unknown> = {}
) {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: 'rupa-video-worker',
      workerId: VIDEO_WORKER_ID,
      level,
      message,
      ...meta,
    })
  );
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length > maxCharsPerLine && current) {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines - 1) break;
    } else {
      current = candidate;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

async function renderOpeningTitlePng(
  outPath: string,
  title: VideoOpeningTitleSpec,
  width: number,
  height: number,
  primaryColor: string,
  secondaryColor: string
) {
  const topY = Math.round((Math.max(12, Math.min(34, title.yPositionPct)) / 100) * height);
  const boxX = Math.round(width * 0.08);
  const boxW = Math.round(width * 0.84);
  const headLines = wrapLines(title.headline, 22, 2);
  const subLines = title.subheadline ? wrapLines(title.subheadline, 34, 2) : [];
  const boxH = 74 + headLines.length * 52 + subLines.length * 34;

  const svg = `
  <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect x="${boxX}" y="${topY}" width="${boxW}" height="${boxH}" rx="28" fill="rgba(12,12,17,0.82)" stroke="${escapeXml(
    primaryColor
  )}" stroke-width="3"/>
    <rect x="${boxX + 28}" y="${topY + 22}" width="68" height="6" rx="3" fill="${escapeXml(
    secondaryColor
  )}"/>
    <text x="${boxX + 28}" y="${topY + 56}" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700" fill="${escapeXml(
    secondaryColor
  )}" letter-spacing="2">${escapeXml(title.eyebrow.slice(0, 36))}</text>
    ${headLines
      .map(
        (line, i) =>
          `<text x="${boxX + 28}" y="${topY + 106 + i * 52}" font-family="DejaVu Sans, Arial, sans-serif" font-size="42" font-weight="800" fill="#FFFFFF">${escapeXml(
            line
          )}</text>`
      )
      .join('')}
    ${subLines
      .map(
        (line, i) =>
          `<text x="${boxX + 28}" y="${
            topY + 106 + headLines.length * 52 + 12 + i * 34
          }" font-family="DejaVu Sans, Arial, sans-serif" font-size="26" font-weight="600" fill="#E4E4E7">${escapeXml(
            line
          )}</text>`
      )
      .join('')}
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(outPath);
}

async function renderCaptionOverlayPng(
  outPath: string,
  caption: VideoCaptionItem,
  width: number,
  height: number,
  accentColor: string
) {
  const lines = wrapLines(caption.text, 28, 3);
  const pillW = Math.round(width * 0.84);
  const pillX = Math.round((width - pillW) / 2);
  const lineH = 48;
  const pillH = 38 + lines.length * lineH;
  const centerY = Math.round((Math.max(58, Math.min(82, caption.yPositionPct)) / 100) * height);
  const pillY = Math.max(Math.round(height * 0.55), Math.min(Math.round(height * 0.82) - pillH, centerY - Math.round(pillH / 2)));

  const svg = `
  <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="24" fill="rgba(9,9,13,0.84)" stroke="${escapeXml(
    accentColor
  )}" stroke-width="2.5"/>
    ${lines
      .map(
        (line, i) =>
          `<text x="${Math.round(width / 2)}" y="${
            pillY + 52 + i * lineH
          }" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="36" font-weight="800" fill="#FFFFFF">${escapeXml(
            line
          )}</text>`
      )
      .join('')}
  </svg>`;

  await sharp(Buffer.from(svg)).png().toFile(outPath);
}

async function renderClosingCardPng(params: {
  outPath: string;
  closingCard: VideoClosingCardSpec;
  width: number;
  height: number;
  secondaryColor: string;
  customCardPath?: string | null;
  logoPath?: string | null;
}) {
  const { outPath, closingCard, width, height, secondaryColor, customCardPath, logoPath } = params;

  if (closingCard.mode === 'custom_graphic' && customCardPath && fs.existsSync(customCardPath)) {
    // Fit custom uploaded graphic/flyer cleanly into 9:16 vertical frame without distorting
    await sharp(customCardPath)
      .rotate()
      .resize(width, height, { fit: 'cover', position: 'centre' })
      .png()
      .toFile(outPath);
    return;
  }

  const headLines = wrapLines(closingCard.headline, 18, 3);
  const detailLines = wrapLines(closingCard.eventDetails, 30, 3);
  const ctaText = closingCard.ctaLabel || 'Join Us This Sunday';

  const svg = `
  <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${escapeXml(closingCard.backgroundColor || '#0E0E13')}"/>
        <stop offset="100%" stop-color="#191923"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <rect x="76" y="250" width="${width - 152}" height="${height - 540}" rx="42" fill="rgba(255,255,255,0.04)" stroke="${escapeXml(
    closingCard.accentColor || '#EE4216'
  )}" stroke-width="4"/>
    <rect x="${Math.round(width / 2 - 56)}" y="340" width="112" height="8" rx="4" fill="${escapeXml(
    secondaryColor || '#F5C518'
  )}"/>
    <text x="${Math.round(width / 2)}" y="410" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="28" font-weight="700" fill="${escapeXml(
    secondaryColor || '#F5C518'
  )}" letter-spacing="3">${escapeXml(closingCard.eyebrow.slice(0, 36))}</text>
    ${headLines
      .map(
        (line, i) =>
          `<text x="${Math.round(width / 2)}" y="${
            530 + i * 82
          }" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="68" font-weight="900" fill="#FFFFFF">${escapeXml(
            line
          )}</text>`
      )
      .join('')}
    ${detailLines
      .map(
        (line, i) =>
          `<text x="${Math.round(width / 2)}" y="${
            820 + i * 50
          }" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="34" font-weight="600" fill="#D4D4D8">${escapeXml(
            line
          )}</text>`
      )
      .join('')}
    <rect x="170" y="1090" width="${width - 340}" height="104" rx="52" fill="${escapeXml(
    closingCard.accentColor || '#EE4216'
  )}"/>
    <text x="${Math.round(width / 2)}" y="1154" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-size="38" font-weight="800" fill="#FFFFFF">${escapeXml(
    ctaText.slice(0, 32)
  )}</text>
  </svg>`;

  const base = sharp(Buffer.from(svg));
  if (logoPath && fs.existsSync(logoPath)) {
    try {
      const logoBuf = await sharp(logoPath)
        .resize(180, 180, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      const meta = await sharp(logoBuf).metadata();
      const left = Math.round((width - (meta.width || 140)) / 2);
      await base.composite([{ input: logoBuf, top: 1270, left }]).png().toFile(outPath);
      return;
    } catch {
      // ignore invalid logo image
    }
  }
  await base.png().toFile(outPath);
}

/**
 * Atomically claims the next QUEUED VideoRenderJob via FOR UPDATE SKIP LOCKED.
 * Completely separate queue from PublishJob so video rendering NEVER delays scheduled publishing.
 */
export async function claimNextVideoRenderJob(
  db: PrismaClient,
  workerId: string
): Promise<VideoRenderJob | null> {
  const rows = await db.$queryRaw<VideoRenderJob[]>`
    UPDATE "VideoRenderJob"
    SET "status" = 'CLAIMED'::"VideoRenderJobStatus",
        "lockedAt" = NOW(),
        "lockedBy" = ${workerId},
        "startedAt" = COALESCE("startedAt", NOW()),
        "attempts" = "attempts" + 1,
        "progressPct" = 5,
        "stageLabel" = 'Claimed by video render worker',
        "updatedAt" = NOW()
    WHERE "id" IN (
      SELECT "id"
      FROM "VideoRenderJob"
      WHERE "status" = 'QUEUED'::"VideoRenderJobStatus"
      ORDER BY "createdAt" ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *;
  `;
  return rows[0] || null;
}

async function updateProgress(
  db: PrismaClient,
  jobId: string,
  progressPct: number,
  stageLabel: string
) {
  await db.videoRenderJob.update({
    where: { id: jobId },
    data: {
      status: 'RENDERING',
      progressPct,
      stageLabel,
    },
  });
}

/**
 * Renders a VideoStudioProject EDL into a standards-compliant 9:16 vertical H.264/AAC MP4.
 * Preserves ALL original files strictly read-only and saves the finished MP4 as a new ContentAsset.
 */
export async function renderClaimedVideoJob(
  db: PrismaClient,
  job: VideoRenderJob
): Promise<{ finalStatus: 'SUCCEEDED' | 'FAILED'; outputAssetId?: string; error?: string }> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rupa-video-render-'));
  const { ffmpegPath } = resolveFfmpegBinaries();

  try {
    const project = await db.videoStudioProject.findUnique({
      where: { id: job.projectId },
    });
    if (!project) {
      throw new Error('Video Studio project no longer exists.');
    }

    await updateProgress(db, job.id, 10, 'Validating timeline clips & workspace media');
    const edl = project.editDecisionList as unknown as VideoEditDecisionList;
    if (!edl || !Array.isArray(edl.clips) || edl.clips.length === 0) {
      throw new Error('Timeline has no clips to render. Add at least one video or image clip.');
    }

    // Use 720x1280 in automated test mode for rapid CI encoding, full 1080x1920 in production!
    const outW = process.env.NODE_ENV === 'test' ? 540 : edl.width || 1080;
    const outH = process.env.NODE_ENV === 'test' ? 960 : edl.height || 1920;
    const fps = process.env.NODE_ENV === 'test' ? 24 : edl.fps || 30;

    // Gather all referenced asset IDs & verify workspace ownership strictly
    const allReferencedIds = Array.from(
      new Set(
        [
          ...edl.clips.map((c) => c.assetId),
          edl.logoOverlay?.enabled ? edl.logoOverlay.assetId : null,
          edl.closingCard?.enabled && edl.closingCard.mode === 'custom_graphic'
            ? edl.closingCard.customCardAssetId
            : null,
          edl.audio?.musicAssetId || null,
        ].filter((id): id is string => Boolean(id))
      )
    );

    const workspaceAssets = await db.contentAsset.findMany({
      where: { workspaceId: project.workspaceId, id: { in: allReferencedIds } },
    });
    const assetMap = new Map(workspaceAssets.map((a) => [a.id, a]));
    const materializedPaths = new Map<string, string>();
    const cleanups: Array<() => void> = [];

    try {
      for (const id of allReferencedIds) {
        const asset = assetMap.get(id);
        if (!asset) {
          throw new Error(`Referenced media asset (${id}) not found in this workspace.`);
        }
        try {
          const mat = await materializeMediaToTempFile({
            storageBackend: asset.storageBackend,
            storageKey: asset.storageKey,
            fileName: asset.fileName,
          });
          materializedPaths.set(id, mat.filePath);
          cleanups.push(mat.cleanup);
        } catch (err) {
          await db.contentAsset
            .update({
              where: { id: asset.id },
              data: { storageStatus: 'MISSING_REPLACEMENT_REQUIRED' },
            })
            .catch(() => {});
          throw new Error(
            `Source media file "${asset.fileName}" is missing from ${asset.storageBackend} storage and has been flagged for replacement.`
          );
        }
      }

      await updateProgress(db, job.id, 25, 'Rendering branded title, captions & closing card overlays');

      // Step 1: Conform every timeline clip into a uniform 9:16 vertical segment (preserving identity/aspect ratio!)
      const segmentPaths: string[] = [];
      for (let i = 0; i < edl.clips.length; i += 1) {
        const clip = edl.clips[i];
        const asset = assetMap.get(clip.assetId)!;
        const srcPath = materializedPaths.get(clip.assetId)!;
        const segOut = path.join(tmpDir, `seg_${String(i).padStart(2, '0')}.mp4`);
        const clipDur = Math.max(0.5, Number((clip.trimEndSec - clip.trimStartSec).toFixed(2)));
        const zoom = Math.max(1, Math.min(1.6, Number(clip.zoom || 1)));
        const scaleW = Math.round(outW * zoom);
        const scaleH = Math.round(outH * zoom);
        const cropXFrac = Math.max(0, Math.min(1, Number(clip.cropX ?? 50) / 100));
        const cropYFrac = Math.max(0, Math.min(1, Number(clip.cropY ?? 50) / 100));
        const vf = `scale=${scaleW}:${scaleH}:force_original_aspect_ratio=increase,crop=${outW}:${outH}:(iw-${outW})*${cropXFrac.toFixed(
          3
        )}:(ih-${outH})*${cropYFrac.toFixed(3)},fps=${fps},setsar=1,format=yuv420p`;

        if (clip.kind === 'image' || asset.mediaType === 'IMAGE') {
          await execFileAsync(ffmpegPath, [
            '-y',
            '-loop',
            '1',
            '-t',
            String(clipDur),
            '-i',
            srcPath,
            '-f',
            'lavfi',
            '-t',
            String(clipDur),
            '-i',
            'anullsrc=channel_layout=stereo:sample_rate=44100',
            '-vf',
            vf,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '23',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-shortest',
            segOut,
          ]);
        } else {
          const info = await probeMediaFile(srcPath).catch(() => ({ hasAudio: false, durationSec: clipDur }));
          const useAudio = info.hasAudio && !clip.muteOriginalAudio;
          const speechDb = Math.max(-12, Math.min(6, Number(edl.audio?.speechGainDb ?? 0)));
          const args = [
            '-y',
            '-ss',
            String(Math.max(0, clip.trimStartSec)),
            '-t',
            String(clipDur),
            '-i',
            srcPath,
          ];
          if (!useAudio) {
            args.push(
              '-f',
              'lavfi',
              '-t',
              String(clipDur),
              '-i',
              'anullsrc=channel_layout=stereo:sample_rate=44100',
              '-map',
              '0:v:0',
              '-map',
              '1:a:0'
            );
          } else {
            args.push('-map', '0:v:0', '-map', '0:a:0', '-af', `volume=${speechDb}dB`);
          }
          args.push(
            '-vf',
            vf,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '23',
            '-c:a',
            'aac',
            '-b:a',
            '128k',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-shortest',
            segOut
          );
          await execFileAsync(ffmpegPath, args);
        }
        segmentPaths.push(segOut);
      }

      // Step 2: Render Closing CTA Card (either generated branded card OR user-selected graphic/flyer!)
      if (edl.closingCard?.enabled) {
        const closingPng = path.join(tmpDir, 'closing_card.png');
        const customCardPath =
          edl.closingCard.mode === 'custom_graphic' && edl.closingCard.customCardAssetId
            ? materializedPaths.get(edl.closingCard.customCardAssetId) || null
            : null;
        const logoPath =
          edl.logoOverlay?.assetId && materializedPaths.has(edl.logoOverlay.assetId)
            ? materializedPaths.get(edl.logoOverlay.assetId) || null
            : null;

        await renderClosingCardPng({
          outPath: closingPng,
          closingCard: edl.closingCard,
          width: outW,
          height: outH,
          secondaryColor: edl.secondaryColor,
          customCardPath,
          logoPath,
        });

        const closingDur = Math.max(1.5, Number(edl.closingCard.durationSec || 4));
        const closingSeg = path.join(tmpDir, 'seg_closing.mp4');
        await execFileAsync(ffmpegPath, [
          '-y',
          '-loop',
          '1',
          '-t',
          String(closingDur),
          '-i',
          closingPng,
          '-f',
          'lavfi',
          '-t',
          String(closingDur),
          '-i',
          'anullsrc=channel_layout=stereo:sample_rate=44100',
          '-vf',
          `fps=${fps},setsar=1,format=yuv420p`,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '22',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-shortest',
          closingSeg,
        ]);
        segmentPaths.push(closingSeg);
      }

      await updateProgress(db, job.id, 55, 'Concatenating timeline cuts into continuous sequence');

      // Step 3: Concatenate conformed segments
      const concatListPath = path.join(tmpDir, 'concat.txt');
      fs.writeFileSync(
        concatListPath,
        segmentPaths.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
        'utf8'
      );
      const baseConcatMp4 = path.join(tmpDir, 'base_concat.mp4');
      await execFileAsync(ffmpegPath, [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-c',
        'copy',
        baseConcatMp4,
      ]);

      await updateProgress(
        db,
        job.id,
        75,
        'Compositing branded title, readable captions, logo & balanced music audio'
      );

      // Step 4: Composite opening title, captions, workspace logo & optional ducked background music
      const extraInputs: string[] = ['-i', baseConcatMp4];
      const filterSteps: string[] = [];
      let currentVideoLabel = '[0:v]';
      let nextInputIdx = 1;

      if (edl.openingTitle?.enabled && edl.openingTitle.headline.trim()) {
        const titlePng = path.join(tmpDir, 'opening_title.png');
        await renderOpeningTitlePng(
          titlePng,
          edl.openingTitle,
          outW,
          outH,
          edl.primaryColor,
          edl.secondaryColor
        );
        extraInputs.push('-i', titlePng);
        const start = Math.max(0, Number(edl.openingTitle.startSec || 0));
        const end = start + Math.max(1, Number(edl.openingTitle.durationSec || 3));
        const outLbl = `[v_t${nextInputIdx}]`;
        filterSteps.push(
          `${currentVideoLabel}[${nextInputIdx}:v]overlay=0:0:enable='between(t,${start.toFixed(
            2
          )},${end.toFixed(2)})'${outLbl}`
        );
        currentVideoLabel = outLbl;
        nextInputIdx += 1;
      }

      for (let cIdx = 0; cIdx < (edl.captions || []).length; cIdx += 1) {
        const cap = edl.captions[cIdx];
        if (!cap.text.trim()) continue;
        const capPng = path.join(tmpDir, `caption_${cIdx}.png`);
        await renderCaptionOverlayPng(capPng, cap, outW, outH, edl.secondaryColor || '#F5C518');
        extraInputs.push('-i', capPng);
        const outLbl = `[v_c${nextInputIdx}]`;
        filterSteps.push(
          `${currentVideoLabel}[${nextInputIdx}:v]overlay=0:0:enable='between(t,${Number(
            cap.startSec
          ).toFixed(2)},${Number(cap.endSec).toFixed(2)})'${outLbl}`
        );
        currentVideoLabel = outLbl;
        nextInputIdx += 1;
      }

      if (edl.logoOverlay?.enabled && edl.logoOverlay.assetId && materializedPaths.has(edl.logoOverlay.assetId)) {
        const srcLogo = materializedPaths.get(edl.logoOverlay.assetId)!;
        const scaledLogoPng = path.join(tmpDir, 'logo_watermark.png');
        const logoSize = Math.round(outW * 0.13 * Math.max(0.6, Math.min(1.4, edl.logoOverlay.scale || 1)));
        try {
          await sharp(srcLogo)
            .resize(logoSize, logoSize, { fit: 'inside', withoutEnlargement: true })
            .png()
            .toFile(scaledLogoPng);
          extraInputs.push('-i', scaledLogoPng);
          const padX = Math.round(outW * 0.08);
          const padY = Math.round(outH * 0.08);
          const xExpr = edl.logoOverlay.position === 'top_left' ? `${padX}` : `W-w-${padX}`;
          const outLbl = `[v_logo]`;
          filterSteps.push(`${currentVideoLabel}[${nextInputIdx}:v]overlay=${xExpr}:${padY}${outLbl}`);
          currentVideoLabel = outLbl;
          nextInputIdx += 1;
        } catch {
          // non-fatal
        }
      }

      let audioMapArg = '0:a';
      let hasLicensedMusic = false;
      if (edl.audio?.musicAssetId && materializedPaths.has(edl.audio.musicAssetId)) {
        const musicAsset = assetMap.get(edl.audio.musicAssetId)!;
        const musicPath = materializedPaths.get(edl.audio.musicAssetId)!;
        hasLicensedMusic = Boolean(musicAsset.hasLicensedAudio || musicAsset.approvedByEncif);
        const totalDur = Math.max(1, computeEdlTotalDurationSec(edl));
        extraInputs.push('-stream_loop', '-1', '-t', String(totalDur), '-i', musicPath);
        const musicDb = Math.max(
          -32,
          Math.min(0, Number(edl.audio.musicGainDb ?? -16) - (edl.audio.duckMusicUnderSpeech ? 4 : 0))
        );
        filterSteps.push(
          `[${nextInputIdx}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=${musicDb}dB[a_music]`,
          `[0:a][a_music]amix=inputs=2:duration=first:dropout_transition=2[a_mix]`
        );
        audioMapArg = '[a_mix]';
        nextInputIdx += 1;
      }

      await updateProgress(db, job.id, 90, 'Encoding final 9:16 H.264/AAC MP4 & uploading to persistent storage');

      const safeSlug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36) || 'video-edit';
      const displayFileName = `${safeSlug}-v${project.edlVersion}.mp4`;
      const tempFinalMp4 = path.join(tmpDir, displayFileName);

      const finalArgs = ['-y', ...extraInputs];
      if (filterSteps.length > 0) {
        finalArgs.push('-filter_complex', filterSteps.join(';'));
        finalArgs.push('-map', currentVideoLabel, '-map', audioMapArg);
      } else {
        finalArgs.push('-map', '0:v', '-map', '0:a');
      }
      finalArgs.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ar',
        '44100',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        tempFinalMp4
      );

      await execFileAsync(ffmpegPath, finalArgs);

      const probedFinal = await probeMediaFile(tempFinalMp4);
      const mp4Buffer = fs.readFileSync(tempFinalMp4);
      const stored = await putMediaObject({
        workspaceId: project.workspaceId,
        fileName: displayFileName,
        buffer: mp4Buffer,
        contentType: 'video/mp4',
        prefix: 'video-renders',
      });

      // Persist rendered MP4 as a brand-new ContentAsset in R2 (or local storage)
      const renderedAsset = await db.contentAsset.create({
        data: {
          workspaceId: project.workspaceId,
          title: `${project.title} (Video Render v${project.edlVersion})`,
          mediaType: 'VIDEO',
          aspectRatio: '9:16',
          resolution: `${probedFinal.width || outW}x${probedFinal.height || outH}`,
          durationSec: Math.round(probedFinal.durationSec || computeEdlTotalDurationSec(edl)),
          hasLicensedAudio: hasLicensedMusic || true,
          storageBackend: stored.storageBackend,
          storageKey: stored.storageKey,
          storageStatus: 'AVAILABLE',
          fileName: displayFileName,
          mimeType: 'video/mp4',
          sizeBytes: stored.sizeBytes,
          approvedByEncif: false,
          tags: ['VIDEO', '9:16', 'VIDEO_STUDIO_RENDER', `edl_v${project.edlVersion}`],
          notes: `Rendered from Video Studio project "${project.title}" (EDL v${project.edlVersion})`,
        },
      });

      const now = new Date();
      await db.$transaction([
        db.videoRenderJob.update({
          where: { id: job.id },
          data: {
            status: 'SUCCEEDED',
            progressPct: 100,
            stageLabel: `Render complete (9:16 MP4 stored in ${stored.storageBackend})`,
            outputAssetId: renderedAsset.id,
            outputDurationSec: probedFinal.durationSec || computeEdlTotalDurationSec(edl),
            outputWidth: probedFinal.width || outW,
            outputHeight: probedFinal.height || outH,
            outputSizeBytes: stored.sizeBytes,
            errorCode: null,
            errorMessage: null,
            completedAt: now,
            lockedAt: null,
            lockedBy: null,
          },
        }),
        db.videoStudioProject.update({
          where: { id: project.id },
          data: {
            status: 'RENDERED',
            latestRenderAssetId: renderedAsset.id,
            latestRenderJobId: job.id,
          },
        }),
      ]);

      return { finalStatus: 'SUCCEEDED', outputAssetId: renderedAsset.id };
    } finally {
      for (const fn of cleanups) fn();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Video render failed unexpectedly.';
    await db.$transaction([
      db.videoRenderJob.update({
        where: { id: job.id },
        data: {
          status: 'FAILED',
          stageLabel: 'Render failed — edits preserved for retry',
          errorCode: 'VIDEO_RENDER_FAILED',
          errorMessage: message.slice(0, 500),
          completedAt: new Date(),
          lockedAt: null,
          lockedBy: null,
        },
      }),
      db.videoStudioProject.update({
        where: { id: job.projectId },
        data: { status: 'FAILED', latestRenderJobId: job.id },
      }),
    ]);
    return { finalStatus: 'FAILED', error: message };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    } catch {
      // ignore temp cleanup delay
    }
  }
}

export async function runSingleVideoRenderCycle(
  db: PrismaClient = prisma,
  workerId: string = VIDEO_WORKER_ID
) {
  lastPollAt = new Date();
  try {
    const claimed = await claimNextVideoRenderJob(db, workerId);
    if (!claimed) {
      lastSuccessAt = new Date();
      lastError = null;
      return { claimed: false };
    }
    const res = await renderClaimedVideoJob(db, claimed);
    rendersCompleted += 1;
    lastSuccessAt = new Date();
    lastError = null;
    log('info', 'Processed video render job', {
      jobId: claimed.id,
      projectId: claimed.projectId,
      finalStatus: res.finalStatus,
      outputAssetId: res.outputAssetId,
      error: res.error,
    });
    return { claimed: true, jobId: claimed.id, ...res };
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Video worker poll failed';
    log('error', 'Video worker poll failed', { error: lastError });
    throw err;
  }
}

export function startEmbeddedVideoWorkerLoop(db: PrismaClient) {
  const embeddedId = `rupa-video-embedded-${os.hostname()}-${process.pid}`;
  let stopped = false;
  let running = false;

  log('info', 'Starting embedded background video render loop', {
    workerId: embeddedId,
    pollIntervalMs: POLL_INTERVAL_MS,
  });

  const tick = () => {
    if (stopped || running) return;
    running = true;
    runSingleVideoRenderCycle(db, embeddedId)
      .catch(() => {})
      .finally(() => {
        running = false;
      });
  };

  tick();
  const timer = setInterval(tick, POLL_INTERVAL_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('worker/videoWorker.ts') ||
    process.argv[1].endsWith('worker\\videoWorker.ts') ||
    process.argv[1].endsWith('worker/videoWorker.js') ||
    process.argv[1].endsWith('worker\\videoWorker.js'));

if (isDirectRun) {
  const server = http.createServer((req, res) => {
    if (req.url === '/healthz') {
      const healthy = !lastError;
      res.writeHead(healthy ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: healthy ? 'ok' : 'unhealthy',
          service: 'rupa-video-worker',
          workerId: VIDEO_WORKER_ID,
          lastPollAt,
          lastSuccessAt,
          lastError,
          rendersCompleted,
        })
      );
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(HEALTH_PORT, '0.0.0.0', () => {
    log('info', 'Rupa dedicated video render worker started', {
      healthPort: HEALTH_PORT,
      pollIntervalMs: POLL_INTERVAL_MS,
    });
  });

  let busy = false;
  const tick = () => {
    if (shuttingDown || busy) return;
    busy = true;
    runSingleVideoRenderCycle()
      .catch(() => {})
      .finally(() => {
        busy = false;
      });
  };
  tick();
  const timer = setInterval(tick, POLL_INTERVAL_MS);

  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log('info', `Shutting down video worker on ${signal}`);
    clearInterval(timer);
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
