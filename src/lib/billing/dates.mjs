/**
 * Billing date & cadence engine (pure, UTC-safe ISO YYYY-MM-DD math).
 * Preserves the original billing_anchor_day (1–31) so dates clamp cleanly
 * in shorter months (e.g., 31st -> Feb 28/29 -> Mar 31).
 */

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_KEY_RE = /^(\d{4})-(\d{2})$/;

export function parseIsoDate(iso) {
  const m = ISO_DATE_RE.exec(String(iso || '').trim());
  if (!m) throw new Error(`Invalid ISO date: ${iso}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12) throw new Error(`Invalid month in ISO date: ${iso}`);
  const maxDay = lastDayOfMonth(year, month);
  if (day < 1 || day > maxDay) throw new Error(`Invalid day in ISO date: ${iso}`);
  return { year, month, day };
}

export function formatIsoDate(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatMonthKey(year, month) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

export function parseMonthKey(key) {
  const m = MONTH_KEY_RE.exec(String(key || '').trim());
  if (!m) throw new Error(`Invalid month key: ${key}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) throw new Error(`Invalid month number in key: ${key}`);
  return { year, month };
}

export function addMonthsToKey(key, delta) {
  const { year, month } = parseMonthKey(key);
  const idx = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(idx / 12);
  const nextMonth = (idx % 12) + 1;
  return formatMonthKey(nextYear, nextMonth);
}

/**
 * Current local calendar date in IST (Asia/Kolkata) as YYYY-MM-DD.
 */
export function todayIsoIST(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year').value;
  const m = parts.find((p) => p.type === 'month').value;
  const d = parts.find((p) => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}

export function lastDayOfMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function clampDateToAnchor(year, month, anchorDay) {
  const clamped = Math.min(Math.max(1, Math.trunc(anchorDay)), lastDayOfMonth(year, month));
  return formatIsoDate(year, month, clamped);
}

export function cadenceStepMonths(cadence) {
  if (cadence === 'monthly') return 1;
  if (cadence === 'quarterly') return 3;
  if (cadence === 'yearly') return 12;
  throw new Error(`Unsupported cadence: ${cadence}`);
}

export function advanceBillingDate(currentIso, cadence, anchorDay) {
  const { year, month } = parseIsoDate(currentIso);
  const step = cadenceStepMonths(cadence);
  const idx = year * 12 + (month - 1) + step;
  const nextYear = Math.floor(idx / 12);
  const nextMonth = (idx % 12) + 1;
  return clampDateToAnchor(nextYear, nextMonth, anchorDay);
}

/**
 * Computes the earliest upcoming billing date >= refIso for a subscription anchor day.
 */
export function computeInitialNextBillingDate(anchorDay, cadence = 'monthly', refIso = todayIsoIST()) {
  const { year, month } = parseIsoDate(refIso);
  const candidate = clampDateToAnchor(year, month, anchorDay);
  if (candidate >= refIso) return candidate;
  return advanceBillingDate(candidate, cadence, anchorDay);
}

/**
 * Rolls forward a past-due billing date until it is >= refIso.
 */
export function rolloverBillingDate(nextBillingDate, cadence, anchorDay, refIso = todayIsoIST()) {
  let current = nextBillingDate;
  let guard = 0;
  while (current < refIso && guard < 120) {
    current = advanceBillingDate(current, cadence, anchorDay);
    guard += 1;
  }
  return current;
}

export function daysBetweenIso(fromIso, toIso) {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((utcB - utcA) / 86400000);
}

export function monthlyEquivalentPaise(amountPaise, cadence) {
  if (cadence === 'monthly') return amountPaise;
  if (cadence === 'quarterly') return Math.round(amountPaise / 3);
  if (cadence === 'yearly') return Math.round(amountPaise / 12);
  throw new Error(`Unsupported cadence: ${cadence}`);
}

export function annualizedPaise(amountPaise, cadence) {
  if (cadence === 'monthly') return amountPaise * 12;
  if (cadence === 'quarterly') return amountPaise * 4;
  if (cadence === 'yearly') return amountPaise;
  throw new Error(`Unsupported cadence: ${cadence}`);
}

/**
 * Returns true if the subscription's renewal cycle lands in the given (year, month).
 */
export function doesSubscriptionRenewInMonth(sub, year, month) {
  if (!sub.active) return false;
  if (sub.cadence === 'monthly') return true;

  const anchor = parseIsoDate(sub.nextBillingDate);
  const diffMonths = (year - anchor.year) * 12 + (month - anchor.month);
  const step = cadenceStepMonths(sub.cadence);
  return ((diffMonths % step) + step) % step === 0;
}

export function monthShortLabel(monthKey) {
  const { year, month } = parseMonthKey(monthKey);
  const d = new Date(Date.UTC(year, month - 1, 1));
  const mon = d.toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' });
  const yr = String(year).slice(-2);
  return { short: mon, label: `${mon} ${year}`, compact: `${mon} ${yr}` };
}
