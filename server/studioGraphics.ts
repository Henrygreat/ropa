import { ContentAsset, PlatformId } from '@prisma/client';
import { PlannerWorkspaceContext } from './studioPlanner.js';

export type StudioLayoutId =
  | 'editorial_split'
  | 'hero_flyer'
  | 'scripture_quote'
  | 'carousel_cover'
  | 'vertical_cover';

export interface GraphicPreflightCheck {
  code: 'text_overflow' | 'low_contrast' | 'missing_logo' | 'safe_area' | 'missing_asset';
  label: string;
  passed: boolean;
  severity: 'blocker' | 'warning';
  detail: string;
}

export interface GraphicDesignSpec {
  layoutId: StudioLayoutId;
  width: number;
  height: number;
  exportPresetLabel: string;
  backgroundColor: string;
  accentColor: string;
  secondaryColor: string;
  textColor: string;
  photoLayer: {
    visible: boolean;
    assetId: string | null;
    preserveOriginalIdentity: true;
    cropX: number; // 0..100 focal point %
    cropY: number; // 0..100 focal point %
    zoom: number; // 1.0..1.8
    scrimOpacity: number; // 0.2..0.85
  };
  logoLayer: {
    visible: boolean;
    assetId: string | null;
    position: 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
    scale: number; // 0.6..1.5
  };
  shapeLayer: {
    visible: boolean;
    showFrameBorder: boolean;
    showAccentBar: boolean;
  };
  textLayers: {
    visible: boolean;
    eyebrow: string;
    headline: string;
    subheadline: string;
    metaLine: string; // date, time, address
    ctaLabel: string;
    safePaddingPx: number;
  };
  checks: GraphicPreflightCheck[];
}

export function getExportDimensionsForChannel(
  platformId: PlatformId,
  requiredMediaKind: string
): { width: number; height: number; label: string } {
  if (
    requiredMediaKind === 'vertical_cover' ||
    platformId === 'TIKTOK' ||
    platformId === 'SNAPCHAT' ||
    platformId === 'YOUTUBE'
  ) {
    return { width: 1080, height: 1920, label: '9:16 Vertical Cover (1080×1920)' };
  }
  if (requiredMediaKind === 'quote_card') {
    return { width: 1080, height: 1080, label: '1:1 Quote Card (1080×1080)' };
  }
  if (platformId === 'LINKEDIN' || platformId === 'X' || platformId === 'GOOGLE_BUSINESS') {
    return { width: 1200, height: 628, label: 'Landscape Post (1200×628)' };
  }
  if (platformId === 'PINTEREST') {
    return { width: 1000, height: 1500, label: '2:3 Pinterest Pin (1000×1500)' };
  }
  return { width: 1080, height: 1350, label: '4:5 Portrait Flyer / Post (1080×1350)' };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [17, 17, 21];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function computeContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function runGraphicPreflightChecks(
  spec: GraphicDesignSpec,
  requiresPhotoAsset: boolean
): GraphicPreflightCheck[] {
  const checks: GraphicPreflightCheck[] = [];

  // 1. Text Overflow Check
  const maxHeadlineChars = spec.width < 1100 ? 58 : 70;
  const maxSubChars = 150;
  const headlineTooLong = spec.textLayers.headline.trim().length > maxHeadlineChars;
  const subTooLong = spec.textLayers.subheadline.trim().length > maxSubChars;
  checks.push({
    code: 'text_overflow',
    label: 'Text Overflow',
    passed: !headlineTooLong && !subTooLong,
    severity: 'warning',
    detail: headlineTooLong
      ? `Headline is ${spec.textLayers.headline.length} chars (keep <=${maxHeadlineChars} chars for crisp typography).`
      : subTooLong
      ? `Subheadline is ${spec.textLayers.subheadline.length} chars (keep <=${maxSubChars} chars).`
      : 'Headline and body copy fit cleanly within typographic bounds.',
  });

  // 2. WCAG Contrast Check
  const contrast = computeContrastRatio(spec.textColor, spec.backgroundColor);
  const contrastOk = contrast >= 4.5;
  checks.push({
    code: 'low_contrast',
    label: 'Contrast Ratio (WCAG AA)',
    passed: contrastOk,
    severity: 'warning',
    detail: contrastOk
      ? `Text-to-background contrast is ${contrast}:1 (passes >=4.5:1).`
      : `Contrast ratio is ${contrast}:1 — darken background or brighten text colour to >=4.5:1.`,
  });

  // 3. Workspace Logo Check
  const hasLogo = Boolean(spec.logoLayer.visible && spec.logoLayer.assetId);
  checks.push({
    code: 'missing_logo',
    label: 'Workspace Logo',
    passed: hasLogo,
    severity: 'warning',
    detail: hasLogo
      ? 'Confirmed workspace logo layer attached.'
      : 'No workspace logo assigned — upload and assign a logo in Brand Profile.',
  });

  // 4. Safe Area Check
  const minSafePad = spec.height >= 1900 ? 80 : 56;
  const safeAreaOk = spec.textLayers.safePaddingPx >= minSafePad;
  checks.push({
    code: 'safe_area',
    label: 'Platform Safe Area',
    passed: safeAreaOk,
    severity: 'warning',
    detail: safeAreaOk
      ? `All text and logo layers remain inside ${spec.textLayers.safePaddingPx}px safe margins.`
      : `Safe margin (${spec.textLayers.safePaddingPx}px) is tighter than recommended ${minSafePad}px.`,
  });

  // 5. Supplied Photo / Asset Check
  const hasPhoto = Boolean(spec.photoLayer.visible && spec.photoLayer.assetId);
  const assetPassed = !requiresPhotoAsset || hasPhoto;
  checks.push({
    code: 'missing_asset',
    label: 'Supplied Client Photo',
    passed: assetPassed,
    severity: requiresPhotoAsset ? 'blocker' : 'warning',
    detail: assetPassed
      ? hasPhoto
        ? 'Original supplied client photograph preserved intact on dedicated photo layer.'
        : 'Layout uses typography/brand background without requiring a photo.'
      : 'This layout needs an approved client photograph from this workspace’s Content Bank.',
  });

  return checks;
}

const LAYOUT_ROTATION: StudioLayoutId[] = [
  'hero_flyer',
  'editorial_split',
  'scripture_quote',
  'carousel_cover',
];

export function buildDefaultGraphicSpec(params: {
  workspace: PlannerWorkspaceContext;
  platformId: PlatformId;
  requiredMediaKind: string;
  theme: string;
  topic: string;
  messageBrief: string;
  callToAction: string;
  dayNumber: number;
  suppliedPhotos: Pick<ContentAsset, 'id' | 'title'>[];
}): GraphicDesignSpec {
  const {
    workspace,
    platformId,
    requiredMediaKind,
    theme,
    topic,
    messageBrief,
    callToAction,
    dayNumber,
    suppliedPhotos,
  } = params;

  const dims = getExportDimensionsForChannel(platformId, requiredMediaKind);
  let layoutId: StudioLayoutId = LAYOUT_ROTATION[(dayNumber - 1) % LAYOUT_ROTATION.length];
  if (requiredMediaKind === 'event_flyer') layoutId = 'hero_flyer';
  else if (requiredMediaKind === 'quote_card') layoutId = 'scripture_quote';
  else if (requiredMediaKind === 'carousel_cover' || requiredMediaKind === 'carousel_slide')
    layoutId = 'carousel_cover';
  else if (requiredMediaKind === 'vertical_cover' || dims.height >= 1900)
    layoutId = 'vertical_cover';

  const photoAsset =
    suppliedPhotos.length > 0
      ? suppliedPhotos[(dayNumber - 1) % suppliedPhotos.length]
      : null;

  const metaLine = [workspace.approvedFacts[0], workspace.brandLocation]
    .filter(Boolean)
    .join('  ·  ');

  const spec: GraphicDesignSpec = {
    layoutId,
    width: dims.width,
    height: dims.height,
    exportPresetLabel: dims.label,
    backgroundColor: '#0E0E13',
    accentColor: workspace.brandPrimaryColor || '#EE4216',
    secondaryColor: workspace.brandSecondaryColor || '#F5C518',
    textColor: '#FFFFFF',
    photoLayer: {
      visible: layoutId !== 'scripture_quote' && Boolean(photoAsset),
      assetId: photoAsset?.id ?? null,
      preserveOriginalIdentity: true,
      cropX: 50,
      cropY: 38, // slightly upper-centered so faces in supplied photos are never clipped
      zoom: 1,
      scrimOpacity: layoutId === 'hero_flyer' ? 0.62 : 0.4,
    },
    logoLayer: {
      visible: Boolean(workspace.logoAssetId),
      assetId: workspace.logoAssetId ?? null,
      position: 'top_left',
      scale: 1,
    },
    shapeLayer: {
      visible: true,
      showFrameBorder: true,
      showAccentBar: true,
    },
    textLayers: {
      visible: true,
      eyebrow: theme.toUpperCase(),
      headline: topic.replace(/\s*—\s*Week\s+\d+$/i, '').slice(0, 56),
      subheadline: messageBrief.slice(0, 130),
      metaLine: metaLine || workspace.name,
      ctaLabel: callToAction.slice(0, 42),
      safePaddingPx: dims.height >= 1900 ? 92 : 68,
    },
    checks: [],
  };

  const requiresPhoto = layoutId === 'hero_flyer' || layoutId === 'editorial_split';
  spec.checks = runGraphicPreflightChecks(spec, requiresPhoto);
  return spec;
}
