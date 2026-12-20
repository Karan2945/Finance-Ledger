import {
  addMonthsToKey,
  annualizedPaise,
  doesSubscriptionRenewInMonth,
  monthlyEquivalentPaise,
  monthShortLabel,
  parseMonthKey,
  todayIsoIST,
} from '../billing/dates.mjs';

/**
 * Computes monthly KPIs, MoM spend delta, category share, fixed-vs-variable split,
 * multi-month stacked trend, and 12-month recurring renewal forecast.
 */
export function computeAnalytics({
  expenses = [],
  subscriptions = [],
  goals = [],
  month,
  rangeMonths = 6,
  today = todayIsoIST(),
} = {}) {
  const activeMonth = month || today.slice(0, 7);
  const prevMonth = addMonthsToKey(activeMonth, -1);

  const activeSubs = subscriptions.filter((s) => s.active);
  const fixedBurnPaise = activeSubs.reduce(
    (sum, s) => sum + monthlyEquivalentPaise(Number(s.amountPaise), s.cadence),
    0
  );
  const annualizedSubsPaise = activeSubs.reduce(
    (sum, s) => sum + annualizedPaise(Number(s.amountPaise), s.cadence),
    0
  );

  // Sum variable one-off expenses by month key
  const variableByMonth = new Map();
  for (const exp of expenses) {
    const key = String(exp.spentAt).slice(0, 7);
    variableByMonth.set(key, (variableByMonth.get(key) || 0) + Number(exp.amountPaise));
  }

  const variablePaise = variableByMonth.get(activeMonth) || 0;
  const prevVariablePaise = variableByMonth.get(prevMonth) || 0;

  const totalPaise = fixedBurnPaise + variablePaise;
  const prevTotalPaise = fixedBurnPaise + prevVariablePaise;

  const fixedPct = totalPaise > 0 ? Math.round((fixedBurnPaise / totalPaise) * 1000) / 10 : 0;
  const variablePct = totalPaise > 0 ? Math.round((variablePaise / totalPaise) * 1000) / 10 : 0;

  const momDeltaPaise = totalPaise - prevTotalPaise;
  const momDeltaPct =
    prevTotalPaise > 0 ? Math.round((momDeltaPaise / prevTotalPaise) * 1000) / 10 : 0;

  // Category share for active month (normalized fixed burn + month's variable expenses)
  const categoryMap = new Map();
  const addCat = (cat, amt, isFixed) => {
    const entry = categoryMap.get(cat) || {
      category: cat,
      amountPaise: 0,
      fixedPaise: 0,
      variablePaise: 0,
    };
    entry.amountPaise += amt;
    if (isFixed) entry.fixedPaise += amt;
    else entry.variablePaise += amt;
    categoryMap.set(cat, entry);
  };

  for (const sub of activeSubs) {
    addCat(
      sub.category || 'OTT & Subscriptions',
      monthlyEquivalentPaise(Number(sub.amountPaise), sub.cadence),
      true
    );
  }
  for (const exp of expenses) {
    if (String(exp.spentAt).slice(0, 7) === activeMonth) {
      addCat(exp.category || 'Other', Number(exp.amountPaise), false);
    }
  }

  const categories = Array.from(categoryMap.values())
    .sort((a, b) => b.amountPaise - a.amountPaise)
    .map((c) => ({
      ...c,
      pct: totalPaise > 0 ? Math.round((c.amountPaise / totalPaise) * 100) : 0,
    }));

  // Multi-month stacked trend ending at activeMonth
  const safeRange = [3, 6, 12].includes(Number(rangeMonths)) ? Number(rangeMonths) : 6;
  const trend = [];
  for (let i = safeRange - 1; i >= 0; i -= 1) {
    const mKey = addMonthsToKey(activeMonth, -i);
    const vPaise = variableByMonth.get(mKey) || 0;
    const tPaise = fixedBurnPaise + vPaise;
    const { short, label, compact } = monthShortLabel(mKey);
    trend.push({
      month: mKey,
      short,
      label,
      compact,
      fixedPaise: fixedBurnPaise,
      variablePaise: vPaise,
      totalPaise: tPaise,
      isCurrent: mKey === activeMonth,
    });
  }

  const avgMonthlyPaise =
    trend.length > 0 ? Math.round(trend.reduce((s, m) => s + m.totalPaise, 0) / trend.length) : 0;
  const avgVariablePaise =
    trend.length > 0
      ? Math.round(trend.reduce((s, m) => s + m.variablePaise, 0) / trend.length)
      : 0;

  // 12-month recurring cashflow renewal forecast starting at activeMonth
  const forecast = [];
  for (let i = 0; i < 12; i += 1) {
    const mKey = addMonthsToKey(activeMonth, i);
    const { year, month: mNum } = parseMonthKey(mKey);
    const { compact, label } = monthShortLabel(mKey);
    let duePaise = 0;
    const specials = [];

    for (const sub of activeSubs) {
      if (doesSubscriptionRenewInMonth(sub, year, mNum)) {
        duePaise += Number(sub.amountPaise);
        if (sub.cadence === 'quarterly') {
          specials.push(`${sub.name} (Q)`);
        } else if (sub.cadence === 'yearly') {
          specials.push(`${sub.name} (Y)`);
        }
      }
    }

    forecast.push({
      month: mKey,
      compact,
      label,
      duePaise,
      specials,
      isCurrent: i === 0,
    });
  }

  const avgForecastPaise =
    forecast.length > 0
      ? Math.round(forecast.reduce((s, m) => s + m.duePaise, 0) / forecast.length)
      : 0;
  const forecastWithFlags = forecast.map((m) => ({
    ...m,
    isHeavy: avgForecastPaise > 0 && m.duePaise > avgForecastPaise * 1.05,
  }));

  const heaviestMonth = forecastWithFlags.reduce(
    (best, curr) => (!best || curr.duePaise > best.duePaise ? curr : best),
    null
  );

  // Goals rollup
  const totalTargetPaise = goals.reduce((s, g) => s + Number(g.targetPaise), 0);
  const totalSavedPaise = goals.reduce((s, g) => s + Number(g.savedPaise), 0);
  const goalsPct =
    totalTargetPaise > 0 ? Math.min(100, Math.round((totalSavedPaise / totalTargetPaise) * 100)) : 0;

  return {
    month: activeMonth,
    prevMonth,
    rangeMonths: safeRange,
    summary: {
      totalPaise,
      prevTotalPaise,
      fixedBurnPaise,
      annualizedSubsPaise,
      variablePaise,
      prevVariablePaise,
      fixedPct,
      variablePct,
      momDeltaPaise,
      momDeltaPct,
      activeSubCount: activeSubs.length,
      goalsSavedPaise: totalSavedPaise,
      goalsTargetPaise: totalTargetPaise,
      goalsPct,
    },
    categories,
    trend,
    averages: {
      monthlyPaise: avgMonthlyPaise,
      fixedPaise: fixedBurnPaise,
      variablePaise: avgVariablePaise,
    },
    forecast: forecastWithFlags,
    avgForecastPaise,
    heaviestMonth,
  };
}
