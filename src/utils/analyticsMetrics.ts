import { ApiTrackedEnquiry, ApiVariant, WorkspaceSnapshot } from '../api/client';

export type AnalyticsRange = '30D' | 'ALL';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Formats a metric strictly:
 * - `null` / `undefined` -> `—` (unavailable / unsynced)
 * - `0` -> `0` (ONLY when confirmed zero by the source)
 */
export function formatMetricValue(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return value.toLocaleString();
}

/**
 * Sums confirmed non-null metric values.
 * Returns `null` (displayed as `—`) if NO item has a confirmed value for that metric.
 * Returns `0` ONLY when at least one item confirmed `0` and the sum is `0`.
 */
export function sumConfirmedMetric(values: Array<number | null | undefined>): number | null {
  const confirmed = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (confirmed.length === 0) return null;
  return confirmed.reduce((sum, n) => sum + n, 0);
}

export function getVariantEffectiveDate(v: ApiVariant): Date {
  const iso = v.publishedAt || v.scheduledFor;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date(0) : d;
}

export function isWithinAnalyticsRange(date: Date, range: AnalyticsRange, nowMs = Date.now()): boolean {
  if (range === 'ALL') return true;
  return date.getTime() >= nowMs - THIRTY_DAYS_MS;
}

export function formatSyncTimestamp(iso: string | null | undefined, timezone: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'Europe/London',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export function formatShortDateInTz(iso: string, timezone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'Europe/London',
      day: '2-digit',
      month: 'short',
    }).format(d);
  } catch {
    return d.toLocaleDateString();
  }
}

export function getSyncStatusDisplay(snapshot: WorkspaceSnapshot): {
  kind: 'AWAITING_FIRST_SYNC' | 'SYNCED' | 'FAILED';
  label: string;
  detail: string | null;
} {
  const rs = snapshot.reportingStatus;
  const tz = snapshot.workspace.timezone || 'Europe/London';
  if (rs.syncStatus === 'FAILED') {
    const timeSuffix = rs.lastSyncedAt ? ` · Last good sync ${formatSyncTimestamp(rs.lastSyncedAt, tz)}` : '';
    return {
      kind: 'FAILED',
      label: 'Sync failed',
      detail: `${rs.lastError || 'Provider denied access or returned an error.'}${timeSuffix}`,
    };
  }
  if (rs.syncStatus === 'SYNCED' && rs.lastSyncedAt) {
    return {
      kind: 'SYNCED',
      label: `Last synced ${formatSyncTimestamp(rs.lastSyncedAt, tz)}`,
      detail: rs.note,
    };
  }
  return {
    kind: 'AWAITING_FIRST_SYNC',
    label: 'Awaiting first sync',
    detail: rs.note,
  };
}

export interface ComputedRangeAnalytics {
  range: AnalyticsRange;
  publishedPostsInRange: ApiVariant[];
  syncedPostsInRange: ApiVariant[];
  failedPostsInRange: ApiVariant[];
  totalReach: number | null;
  totalViews: number | null;
  totalEngagement: number | null;
  totalClicks: number | null;
  enquiriesInRange: ApiTrackedEnquiry[];
  /**
   * `null` when workspace has NO tracked enquiry records or conversion tracking linked yet (displays `—`).
   * Number (including confirmed `0` in 30D when enquiries exist outside 30D) ONLY when real enquiry records exist.
   */
  totalEnquiries: number | null;
}

export function computeRangeAnalytics(
  snapshot: WorkspaceSnapshot,
  range: AnalyticsRange,
  nowMs = Date.now()
): ComputedRangeAnalytics {
  const activeVariants = snapshot.variants.filter((v) => v.status !== 'ARCHIVED');

  const publishedPostsInRange = activeVariants
    .filter((v) => v.status === 'PUBLISHED_AUTO' || v.status === 'PUBLISHED_MANUAL')
    .filter((v) => isWithinAnalyticsRange(getVariantEffectiveDate(v), range, nowMs))
    .sort((a, b) => getVariantEffectiveDate(a).getTime() - getVariantEffectiveDate(b).getTime());

  const syncedPostsInRange = publishedPostsInRange.filter(
    (v) => v.metrics[0]?.syncStatus === 'SYNCED'
  );
  const failedPostsInRange = publishedPostsInRange.filter(
    (v) => v.metrics[0]?.syncStatus === 'FAILED'
  );

  // Deduplicated by variant (each variant has at most 1 canonical PostMetricSnapshot row)
  const totalReach = sumConfirmedMetric(syncedPostsInRange.map((v) => v.metrics[0]?.reach));
  const totalViews = sumConfirmedMetric(syncedPostsInRange.map((v) => v.metrics[0]?.views));
  const totalEngagement = sumConfirmedMetric(
    syncedPostsInRange.map((v) => v.metrics[0]?.engagement)
  );
  const totalClicks = sumConfirmedMetric(syncedPostsInRange.map((v) => v.metrics[0]?.clicks));

  const allEnquiries = snapshot.enquiries || [];
  const enquiriesInRange = allEnquiries.filter((e) => {
    const d = new Date(e.occurredAt);
    return !Number.isNaN(d.getTime()) && isWithinAnalyticsRange(d, range, nowMs);
  });

  // Strictly separate: count enquiries ONLY when actual TrackedEnquiry records exist!
  const totalEnquiries = allEnquiries.length > 0 ? enquiriesInRange.length : null;

  return {
    range,
    publishedPostsInRange,
    syncedPostsInRange,
    failedPostsInRange,
    totalReach,
    totalViews,
    totalEngagement,
    totalClicks,
    enquiriesInRange,
    totalEnquiries,
  };
}
