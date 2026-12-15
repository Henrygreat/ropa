import { ContentAsset, MediaType, PlatformId } from '@prisma/client';

export interface ServerFormatSpec {
  id: string;
  label: string;
  maxCaptionChars: number;
  maxHashtags: number;
  requiresMedia: boolean;
  acceptedMediaTypes: MediaType[];
  preferredAspectRatios: string[];
  requiresAudio?: boolean;
}

export interface ServerValidationFlag {
  id: string;
  code:
    | 'empty_caption'
    | 'caption_too_long'
    | 'needs_media'
    | 'needs_video_asset'
    | 'needs_vertical_footage'
    | 'needs_licensed_music'
    | 'needs_aspect_crop';
  label: string;
  detail: string;
  fixLabel: string;
  fixTarget: 'media' | 'caption' | 'format' | 'schedule';
  severity: 'blocker' | 'warning';
  resolved: boolean;
}

export const SERVER_FORMAT_CATALOG: Record<PlatformId, ServerFormatSpec[]> = {
  LINKEDIN: [
    {
      id: 'li_article_post',
      label: 'Article-Style Post',
      maxCaptionChars: 3000,
      maxHashtags: 5,
      requiresMedia: false,
      acceptedMediaTypes: ['IMAGE', 'DOCUMENT', 'VIDEO', 'CAROUSEL'],
      preferredAspectRatios: ['16:9', '1:1', '4:5'],
    },
    {
      id: 'li_founder_note',
      label: 'Executive Note',
      maxCaptionChars: 3000,
      maxHashtags: 3,
      requiresMedia: false,
      acceptedMediaTypes: ['IMAGE', 'VIDEO'],
      preferredAspectRatios: ['1:1', '4:5'],
    },
  ],
  INSTAGRAM: [
    {
      id: 'ig_carousel',
      label: 'Feed / Carousel Post',
      maxCaptionChars: 2200,
      maxHashtags: 15,
      requiresMedia: true,
      acceptedMediaTypes: ['IMAGE', 'CAROUSEL'],
      preferredAspectRatios: ['4:5', '1:1'],
    },
    {
      id: 'ig_reel',
      label: 'Instagram Reel',
      maxCaptionChars: 2200,
      maxHashtags: 10,
      requiresMedia: true,
      acceptedMediaTypes: ['VIDEO'],
      preferredAspectRatios: ['9:16'],
      requiresAudio: true,
    },
  ],
  FACEBOOK: [
    {
      id: 'fb_page_update',
      label: 'Page Update + Link',
      maxCaptionChars: 63206,
      maxHashtags: 4,
      requiresMedia: false,
      acceptedMediaTypes: ['IMAGE', 'VIDEO', 'CAROUSEL'],
      preferredAspectRatios: ['16:9', '1:1', '4:5'],
    },
  ],
  TIKTOK: [
    {
      id: 'tt_video_draft',
      label: 'TikTok Video Draft (9:16)',
      maxCaptionChars: 2200,
      maxHashtags: 6,
      requiresMedia: true,
      acceptedMediaTypes: ['VIDEO'],
      preferredAspectRatios: ['9:16'],
      requiresAudio: true,
    },
  ],
  YOUTUBE: [
    {
      id: 'yt_short',
      label: 'YouTube Short (<=60s)',
      maxCaptionChars: 5000,
      maxHashtags: 5,
      requiresMedia: true,
      acceptedMediaTypes: ['VIDEO'],
      preferredAspectRatios: ['9:16'],
      requiresAudio: true,
    },
    {
      id: 'yt_standard',
      label: 'Standard Video (16:9)',
      maxCaptionChars: 5000,
      maxHashtags: 8,
      requiresMedia: true,
      acceptedMediaTypes: ['VIDEO'],
      preferredAspectRatios: ['16:9'],
    },
  ],
  X: [
    {
      id: 'x_post',
      label: 'Concise Post (280 chars)',
      maxCaptionChars: 280,
      maxHashtags: 2,
      requiresMedia: false,
      acceptedMediaTypes: ['IMAGE', 'VIDEO'],
      preferredAspectRatios: ['16:9', '1:1'],
    },
  ],
  THREADS: [
    {
      id: 'threads_note',
      label: 'Conversational Thread',
      maxCaptionChars: 500,
      maxHashtags: 1,
      requiresMedia: false,
      acceptedMediaTypes: ['IMAGE', 'VIDEO'],
      preferredAspectRatios: ['4:5', '1:1'],
    },
  ],
  PINTEREST: [
    {
      id: 'pin_standard',
      label: 'Pinterest Pin (2:3)',
      maxCaptionChars: 500,
      maxHashtags: 3,
      requiresMedia: true,
      acceptedMediaTypes: ['IMAGE', 'VIDEO'],
      preferredAspectRatios: ['2:3', '4:5'],
    },
  ],
  BLUESKY: [
    {
      id: 'bsky_post',
      label: 'Bluesky Post (300 chars)',
      maxCaptionChars: 300,
      maxHashtags: 2,
      requiresMedia: false,
      acceptedMediaTypes: ['IMAGE', 'VIDEO'],
      preferredAspectRatios: ['16:9', '1:1'],
    },
  ],
  SNAPCHAT: [
    {
      id: 'snap_spotlight',
      label: 'Spotlight / Public Story (9:16)',
      maxCaptionChars: 160,
      maxHashtags: 3,
      requiresMedia: true,
      acceptedMediaTypes: ['VIDEO', 'IMAGE'],
      preferredAspectRatios: ['9:16'],
      requiresAudio: true,
    },
  ],
  GOOGLE_BUSINESS: [
    {
      id: 'gbp_local_update',
      label: 'Local Update / Offer Post',
      maxCaptionChars: 1500,
      maxHashtags: 0,
      requiresMedia: false,
      acceptedMediaTypes: ['IMAGE'],
      preferredAspectRatios: ['16:9', '1:1'],
    },
  ],
};

export function getServerFormatSpec(platformId: PlatformId, formatId: string): ServerFormatSpec {
  const list = SERVER_FORMAT_CATALOG[platformId] || [];
  return list.find((f) => f.id === formatId) ?? list[0];
}

/**
 * Authoritative server-side format & asset validation for any draft variant.
 * Returns structured blockers & warnings with clear fix labels and target editor sections.
 */
export function validateVariantServerSide(params: {
  platformId: PlatformId;
  formatId: string;
  caption: string;
  hashtags: string[];
  attachedAssets: Pick<ContentAsset, 'id' | 'mediaType' | 'aspectRatio' | 'hasLicensedAudio'>[];
}): {
  flags: ServerValidationFlag[];
  blockers: ServerValidationFlag[];
  isValid: boolean;
  format: ServerFormatSpec;
} {
  const format = getServerFormatSpec(params.platformId, params.formatId);
  const flags: ServerValidationFlag[] = [];
  const fullText = `${params.caption}${
    params.hashtags.length ? '\n\n' + params.hashtags.join(' ') : ''
  }`;

  if (!params.caption.trim()) {
    flags.push({
      id: `empty_caption-${format.id}`,
      code: 'empty_caption',
      label: 'Caption Required',
      detail: `${format.label} requires post copy before approval or scheduling.`,
      fixLabel: 'Add caption copy',
      fixTarget: 'caption',
      severity: 'blocker',
      resolved: false,
    });
  } else if (fullText.length > format.maxCaptionChars) {
    flags.push({
      id: `caption_too_long-${format.id}`,
      code: 'caption_too_long',
      label: 'Caption Exceeds Limit',
      detail: `Caption is ${fullText.length} characters (maximum ${format.maxCaptionChars} for ${format.label}).`,
      fixLabel: `Shorten caption to <=${format.maxCaptionChars} chars`,
      fixTarget: 'caption',
      severity: 'blocker',
      resolved: false,
    });
  }

  const hasVideo = params.attachedAssets.some((a) => a.mediaType === 'VIDEO');
  const hasVertical = params.attachedAssets.some((a) => a.aspectRatio === '9:16');
  const hasLicensedAudio = params.attachedAssets.some(
    (a) => a.hasLicensedAudio || a.mediaType === 'AUDIO'
  );
  const hasValidMedia = params.attachedAssets.some((a) =>
    format.acceptedMediaTypes.includes(a.mediaType)
  );

  if (format.requiresMedia && !hasValidMedia) {
    const videoOnly =
      format.acceptedMediaTypes.length === 1 && format.acceptedMediaTypes[0] === 'VIDEO';
    const imagePrimary = format.acceptedMediaTypes.includes('IMAGE');

    if (videoOnly) {
      flags.push({
        id: `needs_video_asset-${format.id}`,
        code: 'needs_video_asset',
        label: 'Missing Required Video',
        detail: `${format.label} requires a video file (${format.preferredAspectRatios.join(' / ')}). Currently ${params.attachedAssets.length} compatible asset(s) attached.`,
        fixLabel: 'Attach a video',
        fixTarget: 'media',
        severity: 'blocker',
        resolved: false,
      });
    } else {
      flags.push({
        id: `needs_media-${format.id}`,
        code: 'needs_media',
        label: imagePrimary ? 'Missing Required Image' : 'Missing Required Media',
        detail: `${format.label} requires at least one ${format.acceptedMediaTypes
          .map((t) => t.toLowerCase())
          .join(' or ')} asset before approval or scheduling.`,
        fixLabel: imagePrimary ? 'Attach an image' : 'Attach media',
        fixTarget: 'media',
        severity: 'blocker',
        resolved: false,
      });
    }
  }

  if (
    format.preferredAspectRatios.length === 1 &&
    format.preferredAspectRatios[0] === '9:16' &&
    params.attachedAssets.length > 0 &&
    !hasVertical
  ) {
    flags.push({
      id: `needs_vertical_footage-${format.id}`,
      code: 'needs_vertical_footage',
      label: 'Needs 9:16 Vertical Cut',
      detail: `Attached media uses ${params.attachedAssets[0].aspectRatio}. ${format.label} requires a 9:16 vertical asset.`,
      fixLabel: 'Attach a 9:16 vertical asset',
      fixTarget: 'media',
      severity: 'blocker',
      resolved: false,
    });
  }

  if (format.requiresAudio && (!hasLicensedAudio || !hasVideo)) {
    flags.push({
      id: `needs_licensed_music-${format.id}`,
      code: 'needs_licensed_music',
      label: 'Needs Licensed Audio',
      detail: `${format.label} recommends commercial-safe audio or voiceover before publishing.`,
      fixLabel: 'Attach video with licensed audio',
      fixTarget: 'media',
      severity: 'warning',
      resolved: false,
    });
  }

  if (
    format.preferredAspectRatios.includes('2:3') &&
    params.attachedAssets.length > 0 &&
    !params.attachedAssets.some((a) => a.aspectRatio === '2:3' || a.aspectRatio === '4:5')
  ) {
    flags.push({
      id: `needs_aspect_crop-${format.id}`,
      code: 'needs_aspect_crop',
      label: 'Needs 2:3 Vertical Pin Crop',
      detail: `Pinterest Pins perform best at 2:3 vertical aspect ratio.`,
      fixLabel: 'Attach a 2:3 vertical image',
      fixTarget: 'media',
      severity: 'warning',
      resolved: false,
    });
  }

  const blockers = flags.filter((f) => f.severity === 'blocker' && !f.resolved);
  return {
    flags,
    blockers,
    isValid: blockers.length === 0,
    format,
  };
}
