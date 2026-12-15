import { PlatformId } from '../types/rupa';

export interface WorkspaceBrandProfile {
  name: string;
  industry: string;
  website?: string | null;
  timezone?: string;
  brandTone?: string | null;
  brandAudience?: string | null;
  brandLocation?: string | null;
  approvedFacts?: string[];
  examplePosts?: string[];
}

export interface CampaignGenerationInput {
  title: string;
  objective?: string;
  coreIdea: string;
  targetAudience?: string;
  keyTakeaways?: string[];
  callToAction?: string;
  landingUrl?: string;
  utmCampaign?: string;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'our',
  'your',
  'this',
  'that',
  'from',
  'into',
  'about',
  'join',
  'come',
  'more',
  'here',
  'post',
  'draft',
  'test',
  'update',
  'client',
  'brand',
  'general',
  'business',
  'company',
  'hello',
  'news',
  'info',
  'will',
  'have',
  'with',
  'very',
  'just',
  'today',
  'week',
]);

function toPascalTag(raw: string): string {
  const words = raw
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '';
  const joined = words
    .map((w) => (w.length > 1 && /[A-Z]/.test(w.slice(1)) ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join('');
  if (joined.length < 3 || joined.length > 32) return '';
  return `#${joined}`;
}

function extractPrimaryCity(location?: string | null): string {
  if (!location?.trim()) return '';
  const firstSegment = location.split(',')[0].trim();
  const words = firstSegment.split(/\s+/).filter(Boolean);
  return words.slice(0, 2).join(' ');
}

function buildUtmLink(landingUrl: string | undefined, utmCampaign: string | undefined, platformId: string): string {
  const clean = (landingUrl || '').trim();
  if (!clean) return '';
  const sep = clean.includes('?') ? '&' : '?';
  const slug = (utmCampaign || 'campaign').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${clean}${sep}utm_source=${platformId}&utm_medium=social&utm_campaign=${encodeURIComponent(slug)}`;
}

/**
 * Generates contextual, editable hashtags from the workspace Brand Profile and campaign brief.
 * Returns [] (blank) when there is too little meaningful context or when the platform discourages hashtags (e.g. GBP).
 */
export function generateBrandHashtags(
  brand: WorkspaceBrandProfile,
  brief: CampaignGenerationInput,
  platformId: PlatformId,
  maxHashtags: number
): string[] {
  if (platformId === 'google_business' || maxHashtags <= 0) {
    return [];
  }

  const combinedBriefText = `${brief.title} ${brief.coreIdea} ${(brief.keyTakeaways || []).join(' ')}`.trim();
  const meaningfulBriefTokens = combinedBriefText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));

  const hasBrandContext = Boolean(
    brand.brandLocation?.trim() ||
      brand.brandTone?.trim() ||
      brand.brandAudience?.trim() ||
      (brand.approvedFacts && brand.approvedFacts.length > 0) ||
      (brand.industry && !/^(client brand|general|other|business)$/i.test(brand.industry.trim()))
  );

  // Too little context -> leave hashtags blank rather than inventing filler tags
  if (!hasBrandContext && meaningfulBriefTokens.length < 3) {
    return [];
  }

  const candidates: string[] = [];
  const seenLower = new Set<string>();
  const addTag = (raw: string) => {
    const tag = toPascalTag(raw);
    if (!tag) return;
    const key = tag.toLowerCase();
    if (seenLower.has(key)) return;
    seenLower.add(key);
    candidates.push(tag);
  };

  // 1. Brand identity tag (when brand name is specific)
  if (brand.name?.trim() && !/^(test|demo|workspace|client)$/i.test(brand.name.trim())) {
    addTag(brand.name);
  }

  // 2. Domain-specific compound & brief phrases
  const lowerAll = `${brand.name} ${brand.industry} ${brand.brandLocation || ''} ${combinedBriefText}`.toLowerCase();
  const city = extractPrimaryCity(brand.brandLocation);

  const isChurch = /\b(church|ministry|worship|sunday service|fellowship|pastor|gospel|prayer|loveworld)\b/.test(
    lowerAll
  );

  if (isChurch) {
    if (/\bsunday\s+service\b/.test(lowerAll)) addTag('SundayService');
    if (city) addTag(`${city}Church`);
    if (/\bworship\b/.test(lowerAll)) addTag('SundayWorship');
    if (/\bcommunity|family|families\b/.test(lowerAll)) addTag('ChurchCommunity');
    if (/\bfellowship\b/.test(lowerAll)) addTag('Fellowship');
    if (city) addTag(city);
  } else {
    // General brand/industry extraction strictly from real profile & brief terms
    if (brief.title.trim()) {
      const titleWords = brief.title
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w.toLowerCase()));
      if (titleWords.length >= 1 && titleWords.length <= 3) {
        addTag(titleWords.join(' '));
      }
    }
    if (
      brand.industry?.trim() &&
      !/^(client brand|general|other|business)$/i.test(brand.industry.trim())
    ) {
      const indParts = brand.industry.split(/[&,\/]/).map((s) => s.trim()).filter(Boolean);
      if (indParts[0]) addTag(indParts[0]);
    }
    if (city) addTag(city);
  }

  const limit = Math.min(maxHashtags, platformId === 'x' || platformId === 'bluesky' ? 2 : 5);
  return candidates.slice(0, limit);
}

/**
 * Generates a channel-suited caption using the workspace Brand Profile + Campaign Brief.
 * Removes all unrelated hardcoded template text and only references facts actually provided.
 */
export function generateBrandAdaptedDraft(params: {
  brand: WorkspaceBrandProfile;
  brief: CampaignGenerationInput;
  platformId: PlatformId;
  formatId: string;
  maxCaptionChars: number;
  maxHashtags: number;
  accountDisplayName: string;
}): {
  headline: string;
  caption: string;
  hashtags: string[];
  ctaText: string;
  targetUrl: string;
} {
  const { brand, brief, platformId, formatId, maxCaptionChars, maxHashtags } = params;
  const title = brief.title.trim();
  const coreIdea = brief.coreIdea.trim();
  const takeaways = (brief.keyTakeaways || []).map((t) => t.trim()).filter(Boolean);
  const approvedFacts = (brand.approvedFacts || []).map((f) => f.trim()).filter(Boolean);
  const cta = (brief.callToAction || '').trim();
  const location = (brand.brandLocation || '').trim();
  const targetUrl = buildUtmLink(brief.landingUrl || brand.website || '', brief.utmCampaign, platformId);

  // Pick up to 2 approved facts not already verbatim in coreIdea
  const lowerCore = `${title} ${coreIdea} ${takeaways.join(' ')}`.toLowerCase();
  const extraFacts = approvedFacts
    .filter((f) => !lowerCore.includes(f.toLowerCase()))
    .slice(0, 2);

  const bulletLines = [...takeaways, ...extraFacts];
  const hashtags = generateBrandHashtags(brand, brief, platformId, maxHashtags);

  let caption = '';

  switch (platformId) {
    case 'facebook': {
      const parts: string[] = [title];
      if (coreIdea) parts.push(coreIdea);
      if (bulletLines.length > 0) {
        parts.push(bulletLines.map((b) => `• ${b}`).join('\n'));
      }
      if (location && !lowerCore.includes(location.toLowerCase())) {
        parts.push(`Location: ${location}`);
      }
      if (cta || targetUrl) {
        parts.push([cta, targetUrl].filter(Boolean).join(' — '));
      }
      caption = parts.join('\n\n');
      break;
    }

    case 'instagram': {
      const parts: string[] = [title];
      if (coreIdea) parts.push(coreIdea);
      if (bulletLines.length > 0) {
        parts.push(bulletLines.map((b) => `— ${b}`).join('\n'));
      }
      if (cta) {
        parts.push(
          formatId === 'ig_reel'
            ? `${cta} (see link in bio).`
            : `${cta}${targetUrl ? ' — link in bio.' : '.'}`
        );
      }
      caption = parts.join('\n\n');
      break;
    }

    case 'linkedin': {
      const parts: string[] = [title];
      if (coreIdea) parts.push(coreIdea);
      if (bulletLines.length > 0) {
        parts.push(bulletLines.map((b, i) => `${i + 1}. ${b}`).join('\n'));
      }
      if (cta || targetUrl) {
        parts.push([cta, targetUrl].filter(Boolean).join('\n'));
      }
      caption = parts.join('\n\n');
      break;
    }

    case 'tiktok':
    case 'youtube': {
      const parts: string[] = [
        `${title}`,
        coreIdea,
        bulletLines.length ? bulletLines.map((b) => `• ${b}`).join('\n') : '',
        [cta, targetUrl].filter(Boolean).join(' — '),
      ].filter(Boolean);
      caption = parts.join('\n\n');
      break;
    }

    case 'x':
    case 'bluesky': {
      const shortCore = coreIdea.length > 140 ? `${coreIdea.slice(0, 137)}...` : coreIdea;
      const parts = [`${title}: ${shortCore}`, [cta, targetUrl].filter(Boolean).join(' ')].filter(
        Boolean
      );
      caption = parts.join('\n\n');
      break;
    }

    default: {
      const parts: string[] = [title, coreIdea];
      if (bulletLines.length > 0) {
        parts.push(bulletLines.map((b) => `• ${b}`).join('\n'));
      }
      if (cta || targetUrl) {
        parts.push([cta, targetUrl].filter(Boolean).join(' — '));
      }
      caption = parts.filter(Boolean).join('\n\n');
      break;
    }
  }

  // Respect format character cap safely
  const hashtagLength = hashtags.length ? hashtags.join(' ').length + 2 : 0;
  const maxBody = Math.max(80, maxCaptionChars - hashtagLength);
  if (caption.length > maxBody) {
    caption = `${caption.slice(0, maxBody - 1).trimEnd()}…`;
  }

  return {
    headline: title,
    caption,
    hashtags,
    ctaText: cta,
    targetUrl,
  };
}
