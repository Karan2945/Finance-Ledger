import { apiDelete, apiGet, apiPatch, apiPost, showToast } from './api.js';
import {
  categoryColor,
  escapeHtml,
  formatDateIN,
  formatINR,
  formatMonthLabel,
  inrToPaise,
  paymentLabel,
  todayIsoIST,
} from './format.js';
import { handleError, hydrateCategorySelect, initShell } from './shell.js';

let currentMonth = null;
let editingId = null;
let loadedExpenses = [];
let searchTimer = null;
let pendingReceipt = null; // { name, dataBase64 }
let viewingReceiptExpenseId = null;

async function prepareReceiptFile(file) {
  if (!file) return null;
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  if (isPdf) {
    if (file.size > 2_500_000) {
      throw new Error('PDF receipt must be under 2.5 MB.');
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not read PDF file.'));
      reader.readAsDataURL(file);
    });
    return { name: file.name, dataBase64: dataUrl };
  }

  if (!file.type.startsWith('image/')) {
    throw new Error('Select a JPG, PNG, WebP image or PDF receipt.');
  }

  // Compress images via Canvas so phone camera photos stay crisp & under 2.5 MB
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 1400;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const ratio = Math.min(maxSide / width, maxSide / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => reject(new Error('Could not read image file.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });

  const approxBytes = Math.round((dataUrl.length * 3) / 4);
  if (approxBytes > 2_500_000) {
    throw new Error('Compressed image still exceeds 2.5 MB. Try cropping the screenshot.');
  }
  return { name: file.name, dataBase64: dataUrl };
}

function clearSelectedReceipt() {
  pendingReceipt = null;
  const input = document.getElementById('exp-receipt');
  const camInput = document.getElementById('exp-receipt-camera');
  const chip = document.getElementById('exp-receipt-chip');
  if (input) input.value = '';
  if (camInput) camInput.value = '';
  if (chip) chip.hidden = true;
}

function mapCategoryValue(val) {
  return String(val || 'Other').trim();
}

function getFilters() {
  const searchEl = document.querySelector('.filter-bar input[type="search"]');
  const selects = document.querySelectorAll('.filter-bar select');
  const catVal = selects[0]?.value || '';
  const payVal = selects[1]?.value || '';
  const sortVal = selects[2]?.value || '';

  const paymentMap = {
    UPI: 'upi',
    'Credit Card': 'card',
    'Debit Card': 'debit',
    Cash: 'cash',
    'NetBanking / IMPS': 'bank',
  };
  const sortMap = {
    'Newest first': 'newest',
    'Highest amount': 'highest',
    'Lowest amount': 'lowest',
  };

  return {
    q: searchEl?.value.trim() || '',
    category: catVal && catVal !== 'All Categories' ? catVal : 'all',
    paymentMode: payVal && payVal !== 'All Payments' ? paymentMap[payVal] || 'all' : 'all',
    sort: sortMap[sortVal] || 'newest',
  };
}

async function loadExpenses() {
  const { q, category, paymentMode, sort } = getFilters();
  const params = new URLSearchParams({
    month: currentMonth,
    category,
    paymentMode,
    sort,
  });
  if (q) params.set('q', q);

  try {
    const data = await apiGet(`/api/expenses?${params.toString()}`);
    loadedExpenses = data.expenses || [];
    renderSummary(loadedExpenses, data.totalPaise);
    renderLedger(loadedExpenses, sort);
  } catch (err) {
    if (err.code !== 'DB_NOT_CONFIGURED' && err.code !== 'NETWORK_ERROR') {
      handleError(err, 'Failed to load expenses.');
    }
  }
}

function renderSummary(rows, totalPaise) {
  const pill = document.querySelector('.page-header .badge-variable');
  if (pill) {
    pill.textContent = `${formatMonthLabel(currentMonth).slice(0, 3)} Variable Total: ${formatINR(totalPaise, { decimals: true })}`;
  }

  const stats = document.querySelectorAll('.summary-band .summary-stat-value');
  if (stats.length < 4) return;

  const count = rows.length;
  const avgPaise = count > 0 ? Math.round(totalPaise / count) : 0;
  const largest = rows.reduce((m, r) => Math.max(m, r.amountPaise), 0);

  const byMode = new Map();
  for (const r of rows) {
    byMode.set(r.paymentMode, (byMode.get(r.paymentMode) || 0) + 1);
  }
  let topMode = '—';
  let topPct = 0;
  for (const [mode, c] of byMode.entries()) {
    if (c > topPct) {
      topMode = paymentLabel(mode);
      topPct = c;
    }
  }
  const share = count > 0 ? Math.round((topPct / count) * 100) : 0;

  stats[0].textContent = String(count);
  stats[1].textContent = formatINR(avgPaise);
  stats[2].innerHTML =
    count > 0
      ? `${escapeHtml(topMode)} <span class="text-muted num" style="font-size: var(--text-xs); font-weight: 500;">(${share}%)</span>`
      : '—';
  stats[3].textContent = formatINR(largest);
}

function renderLedger(rows, sort) {
  const tbody = document.querySelector('.data-table tbody');
  if (!tbody) return;

  if (rows.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="empty-state">
          <p class="empty-state-title">No expenses match this view</p>
          <p>Log a new expense above or adjust your month and filters.</p>
        </td>
      </tr>
    `;
    return;
  }

  const today = todayIsoIST();
  const buildRow = (e) => `
    <tr data-id="${escapeHtml(e.id)}">
      <td class="cell-lead" data-label="Expense">
        <p class="cell-primary">${escapeHtml(e.title)}</p>
        <p class="cell-secondary">${escapeHtml(e.notes || (sort !== 'newest' ? formatDateIN(e.spentAt) : 'One-off expense'))}</p>
      </td>
      <td data-label="Category"><span class="badge badge-neutral"><span class="dot" style="--dot-color: ${categoryColor(e.category)};"></span>${escapeHtml(e.category)}</span></td>
      <td data-label="Payment Mode"><span class="badge ${e.paymentMode === 'upi' ? 'badge-variable' : 'badge-neutral'}">${escapeHtml(paymentLabel(e.paymentMode))}</span></td>
      <td data-label="Amount" class="text-right num font-semibold">${escapeHtml(formatINR(e.amountPaise, { decimals: true }))}</td>
      <td data-label="" class="text-right">
        <span class="row-actions">
          ${
            e.receiptPath
              ? `<button class="icon-btn" type="button" data-action="receipt" data-id="${escapeHtml(e.id)}" title="View payment receipt" aria-label="View receipt for ${escapeHtml(e.title)}" style="color: var(--brand);">
                  <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
                </button>`
              : ''
          }
          <button class="icon-btn" type="button" data-action="edit" data-id="${escapeHtml(e.id)}" aria-label="Edit ${escapeHtml(e.title)}">
            <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
          </button>
          <button class="icon-btn" type="button" data-action="delete" data-id="${escapeHtml(e.id)}" aria-label="Delete ${escapeHtml(e.title)}">
            <svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>
          </button>
        </span>
      </td>
    </tr>
  `;

  if (sort !== 'newest') {
    tbody.innerHTML = rows.map(buildRow).join('');
    return;
  }

  // Group by date for chronological ledger
  const groups = new Map();
  for (const e of rows) {
    const arr = groups.get(e.spentAt) || [];
    arr.push(e);
    groups.set(e.spentAt, arr);
  }

  const html = [];
  for (const [dateIso, items] of groups.entries()) {
    const dailyTotal = items.reduce((s, r) => s + r.amountPaise, 0);
    const label =
      dateIso === today
        ? `Today · ${formatDateIN(dateIso)}`
        : formatDateIN(dateIso);
    html.push(`
      <tr class="group-row">
        <td colspan="5">
          <div class="cluster-between">
            <span>${escapeHtml(label)}</span>
            <span class="num">Daily total: ${escapeHtml(formatINR(dailyTotal, { decimals: true }))}</span>
          </div>
        </td>
      </tr>
    `);
    for (const item of items) html.push(buildRow(item));
  }
  tbody.innerHTML = html.join('');
}

function resetForm(form) {
  editingId = null;
  form.reset();
  clearSelectedReceipt();
  const dateInput = document.getElementById('exp-date');
  if (dateInput) dateInput.value = todayIsoIST();
  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.textContent = 'Save Expense';
}

function wireForm() {
  const form = document.querySelector('#add-expense form');
  if (!form) return;

  const dateInput = document.getElementById('exp-date');
  if (dateInput) dateInput.value = todayIsoIST();

  const receiptInput = document.getElementById('exp-receipt');
  const cameraInput = document.getElementById('exp-receipt-camera');
  const receiptChip = document.getElementById('exp-receipt-chip');
  const receiptName = document.getElementById('exp-receipt-name');
  document.getElementById('exp-receipt-clear')?.addEventListener('click', clearSelectedReceipt);

  const handleReceiptPick = async (inputEl) => {
    const file = inputEl.files?.[0];
    if (!file) {
      clearSelectedReceipt();
      return;
    }
    try {
      pendingReceipt = await prepareReceiptFile(file);
      if (receiptName) receiptName.textContent = pendingReceipt.name || 'receipt.jpg';
      if (receiptChip) receiptChip.hidden = false;
    } catch (err) {
      clearSelectedReceipt();
      showToast(err.message || 'Invalid receipt file.', 'error');
    }
  };

  receiptInput?.addEventListener('change', () => handleReceiptPick(receiptInput));
  cameraInput?.addEventListener('change', () => handleReceiptPick(cameraInput));

  form.addEventListener('reset', () => {
    editingId = null;
    clearSelectedReceipt();
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Save Expense';
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const title = document.getElementById('exp-title').value.trim();
    const amountPaise = inrToPaise(document.getElementById('exp-amount').value);
    const category = mapCategoryValue(document.getElementById('exp-category').value);
    const spentAt = document.getElementById('exp-date').value;
    const paymentMode = document.getElementById('exp-payment').value;
    const notes = document.getElementById('exp-notes').value.trim() || null;

    if (!title || !amountPaise || !spentAt) {
      showToast('Please enter a valid title, INR amount, and date.', 'error');
      return;
    }

    const submitBtn = form.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      let targetExpenseId = editingId;
      if (editingId) {
        await apiPatch(`/api/expenses/${editingId}`, {
          title,
          amountPaise,
          category,
          spentAt,
          paymentMode,
          notes,
        });
      } else {
        const res = await apiPost('/api/expenses', {
          title,
          amountPaise,
          category,
          spentAt,
          paymentMode,
          notes,
        });
        targetExpenseId = res?.expense?.id;
      }

      if (pendingReceipt && targetExpenseId) {
        submitBtn.textContent = 'Uploading receipt…';
        try {
          await apiPost(`/api/expenses/${targetExpenseId}/receipt`, {
            dataBase64: pendingReceipt.dataBase64,
          });
          showToast(
            editingId ? 'Expense & receipt updated.' : 'Expense & receipt saved.',
            'success'
          );
        } catch (upErr) {
          showToast(
            `Expense saved, but receipt upload failed: ${upErr.message}`,
            'warning',
            5200
          );
        }
      } else {
        showToast(editingId ? 'Expense updated.' : 'Expense saved.', 'success');
      }

      resetForm(form);
      await loadExpenses();
    } catch (err) {
      handleError(err, 'Could not save expense.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Save Expense';
    }
  });
}

async function openReceiptModal(expense) {
  const modal = document.getElementById('receipt-modal');
  const title = document.getElementById('receipt-modal-title');
  const body = document.getElementById('receipt-modal-body');
  const openLink = document.getElementById('receipt-open-link');
  if (!modal || !body) return;

  viewingReceiptExpenseId = expense.id;
  if (title) title.textContent = `Receipt — ${expense.title}`;
  body.innerHTML = `<p class="text-muted">Loading secure preview…</p>`;
  if (openLink) openLink.style.display = 'none';
  if (typeof modal.showModal === 'function') modal.showModal();
  else modal.setAttribute('open', '');

  try {
    const res = await apiGet(`/api/expenses/${expense.id}/receipt`);
    if (openLink) {
      openLink.href = res.url;
      openLink.style.display = '';
    }
    if (res.isPdf) {
      body.innerHTML = `<p class="cell-primary">PDF Receipt Attached</p><p class="text-muted" style="font-size: var(--text-xs);">Click "Open Full" below to view or download the PDF.</p>`;
    } else {
      body.innerHTML = '';
      const img = document.createElement('img');
      img.className = 'receipt-modal-img';
      img.alt = `Payment receipt for ${expense.title}`;
      img.src = res.url;
      body.appendChild(img);
    }
  } catch (err) {
    body.innerHTML = `<p class="text-danger">${escapeHtml(err.message || 'Could not load receipt.')}</p>`;
  }
}

function wireReceiptModal() {
  const modal = document.getElementById('receipt-modal');
  const close = () => {
    viewingReceiptExpenseId = null;
    if (modal?.close) modal.close();
    else modal?.removeAttribute('open');
  };
  document.getElementById('receipt-modal-close')?.addEventListener('click', close);
  document.getElementById('receipt-done-btn')?.addEventListener('click', close);
  modal?.addEventListener('click', (ev) => {
    if (ev.target === modal) close();
  });

  document.getElementById('receipt-delete-btn')?.addEventListener('click', async () => {
    if (!viewingReceiptExpenseId) return;
    if (!window.confirm('Remove this receipt photo permanently?')) return;
    try {
      await apiDelete(`/api/expenses/${viewingReceiptExpenseId}/receipt`);
      showToast('Receipt removed.', 'success');
      close();
      await loadExpenses();
    } catch (err) {
      handleError(err, 'Could not remove receipt.');
    }
  });
}

function wireTableActions() {
  const tbody = document.querySelector('.data-table tbody');
  if (!tbody) return;

  tbody.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const action = btn.dataset.action;

    if (action === 'receipt') {
      const exp = loadedExpenses.find((r) => r.id === id);
      if (exp) await openReceiptModal(exp);
    } else if (action === 'edit') {
      const exp = loadedExpenses.find((r) => r.id === id);
      if (!exp) return;
      editingId = id;
      const details = document.getElementById('add-expense');
      if (details) details.open = true;
      document.getElementById('exp-title').value = exp.title;
      document.getElementById('exp-amount').value = (exp.amountPaise / 100).toFixed(2);
      document.getElementById('exp-category').value = exp.category;
      document.getElementById('exp-date').value = exp.spentAt;
      document.getElementById('exp-payment').value = exp.paymentMode;
      document.getElementById('exp-notes').value = exp.notes || '';
      const submitBtn = document.querySelector('#add-expense button[type="submit"]');
      if (submitBtn) submitBtn.textContent = 'Update Expense';
      details?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (action === 'delete') {
      const exp = loadedExpenses.find((r) => r.id === id);
      if (!window.confirm(`Delete "${exp?.title || 'this expense'}"?`)) return;
      try {
        await apiDelete(`/api/expenses/${id}`);
        showToast('Expense deleted.', 'success');
        await loadExpenses();
      } catch (err) {
        handleError(err, 'Could not delete expense.');
      }
    }
  });
}

function wireFilters() {
  const searchEl = document.querySelector('.filter-bar input[type="search"]');
  const selects = document.querySelectorAll('.filter-bar select');

  searchEl?.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(loadExpenses, 250);
  });

  for (const sel of selects) {
    sel.addEventListener('change', loadExpenses);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  wireForm();
  wireReceiptModal();
  wireTableActions();
  wireFilters();

  const shell = await initShell({
    onMonthChange: (m) => {
      currentMonth = m;
      loadExpenses();
    },
  });
  currentMonth = shell.activeMonth;
  if (shell.dbReady) {
    hydrateCategorySelect(document.getElementById('exp-category'), 'expense').catch(() => {});
    hydrateCategorySelect(document.querySelector('.filter-bar select'), 'expense').catch(() => {});
    await loadExpenses();
  }
});
