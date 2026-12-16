import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import {
  getMediaObjectBuffer,
  getR2Config,
  MediaObjectMissingError,
  mediaObjectExists,
  putMediaObject,
} from '../mediaStorage.js';

export interface MediaMigrationReport {
  scanned: number;
  migratedToR2: number;
  alreadyInR2Verified: number;
  flaggedMissing: number;
  errors: Array<{ assetId: string; fileName: string; reason: string }>;
}

/**
 * Migrates readable LOCAL ContentAsset files into private Cloudflare R2 and flags
 * any unreadable/missing files as MISSING_REPLACEMENT_REQUIRED so staff can replace them.
 */
export async function migrateLocalAssetsToR2(db: PrismaClient): Promise<MediaMigrationReport> {
  const cfg = getR2Config();
  if (!cfg.configured) {
    throw new Error(
      `Cloudflare R2 is not configured. Missing environment variables: ${cfg.missingEnvVars.join(', ')}`
    );
  }

  const assets = await db.contentAsset.findMany({
    orderBy: { createdAt: 'asc' },
  });

  const report: MediaMigrationReport = {
    scanned: assets.length,
    migratedToR2: 0,
    alreadyInR2Verified: 0,
    flaggedMissing: 0,
    errors: [],
  };

  for (const asset of assets) {
    if (asset.storageBackend === 'R2') {
      try {
        const exists = await mediaObjectExists({
          storageBackend: 'R2',
          storageKey: asset.storageKey,
        });
        if (exists) {
          if (asset.storageStatus !== 'AVAILABLE') {
            await db.contentAsset.update({
              where: { id: asset.id },
              data: { storageStatus: 'AVAILABLE' },
            });
          }
          report.alreadyInR2Verified += 1;
        } else {
          await db.contentAsset.update({
            where: { id: asset.id },
            data: { storageStatus: 'MISSING_REPLACEMENT_REQUIRED' },
          });
          report.flaggedMissing += 1;
        }
      } catch (err) {
        report.errors.push({
          assetId: asset.id,
          fileName: asset.fileName,
          reason: err instanceof Error ? err.message : 'R2 check failed',
        });
      }
      continue;
    }

    // LOCAL asset -> read from local UPLOAD_DIR if present, upload to R2, verify HeadObject
    try {
      const localObj = await getMediaObjectBuffer({
        storageBackend: 'LOCAL',
        storageKey: asset.storageKey,
      });
      const uploaded = await putMediaObject({
        workspaceId: asset.workspaceId,
        fileName: asset.fileName,
        buffer: localObj.buffer,
        contentType: asset.mimeType || 'application/octet-stream',
        prefix: 'migrated',
        forceBackend: 'R2',
      });
      const verified = await mediaObjectExists({
        storageBackend: 'R2',
        storageKey: uploaded.storageKey,
      });
      if (!verified) {
        throw new Error('R2 HeadObject verification failed after PutObject.');
      }

      await db.contentAsset.update({
        where: { id: asset.id },
        data: {
          storageBackend: 'R2',
          storageKey: uploaded.storageKey,
          storageStatus: 'AVAILABLE',
          sizeBytes: uploaded.sizeBytes,
        },
      });
      report.migratedToR2 += 1;
    } catch (err) {
      if (err instanceof MediaObjectMissingError) {
        await db.contentAsset.update({
          where: { id: asset.id },
          data: { storageStatus: 'MISSING_REPLACEMENT_REQUIRED' },
        });
        report.flaggedMissing += 1;
      } else {
        report.errors.push({
          assetId: asset.id,
          fileName: asset.fileName,
          reason: err instanceof Error ? err.message : 'Migration failed',
        });
      }
    }
  }

  return report;
}

const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('migrateMediaToR2.ts') ||
    process.argv[1].endsWith('migrateMediaToR2.js'));

if (isDirectRun) {
  const prisma = new PrismaClient();
  migrateLocalAssetsToR2(prisma)
    .then(async (report) => {
      console.log(JSON.stringify({ service: 'rupa-media-migration', ...report }, null, 2));
      await prisma.$disconnect();
      process.exit(report.errors.length > 0 ? 1 : 0);
    })
    .catch(async (err) => {
      console.error('R2 media migration failed:', err instanceof Error ? err.message : err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
