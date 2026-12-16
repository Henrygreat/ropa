import { ContentAsset, PlatformId } from '@prisma/client';
import { validatePublicHttpsAppUrl } from './mediaSigning.js';
import { isNativeJpegAsset } from './mediaStorage.js';

export type DispatchAssetSummary = Pick<
  ContentAsset,
  'id' | 'mediaType' | 'mimeType' | 'storageBackend' | 'storageKey' | 'storageStatus' | 'fileName'
>;

export interface AutoPublishSupportResult {
  supported: boolean;
  code?: string;
  reason?: string;
  requiresSignedMediaUrl?: boolean;
  primaryImageAsset?: DispatchAssetSummary;
  primaryVideoAsset?: DispatchAssetSummary;
}

function checkAssetDeliveryReadiness(
  asset: DispatchAssetSummary,
  requireJpeg: boolean,
  platformId: PlatformId,
  baseUrlOverride?: string
): { ok: true } | { ok: false; code: string; reason: string } {
  if (asset.storageStatus === 'MISSING_REPLACEMENT_REQUIRED') {
    return {
      ok: false,
      code: 'MEDIA_REPLACEMENT_REQUIRED',
      reason: `Attached file "${asset.fileName}" is missing from storage and flagged for replacement. Upload a replacement file in Content Bank before scheduling.`,
    };
  }
  const igUsesRupaProxy =
    platformId === 'INSTAGRAM' &&
    (process.env.INSTAGRAM_MEDIA_DELIVERY_MODE || 'rupa_signed_proxy').trim().toLowerCase() !==
      'r2_presigned';
  const needsRupaProxy =
    igUsesRupaProxy ||
    asset.storageBackend !== 'R2' ||
    (requireJpeg && !isNativeJpegAsset(asset.mimeType, asset.fileName));
  if (needsRupaProxy) {
    const urlCheck = validatePublicHttpsAppUrl(baseUrlOverride);
    if (!urlCheck.ok) {
      return {
        ok: false,
        code: urlCheck.errorCode,
        reason: urlCheck.errorMessage,
      };
    }
  }
  return { ok: true };
}

/**
 * Authoritative check shared by /queue (before setting status=SCHEDULED)
 * and the durable publishing worker (immediately before provider dispatch).
 * Prevents unsupported formats or missing media from ever being falsely marked Scheduled.
 */
export function evaluateAutoPublishDispatchSupport(params: {
  platformId: PlatformId;
  formatId: string;
  attachedAssets: DispatchAssetSummary[];
  baseUrlOverride?: string;
}): AutoPublishSupportResult {
  const { platformId, formatId, attachedAssets, baseUrlOverride } = params;
  const imageAssets = attachedAssets.filter((a) => a.mediaType === 'IMAGE');
  const videoAssets = attachedAssets.filter((a) => a.mediaType === 'VIDEO');

  if (platformId === 'INSTAGRAM') {
    if (formatId === 'ig_reel' || (videoAssets.length === 1 && imageAssets.length === 0)) {
      if (videoAssets.length !== 1) {
        return {
          supported: false,
          code: 'MISSING_VIDEO_ASSET',
          reason:
            'Instagram Reel auto-publishing requires 1 vertical MP4 video asset. Render and attach a video in Video Studio or attach an MP4 in Edit Draft.',
        };
      }
      const delivery = checkAssetDeliveryReadiness(
        videoAssets[0],
        false,
        platformId,
        baseUrlOverride
      );
      if (!delivery.ok) {
        return { supported: false, code: delivery.code, reason: delivery.reason };
      }
      return {
        supported: true,
        requiresSignedMediaUrl: true,
        primaryVideoAsset: videoAssets[0],
      };
    }
    if (videoAssets.length > 1) {
      return {
        supported: false,
        code: 'UNSUPPORTED_AUTO_PUBLISH_FORMAT',
        reason:
          'Instagram auto-publishing supports 1 single image or 1 vertical Reel video per post. Use Manual Handoff for multi-clip carousels.',
      };
    }
    if (imageAssets.length === 0) {
      return {
        supported: false,
        code: 'MISSING_IMAGE_ASSET',
        reason:
          'Instagram auto-publishing requires 1 attached image asset. Attach an image in Edit Draft before scheduling.',
      };
    }
    if (imageAssets.length > 1) {
      return {
        supported: false,
        code: 'UNSUPPORTED_AUTO_PUBLISH_FORMAT',
        reason:
          'Instagram auto-publishing currently supports single-image posts (1 image) or single-video Reels (1 MP4). Keep 1 image attached or use Manual Handoff for multi-image carousels.',
      };
    }

    const delivery = checkAssetDeliveryReadiness(
      imageAssets[0],
      true,
      platformId,
      baseUrlOverride
    );
    if (!delivery.ok) {
      return { supported: false, code: delivery.code, reason: delivery.reason };
    }

    return {
      supported: true,
      requiresSignedMediaUrl: true,
      primaryImageAsset: imageAssets[0],
    };
  }

  if (platformId === 'FACEBOOK') {
    if (videoAssets.length > 0 && imageAssets.length === 0) {
      const delivery = checkAssetDeliveryReadiness(
        videoAssets[0],
        false,
        platformId,
        baseUrlOverride
      );
      if (!delivery.ok) {
        return { supported: false, code: delivery.code, reason: delivery.reason };
      }
      return {
        supported: true,
        requiresSignedMediaUrl: true,
        primaryVideoAsset: videoAssets[0],
      };
    }
    if (imageAssets.length > 0) {
      const delivery = checkAssetDeliveryReadiness(
        imageAssets[0],
        false,
        platformId,
        baseUrlOverride
      );
      if (!delivery.ok) {
        return { supported: false, code: delivery.code, reason: delivery.reason };
      }
      return {
        supported: true,
        requiresSignedMediaUrl: true,
        primaryImageAsset: imageAssets[0],
      };
    }
    return { supported: true, requiresSignedMediaUrl: false };
  }

  if (platformId === 'LINKEDIN') {
    return { supported: true, requiresSignedMediaUrl: false };
  }

  return {
    supported: false,
    code: 'UNSUPPORTED_AUTO_PUBLISH_PLATFORM',
    reason: `Automatic API publishing is not yet enabled for ${platformId}. Use Manual Handoff to copy approved captions, download media, and log the live post URL.`,
  };
}
