import crypto from 'node:crypto';
import Papa from 'papaparse';
import { PAYMENT_MODES } from '../../db/schema.mjs';

/**
 * Generates a deterministic SHA-256 deduplication key for expenses so
 * re-importing GPay/PhonePe/bank CSV or JSON backups stays idempotent.
 */
export function computeExpenseDedupeKey({
  title,
  amountPaise,
  spentAt,
  paymentMode = 'upi',
  externalRef = '',
}) {
  const normTitle = String(title || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  const normRef = String(externalRef || '').trim().toLowerCase();
  const payload = normRef
    ? `ref|${normRef}|${amountPaise}|${spentAt}`
    : `exp|${spentAt}|${amountPaise}|${paymentMode}|${normTitle}`;
  return 'sha256:' + crypto.createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

/**
 * Parses an INR amount string (e.g. "₹1,250.50", "1250", 1250.5) into integer paise.
 */
export function parseInrToPaise(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    return Math.round(input * 100);
  }
  const cleaned = String(input ?? '')
    .replace(/[₹,\s]/g, '')
    .replace(/^(INR|Rs\.?)/i, '')
    .trim();
  if (!cleaned || !/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val <= 0) return null;
  return Math.round(val * 100);
}

function normalizePaymentMode(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'upi';
  if (PAYMENT_MODES.includes(s)) return s;
  if (/gpay|phonepe|paytm|bhim|upi/.test(s)) return 'upi';
  if (/credit|rupay|cc/.test(s)) return 'card';
  if (/debit|dc/.test(s)) return 'debit';
  if (/cash/.test(s)) return 'cash';
  if (/bank|neft|imps|rtgs|netbank/.test(s)) return 'bank';
  return 'other';
}

function normalizeDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // Support DD/MM/YYYY or DD-MM-YYYY (common in Indian bank exports)
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const mon = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${mon}-${day}`;
  }
  return null;
}

/**
 * Parses CSV or JSON expense import payloads into normalized rows + invalid diagnostics.
 */
export function parseExpenseImport({ format, content }) {
  let rawRows = [];

  if (format === 'csv') {
    const parsed = Papa.parse(String(content || ''), {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
    });
    if (parsed.errors?.length && parsed.data.length === 0) {
      throw new Error(`CSV parse failed: ${parsed.errors[0].message}`);
    }
    rawRows = parsed.data;
  } else if (format === 'json') {
    let parsed;
    try {
      parsed = JSON.parse(String(content || ''));
    } catch {
      throw new Error('Invalid JSON file. Please upload a valid JSON array or LedgerFlow backup.');
    }
    if (Array.isArray(parsed)) rawRows = parsed;
    else if (parsed && Array.isArray(parsed.expenses)) rawRows = parsed.expenses;
    else throw new Error('JSON must be an array of expenses or contain an "expenses" array.');
  } else {
    throw new Error('Unsupported import format. Use csv or json.');
  }

  if (rawRows.length > 500) {
    throw new Error('Import limit is 500 rows per upload.');
  }

  const validRows = [];
  const invalidRows = [];
  const seenKeys = new Set();

  rawRows.forEach((raw, idx) => {
    const rowNum = idx + 1;
    const lower = Object.fromEntries(
      Object.entries(raw || {}).map(([k, v]) => [String(k).trim().toLowerCase().replace(/\s+/g, '_'), v])
    );

    const title = String(
      lower.title ?? lower.merchant ?? lower.description ?? lower.narration ?? ''
    ).trim();

    let amountPaise = null;
    if (lower.amount_paise != null && Number(lower.amount_paise) > 0) {
      amountPaise = Math.round(Number(lower.amount_paise));
    } else if (lower.amountpaise != null && Number(lower.amountpaise) > 0) {
      amountPaise = Math.round(Number(lower.amountpaise));
    } else {
      amountPaise = parseInrToPaise(
        lower.amount_inr ?? lower.amount ?? lower.debit ?? lower.value ?? ''
      );
    }

    const spentAt = normalizeDate(
      lower.spent_at ?? lower.spentat ?? lower.date ?? lower.transaction_date ?? ''
    );

    const paymentMode = normalizePaymentMode(lower.payment_mode ?? lower.paymentmode ?? lower.mode ?? 'upi');
    const category = String(lower.category || 'Other').trim().slice(0, 60) || 'Other';
    const notes = lower.notes ? String(lower.notes).trim().slice(0, 500) : null;
    const externalRef = String(lower.external_ref ?? lower.ref ?? lower.utr ?? '').trim();

    const errors = [];
    if (!title) errors.push('Missing title/merchant');
    if (!amountPaise || amountPaise <= 0) errors.push('Invalid or non-positive INR amount');
    if (!spentAt) errors.push('Invalid date (use YYYY-MM-DD or DD/MM/YYYY)');

    if (errors.length > 0) {
      invalidRows.push({ row: rowNum, reason: errors.join('; '), title: title || '(blank)' });
      return;
    }

    const dedupeKey =
      typeof lower.dedupe_key === 'string' && lower.dedupe_key.trim()
        ? lower.dedupe_key.trim().slice(0, 120)
        : typeof lower.dedupekey === 'string' && lower.dedupekey.trim()
          ? lower.dedupekey.trim().slice(0, 120)
          : computeExpenseDedupeKey({ title, amountPaise, spentAt, paymentMode, externalRef });

    if (seenKeys.has(dedupeKey)) {
      invalidRows.push({ row: rowNum, reason: 'Duplicate inside uploaded file', title, duplicateInFile: true });
      return;
    }
    seenKeys.add(dedupeKey);

    validRows.push({
      title: title.slice(0, 140),
      amountPaise,
      category,
      spentAt,
      paymentMode,
      notes,
      dedupeKey,
    });
  });

  return { totalRows: rawRows.length, validRows, invalidRows };
}

/**
 * Neutralizes CSV formula injection (=, +, -, @, tab, CR) before quoting.
 */
export function sanitizeCsvCell(value) {
  if (value == null) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildExpensesCsv(rows) {
  const header = ['title', 'amount_inr', 'amount_paise', 'category', 'spent_at', 'payment_mode', 'notes', 'dedupe_key'];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.title,
        (Number(r.amountPaise) / 100).toFixed(2),
        Number(r.amountPaise),
        r.category,
        r.spentAt,
        r.paymentMode,
        r.notes || '',
        r.dedupeKey || '',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

export function buildSubscriptionsCsv(rows) {
  const header = [
    'name',
    'amount_inr',
    'previous_amount_inr',
    'cadence',
    'billing_anchor_day',
    'auto_renew',
    'next_billing_date',
    'active',
    'category',
  ];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.name,
        (Number(r.amountPaise) / 100).toFixed(2),
        r.previousAmountPaise != null ? (Number(r.previousAmountPaise) / 100).toFixed(2) : '',
        r.cadence,
        Number(r.billingAnchorDay),
        r.autoRenew ? 'true' : 'false',
        r.nextBillingDate,
        r.active ? 'true' : 'false',
        r.category,
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}
