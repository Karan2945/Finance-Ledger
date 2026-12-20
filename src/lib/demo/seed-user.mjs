import {
  addMonthsToKey,
  clampDateToAnchor,
  computeInitialNextBillingDate,
  todayIsoIST,
} from '../billing/dates.mjs';

/**
 * Generates realistic Indian-market demo records scoped strictly to one userId,
 * anchored relative to the current IST month so charts & renewal warnings look alive.
 */
export function buildUserDemoData(userId, today = todayIsoIST()) {
  const m0 = today.slice(0, 7);
  const m1 = addMonthsToKey(m0, -1);
  const m2 = addMonthsToKey(m0, -2);
  const m3 = addMonthsToKey(m0, -3);
  const m4 = addMonthsToKey(m0, -4);
  const m5 = addMonthsToKey(m0, -5);

  const d = (monthKey, day) => {
    const [y, m] = monthKey.split('-').map(Number);
    return clampDateToAnchor(y, m, day);
  };

  const expenseSeed = [
    { title: 'DMart Monthly Kirana', amountPaise: 248000, category: 'Kirana & Groceries', spentAt: d(m0, 19), paymentMode: 'upi', notes: 'Atta, dal, cooking oil, dairy' },
    { title: 'Metro Card & Auto', amountPaise: 37000, category: 'Fuel, Auto & Metro', spentAt: d(m0, 19), paymentMode: 'upi', notes: 'Daily office commute' },
    { title: 'IndianOil Petrol Refill', amountPaise: 215000, category: 'Fuel, Auto & Metro', spentAt: d(m0, 18), paymentMode: 'card', notes: 'Full tank commute' },
    { title: 'Swiggy Dinner Order', amountPaise: 84000, category: 'Shopping & Dining', spentAt: d(m0, 18), paymentMode: 'upi', notes: 'Family weekend dinner' },
    { title: 'Myntra Ethnic Wear', amountPaise: 489000, category: 'Shopping & Dining', spentAt: d(m0, 14), paymentMode: 'card', notes: 'Festive outfit' },
    { title: 'Indane LPG Cylinder', amountPaise: 85000, category: 'Utilities & Telecom', spentAt: d(m0, 14), paymentMode: 'upi', notes: '14.2 kg domestic cylinder' },
    { title: 'Apollo Pharmacy', amountPaise: 98000, category: 'Health & Insurance', spentAt: d(m0, 14), paymentMode: 'debit', notes: 'Monthly vitamins' },
    { title: 'Electricity Bill (BESCOM)', amountPaise: 298000, category: 'Utilities & Telecom', spentAt: d(m0, 9), paymentMode: 'bank', notes: 'Monthly electricity' },
    { title: 'Blinkit Fresh Produce', amountPaise: 112000, category: 'Kirana & Groceries', spentAt: d(m0, 5), paymentMode: 'upi', notes: 'Vegetables & dairy' },
    // Prior months for MoM trend
    { title: 'DMart Kirana', amountPaise: 645000, category: 'Kirana & Groceries', spentAt: d(m1, 20), paymentMode: 'upi', notes: 'Monthly groceries' },
    { title: 'Electricity & Gas', amountPaise: 362000, category: 'Utilities & Telecom', spentAt: d(m1, 14), paymentMode: 'bank', notes: 'Utilities' },
    { title: 'Fuel & FASTag', amountPaise: 540000, category: 'Fuel, Auto & Metro', spentAt: d(m1, 8), paymentMode: 'card', notes: 'Highway trip + petrol' },
    { title: 'Amazon Shopping', amountPaise: 789000, category: 'Shopping & Dining', spentAt: d(m1, 3), paymentMode: 'card', notes: 'Home accessories' },
    { title: 'BigBasket Groceries', amountPaise: 710000, category: 'Kirana & Groceries', spentAt: d(m2, 18), paymentMode: 'upi', notes: 'Pantry stock' },
    { title: 'Myntra Festive Wear', amountPaise: 945000, category: 'Shopping & Dining', spentAt: d(m2, 10), paymentMode: 'card', notes: 'Seasonal shopping' },
    { title: 'IRCTC Train Tickets', amountPaise: 420000, category: 'Fuel, Auto & Metro', spentAt: d(m3, 12), paymentMode: 'card', notes: 'Hometown round trip' },
    { title: 'Flipkart Home Needs', amountPaise: 685000, category: 'Shopping & Dining', spentAt: d(m3, 4), paymentMode: 'card', notes: 'Appliance' },
    { title: 'DMart Kirana', amountPaise: 765000, category: 'Kirana & Groceries', spentAt: d(m4, 21), paymentMode: 'upi', notes: 'Monthly stock' },
    { title: 'Weekend Trip & Fuel', amountPaise: 1120000, category: 'Fuel, Auto & Metro', spentAt: d(m4, 15), paymentMode: 'card', notes: 'Long weekend getaway' },
    { title: 'DMart Kirana', amountPaise: 680000, category: 'Kirana & Groceries', spentAt: d(m5, 19), paymentMode: 'upi', notes: 'Groceries' },
    { title: 'Electricity & LPG', amountPaise: 410000, category: 'Utilities & Telecom', spentAt: d(m5, 11), paymentMode: 'bank', notes: 'Utilities' },
  ].map((e, i) => ({
    ...e,
    userId,
    dedupeKey: `demo:${userId}:exp:${i}`,
  }));

  const [ty, tm, td] = today.split('-').map(Number);
  const plusDays = (n) => {
    const dt = new Date(Date.UTC(ty, tm - 1, td + n));
    return dt.toISOString().slice(0, 10);
  };

  const subscriptionSeed = [
    { name: 'Netflix India Standard', amountPaise: 49900, previousAmountPaise: 49900, cadence: 'monthly', billingAnchorDay: Number(plusDays(2).slice(8, 10)), autoRenew: true, nextBillingDate: plusDays(2), active: true, category: 'OTT & Subscriptions' },
    { name: 'Airtel Xstream Fiber', amountPaise: 117900, previousAmountPaise: 117900, cadence: 'monthly', billingAnchorDay: Number(plusDays(4).slice(8, 10)), autoRenew: true, nextBillingDate: plusDays(4), active: true, category: 'Utilities & Telecom' },
    { name: 'YouTube Premium Family', amountPaise: 29900, previousAmountPaise: 29900, cadence: 'monthly', billingAnchorDay: Number(plusDays(6).slice(8, 10)), autoRenew: true, nextBillingDate: plusDays(6), active: true, category: 'OTT & Subscriptions' },
    { name: 'Airtel Postpaid Family', amountPaise: 64900, previousAmountPaise: 49900, cadence: 'monthly', billingAnchorDay: Number(plusDays(9).slice(8, 10)), autoRenew: true, nextBillingDate: plusDays(9), active: true, category: 'Utilities & Telecom' },
    { name: 'House Rent & Maintenance', amountPaise: 1250000, previousAmountPaise: 1250000, cadence: 'monthly', billingAnchorDay: 5, autoRenew: false, nextBillingDate: computeInitialNextBillingDate(5, 'monthly', today), active: true, category: 'Rent & Maintenance' },
    { name: 'Cult.fit Gym Membership', amountPaise: 450000, previousAmountPaise: 450000, cadence: 'quarterly', billingAnchorDay: 1, autoRenew: false, nextBillingDate: computeInitialNextBillingDate(1, 'quarterly', today), active: true, category: 'Health & Insurance' },
    { name: 'HDFC Life Term Insurance', amountPaise: 1500000, previousAmountPaise: 1500000, cadence: 'yearly', billingAnchorDay: 14, autoRenew: true, nextBillingDate: computeInitialNextBillingDate(14, 'yearly', today), active: true, category: 'Health & Insurance' },
    { name: 'Amazon Prime India', amountPaise: 149900, previousAmountPaise: 149900, cadence: 'yearly', billingAnchorDay: 10, autoRenew: true, nextBillingDate: computeInitialNextBillingDate(10, 'yearly', today), active: true, category: 'OTT & Subscriptions' },
    { name: 'Spotify Premium Duo', amountPaise: 17900, previousAmountPaise: 17900, cadence: 'monthly', billingAnchorDay: 31, autoRenew: false, nextBillingDate: computeInitialNextBillingDate(31, 'monthly', today), active: false, category: 'OTT & Subscriptions' },
  ].map((s) => ({ ...s, userId }));

  const goalSeed = [
    { name: 'Emergency Fund', targetPaise: 25000000, savedPaise: 18000000, targetDate: d(addMonthsToKey(m0, 6), 30) },
    { name: 'Laptop Upgrade', targetPaise: 12000000, savedPaise: 6000000, targetDate: d(addMonthsToKey(m0, 3), 28) },
    { name: 'Diwali & Family Travel Buffer', targetPaise: 4000000, savedPaise: 2500000, targetDate: d(addMonthsToKey(m0, 10), 15) },
    { name: "Parents' Medical Buffer", targetPaise: 9000000, savedPaise: 2500000, targetDate: d(addMonthsToKey(m0, 5), 14) },
  ].map((g) => ({ ...g, userId }));

  return { expenseSeed, subscriptionSeed, goalSeed };
}
