import {
  ChannelVariant,
  ConnectedAccount,
  ContentAsset,
  PlatformAdapter,
  PlatformFormatSpec,
  ProductionFlag,
  PublishingMode,
  ValidationResult,
} from '../types/rupa';

export function computeEffectivePublishingMode(
  adapter: PlatformAdapter,
  account: ConnectedAccount,
  format: PlatformFormatSpec
): PublishingMode {
  if (!account.connected) {
    return 'connection_required';
  }
  if (!adapter.supportsAutoPublishGlobally || !format.supportsAutoPublish) {
    return 'manual_publishing';
  }
  const hasScopes = format.requiredScopes.every((s) => account.grantedScopes.includes(s));
  if (account.verifiedLiveApi && hasScopes && account.publishingMode === 'auto_publish') {
    return 'auto_publish';
  }
  return 'manual_publishing';
}

export function evaluateProductionFlags(
  format: PlatformFormatSpec,
  attachedAssets: ContentAsset[],
  existingFlags: ProductionFlag[] = []
): ProductionFlag[] {
  const existingMap = new Map(existingFlags.map((f) => [f.code, f]));
  const flags: ProductionFlag[] = [];

  const hasVideo = attachedAssets.some((a) => a.type === 'video');
  const hasVertical = attachedAssets.some((a) => a.aspectRatio === '9:16');
  const hasLicensedAudio = attachedAssets.some((a) => a.hasLicensedAudio || a.type === 'audio');
  const hasAnyValidMedia = attachedAssets.some((a) => format.acceptedMediaTypes.includes(a.type));

  const pushFlag = (
    code: ProductionFlag['code'],
    label: string,
    detail: string,
    severity: 'blocker' | 'warning'
  ) => {
    const prev = existingMap.get(code);
    flags.push({
      id: prev?.id ?? `${code}-${format.id}`,
      code,
      label,
      detail,
      severity,
      resolved: prev?.resolved ?? false,
    });
  };

  if (format.requiresMedia && !hasAnyValidMedia) {
    if (format.acceptedMediaTypes.length === 1 && format.acceptedMediaTypes[0] === 'video') {
      pushFlag(
        'needs_video_asset',
        'Needs Video Footage',
        `${format.label} requires video footage (${format.preferredAspectRatios.join(' / ')}). Attach a clip from the Approved Content Bank or flag for ENCIF production.`,
        'blocker'
      );
    } else {
      pushFlag(
        'needs_media',
        'Needs Visual Asset',
        `${format.label} requires ${format.acceptedMediaTypes.join(' or ')} media before scheduling.`,
        'blocker'
      );
    }
  }

  if (
    format.preferredAspectRatios.includes('9:16') &&
    format.preferredAspectRatios.length === 1 &&
    attachedAssets.length > 0 &&
    !hasVertical
  ) {
    pushFlag(
      'needs_vertical_footage',
      'Needs 9:16 Vertical Cut',
      `Attached media is ${attachedAssets[0].aspectRatio}. Export or shoot a 9:16 vertical version for ${format.label}.`,
      'blocker'
    );
  }

  if (format.requiresAudio && (!hasLicensedAudio || !hasVideo)) {
    pushFlag(
      'needs_licensed_music',
      'Needs Licensed Music / Audio',
      `${format.label} needs commercial-safe background music or voiceover audio before scheduling.`,
      'warning'
    );
  }

  if (
    format.preferredAspectRatios.includes('2:3') &&
    attachedAssets.length > 0 &&
    !attachedAssets.some((a) => a.aspectRatio === '2:3' || a.aspectRatio === '4:5')
  ) {
    pushFlag(
      'needs_aspect_crop',
      'Needs 2:3 Vertical Pin Crop',
      `Pinterest Pins perform best at 2:3 vertical ratio. Prepare a cropped Pin graphic.`,
      'warning'
    );
  }

  return flags;
}

export function runStandardValidation(
  adapter: PlatformAdapter,
  variant: ChannelVariant,
  account: ConnectedAccount,
  attachedAssets: ContentAsset[]
): ValidationResult {
  const formats = adapter.getAvailableFormats(account);
  const format =
    formats.find((f) => f.id === variant.formatId) ?? adapter.defaultFormats[0];

  const effectivePublishingMode = computeEffectivePublishingMode(adapter, account, format);
  const fullText = `${variant.caption}${
    variant.hashtags.length ? '\n\n' + variant.hashtags.join(' ') : ''
  }`;
  const charCount = fullText.length;
  const hashtagCount = variant.hashtags.length;

  const errors: string[] = [];
  const warnings: string[] = [];

  if (!variant.caption.trim()) {
    errors.push('Caption cannot be empty.');
  }
  if (charCount > format.maxCaptionChars) {
    errors.push(
      `Caption exceeds ${format.label} limit (${charCount}/${format.maxCaptionChars} chars).`
    );
  }
  if (hashtagCount > format.maxHashtags) {
    warnings.push(
      `${hashtagCount} hashtags used (recommended max ${format.maxHashtags} for ${adapter.name}).`
    );
  }

  const productionFlags = evaluateProductionFlags(
    format,
    attachedAssets,
    variant.productionFlags
  );
  const unresolvedBlockers = productionFlags.filter(
    (f) => f.severity === 'blocker' && !f.resolved
  );
  if (unresolvedBlockers.length > 0) {
    errors.push(
      `${unresolvedBlockers.length} unresolved production requirement(s): ${unresolvedBlockers
        .map((b) => b.label)
        .join(', ')}.`
    );
  }

  const unapprovedAssets = attachedAssets.filter((a) => !a.approvedByEncif);
  if (unapprovedAssets.length > 0) {
    warnings.push(
      `${unapprovedAssets.length} attached asset(s) are not yet approved in the Content Bank.`
    );
  }

  if (effectivePublishingMode === 'connection_required') {
    warnings.push(
      `Account not connected — prepare as manual handoff or connect ${adapter.name} in Channels.`
    );
  }

  return {
    isValidForScheduling: errors.length === 0,
    errors,
    warnings,
    productionFlags,
    effectivePublishingMode,
    charCount,
    maxChars: format.maxCaptionChars,
    hashtagCount,
    maxHashtags: format.maxHashtags,
  };
}

export function buildIdempotencyKey(
  campaignId: string,
  accountId: string,
  formatId: string,
  salt: string
): string {
  return `rupa:${campaignId}:${accountId}:${formatId}:${salt}`;
}
