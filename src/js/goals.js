import { apiDelete, apiGet, apiPatch, apiPost, showToast } from './api.js';
import { escapeHtml, formatDateIN, formatINR, inrToPaise } from './format.js';
import { handleError, initShell } from './shell.js';

let cachedGoals = [];
let editingGoalId = null;

async function loadGoals() {
  try {
    const data = await apiGet('/api/goals');
    cachedGoals = data.goals || [];
    renderOverall(data.summary);
    renderGrid(cachedGoals);
  } catch (err) {
    if (err.code !== 'DB_NOT_CONFIGURED' && err.code !== 'NETWORK_ERROR') {
      handleError(err, 'Failed to load savings goals.');
    }
  }
}

function renderOverall(s) {
  const badge = document.querySelector('.page-header .badge-success');
  if (badge) badge.textContent = `${s.overallPct}% Overall Funded`;

  const card = document.querySelector('section[aria-label="Overall savings summary"]');
  if (!card) return;
  const val = card.querySelector('.kpi-value');
  if (val) {
    val.innerHTML = `${escapeHtml(formatINR(s.totalSavedPaise))} <span class="text-muted" style="font-size: var(--text-base); font-weight: 500;">/ ${escapeHtml(formatINR(s.totalTargetPaise))}</span>`;
  }
  const rem = card.querySelector('.summary-stat-value');
  if (rem) rem.textContent = formatINR(s.totalRemainingPaise);

  const pb = card.querySelector('[role="progressbar"]');
  const bar = card.querySelector('.progress-bar');
  if (pb) pb.setAttribute('aria-valuenow', String(s.overallPct));
  if (bar) bar.style.setProperty('--p', `${s.overallPct}%`);
}

function goalColor(pct) {
  if (pct >= 70) return { badge: 'badge-success', bar: 'var(--success)' };
  if (pct >= 45) return { badge: 'badge-fixed', bar: 'var(--brand)' };
  return { badge: 'badge-warning', bar: 'var(--warning-accent)' };
}

function renderGrid(goals) {
  const grid = document.querySelector('.grid-2');
  if (!grid) return;

  if (goals.length === 0) {
    grid.innerHTML = `
      <div class="card empty-state" style="grid-column: 1 / -1;">
        <p class="empty-state-title">No savings goals yet</p>
        <p>Create your first INR goal above to track progress and monthly pace.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = goals
    .map((g) => {
      const tone = goalColor(g.pct);
      const paceText =
        g.remainingPaise === 0
          ? '<strong>Goal reached</strong>'
          : g.monthlyPacePaise != null
            ? `Pace: <strong>${escapeHtml(formatINR(g.monthlyPacePaise))} / mo</strong>`
            : 'No deadline set';

      return `
        <article class="goal-card" data-id="${escapeHtml(g.id)}">
          <div class="goal-head">
            <div>
              <h2 class="goal-title">${escapeHtml(g.name)}</h2>
              <p class="cell-secondary">${g.targetDate ? `Target date: ${escapeHtml(formatDateIN(g.targetDate))}` : 'Flexible target date'}</p>
            </div>
            <div class="cluster">
              <span class="badge ${tone.badge} num">${g.pct}%</span>
              <button class="icon-btn" type="button" data-action="edit" data-id="${escapeHtml(g.id)}" aria-label="Edit ${escapeHtml(g.name)}">
                <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
              </button>
              <button class="icon-btn" type="button" data-action="delete" data-id="${escapeHtml(g.id)}" aria-label="Delete ${escapeHtml(g.name)}">
                <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>
              </button>
            </div>
          </div>
          <div class="goal-amounts num">
            <span class="goal-saved">${escapeHtml(formatINR(g.savedPaise))}</span>
            <span class="goal-target">of ${escapeHtml(formatINR(g.targetPaise))}</span>
          </div>
          <div class="progress progress-lg" role="progressbar" aria-valuenow="${g.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${escapeHtml(g.name)} progress">
            <div class="progress-bar" style="--p: ${g.pct}%; --bar-color: ${tone.bar};"></div>
          </div>
          <div class="goal-meta num">
            <span>${escapeHtml(formatINR(g.remainingPaise))} remaining</span>
            <span>${paceText}</span>
          </div>
          <details class="goal-action-details">
            <summary class="btn btn-secondary btn-sm">+ Add / Withdraw Funds</summary>
            <form class="goal-fund-form" data-id="${escapeHtml(g.id)}" novalidate>
              <div class="input-prefix-wrap">
                <span class="input-prefix" aria-hidden="true">₹</span>
                <input class="input input-with-prefix num" type="number" min="0" step="100" name="amount" placeholder="Amount" aria-label="Contribution amount for ${escapeHtml(g.name)}" required />
              </div>
              <div class="cluster">
                <button class="btn btn-primary btn-sm" type="submit" data-mode="add">Add Funds</button>
                <button class="btn btn-danger-soft btn-sm" type="submit" data-mode="withdraw">Withdraw</button>
              </div>
            </form>
          </details>
          <details class="goal-action-details" data-history-goal="${escapeHtml(g.id)}">
            <summary class="btn btn-ghost btn-sm" style="margin-top: -6px;">View Contribution History</summary>
            <ul class="history-list" data-history-list="${escapeHtml(g.id)}">
              <li class="history-item text-muted">Open to load activity…</li>
            </ul>
          </details>
        </article>
      `;
    })
    .join('');
}

function wireForm() {
  const form = document.querySelector('#new-goal form');
  if (!form) return;

  form.addEventListener('reset', () => {
    editingGoalId = null;
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Create Goal';
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = document.getElementById('goal-name').value.trim();
    const targetPaise = inrToPaise(document.getElementById('goal-target').value);
    const targetDate = document.getElementById('goal-date').value || null;
    if (!name || !targetPaise) {
      showToast('Enter a valid goal name and target INR amount.', 'error');
      return;
    }

    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      if (editingGoalId) {
        await apiPatch(`/api/goals/${editingGoalId}`, { name, targetPaise, targetDate });
        showToast('Savings goal updated.', 'success');
      } else {
        await apiPost('/api/goals', { name, targetPaise, savedPaise: 0, targetDate });
        showToast('Savings goal created.', 'success');
      }
      editingGoalId = null;
      btn.textContent = 'Create Goal';
      form.reset();
      await loadGoals();
    } catch (err) {
      handleError(err);
    } finally {
      btn.disabled = false;
    }
  });
}

function wireActions() {
  const grid = document.querySelector('.grid-2');
  if (!grid) return;

  grid.addEventListener('click', async (ev) => {
    const editBtn = ev.target.closest('button[data-action="edit"]');
    if (editBtn) {
      const id = editBtn.dataset.id;
      const goal = cachedGoals.find((g) => g.id === id);
      if (!goal) return;
      editingGoalId = id;
      const details = document.getElementById('new-goal');
      if (details) details.open = true;
      document.getElementById('goal-name').value = goal.name;
      document.getElementById('goal-target').value = (goal.targetPaise / 100).toFixed(2);
      document.getElementById('goal-date').value = goal.targetDate || '';
      const submitBtn = document.querySelector('#new-goal button[type="submit"]');
      if (submitBtn) submitBtn.textContent = 'Update Goal';
      details?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const delBtn = ev.target.closest('button[data-action="delete"]');
    if (!delBtn) return;
    const id = delBtn.dataset.id;
    const goal = cachedGoals.find((g) => g.id === id);
    if (!window.confirm(`Delete goal "${goal?.name || 'this goal'}"?`)) return;
    try {
      await apiDelete(`/api/goals/${id}`);
      showToast('Goal deleted.', 'success');
      await loadGoals();
    } catch (err) {
      handleError(err);
    }
  });

  grid.addEventListener(
    'toggle',
    async (ev) => {
      const det = ev.target;
      if (!det.matches?.('details[data-history-goal]') || !det.open) return;
      const goalId = det.dataset.historyGoal;
      const ul = det.querySelector(`[data-history-list="${goalId}"]`);
      if (!ul) return;
      try {
        const res = await apiGet(`/api/goals/${goalId}/contributions`);
        const rows = res.contributions || [];
        if (rows.length === 0) {
          ul.innerHTML = `<li class="history-item text-muted">No deposits or withdrawals recorded yet.</li>`;
        } else {
          ul.innerHTML = rows
            .map((r) => {
              const isDep = r.deltaPaise > 0;
              return `
                <li class="history-item">
                  <span>${escapeHtml(r.note || (isDep ? 'Deposit' : 'Withdrawal'))} · <span class="num text-muted">${escapeHtml(formatDateIN(r.contributedAt))}</span></span>
                  <span class="num font-semibold ${isDep ? 'text-success' : 'text-danger'}">${isDep ? '+' : '-'}${escapeHtml(formatINR(Math.abs(r.deltaPaise), { decimals: true }))}</span>
                </li>
              `;
            })
            .join('');
        }
      } catch {
        ul.innerHTML = `<li class="history-item text-danger">Failed to load history.</li>`;
      }
    },
    true
  );

  grid.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('form.goal-fund-form');
    if (!form) return;
    ev.preventDefault();
    const id = form.dataset.id;
    const amountPaise = inrToPaise(form.querySelector('input[name="amount"]').value);
    if (!amountPaise) {
      showToast('Enter a valid INR amount.', 'error');
      return;
    }
    const mode = ev.submitter?.dataset.mode || 'add';
    const deltaPaise = mode === 'withdraw' ? -amountPaise : amountPaise;

    try {
      await apiPost(`/api/goals/${id}/adjust`, { deltaPaise });
      showToast(
        mode === 'withdraw'
          ? `Withdrew ${formatINR(amountPaise)}.`
          : `Added ${formatINR(amountPaise)} to goal.`,
        'success'
      );
      await loadGoals();
    } catch (err) {
      handleError(err);
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  wireForm();
  wireActions();
  const shell = await initShell();
  if (shell.dbReady) {
    await loadGoals();
  }
});
