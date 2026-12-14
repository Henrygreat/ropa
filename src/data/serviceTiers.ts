import { ServiceTierConfig, ServiceTierId } from '../types/rupa';

export const SERVICE_TIERS: Record<ServiceTierId, ServiceTierConfig> = {
  tier_400: {
    id: 'tier_400',
    name: 'Rupa Core',
    monthlyPriceGBP: 400,
    tagline: 'Consistent multi-channel presence with ENCIF editorial sign-off',
    monthlyPostAllowance: 12,
    includedCoreChannels: 3,
    manualHandoffChannelsIncluded: true,
    shortFormVideoProduction: false,
    encifFinalApprovalMandatory: true,
    reportingCadence: 'Monthly cross-platform summary',
    inboxManagementIncluded: false,
    deliverables: [
      'Up to 12 ENCIF-approved posts / month across 3 core channels',
      'Approved Content Bank hosting & brand consistency checks',
      'Mandatory ENCIF final approval gate before any post goes live',
      'Manual publishing handoff kits for additional catalog channels',
      'Monthly reach, engagement & UTM enquiry report',
    ],
  },
  tier_550: {
    id: 'tier_550',
    name: 'Rupa Multi-Channel Studio',
    monthlyPriceGBP: 550,
    tagline: 'Full 5+ channel adaptation, short-form production flags & active inbox',
    monthlyPostAllowance: 24,
    includedCoreChannels: 5,
    manualHandoffChannelsIncluded: true,
    shortFormVideoProduction: true,
    encifFinalApprovalMandatory: true,
    reportingCadence: 'Bi-weekly + live cross-platform telemetry',
    inboxManagementIncluded: true,
    deliverables: [
      'Up to 24 ENCIF-approved posts / month across LinkedIn, IG, FB, TikTok & YouTube',
      'Multi-account support per platform + optional Google Business Profile',
      'Short-form video & audio production flagging workflow before scheduling',
      'Mandatory ENCIF final approval gate & independent fault-isolated queue',
      'Active comment & inbox triage + tracked enquiry attribution',
    ],
  },
};
