import { ContentAsset, PlatformId } from '@prisma/client';
import { SERVER_FORMAT_CATALOG } from './variantValidation.js';

export interface ConfirmedEventItem {
  id: string;
  title: string;
  dateIso: string;
  timeLabel?: string;
  location?: string;
  notes?: string;
}

export interface PlannerWorkspaceContext {
  id: string;
  name: string;
  industry: string;
  timezone: string;
  spellingLocale: string;
  logoAssetId: string | null;
  brandPrimaryColor: string;
  brandSecondaryColor: string;
  brandTone: string | null;
  brandAudience: string | null;
  brandLocation: string | null;
  approvedFacts: string[];
  confirmedEvents: ConfirmedEventItem[];
  examplePosts: string[];
}

export interface PlannerAccountContext {
  id: string;
  platformId: PlatformId;
  displayName: string;
  handle: string;
  connectionState: string;
}

export interface ChannelOverride {
  formatId?: string;
  weight?: number;
}

export interface PlanPreviewInput {
  monthKey: string; // YYYY-MM
  postsPerDay: number; // 2 or 3 (or 1..4)
  campaignGoals: string[];
  briefSummary?: string;
  accounts: PlannerAccountContext[];
  channelOverrides?: Record<string, ChannelOverride>;
  dayOverrides?: Record<string, number>; // "1" -> 3, "15" -> 1, etc.
}

export interface PlannedEntryDraft {
  dayNumber: number;
  weekNumber: number;
  slotIndex: number;
  scheduledFor: Date;
  accountId: string;
  platformId: PlatformId;
  formatId: string;
  objective: string;
  theme: string;
  topic: string;
  messageBrief: string;
  callToAction: string;
  requiredMediaKind: string;
  missingFacts: string[];
  missingAssets: string[];
}

export function getDaysInMonthKey(monthKey: string): { year: number; month: number; daysInMonth: number } {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!m) {
    throw new Error('monthKey must be in YYYY-MM format (e.g. 2027-04).');
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) {
    throw new Error('Month must be between 01 and 12.');
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { year, month, daysInMonth };
}

export function computePlannedPostCount(
  monthKey: string,
  postsPerDay: number,
  dayOverrides?: Record<string, number>
): { daysInMonth: number; plannedPostCount: number } {
  const { daysInMonth } = getDaysInMonthKey(monthKey);
  let total = 0;
  for (let day = 1; day <= daysInMonth; day++) {
    const override = dayOverrides?.[String(day)];
    const count =
      typeof override === 'number' && Number.isFinite(override)
        ? Math.max(0, Math.min(6, Math.round(override)))
        : postsPerDay;
    total += count;
  }
  return { daysInMonth, plannedPostCount: total };
}

/**
 * Converts a local date + hour/minute in an IANA timezone to an accurate UTC Date.
 */
function buildUtcForTimezone(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): Date {
  const guessUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(guessUtc);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
    const renderedAsUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour') === 24 ? 0 : get('hour'),
      get('minute'),
      0
    );
    const offsetMs = renderedAsUtc - guessUtc.getTime();
    return new Date(guessUtc.getTime() - offsetMs);
  } catch {
    return guessUtc;
  }
}

interface PillarTemplate {
  theme: string;
  objective: string;
  topicPrefix: string;
  messageHint: string;
  cta: string;
  mediaKind: 'event_flyer' | 'single_image' | 'quote_card' | 'carousel_slide' | 'vertical_cover';
  needsPhoto: boolean;
  needsEventDetails: boolean;
}

function getIndustryPillars(workspace: PlannerWorkspaceContext): {
  category: 'church' | 'retail' | 'general';
  pillars: PillarTemplate[];
} {
  const text = `${workspace.name} ${workspace.industry} ${workspace.brandTone || ''}`.toLowerCase();
  const isChurch = /\b(church|ministry|worship|pastor|gospel|loveworld|chapel|parish|fellowship)\b/.test(
    text
  );
  if (isChurch) {
    return {
      category: 'church',
      pillars: [
        {
          theme: 'Sunday Service Invitation',
          objective: 'Invite local families and visitors to Sunday worship',
          topicPrefix: 'Sunday Service Invitation',
          messageHint: 'Warm invitation to gather for Sunday worship, the Word, and fellowship.',
          cta: 'Join us this Sunday',
          mediaKind: 'event_flyer',
          needsPhoto: true,
          needsEventDetails: true,
        },
        {
          theme: 'Scripture Encouragement',
          objective: 'Encourage the congregation midweek with uplifting truth',
          topicPrefix: 'Midweek Scripture Encouragement',
          messageHint: 'Share a faith-building encouragement tailored to everyday family and work life.',
          cta: 'Share this encouragement with someone who needs it',
          mediaKind: 'quote_card',
          needsPhoto: false,
          needsEventDetails: false,
        },
        {
          theme: 'Community Updates',
          objective: 'Keep local residents informed on church community initiatives',
          topicPrefix: 'Community Welcome & Fellowship Update',
          messageHint: 'Highlight welcoming hospitality, community care, and how newcomers can connect.',
          cta: 'Plan your visit with us',
          mediaKind: 'single_image',
          needsPhoto: true,
          needsEventDetails: false,
        },
        {
          theme: 'Approved Event Recaps',
          objective: 'Celebrate moments of fellowship and gratitude from recent gatherings',
          topicPrefix: 'Fellowship & Gathering Highlights',
          messageHint: 'Recap highlights from recent worship and community gatherings using approved photos.',
          cta: 'Be part of our next gathering',
          mediaKind: 'single_image',
          needsPhoto: true,
          needsEventDetails: false,
        },
        {
          theme: 'Family & Next-Gen Welcome',
          objective: 'Welcome parents, youth, and newcomers',
          topicPrefix: 'Family & Children Welcome',
          messageHint: 'Spotlight a welcoming environment for children, parents, and young adults.',
          cta: 'Bring the whole family this week',
          mediaKind: 'single_image',
          needsPhoto: true,
          needsEventDetails: true,
        },
        {
          theme: 'Prayer & Midweek Fellowship',
          objective: 'Encourage midweek connection and prayer',
          topicPrefix: 'Midweek Prayer & Connection',
          messageHint: 'Invite members and neighbours to pause, pray, and connect together.',
          cta: 'Send a prayer request or join us',
          mediaKind: 'quote_card',
          needsPhoto: false,
          needsEventDetails: false,
        },
      ],
    };
  }

  const isRetail = /\b(retail|shop|store|skincare|botanical|bakery|coffee|fashion|ecommerce|beauty|food|hospitality|product)\b/.test(
    text
  );
  if (isRetail) {
    return {
      category: 'retail',
      pillars: [
        {
          theme: 'Product Spotlight',
          objective: 'Showcase a flagship product and its benefits',
          topicPrefix: 'Hero Product Feature',
          messageHint: 'Highlight craftsmanship, ingredients/materials, and why customers love it.',
          cta: 'Explore the collection',
          mediaKind: 'single_image',
          needsPhoto: true,
          needsEventDetails: false,
        },
        {
          theme: 'Behind the Craft',
          objective: 'Build brand trust through studio and maker storytelling',
          topicPrefix: 'Behind the Scenes in the Studio',
          messageHint: 'Show the real people, process, and quality standards behind every batch.',
          cta: 'Discover how it is made',
          mediaKind: 'single_image',
          needsPhoto: true,
          needsEventDetails: false,
        },
        {
          theme: 'Customer Tip & Guide',
          objective: 'Educate buyers with practical advice',
          topicPrefix: 'Practical Care & Usage Guide',
          messageHint: 'Provide a clear, useful tip that helps customers get the most value.',
          cta: 'Save this tip for later',
          mediaKind: 'carousel_slide',
          needsPhoto: true,
          needsEventDetails: false,
        },
        {
          theme: 'Customer Story & Proof',
          objective: 'Reinforce social proof with approved feedback',
          topicPrefix: 'Customer Spotlight',
          messageHint: 'Share an approved customer quote or real-world result.',
          cta: 'See why customers recommend us',
          mediaKind: 'quote_card',
          needsPhoto: false,
          needsEventDetails: false,
        },
        {
          theme: 'Seasonal Offer / Event',
          objective: 'Drive bookings, visits, or enquiries',
          topicPrefix: 'Seasonal Highlight',
          messageHint: 'Spotlight current seasonal availability, pop-up dates, or gift ideas.',
          cta: 'Visit or enquire today',
          mediaKind: 'event_flyer',
          needsPhoto: true,
          needsEventDetails: true,
        },
      ],
    };
  }

  return {
    category: 'general',
    pillars: [
      {
        theme: 'Client Outcome & Proof',
        objective: 'Demonstrate measurable expertise',
        topicPrefix: 'Project Highlight',
        messageHint: 'Share a verified project milestone or client takeaway.',
        cta: 'Get in touch to discuss your project',
        mediaKind: 'single_image',
        needsPhoto: true,
        needsEventDetails: false,
      },
      {
        theme: 'Expert Advice',
        objective: 'Answer a common audience question clearly',
        topicPrefix: 'Practical Industry Tip',
        messageHint: 'Break down one actionable insight for the target audience.',
        cta: 'Save or share with your team',
        mediaKind: 'quote_card',
        needsPhoto: false,
        needsEventDetails: false,
      },
      {
        theme: 'Behind the Process',
        objective: 'Show the real team and standards',
        topicPrefix: 'How We Work',
        messageHint: 'Walk through one stage of your workflow using approved facts.',
        cta: 'Learn more about our approach',
        mediaKind: 'single_image',
        needsPhoto: true,
        needsEventDetails: false,
      },
      {
        theme: 'Local & Community Update',
        objective: 'Strengthen regional awareness',
        topicPrefix: 'Community Update',
        messageHint: 'Share local availability, news, or an upcoming confirmed date.',
        cta: 'Contact our team',
        mediaKind: 'event_flyer',
        needsPhoto: true,
        needsEventDetails: true,
      },
    ],
  };
}

function pickFormatForPlatform(
  platformId: PlatformId,
  mediaKind: PillarTemplate['mediaKind'],
  overrideFormatId?: string
): string {
  const formats = SERVER_FORMAT_CATALOG[platformId] || [];
  if (overrideFormatId && formats.some((f) => f.id === overrideFormatId)) {
    return overrideFormatId;
  }
  if (mediaKind === 'vertical_cover') {
    const vertical = formats.find((f) => f.preferredAspectRatios.includes('9:16'));
    if (vertical) return vertical.id;
  }
  return formats[0]?.id || 'fb_page_update';
}

const SLOT_TIMES: Array<{ hour: number; minute: number }> = [
  { hour: 9, minute: 0 },
  { hour: 17, minute: 30 },
  { hour: 12, minute: 30 },
  { hour: 19, minute: 30 },
];

export function generateMonthlyPlanEntries(params: {
  workspace: PlannerWorkspaceContext;
  input: PlanPreviewInput;
  approvedAssets: Pick<ContentAsset, 'id' | 'mediaType' | 'title' | 'approvedByEncif'>[];
  recentTopics: string[];
}): {
  daysInMonth: number;
  plannedPostCount: number;
  entries: PlannedEntryDraft[];
  themeSummary: Record<string, number>;
} {
  const { workspace, input, approvedAssets, recentTopics } = params;
  const { year, month, daysInMonth } = getDaysInMonthKey(input.monthKey);
  const { category, pillars } = getIndustryPillars(workspace);

  if (input.accounts.length === 0) {
    throw new Error('Select at least one destination account before generating a monthly plan.');
  }

  // Build weighted destination rotation respecting channel overrides
  const weightedAccounts: PlannerAccountContext[] = [];
  for (const acc of input.accounts) {
    const w = Math.max(1, Math.min(4, Math.round(input.channelOverrides?.[acc.id]?.weight ?? 1)));
    for (let i = 0; i < w; i++) weightedAccounts.push(acc);
  }

  const eventsByDay = new Map<number, ConfirmedEventItem>();
  for (const ev of workspace.confirmedEvents || []) {
    if (ev.dateIso?.startsWith(`${input.monthKey}-`)) {
      const d = Number(ev.dateIso.slice(8, 10));
      if (d >= 1 && d <= daysInMonth) eventsByDay.set(d, ev);
    }
  }

  const hasSuppliedPhoto = approvedAssets.some((a) => a.mediaType === 'IMAGE');
  const hasSuppliedVideo = approvedAssets.some((a) => a.mediaType === 'VIDEO');
  const hasServiceDetails = workspace.approvedFacts.length > 0 || Boolean(input.briefSummary?.trim());
  const recentSet = new Set(recentTopics.map((t) => t.toLowerCase()));

  const entries: PlannedEntryDraft[] = [];
  const themeSummary: Record<string, number> = {};
  let globalIdx = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const override = input.dayOverrides?.[String(day)];
    const dayCount =
      typeof override === 'number' && Number.isFinite(override)
        ? Math.max(0, Math.min(6, Math.round(override)))
        : input.postsPerDay;

    const weekNumber = Math.min(5, Math.floor((day - 1) / 7) + 1);
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Sun, 6=Sat
    const confirmedEvent = eventsByDay.get(day);

    for (let slot = 1; slot <= dayCount; slot++) {
      const account = weightedAccounts[globalIdx % weightedAccounts.length];
      const overrideFmt = input.channelOverrides?.[account.id]?.formatId;

      // Smart calendar awareness: for churches, anchor Sat/Sun Slot 1 on Sunday Service Invitations
      let pillar = pillars[globalIdx % pillars.length];
      if (category === 'church' && (weekday === 6 || weekday === 0) && slot === 1) {
        pillar = pillars[0]; // Sunday Service Invitation
      }

      const slotTime = SLOT_TIMES[(slot - 1) % SLOT_TIMES.length];
      const scheduledFor = buildUtcForTimezone(
        year,
        month,
        day,
        slotTime.hour,
        slotTime.minute,
        workspace.timezone || 'Europe/London'
      );

      let topic = `${pillar.topicPrefix} — Week ${weekNumber}`;
      let messageBrief = pillar.messageHint;
      let cta = pillar.cta;
      let objective =
        input.campaignGoals[(globalIdx) % Math.max(1, input.campaignGoals.length)] ||
        pillar.objective;
      let mediaKind = pillar.mediaKind;

      if (confirmedEvent && slot === 1) {
        topic = `${confirmedEvent.title} (${confirmedEvent.dateIso})`;
        messageBrief = [
          `Confirmed event: ${confirmedEvent.title}`,
          confirmedEvent.timeLabel ? `Time: ${confirmedEvent.timeLabel}` : '',
          confirmedEvent.location ? `Location: ${confirmedEvent.location}` : '',
          confirmedEvent.notes || '',
        ]
          .filter(Boolean)
          .join(' · ');
        cta = `Join us for ${confirmedEvent.title}`;
        mediaKind = 'event_flyer';
      } else if (input.briefSummary?.trim() && slot === 1 && day % 5 === 1) {
        messageBrief = `${pillar.messageHint} Campaign focus: ${input.briefSummary.trim().slice(0, 180)}`;
      }

      // Avoid repeating an identical recently used topic verbatim
      if (recentSet.has(topic.toLowerCase())) {
        topic = `${topic} (Fresh Angle #${day})`;
      }

      const formatId = pickFormatForPlatform(account.platformId, mediaKind, overrideFmt);
      const formatSpec = (SERVER_FORMAT_CATALOG[account.platformId] || []).find(
        (f) => f.id === formatId
      );

      const missingFacts: string[] = [];
      const missingAssets: string[] = [];

      if (pillar.needsEventDetails && !hasServiceDetails && !confirmedEvent) {
        missingFacts.push(
          'Confirm service/event time and venue in Workspace Brand Profile Approved Facts before publishing.'
        );
      }
      if (!workspace.brandLocation?.trim() && pillar.needsEventDetails && !confirmedEvent?.location) {
        missingFacts.push('Confirm client location/address in Workspace Brand Profile.');
      }

      if (!workspace.logoAssetId) {
        missingAssets.push('Upload & assign workspace logo in Brand Profile.');
      }
      if (
        formatSpec?.acceptedMediaTypes.length === 1 &&
        formatSpec.acceptedMediaTypes[0] === 'VIDEO' &&
        !hasSuppliedVideo
      ) {
        missingAssets.push(`Supply a vertical video clip for ${formatSpec.label}.`);
      } else if (pillar.needsPhoto && !hasSuppliedPhoto) {
        missingAssets.push('Supply at least one real workspace photograph in Content Bank.');
      }

      themeSummary[pillar.theme] = (themeSummary[pillar.theme] || 0) + 1;

      entries.push({
        dayNumber: day,
        weekNumber,
        slotIndex: slot,
        scheduledFor,
        accountId: account.id,
        platformId: account.platformId,
        formatId,
        objective,
        theme: pillar.theme,
        topic,
        messageBrief,
        callToAction: cta,
        requiredMediaKind: mediaKind,
        missingFacts,
        missingAssets,
      });

      globalIdx += 1;
    }
  }

  return {
    daysInMonth,
    plannedPostCount: entries.length,
    entries,
    themeSummary,
  };
}
