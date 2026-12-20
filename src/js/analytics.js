import { apiGet } from './api.js';
import {
  categoryColor,
  escapeHtml,
  formatCompactINR,
  formatINR,
  formatMonthLabel,
} from './format.js';
import { handleError, initShell } from './shell.js';

let currentMonth = null;
let currentRange = 6;

async function loadAnalytics() {
  try {
    const data = await apiGet(
      `/api/analytics?month=${encodeURIComponent(currentMonth)}&range=${currentRange}`
    );
    renderHighlights(data);
    renderStackedChart(data.trend);
    renderRatioAndCategories(data.summary, data.categories, data.month);
    renderForecast(data.forecast);
  } catch (err) {
    if (err.code !== 'DB_NOT_CONFIGURED' && err.code !== 'NETWORK_ERROR') {
      handleError(err, 'Failed to load analytics.');
    }
  }
}

function renderHighlights(data) {
  const cards = document.querySelectorAll('.grid-3 .kpi-card');
  if (cards.length < 3) return;
  const s = data.summary;

  const isUp = s.momDeltaPaise > 0;
  const isFlat = s.momDeltaPaise === 0;
  const valEl = cards[0].querySelector('.kpi-value');
  valEl.textContent = `${isFlat ? '→' : isUp ? '↑' : '↓'} ${formatINR(Math.abs(s.momDeltaPaise))}`;
  valEl.className = `kpi-value num ${isFlat ? '' : isUp ? 'text-danger' : 'text-success'}`;
  cards[0].querySelector('.kpi-foot').innerHTML = `
    <span class="badge ${isFlat ? 'badge-neutral' : isUp ? 'badge-danger' : 'badge-success'} num">${isUp ? '+' : ''}${s.momDeltaPct}%</span>
    <span>vs ${escapeHtml(formatMonthLabel(data.prevMonth))}</span>
  `;

  cards[1].querySelector('.kpi-label').textContent = `${data.rangeMonths}-Month Average`;
  cards[1].querySelector('.kpi-value').textContent = formatINR(data.averages.monthlyPaise);
  cards[1].querySelector('.kpi-foot').innerHTML = `<span>${escapeHtml(formatINR(data.averages.fixedPaise))} fixed · ${escapeHtml(formatINR(data.averages.variablePaise))} variable</span>`;

  if (data.heaviestMonth) {
    cards[2].querySelector('.kpi-value').textContent = data.heaviestMonth.label;
    cards[2].querySelector('.kpi-foot').innerHTML = `
      <span class="badge badge-warning num">${escapeHtml(formatINR(data.heaviestMonth.duePaise))} due</span>
      <span>${escapeHtml(data.heaviestMonth.specials[0] || 'Monthly recurring bills')}</span>
    `;
  }
}

function renderStackedChart(trend) {
  const chart = document.querySelector('.bar-chart');
  const labels = document.querySelector('.bar-labels');
  if (!chart || !labels) return;

  chart.style.gridTemplateColumns = `repeat(${trend.length}, minmax(0, 1fr))`;
  labels.style.gridTemplateColumns = `repeat(${trend.length}, minmax(0, 1fr))`;

  const maxTotal = Math.max(1, ...trend.map((t) => t.totalPaise));
  chart.innerHTML = trend
    .map((t) => {
      const hPct = t.totalPaise > 0 ? Math.max(8, Math.round((t.totalPaise / maxTotal) * 92)) : 0;
      const fixShare = t.totalPaise > 0 ? (t.fixedPaise / t.totalPaise) * 100 : 50;
      const varShare = t.totalPaise > 0 ? (t.variablePaise / t.totalPaise) * 100 : 50;
      return `
        <div class="bar-col">
          <span class="bar-total num ${t.isCurrent ? 'text-fixed' : ''}">${escapeHtml(formatCompactINR(t.totalPaise))}</span>
          <div class="bar-stack" style="--bar-h: ${hPct}%; --var-w: ${varShare.toFixed(1)}; --fix-w: ${fixShare.toFixed(1)};" title="${escapeHtml(t.label)}: ${escapeHtml(formatINR(t.totalPaise))} (Fixed ${escapeHtml(formatINR(t.fixedPaise))} + Variable ${escapeHtml(formatINR(t.variablePaise))})">
            <span class="bar-seg-var"></span>
            <span class="bar-seg-fix"></span>
          </div>
        </div>
      `;
    })
    .join('');

  labels.innerHTML = trend
    .map(
      (t) => `<span class="${t.isCurrent ? 'is-current' : ''}">${escapeHtml(t.short)}</span>`
    )
    .join('');
}

function renderRatioAndCategories(summary, categories, month) {
  const splitCards = document.querySelectorAll('.grid-2 > .card');
  if (splitCards[0]) {
    const sub = splitCards[0].querySelector('.card-subtitle');
    if (sub) sub.textContent = `${formatMonthLabel(month)} allocation`;
    const segF = splitCards[0].querySelector('.split-seg-fixed');
    const segV = splitCards[0].querySelector('.split-seg-variable');
    if (segF) segF.style.setProperty('--fixed-pct', `${summary.fixedPct}%`);
    if (segV) segV.style.setProperty('--var-pct', `${summary.variablePct}%`);

    const miniVals = splitCards[0].querySelectorAll('.summary-stat-value');
    const miniNotes = splitCards[0].querySelectorAll('.cell-secondary');
    if (miniVals[0]) miniVals[0].textContent = formatINR(summary.fixedBurnPaise);
    if (miniVals[1]) miniVals[1].textContent = formatINR(summary.variablePaise);
    if (miniNotes[0]) miniNotes[0].textContent = `${summary.fixedPct}% of total · Predictable`;
    if (miniNotes[1]) miniNotes[1].textContent = `${summary.variablePct}% of total · Discretionary`;
  }

  const rankList = document.querySelector('.rank-list');
  if (rankList) {
    if (categories.length === 0) {
      rankList.innerHTML = `<li class="text-muted">No spend recorded for ${escapeHtml(formatMonthLabel(month))}.</li>`;
    } else {
      rankList.innerHTML = categories
        .map(
          (c) => `
          <li class="rank-item">
            <div class="rank-head"><span>${escapeHtml(c.category)}</span><span class="num"><strong>${escapeHtml(formatINR(c.amountPaise))}</strong> <span class="text-muted">${c.pct}%</span></span></div>
            <div class="progress progress-sm"><div class="progress-bar" style="--p: ${c.pct}%; --bar-color: ${categoryColor(c.category)};"></div></div>
          </li>
        `
        )
        .join('');
    }
  }
}

function renderForecast(forecast) {
  const grid = document.querySelector('.calendar-grid');
  if (!grid) return;

  grid.innerHTML = forecast
    .map((m) => {
      const classes = ['cal-month'];
      if (m.isCurrent) classes.push('is-current');
      if (m.isHeavy) classes.push('is-heavy');
      const note = m.specials.length > 0 ? `+ ${m.specials.slice(0, 2).join(', ')}` : 'Monthly recurring';
      return `
        <div class="${classes.join(' ')}">
          <span class="cal-name">${escapeHtml(m.compact)}${m.isCurrent ? ' <span class="badge badge-fixed" style="padding:0 5px;">Now</span>' : ''}</span>
          <span class="cal-amount num">${escapeHtml(formatINR(m.duePaise))}</span>
          <span class="cal-note truncate" title="${escapeHtml(note)}">${escapeHtml(note)}</span>
        </div>
      `;
    })
    .join('');
}

function wireRangeTabs() {
  const tabWrap = document.querySelector('.topbar-actions .tabs');
  if (!tabWrap) return;
  const map = { '3m': 3, '6m': 6, '12m': 12 };

  tabWrap.addEventListener('click', (ev) => {
    const tab = ev.target.closest('.tab');
    if (!tab) return;
    ev.preventDefault();
    const key = (tab.getAttribute('href') || '').replace('#', '');
    if (!map[key]) return;
    currentRange = map[key];
    tabWrap.querySelectorAll('.tab').forEach((t) => {
      const active = t === tab;
      t.classList.toggle('is-active', active);
      t.setAttribute('aria-current', active ? 'true' : 'false');
    });
    loadAnalytics();
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  wireRangeTabs();
  const shell = await initShell({
    onMonthChange: (m) => {
      currentMonth = m;
      loadAnalytics();
    },
  });
  currentMonth = shell.activeMonth;
  if (shell.dbReady) {
    await loadAnalytics();
  }
});
