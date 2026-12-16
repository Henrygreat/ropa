import 'dotenv/config';
import { prisma } from '../prisma.js';
import {
  createPresignedR2GetUrl,
  createProviderMediaDownloadUrl,
  getStorageRuntimeStatus,
} from '../mediaStorage.js';
import { createSignedMediaUrl } from '../mediaSigning.js';

interface ProbeResult {
  method: 'HEAD' | 'GET';
  status: number;
  contentType: string | null;
  contentLengthHeader: string | null;
  byteLength?: number;
  isJpegSoi?: boolean;
  error?: string;
}

async function probeUrl(url: string, method: 'HEAD' | 'GET'): Promise<ProbeResult> {
  try {
    const res = await fetch(url, { method, redirect: 'follow' });
    const contentType = res.headers.get('content-type');
    const contentLengthHeader = res.headers.get('content-length');
    if (method === 'HEAD') {
      return { method, status: res.status, contentType, contentLengthHeader };
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const isJpegSoi = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8;
    return {
      method,
      status: res.status,
      contentType,
      contentLengthHeader,
      byteLength: buf.length,
      isJpegSoi,
    };
  } catch (err) {
    return {
      method,
      status: 0,
      contentType: null,
      contentLengthHeader: null,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

async function main() {
  const assetIdArg = process.argv[2]?.trim();
  const storageHealth = getStorageRuntimeStatus();

  const asset = assetIdArg
    ? await prisma.contentAsset.findUnique({ where: { id: assetIdArg } })
    : await prisma.contentAsset.findFirst({
        where: { mediaType: 'IMAGE', storageBackend: 'R2', storageStatus: 'AVAILABLE' },
        orderBy: { createdAt: 'desc' },
      });

  if (!asset) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          error: assetIdArg
            ? `ContentAsset ${assetIdArg} not found.`
            : 'No AVAILABLE R2 IMAGE ContentAsset found in PostgreSQL.',
          storageHealth,
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  const report: Record<string, unknown> = {
    asset: {
      id: asset.id,
      workspaceId: asset.workspaceId,
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      storageBackend: asset.storageBackend,
      storageStatus: asset.storageStatus,
    },
    storageHealth,
    r2PresignedProbe: null,
    rupaSignedProxyProbe: null,
    instagramDeliveryMode: null,
  };

  if (asset.storageBackend === 'R2' && storageHealth.r2Configured) {
    const r2Signed = await createPresignedR2GetUrl({
      storageKey: asset.storageKey,
      expiresInSeconds: 300,
    });
    if (r2Signed.ok) {
      const [headRes, getRes] = await Promise.all([
        probeUrl(r2Signed.url, 'HEAD'),
        probeUrl(r2Signed.url, 'GET'),
      ]);
      // Never print the signed URL itself to stdout/logs
      report.r2PresignedProbe = {
        urlRedacted: true,
        head: headRes,
        get: getRes,
      };
    } else {
      report.r2PresignedProbe = {
        errorCode: r2Signed.errorCode,
        errorMessage: r2Signed.errorMessage,
      };
    }
  }

  const igChoice = await createProviderMediaDownloadUrl({
    assetId: asset.id,
    workspaceId: asset.workspaceId,
    storageBackend: asset.storageBackend,
    storageKey: asset.storageKey,
    mimeType: asset.mimeType,
    fileName: asset.fileName,
    platformId: 'INSTAGRAM',
    requireJpeg: true,
    ttlSeconds: 300,
  });
  report.instagramDeliveryMode = igChoice.ok ? igChoice.deliveryMode : `error:${igChoice.errorCode}`;

  const proxySigned = createSignedMediaUrl({
    assetId: asset.id,
    workspaceId: asset.workspaceId,
    asJpeg: true,
    fileName: asset.fileName,
    ttlSeconds: 300,
  });
  if (proxySigned.ok) {
    const [headRes, getRes] = await Promise.all([
      probeUrl(proxySigned.url, 'HEAD'),
      probeUrl(proxySigned.url, 'GET'),
    ]);
    report.rupaSignedProxyProbe = {
      urlRedacted: true,
      head: headRes,
      get: getRes,
    };
  } else {
    report.rupaSignedProxyProbe = {
      errorCode: proxySigned.errorCode,
      errorMessage: proxySigned.errorMessage,
    };
  }

  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
