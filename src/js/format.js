/**
 * Formatting, INR paise conversion, date helpers, and safe HTML escaping.
 */

const INR_WHOLE = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const INR_EXACT = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatINR(paise, { decimals = false } = {}) {
  const num = Number(paise || 0) / 100;
  return decimals ? INR_EXACT.format(num) : INR_WHOLE.format(num);
}

export function formatCompactINR(paise) {
  const rupees = Number(paise || 0) / 100;
  if (rupees >= 100000) return `₹${(rupees / 100000).toFixed(1)}L`;
  if (rupees >= 1000) return `₹${(rupees / 1000).toFixed(1)}k`;
  return `₹${Math.round(rupees)}`;
}

export function inrToPaise(input) {
  const n = Number(String(input ?? '').replace(/[₹,\s]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100);
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatDateIN(iso) {
  if (!iso) return '—';
  const [y, m, d] = String(iso).split('-').map(Number);
  if (!y || !m || !d) return String(iso);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDayMonthChip(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return {
    day: String(d).padStart(2, '0'),
    mon: dt.toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' }),
  };
}

export function formatMonthLabel(monthKey) {
  const [y, m] = String(monthKey).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function shiftMonth(monthKey, delta) {
  const [y, m] = String(monthKey).split('-').map(Number);
  const idx = y * 12 + (m - 1) + delta;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}`;
}

export function todayIsoIST() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year').value;
  const m = parts.find((p) => p.type === 'month').value;
  const d = parts.find((p) => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}

export function initials(name) {
  const words = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '₹';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

const CATEGORY_COLORS = {
  'Rent & Maintenance': 'var(--cat-housing)',
  'Housing & Rent': 'var(--cat-housing)',
  'Kirana & Groceries': 'var(--cat-food)',
  'Food & Groceries': 'var(--cat-food)',
  'Utilities & Telecom': 'var(--cat-utilities)',
  'Utilities & Bills': 'var(--cat-utilities)',
  'Fuel, Auto & Metro': 'var(--cat-transport)',
  'Transport & Fuel': 'var(--cat-transport)',
  'Shopping & Dining': 'var(--cat-shopping)',
  'Health & Insurance': 'var(--cat-health)',
  'OTT & Subscriptions': 'var(--cat-entertainment)',
  Subscriptions: 'var(--cat-entertainment)',
  'Agricultural Expenses': 'var(--cat-agriculture)',
  Other: 'var(--cat-other)',
};

const CATEGORY_HEX = {
  'Rent & Maintenance': '#4f46e5',
  'Kirana & Groceries': '#0d9488',
  'Utilities & Telecom': '#7c3aed',
  'Fuel, Auto & Metro': '#0284c7',
  'Shopping & Dining': '#d97706',
  'Health & Insurance': '#059669',
  'OTT & Subscriptions': '#db2777',
  'Agricultural Expenses': '#65a30d',
  Other: '#64748b',
};

export function categoryColor(name) {
  return CATEGORY_COLORS[name] || 'var(--cat-other)';
}

export function categoryHex(name) {
  return CATEGORY_HEX[name] || '#64748b';
}

export function paymentLabel(mode) {
  const map = {
    upi: 'UPI',
    card: 'Credit Card',
    debit: 'Debit Card',
    cash: 'Cash',
    bank: 'NetBanking',
    other: 'Other',
  };
  return map[mode] || mode;
}

export function cadenceLabel(cadence) {
  const map = {
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    yearly: 'Yearly',
  };
  return map[cadence] || cadence;
}

export function cadenceUnit(cadence) {
  const map = {
    monthly: 'per month',
    quarterly: 'per quarter',
    yearly: 'per year',
  };
  return map[cadence] || '';
}

const PREFS_KEY = 'ledgerflow:prefs:v1';

export function getPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    const windowDays = [3, 7, 14, 30].includes(Number(raw.windowDays))
      ? Number(raw.windowDays)
      : 7;
    return {
      windowDays,
      showHikeBanner: raw.showHikeBanner !== false,
    };
  } catch {
    return { windowDays: 7, showHikeBanner: true };
  }
}

export function savePrefs(partial) {
  const next = { ...getPrefs(), ...partial };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore quota/private mode errors
  }
  return next;
}

const MONTH_KEY = 'ledgerflow:activeMonth';

export function getActiveMonth() {
  try {
    const saved = sessionStorage.getItem(MONTH_KEY);
    if (saved && /^\d{4}-(0[1-9]|1[0-2])$/.test(saved)) return saved;
  } catch {
    // ignore
  }
  return todayIsoIST().slice(0, 7);
}

export function setActiveMonth(monthKey) {
  try {
    sessionStorage.setItem(MONTH_KEY, monthKey);
  } catch {
    // ignore
  }
}
