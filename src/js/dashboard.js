import { apiGet } from './api.js';
import {
  categoryColor,
  categoryHex,
  escapeHtml,
  formatDateIN,
  formatDayMonthChip,
  formatINR,
  formatMonthLabel,
  getPrefs,
  paymentLabel,
} from './format.js';
import { handleError, initShell } from './shell.js';

let currentMonth = null;

async function loadDashboard(month) {
  const { windowDays, showHikeBanner } = getPrefs();
  try {
    const data = await apiGet(
      `/api/analytics?month=${encodeURIComponent(month)}&range=6&windowDays=${windowDays}`
    );
    renderAlerts(data.alerts, showHikeBanner);
    renderKpis(data.summary, data.prevMonth);
    renderDonut(data.categories, data.summary, month);
    renderRenewals(data.alerts, data.summary);
    renderRecentExpenses(data.recentExpenses);
  } catch (err) {
    if (err.code !== 'DB_NOT_CONFIGURED' && err.code !== 'NETWORK_ERROR') {
      handleError(err, 'Failed to load dashboard data.');
    }
  }
}

function renderAlerts(alerts, showHikeBanner) {
  const stack = document.querySelector('.alert-stack');
  if (!stack) return;
  const parts = [];

  if (alerts.upcomingCount > 0) {
    const names = alerts.upcomingRenewals
      .slice(0, 3)
      .map((s) => `${escapeHtml(s.name)} (${escapeHtml(formatDateIN(s.nextBillingDate).slice(0, 6))})`)
      .join(', ');
    parts.push(`
      <div class="alert alert-warning" role="status">
        <div class="alert-content">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>
          <div>
            <p class="alert-title">${alerts.upcomingCount} subscription${alerts.upcomingCount === 1 ? '' : 's'} renewing in the next ${alerts.windowDays} days — <span class="num">${formatINR(alerts.upcomingTotalPaise)}</span> total</p>
            <p class="alert-desc">${names}${alerts.upcomingCount > 3 ? ` and ${alerts.upcomingCount - 3} more` : ''}.</p>
          </div>
        </div>
        <a class="alert-action" href="subscriptions.html#soon">Review renewals</a>
      </div>
    `);
  }

  if (showHikeBanner && alerts.hikeCount > 0) {
    const top = alerts.priceHikes[0];
    parts.push(`
      <div class="alert alert-danger" role="alert">
        <div class="alert-content">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/></svg>
          <div>
            <p class="alert-title">Price hike detected: ${escapeHtml(top.name)} <span class="num">${formatINR(top.priceHike.previousAmountPaise)} → ${formatINR(top.amountPaise)}</span> (<span class="num">+${formatINR(top.priceHike.diffPaise)} / +${top.priceHike.pct}%</span>)</p>
            <p class="alert-desc">${alerts.hikeCount > 1 ? `${alerts.hikeCount} active hikes flagged. ` : ''}Increased over the previous billing cycle before renewal on ${escapeHtml(formatDateIN(top.nextBillingDate))}.</p>
          </div>
        </div>
        <a class="alert-action" href="subscriptions.html#hikes">Inspect diff</a>
      </div>
    `);
  }

  stack.innerHTML = parts.join('');
  stack.style.display = parts.length > 0 ? '' : 'none';
}

function renderKpis(s, prevMonth) {
  const cards = document.querySelectorAll('.grid-kpi .kpi-card');
  if (cards.length < 4) return;

  // Total Spend
  cards[0].querySelector('.kpi-value').textContent = formatINR(s.totalPaise);
  const deltaUp = s.momDeltaPaise > 0;
  const deltaFlat = s.momDeltaPaise === 0;
  const badgeClass = deltaFlat ? 'badge-neutral' : deltaUp ? 'badge-danger' : 'badge-success';
  const arrow = deltaFlat ? '→' : deltaUp ? '↑' : '↓';
  cards[0].querySelector('.kpi-foot').innerHTML = `
    <span class="badge ${badgeClass} num">${arrow} ${Math.abs(s.momDeltaPct)}%</span>
    <span>vs ${escapeHtml(formatINR(s.prevTotalPaise))} in ${escapeHtml(formatMonthLabel(prevMonth).slice(0, 3))}</span>
  `;

  // Fixed Burn Rate
  cards[1].querySelector('.kpi-value').textContent = formatINR(s.fixedBurnPaise);
  cards[1].querySelector('.kpi-foot').innerHTML = `
    <span class="badge badge-fixed num">${s.fixedPct}% Fixed</span>
    <span>${s.activeSubCount} active recurring</span>
  `;

  // Discretionary Spend
  cards[2].querySelector('.kpi-value').textContent = formatINR(s.variablePaise);
  cards[2].querySelector('.kpi-foot').innerHTML = `
    <span class="badge badge-variable num">${s.variablePct}% Variable</span>
    <span>One-off expenses only</span>
  `;

  // Savings Goals
  cards[3].querySelector('.kpi-value').textContent = `${s.goalsPct}%`;
  const bar = cards[3].querySelector('.progress-bar');
  const pb = cards[3].querySelector('[role="progressbar"]');
  if (bar) bar.style.setProperty('--p', `${s.goalsPct}%`);
  if (pb) pb.setAttribute('aria-valuenow', String(s.goalsPct));
  cards[3].querySelector('.kpi-foot').innerHTML = `
    <span><strong>${escapeHtml(formatINR(s.goalsSavedPaise))}</strong> saved of ${escapeHtml(formatINR(s.goalsTargetPaise))}</span>
  `;
}

function renderDonut(categories, summary, month) {
  const donut = document.querySelector('.donut');
  const donutTotal = document.querySelector('.donut-total');
  const donutLabel = document.querySelector('.donut-label');
  const legend = document.querySelector('.legend-list');
  const splitCard = document.querySelector('.grid-split .card');

  const subtitle = splitCard?.querySelector('.card-subtitle');
  if (subtitle) subtitle.textContent = `Combined spend share for ${formatMonthLabel(month)}`;

  if (donutTotal) donutTotal.textContent = formatINR(summary.totalPaise);
  if (donutLabel) donutLabel.textContent = `Total ${formatMonthLabel(month).slice(0, 3)}`;

  if (donut) {
    if (summary.totalPaise <= 0 || categories.length === 0) {
      donut.style.background = 'var(--bg-muted)';
    } else {
      let acc = 0;
      const stops = categories.map((c) => {
        const share = (c.amountPaise / summary.totalPaise) * 100;
        const start = acc;
        acc += share;
        return `${categoryHex(c.category)} ${start.toFixed(2)}% ${acc.toFixed(2)}%`;
      });
      donut.style.background = `conic-gradient(${stops.join(', ')})`;
    }
  }

  if (legend) {
    if (categories.length === 0) {
      legend.innerHTML = `<li class="text-muted">No spend recorded for ${escapeHtml(formatMonthLabel(month))}.</li>`;
    } else {
      legend.innerHTML = categories
        .map(
          (c) => `
        <li class="legend-item">
          <span class="legend-left"><span class="dot" style="--dot-color: ${categoryColor(c.category)};"></span>${escapeHtml(c.category)}</span>
          <span class="legend-values num"><strong>${escapeHtml(formatINR(c.amountPaise))}</strong><span class="legend-pct">${c.pct}%</span></span>
        </li>
      `
        )
        .join('');
    }
  }

  const ratioLabel = document.querySelector('.grid-split .stack-sm .num');
  if (ratioLabel) {
    ratioLabel.innerHTML = `<strong class="text-fixed">${summary.fixedPct}% Fixed</strong> · <strong class="text-variable">${summary.variablePct}% Variable</strong>`;
  }
  const segF = document.querySelector('.split-seg-fixed');
  const segV = document.querySelector('.split-seg-variable');
  if (segF) segF.style.setProperty('--fixed-pct', `${summary.fixedPct}%`);
  if (segV) segV.style.setProperty('--var-pct', `${summary.variablePct}%`);
}

function renderRenewals(alerts) {
  const list = document.querySelector('.timeline');
  if (!list) return;

  apiGet(`/api/subscriptions?filter=active&windowDays=${alerts.windowDays}`)
    .then((res) => {
      const items = (res.subscriptions || [])
        .slice()
        .sort((a, b) => a.nextBillingDate.localeCompare(b.nextBillingDate))
        .slice(0, 5);

      if (items.length === 0) {
        list.innerHTML = `<li class="empty-state"><p class="empty-state-title">No active subscriptions</p><p>Add recurring bills in Subscriptions to track renewal dates.</p></li>`;
        return;
      }

      list.innerHTML = items
        .map((s) => {
          const { day, mon } = formatDayMonthChip(s.nextBillingDate);
          const warnClass = s.renewingSoon || s.overdue ? 'date-chip-warn' : '';
          let badge = `<span class="badge badge-neutral num">${s.daysUntil === 0 ? 'Today' : s.daysUntil < 0 ? `${Math.abs(s.daysUntil)}d overdue` : `In ${s.daysUntil} day${s.daysUntil === 1 ? '' : 's'}`}</span>`;
          if (s.priceHike.hasHike) {
            badge = `<span class="badge badge-danger num">↑ ${escapeHtml(formatINR(s.priceHike.diffPaise))} (+${s.priceHike.pct}%)</span>`;
          } else if (s.renewingSoon || s.overdue) {
            badge = `<span class="badge badge-warning num">${s.daysUntil === 0 ? 'Due today' : s.daysUntil < 0 ? `${Math.abs(s.daysUntil)}d overdue` : `In ${s.daysUntil} day${s.daysUntil === 1 ? '' : 's'}`}</span>`;
          }
          return `
            <li class="timeline-item">
              <div class="date-chip ${warnClass}">
                <span class="date-chip-day num">${escapeHtml(day)}</span>
                <span class="date-chip-mon">${escapeHtml(mon)}</span>
              </div>
              <div class="timeline-meta">
                <p class="cell-primary truncate">${escapeHtml(s.name)}</p>
                <p class="cell-secondary">${escapeHtml(s.cadence[0].toUpperCase() + s.cadence.slice(1))} · Anchor Day ${s.billingAnchorDay} · ${s.autoRenew ? 'Auto-renew' : 'Manual'}</p>
              </div>
              <div class="timeline-right">
                <p class="cell-primary num">${escapeHtml(formatINR(s.amountPaise))}</p>
                ${badge}
              </div>
            </li>
          `;
        })
        .join('');
    })
    .catch(() => {
      list.innerHTML = `<li class="empty-state"><p class="empty-state-title">Could not load renewals</p><p>Refresh the page or check your connection.</p></li>`;
    });
}

function renderRecentExpenses(rows) {
  const tbody = document.querySelector('.data-table tbody');
  if (!tbody) return;
  if (!rows || rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="empty-state"><p class="empty-state-title">No one-off expenses this month</p><p>Click "Log Spend" to add your first entry.</p></td></tr>`;
    return;
  }
  tbody.innerHTML = rows
    .map(
      (e) => `
      <tr>
        <td class="cell-lead" data-label="Expense">
          <p class="cell-primary">${escapeHtml(e.title)}</p>
          <p class="cell-secondary">${escapeHtml(e.notes || 'One-off expense')}</p>
        </td>
        <td data-label="Category"><span class="badge badge-neutral"><span class="dot" style="--dot-color: ${categoryColor(e.category)};"></span>${escapeHtml(e.category)}</span></td>
        <td data-label="Payment"><span class="badge ${e.paymentMode === 'upi' ? 'badge-variable' : 'badge-neutral'}">${escapeHtml(paymentLabel(e.paymentMode))}</span></td>
        <td data-label="Date" class="num text-muted">${escapeHtml(formatDateIN(e.spentAt))}</td>
        <td data-label="Amount" class="text-right num font-semibold">${escapeHtml(formatINR(e.amountPaise, { decimals: true }))}</td>
      </tr>
    `
    )
    .join('');
}

document.addEventListener('DOMContentLoaded', async () => {
  const shell = await initShell({
    onMonthChange: (m) => {
      currentMonth = m;
      loadDashboard(m);
    },
  });
  currentMonth = shell.activeMonth;
  if (shell.dbReady) {
    await loadDashboard(currentMonth);
  }
});
