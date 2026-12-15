import { PlatformId } from '@prisma/client';
import { PlannerWorkspaceContext } from './studioPlanner.js';
import { getServerFormatSpec } from './variantValidation.js';

export type RegenerateField = 'hook' | 'caption' | 'cta' | 'hashtags' | 'all';

export interface WriterEntryInput {
  platformId: PlatformId;
  formatId: string;
  objective: string;
  theme: string;
  topic: string;
  messageBrief: string;
  callToAction: string;
  requiredMediaKind: string;
  scheduledFor: Date;
  existingHook?: string | null;
  existingCaption?: string | null;
  existingCta?: string | null;
  existingHashtags?: string[];
}

export interface WriterOutput {
  hook: string;
  caption: string;
  cta: string;
  hashtags: string[];
  factSources: string[];
  missingFacts: string[];
  providerLabel: string;
}

const UK_SPELLING_MAP: Array<[RegExp, string]> = [
  [/\bcolor\b/gi, 'colour'],
  [/\borganization\b/gi, 'organisation'],
  [/\bcenter\b/gi, 'centre'],
  [/\bfavor\b/gi, 'favour'],
  [/\bneighborhood\b/gi, 'neighbourhood'],
  [/\bprogram\b/gi, 'programme'],
];

function applySpellingLocale(text: string, locale: string): string {
  if (!locale.toLowerCase().startsWith('en-gb')) return text;
  let out = text;
  for (const [pattern, replacement] of UK_SPELLING_MAP) {
    out = out.replace(pattern, (match) =>
      match[0] === match[0].toUpperCase()
        ? replacement[0].toUpperCase() + replacement.slice(1)
        : replacement
    );
  }
  return out;
}

/**
 * Hard format safety guardrail: single-image flyers & quote cards MUST NEVER
 * contain multi-slide carousel phrasing ("swipe through", "swipe left", etc.).
 */
export function enforceFormatCopyGuardrail(text: string, requiredMediaKind: string): string {
  const isSingleVisual =
    requiredMediaKind === 'single_image' ||
    requiredMediaKind === 'event_flyer' ||
    requiredMediaKind === 'quote_card' ||
    requiredMediaKind === 'vertical_cover';
  if (!isSingleVisual) return text;
  return text
    .replace(/\bswipe\s+(through|left|right|for\s+more)\b[^.!?\n]*[.!?]?/gi, '')
    .replace(/\bcarousel\b/gi, 'post')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function toPascalHashtag(raw: string): string {
  const parts = raw
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return '';
  const tag = parts
    .map((w) =>
      w.length > 1 && /[A-Z]/.test(w.slice(1)) ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()
    )
    .join('');
  return tag.length >= 3 && tag.length <= 32 ? `#${tag}` : '';
}

function buildTraceableHashtags(
  workspace: PlannerWorkspaceContext,
  entry: WriterEntryInput,
  maxHashtags: number
): string[] {
  if (entry.platformId === 'GOOGLE_BUSINESS' || maxHashtags <= 0) return [];
  const lowerAll = `${workspace.name} ${workspace.industry} ${workspace.brandLocation || ''} ${entry.theme} ${entry.topic} ${entry.messageBrief}`.toLowerCase();

  const city = (workspace.brandLocation || '').split(',')[0].trim();
  const tags: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const t = toPascalHashtag(raw);
    if (!t || seen.has(t.toLowerCase())) return;
    seen.add(t.toLowerCase());
    tags.push(t);
  };

  if (workspace.name.trim() && !/^(test|demo|client|workspace)$/i.test(workspace.name.trim())) {
    push(workspace.name);
  }

  const isChurch = /\b(church|ministry|worship|sunday service|fellowship|loveworld|prayer|scripture)\b/.test(
    lowerAll
  );
  if (isChurch) {
    if (/\bsunday|service\b/.test(lowerAll)) push('SundayService');
    if (city) push(`${city}Church`);
    if (/\bscripture|word|encouragement\b/.test(lowerAll)) push('ScriptureEncouragement');
    if (/\bworship\b/.test(lowerAll)) push('SundayWorship');
    if (/\bcommunity|family|fellowship\b/.test(lowerAll)) push('ChurchCommunity');
    if (city) push(city);
  } else {
    const industryWord = workspace.industry.split(/[&,\/]/)[0]?.trim();
    if (industryWord && !/^(client brand|general|other)$/i.test(industryWord)) {
      push(industryWord);
    }
    if (city) push(city);
    const themeTag = entry.theme.split(/[&,\/-]/)[0]?.trim();
    if (themeTag) push(themeTag);
  }

  const cap = Math.min(maxHashtags, entry.platformId === 'X' || entry.platformId === 'BLUESKY' ? 2 : 5);
  return tags.slice(0, cap);
}

export function getActiveTextProviderInfo(): {
  providerLabel: string;
  isPaidExternalApi: boolean;
  costPer1kTokensUsd: number;
} {
  if (process.env.OPENAI_API_KEY?.trim()) {
    return {
      providerLabel: `OpenAI (${process.env.OPENAI_MODEL || 'gpt-4o-mini'})`,
      isPaidExternalApi: true,
      costPer1kTokensUsd: 0.0006,
    };
  }
  if (process.env.GEMINI_API_KEY?.trim()) {
    return {
      providerLabel: `Gemini (${process.env.GEMINI_MODEL || 'gemini-2.0-flash'})`,
      isPaidExternalApi: true,
      costPer1kTokensUsd: 0.0004,
    };
  }
  return {
    providerLabel: 'Rupa Local Brand Writer (no external API cost)',
    isPaidExternalApi: false,
    costPer1kTokensUsd: 0,
  };
}

export function estimateBatchUsage(entryCount: number, itemType: 'COPY' | 'GRAPHIC' | 'BOTH') {
  const textInfo = getActiveTextProviderInfo();
  const hasImageApi = Boolean(process.env.IMAGE_GEN_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim());
  const copyCount = itemType === 'GRAPHIC' ? 0 : entryCount;
  const graphicCount = itemType === 'COPY' ? 0 : entryCount;
  const estimatedTokens = copyCount * 650;
  const textCost = (estimatedTokens / 1000) * textInfo.costPer1kTokensUsd;
  const imageCost =
    process.env.IMAGE_GEN_PROVIDER && hasImageApi ? graphicCount * 0.04 : 0;

  return {
    entryCount,
    copyCount,
    graphicCount,
    estimatedTokens,
    estimatedCostUsd: Number((textCost + imageCost).toFixed(4)),
    textProvider: textInfo.providerLabel,
    imageProvider:
      process.env.IMAGE_GEN_PROVIDER && hasImageApi
        ? `${process.env.IMAGE_GEN_PROVIDER} (background art only; supplied photos preserved)`
        : 'Rupa Layered Canvas Renderer (no external image API cost)',
  };
}

/**
 * Generates traceable, format-matched, brand-voiced copy for one plan entry.
 * Supports single-field regeneration without overwriting untouched fields.
 */
export async function generateStudioCopy(params: {
  workspace: PlannerWorkspaceContext;
  entry: WriterEntryInput;
  regenerateField?: RegenerateField;
  variantSeed?: number;
}): Promise<WriterOutput> {
  const { workspace, entry, regenerateField = 'all', variantSeed = 0 } = params;
  const format = getServerFormatSpec(entry.platformId, entry.formatId);
  const providerInfo = getActiveTextProviderInfo();

  const approvedFacts = (workspace.approvedFacts || []).filter(Boolean);
  const factSources: string[] = [];
  const missingFacts: string[] = [];

  if (approvedFacts.length > 0) {
    factSources.push(...approvedFacts.slice(0, 3).map((f) => `Approved Fact: ${f}`));
  }
  if (workspace.brandLocation) {
    factSources.push(`Workspace Location: ${workspace.brandLocation}`);
  }
  if (entry.messageBrief.trim()) {
    factSources.push(`Plan Brief: ${entry.topic}`);
  }

  if (
    entry.requiredMediaKind === 'event_flyer' &&
    approvedFacts.length === 0 &&
    !entry.messageBrief.toLowerCase().includes('am') &&
    !entry.messageBrief.toLowerCase().includes('pm')
  ) {
    missingFacts.push('Confirm exact event date, start time, and venue address before approval.');
  }

  const hookStyles = [
    `${entry.topic} — ${workspace.name}`,
    `This week at ${workspace.name}: ${entry.theme}`,
    `You’re warmly invited: ${entry.topic}`,
  ];
  const freshHook = applySpellingLocale(
    hookStyles[variantSeed % hookStyles.length],
    workspace.spellingLocale
  );

  const cta = applySpellingLocale(
    entry.callToAction || `Connect with ${workspace.name}`,
    workspace.spellingLocale
  );

  const relevantFacts = approvedFacts.slice(0, 2);
  const audienceLine = workspace.brandAudience
    ? `Prepared for ${workspace.brandAudience}.`
    : '';

  const buildBody = () => {
    const paragraphs: string[] = [freshHook, entry.messageBrief.trim()];
    if (relevantFacts.length > 0) {
      paragraphs.push(relevantFacts.map((f) => `• ${f}`).join('\n'));
    }
    if (
      workspace.brandLocation &&
      !paragraphs.join(' ').toLowerCase().includes(workspace.brandLocation.toLowerCase())
    ) {
      paragraphs.push(`Location: ${workspace.brandLocation}`);
    }
    if (entry.platformId === 'LINKEDIN' && audienceLine) {
      paragraphs.push(audienceLine);
    }
    paragraphs.push(cta);

    let combined = applySpellingLocale(paragraphs.filter(Boolean).join('\n\n'), workspace.spellingLocale);
    combined = enforceFormatCopyGuardrail(combined, entry.requiredMediaKind);
    if (combined.length > format.maxCaptionChars - 80) {
      combined = `${combined.slice(0, Math.max(80, format.maxCaptionChars - 85)).trimEnd()}…`;
    }
    return combined;
  };

  const freshCaption = buildBody();
  const freshHashtags = buildTraceableHashtags(workspace, entry, format.maxHashtags);

  const hook =
    regenerateField === 'all' || regenerateField === 'hook'
      ? freshHook
      : entry.existingHook || freshHook;
  const caption =
    regenerateField === 'all' || regenerateField === 'caption'
      ? freshCaption
      : entry.existingCaption || freshCaption;
  const finalCta =
    regenerateField === 'all' || regenerateField === 'cta'
      ? cta
      : entry.existingCta || cta;
  const hashtags =
    regenerateField === 'all' || regenerateField === 'hashtags'
      ? freshHashtags
      : entry.existingHashtags ?? freshHashtags;

  return {
    hook: enforceFormatCopyGuardrail(hook, entry.requiredMediaKind),
    caption: enforceFormatCopyGuardrail(caption, entry.requiredMediaKind),
    cta: finalCta,
    hashtags,
    factSources,
    missingFacts,
    providerLabel: providerInfo.providerLabel,
  };
}
