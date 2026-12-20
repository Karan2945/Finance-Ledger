import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceBillingDate,
  clampDateToAnchor,
  computeInitialNextBillingDate,
  daysBetweenIso,
  monthlyEquivalentPaise,
  rolloverBillingDate,
} from '../../src/lib/billing/dates.mjs';
import { buildAlerts, computePriceHike } from '../../src/lib/alerts/alerts.mjs';
import { computeAnalytics } from '../../src/lib/analytics/calc.mjs';
import {
  buildExpensesCsv,
  computeExpenseDedupeKey,
  parseExpenseImport,
  parseInrToPaise,
  sanitizeCsvCell,
} from '../../src/lib/import-export/io.mjs';

test('anchor-day 31 clamps cleanly in Feb (non-leap & leap) and snaps back in Mar', () => {
  assert.equal(clampDateToAnchor(2026, 2, 31), '2026-02-28');
  assert.equal(clampDateToAnchor(2028, 2, 31), '2028-02-29');
  assert.equal(advanceBillingDate('2026-01-31', 'monthly', 31), '2026-02-28');
  assert.equal(advanceBillingDate('2026-02-28', 'monthly', 31), '2026-03-31');
  assert.equal(advanceBillingDate('2026-03-31', 'monthly', 31), '2026-04-30');
});

test('quarterly and yearly rollovers preserve anchor day', () => {
  assert.equal(advanceBillingDate('2026-11-30', 'quarterly', 31), '2027-02-28');
  assert.equal(advanceBillingDate('2024-02-29', 'yearly', 29), '2025-02-28');
  assert.equal(computeInitialNextBillingDate(5, 'monthly', '2026-12-20'), '2027-01-05');
  assert.equal(rolloverBillingDate('2026-10-05', 'monthly', 5, '2026-12-20'), '2027-01-05');
  assert.equal(daysBetweenIso('2026-12-20', '2026-12-25'), 5);
});

test('monthlyEquivalentPaise normalizes quarterly and yearly commitments', () => {
  assert.equal(monthlyEquivalentPaise(49900, 'monthly'), 49900);
  assert.equal(monthlyEquivalentPaise(450000, 'quarterly'), 150000);
  assert.equal(monthlyEquivalentPaise(1500000, 'yearly'), 125000);
});

test('price-hike diff flags increases accurately and ignores steady/reduced prices', () => {
  const hike = computePriceHike({ amountPaise: 64900, previousAmountPaise: 49900 });
  assert.equal(hike.hasHike, true);
  assert.equal(hike.diffPaise, 15000);
  assert.equal(hike.pct, 30.1);

  const steady = computePriceHike({ amountPaise: 49900, previousAmountPaise: 49900 });
  assert.equal(steady.hasHike, false);

  const drop = computePriceHike({ amountPaise: 39900, previousAmountPaise: 49900 });
  assert.equal(drop.hasHike, false);
});

test('buildAlerts flags upcoming renewals within window and active hikes only', () => {
  const alerts = buildAlerts(
    [
      { id: '1', name: 'Netflix India', amountPaise: 49900, previousAmountPaise: 49900, cadence: 'monthly', billingAnchorDay: 21, autoRenew: true, nextBillingDate: '2026-12-21', active: true, category: 'OTT' },
      { id: '2', name: 'Airtel Postpaid', amountPaise: 64900, previousAmountPaise: 49900, cadence: 'monthly', billingAnchorDay: 28, autoRenew: true, nextBillingDate: '2026-12-28', active: true, category: 'Telecom' },
      { id: '3', name: 'Paused App', amountPaise: 99900, previousAmountPaise: 49900, cadence: 'monthly', billingAnchorDay: 21, autoRenew: false, nextBillingDate: '2026-12-21', active: false, category: 'OTT' },
    ],
    { today: '2026-12-20', windowDays: 7 }
  );
  assert.equal(alerts.upcomingCount, 1);
  assert.equal(alerts.upcomingTotalPaise, 49900);
  assert.equal(alerts.hikeCount, 1);
  assert.equal(alerts.priceHikes[0].name, 'Airtel Postpaid');
});

test('computeAnalytics rolls up MoM delta, fixed vs variable ratio, and 12m forecast', () => {
  const res = computeAnalytics({
    expenses: [
      { amountPaise: 200000, spentAt: '2026-12-10', category: 'Kirana & Groceries' },
      { amountPaise: 300000, spentAt: '2026-11-10', category: 'Kirana & Groceries' },
    ],
    subscriptions: [
      { name: 'Rent', amountPaise: 1000000, cadence: 'monthly', nextBillingDate: '2027-01-05', active: true, category: 'Rent' },
      { name: 'Insurance', amountPaise: 1200000, cadence: 'yearly', nextBillingDate: '2027-03-14', active: true, category: 'Insurance' },
    ],
    goals: [{ targetPaise: 1000000, savedPaise: 500000 }],
    month: '2026-12',
    rangeMonths: 6,
    today: '2026-12-20',
  });
  assert.equal(res.summary.fixedBurnPaise, 1100000);
  assert.equal(res.summary.variablePaise, 200000);
  assert.equal(res.summary.totalPaise, 1300000);
  assert.equal(res.summary.momDeltaPaise, -100000);
  assert.equal(res.summary.goalsPct, 50);
  assert.equal(res.heaviestMonth.month, '2027-03');
  assert.equal(res.heaviestMonth.duePaise, 2200000);
});

test('INR parsing, dedupe key determinism, CSV import/export, and formula neutralization', () => {
  assert.equal(parseInrToPaise('₹1,250.50'), 125050);
  assert.equal(parseInrToPaise('Rs. 499'), 49900);
  assert.equal(parseInrToPaise('-10'), null);

  const k1 = computeExpenseDedupeKey({ title: 'DMart  Kirana', amountPaise: 248000, spentAt: '2026-12-19', paymentMode: 'upi' });
  const k2 = computeExpenseDedupeKey({ title: 'dmart kirana', amountPaise: 248000, spentAt: '2026-12-19', paymentMode: 'upi' });
  assert.equal(k1, k2);

  assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('+cmd|calc'), "'+cmd|calc");

  const csv = [
    'title,amount,category,date,payment_mode',
    'DMart Kirana,"₹2,480.00",Kirana & Groceries,19/12/2026,GPay',
    'DMart Kirana,2480,Kirana & Groceries,2026-12-19,upi',
    'Bad Row,-50,Other,2026-12-19,cash',
  ].join('\n');

  const parsed = parseExpenseImport({ format: 'csv', content: csv });
  assert.equal(parsed.validRows.length, 1);
  assert.equal(parsed.validRows[0].amountPaise, 248000);
  assert.equal(parsed.validRows[0].spentAt, '2026-12-19');
  assert.equal(parsed.validRows[0].paymentMode, 'upi');
  assert.equal(parsed.invalidRows.length, 2);

  const exported = buildExpensesCsv([{ title: '=Evil', amountPaise: 10000, category: 'Other', spentAt: '2026-12-19', paymentMode: 'upi', notes: '', dedupeKey: k1 }]);
  assert.match(exported, /'=Evil/);
});
