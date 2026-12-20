import { apiDelete, apiGet, apiPatch, apiPost, showToast } from './api.js';
import {
  cadenceLabel,
  cadenceUnit,
  categoryHex,
  escapeHtml,
  formatDateIN,
  formatINR,
  getPrefs,
  initials,
  inrToPaise,
} from './format.js';
import { handleError, hydrateCategorySelect, initShell, refreshRenewalBadge } from './shell.js';

let currentFilter = 'active';
let cachedSubs = [];

function monthlyEquiv(amountPaise, cadence) {
  if (cadence === 'quarterly') return Math.round(amountPaise / 3);
  if (cadence === 'yearly') return Math.round(amountPaise / 12);
  return amountPaise;
}

async function loadSubscriptions() {
  const { windowDays } = getPrefs();
  try {
    const data = await apiGet(
      `/api/subscriptions?filter=${encodeURIComponent(currentFilter)}&windowDays=${windowDays}`
    );
    cachedSubs = data.subscriptions || [];
    renderSummary(data.summary, windowDays);
    renderTabs(data.summary, windowDays);
    renderList(cachedSubs, windowDays);
    refreshRenewalBadge().catch(() => {});
  } catch (err) {
    if (err.code !== 'DB_NOT_CONFIGURED' && err.code !== 'NETWORK_ERROR') {
      handleError(err, 'Failed to load subscriptions.');
    }
  }
}

function renderSummary(s, windowDays) {
  const pill = document.querySelector('.page-header .badge-fixed');
  if (pill) pill.textContent = `Fixed Burn: ${formatINR(s.monthlyBurnPaise)} / mo`;

  const vals = document.querySelectorAll('.summary-band .summary-stat-value');
  const labels = document.querySelectorAll('.summary-band .summary-stat-label');
  if (vals.length < 4) return;
  vals[0].textContent = formatINR(s.monthlyBurnPaise);
  vals[1].textContent = formatINR(s.annualizedPaise);
  if (labels[2]) labels[2].textContent = `Renewing Within ${windowDays} Days`;
  vals[2].innerHTML = `${s.soonCount} <span style="font-size: var(--text-xs); font-weight: 500;">(${escapeHtml(formatINR(s.upcomingTotalPaise))})</span>`;
  vals[3].innerHTML = `${s.hikeCount} <span style="font-size: var(--text-xs); font-weight: 500;">(+${escapeHtml(formatINR(s.totalHikeDiffPaise))})</span>`;
}

function renderTabs(s, windowDays) {
  const tabEls = document.querySelectorAll('.tabs .tab');
  const defs = [
    { key: 'active', html: `Active <span class="tab-count num">${s.activeCount}</span>` },
    { key: 'soon', html: `Renewing Soon (${windowDays}d) <span class="tab-count tab-count-warn num">${s.soonCount}</span>` },
    { key: 'hikes', html: `Price Hikes <span class="tab-count tab-count-danger num">${s.hikeCount}</span>` },
    { key: 'paused', html: `Paused <span class="tab-count num">${s.pausedCount}</span>` },
  ];
  tabEls.forEach((el, idx) => {
    const def = defs[idx];
    if (!def) return;
    el.dataset.filter = def.key;
    el.innerHTML = def.html;
    const isAct = currentFilter === def.key;
    el.classList.toggle('is-active', isAct);
    el.setAttribute('aria-current', isAct ? 'true' : 'false');
  });
}

function renderList(rows, windowDays) {
  const list = document.querySelector('.sub-list');
  if (!list) return;

  if (rows.length === 0) {
    list.innerHTML = `
      <div class="card empty-state">
        <p class="empty-state-title">No subscriptions in this view</p>
        <p>Add a recurring bill above or switch filter tabs.</p>
      </div>
    `;
    return;
  }

  list.innerHTML = rows
    .map((s) => {
      const cardClass = !s.active
        ? 'sub-card is-paused'
        : s.priceHike.hasHike
          ? 'sub-card is-hike'
          : s.renewingSoon || s.overdue
            ? 'sub-card is-soon'
            : 'sub-card';
      const avatarBg = s.priceHike.hasHike ? '#e11d48' : categoryHex(s.category);

      let metaBadge = `<span>${escapeHtml(s.category)}</span>`;
      if (!s.active) {
        metaBadge = `<span class="badge badge-neutral">Paused</span><span>Excluded from burn rate</span>`;
      } else if (s.priceHike.hasHike) {
        metaBadge = `<span class="badge badge-danger num">↑ ${escapeHtml(formatINR(s.priceHike.diffPaise))} (+${s.priceHike.pct}%)</span><span>Previous: <span class="num">${escapeHtml(formatINR(s.priceHike.previousAmountPaise))}</span></span>`;
      } else if (s.renewingSoon || s.overdue) {
        metaBadge = `<span class="badge badge-warning num">${s.daysUntil === 0 ? 'Due today' : s.daysUntil < 0 ? `${Math.abs(s.daysUntil)}d overdue` : `Due in ${s.daysUntil} day${s.daysUntil === 1 ? '' : 's'}`}</span><span>${escapeHtml(s.category)}</span>`;
      } else if (s.cadence !== 'monthly') {
        metaBadge = `<span>${escapeHtml(s.category)}</span><span>· <span class="num">${escapeHtml(formatINR(monthlyEquiv(s.amountPaise, s.cadence)))}/mo</span> equiv.</span>`;
      }

      const daysLine = !s.active
        ? `Anchor day ${s.billingAnchorDay}`
        : `Anchor day ${s.billingAnchorDay} · ${s.daysUntil === 0 ? 'Today' : s.daysUntil < 0 ? `${Math.abs(s.daysUntil)}d ago` : `In ${s.daysUntil}d`}`;

      return `
        <details class="${cardClass}" data-id="${escapeHtml(s.id)}" ${s.priceHike.hasHike ? 'open' : ''}>
          <summary class="sub-row">
            <div class="sub-identity">
              <span class="sub-avatar" style="--avatar-bg: ${avatarBg};" aria-hidden="true">${escapeHtml(initials(s.name))}</span>
              <div style="min-width: 0;">
                <p class="cell-primary truncate">${escapeHtml(s.name)}</p>
                <div class="sub-meta">${metaBadge}</div>
              </div>
            </div>
            <span class="sub-cadence badge ${s.cadence === 'monthly' && s.active ? 'badge-fixed' : 'badge-neutral'}">${escapeHtml(cadenceLabel(s.cadence))}</span>
            <div class="sub-billing">
              <strong class="num">${s.active ? escapeHtml(formatDateIN(s.nextBillingDate)) : 'Paused'}</strong>
              <span>${escapeHtml(daysLine)}</span>
            </div>
            <label class="switch sub-toggle-col" title="Toggle auto-renew">
              <input type="checkbox" data-toggle="autoRenew" data-id="${escapeHtml(s.id)}" ${s.autoRenew ? 'checked' : ''} />
              <span class="switch-track" aria-hidden="true"></span>
              <span>${s.autoRenew ? 'Auto' : 'Manual'}</span>
            </label>
            <div class="sub-amount">
              <p class="sub-price num ${!s.active ? 'text-muted' : ''}">${escapeHtml(formatINR(s.amountPaise))}</p>
              <span class="text-muted" style="font-size: var(--text-xs);">${escapeHtml(cadenceUnit(s.cadence))}</span>
            </div>
          </summary>
          <div class="sub-history stack-sm">
            <div class="cluster-between">
              <span class="font-semibold" style="font-size: var(--text-xs);">Manage Cycle &amp; Price Change</span>
              ${s.priceHike.hasHike ? `<span class="badge badge-danger">Drift flagged (${windowDays}d alert window)</span>` : ''}
            </div>
            <div class="sub-history-log" data-sub-history="${escapeHtml(s.id)}">
              ${
                s.priceHike.hasHike
                  ? `<ul class="history-list">
                      <li class="history-item">
                        <span><strong>Current Rate</strong> · Next renewal ${escapeHtml(formatDateIN(s.nextBillingDate))}</span>
                        <span class="num text-danger font-semibold">${escapeHtml(formatINR(s.amountPaise, { decimals: true }))} (↑ ${escapeHtml(formatINR(s.priceHike.diffPaise, { decimals: true }))} / +${s.priceHike.pct}%)</span>
                      </li>
                      <li class="history-item">
                        <span>Previous Cycle Rate</span>
                        <span class="num text-secondary">${escapeHtml(formatINR(s.priceHike.previousAmountPaise, { decimals: true }))}</span>
                      </li>
                    </ul>`
                  : `<p class="text-muted" style="font-size: var(--text-xs);">No price hike vs previous cycle (${escapeHtml(formatINR(s.previousAmountPaise || s.amountPaise, { decimals: true }))}). Update the price below if a provider changes tariffs.</p>`
              }
            </div>
            <div class="cluster-between" style="padding-top: var(--space-2); border-top: 1px solid var(--border-subtle);">
              <form class="cluster" data-form="update-price" data-id="${escapeHtml(s.id)}" novalidate>
                <div class="input-prefix-wrap" style="width: 195px;">
                  <span class="input-prefix" aria-hidden="true">₹</span>
                  <input class="input input-with-prefix num" type="number" step="100" min="0" name="amount" value="${(s.amountPaise / 100).toFixed(2)}" aria-label="New renewal price for ${escapeHtml(s.name)}" required />
                </div>
                <button class="btn btn-secondary btn-sm" type="submit">Update Price</button>
              </form>
              <div class="cluster">
                <button class="btn btn-secondary btn-sm" type="button" data-action="toggle-active" data-id="${escapeHtml(s.id)}">${s.active ? 'Pause' : 'Resume'}</button>
                <button class="btn btn-danger-soft btn-sm" type="button" data-action="delete" data-id="${escapeHtml(s.id)}">Delete</button>
              </div>
            </div>
          </div>
        </details>
      `;
    })
    .join('');
}

function wireForm() {
  const form = document.querySelector('#add-subscription form');
  if (!form) return;

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = document.getElementById('sub-name').value.trim();
    const amountPaise = inrToPaise(document.getElementById('sub-amount').value);
    const cadence = document.getElementById('sub-cadence').value;
    const billingAnchorDay = Number(document.getElementById('sub-anchor').value);
    const category = document.getElementById('sub-category').value;
    const autoRenew = form.querySelector('input[name="auto_renew"]').checked;

    if (!name || !amountPaise || billingAnchorDay < 1 || billingAnchorDay > 31) {
      showToast('Enter a valid name, INR amount, and anchor day (1–31).', 'error');
      return;
    }

    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await apiPost('/api/subscriptions', {
        name,
        amountPaise,
        cadence,
        billingAnchorDay,
        autoRenew,
        active: true,
        category,
      });
      form.reset();
      showToast('Subscription added with server-computed billing date.', 'success');
      currentFilter = 'active';
      await loadSubscriptions();
    } catch (err) {
      handleError(err, 'Could not add subscription.');
    } finally {
      btn.disabled = false;
    }
  });
}

function wireTabsAndActions() {
  document.querySelector('.tabs')?.addEventListener('click', (ev) => {
    const tab = ev.target.closest('.tab');
    if (!tab || !tab.dataset.filter) return;
    ev.preventDefault();
    currentFilter = tab.dataset.filter;
    loadSubscriptions();
  });

  const list = document.querySelector('.sub-list');
  if (!list) return;

  // Prevent <summary> toggling when clicking auto-renew switch
  list.addEventListener('click', async (ev) => {
    const switchEl = ev.target.closest('.switch');
    if (switchEl) ev.stopPropagation();

    const btn = ev.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const sub = cachedSubs.find((x) => x.id === id);
    if (!sub) return;

    if (btn.dataset.action === 'toggle-active') {
      try {
        await apiPatch(`/api/subscriptions/${id}`, { active: !sub.active });
        showToast(sub.active ? `${sub.name} paused.` : `${sub.name} resumed.`, 'success');
        await loadSubscriptions();
      } catch (err) {
        handleError(err);
      }
    } else if (btn.dataset.action === 'delete') {
      if (!window.confirm(`Delete "${sub.name}"?`)) return;
      try {
        await apiDelete(`/api/subscriptions/${id}`);
        showToast('Subscription deleted.', 'success');
        await loadSubscriptions();
      } catch (err) {
        handleError(err);
      }
    }
  });

  list.addEventListener('change', async (ev) => {
    const input = ev.target.closest('input[data-toggle="autoRenew"]');
    if (!input) return;
    const id = input.dataset.id;
    const nextVal = input.checked;
    try {
      await apiPatch(`/api/subscriptions/${id}`, { autoRenew: nextVal });
      showToast(`Auto-renew ${nextVal ? 'enabled' : 'disabled'}.`, 'success');
      await loadSubscriptions();
    } catch (err) {
      input.checked = !nextVal;
      handleError(err);
    }
  });

  list.addEventListener(
    'toggle',
    async (ev) => {
      const det = ev.target;
      if (!det.matches?.('details.sub-card[data-id]') || !det.open) return;
      const id = det.dataset.id;
      const host = det.querySelector(`[data-sub-history="${id}"]`);
      if (!host || host.dataset.loaded === 'true') return;
      host.dataset.loaded = 'true';
      try {
        const res = await apiGet(`/api/subscriptions/${id}/history`);
        const rows = res.history || [];
        if (rows.length > 0) {
          host.innerHTML = `<ul class="history-list">${rows
            .map(
              (r, i) => `
              <li class="history-item">
                <span>${i === 0 ? '<strong>Latest</strong> · ' : ''}${escapeHtml(r.note || 'Recorded rate')} <span class="text-muted num">(${escapeHtml(formatDateIN(r.effectiveDate))})</span></span>
                <span class="num font-semibold">${escapeHtml(formatINR(r.amountPaise, { decimals: true }))}</span>
              </li>`
            )
            .join('')}</ul>`;
        }
      } catch {
        // leave fallback summary rendered
      }
    },
    true
  );

  list.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('form[data-form="update-price"]');
    if (!form) return;
    ev.preventDefault();
    const id = form.dataset.id;
    const amountPaise = inrToPaise(form.querySelector('input[name="amount"]').value);
    if (!amountPaise) {
      showToast('Enter a valid INR amount.', 'error');
      return;
    }
    try {
      const res = await apiPatch(`/api/subscriptions/${id}`, { amountPaise });
      if (res.subscription?.priceHike?.hasHike) {
        showToast(
          `Price hike flagged: +${formatINR(res.subscription.priceHike.diffPaise)} (+${res.subscription.priceHike.pct}%)`,
          'warning'
        );
      } else {
        showToast('Renewal price updated.', 'success');
      }
      await loadSubscriptions();
    } catch (err) {
      handleError(err);
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  const hash = window.location.hash.replace('#', '');
  if (['active', 'soon', 'hikes', 'paused'].includes(hash)) {
    currentFilter = hash;
  }
  wireForm();
  wireTabsAndActions();

  const shell = await initShell();
  if (shell.dbReady) {
    hydrateCategorySelect(document.getElementById('sub-category'), 'subscription').catch(() => {});
    await loadSubscriptions();
  }
});
