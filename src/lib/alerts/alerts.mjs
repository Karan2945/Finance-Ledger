import { daysBetweenIso, todayIsoIST } from '../billing/dates.mjs';

/**
 * Computes price-hike drift diff vs previous cycle.
 */
export function computePriceHike(sub) {
  const current = Number(sub.amountPaise);
  const prev = sub.previousAmountPaise == null ? null : Number(sub.previousAmountPaise);
  if (prev == null || prev <= 0 || current <= prev) {
    return {
      hasHike: false,
      previousAmountPaise: prev,
      diffPaise: 0,
      pct: 0,
    };
  }
  const diffPaise = current - prev;
  const pct = Math.round((diffPaise / prev) * 1000) / 10;
  return {
    hasHike: true,
    previousAmountPaise: prev,
    diffPaise,
    pct,
  };
}

/**
 * Decorates a DB subscription row with server-computed countdown & drift fields.
 */
export function decorateSubscription(sub, { today = todayIsoIST(), windowDays = 7 } = {}) {
  const daysUntil = daysBetweenIso(today, sub.nextBillingDate);
  const hike = computePriceHike(sub);
  const renewingSoon = Boolean(sub.active) && daysUntil >= 0 && daysUntil <= windowDays;
  const overdue = Boolean(sub.active) && daysUntil < 0;

  return {
    id: sub.id,
    name: sub.name,
    amountPaise: Number(sub.amountPaise),
    previousAmountPaise: sub.previousAmountPaise == null ? null : Number(sub.previousAmountPaise),
    cadence: sub.cadence,
    billingAnchorDay: Number(sub.billingAnchorDay),
    autoRenew: Boolean(sub.autoRenew),
    nextBillingDate: sub.nextBillingDate,
    active: Boolean(sub.active),
    category: sub.category,
    createdAt: sub.createdAt,
    daysUntil,
    renewingSoon,
    overdue,
    priceHike: hike,
  };
}

/**
 * Builds active alert summary for Dashboard and Alerts API.
 */
export function buildAlerts(subscriptions, { today = todayIsoIST(), windowDays = 7 } = {}) {
  const decorated = subscriptions.map((s) => decorateSubscription(s, { today, windowDays }));
  const upcomingRenewals = decorated
    .filter((s) => s.active && (s.renewingSoon || s.overdue))
    .sort((a, b) => a.nextBillingDate.localeCompare(b.nextBillingDate));

  const priceHikes = decorated
    .filter((s) => s.active && s.priceHike.hasHike)
    .sort((a, b) => b.priceHike.diffPaise - a.priceHike.diffPaise);

  const upcomingTotalPaise = upcomingRenewals.reduce((sum, s) => sum + s.amountPaise, 0);
  const totalHikeDiffPaise = priceHikes.reduce((sum, s) => sum + s.priceHike.diffPaise, 0);

  return {
    today,
    windowDays,
    upcomingCount: upcomingRenewals.length,
    upcomingTotalPaise,
    upcomingRenewals,
    hikeCount: priceHikes.length,
    totalHikeDiffPaise,
    priceHikes,
  };
}
