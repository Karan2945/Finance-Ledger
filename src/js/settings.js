import { apiDelete, apiGet, apiPatch, apiPost, showToast } from './api.js';
import { escapeHtml, getPrefs, savePrefs } from './format.js';
import { handleError, handleSignOut, initShell, refreshRenewalBadge } from './shell.js';

let pendingImport = null;

function wirePreferences() {
  const prefs = getPrefs();
  const radios = document.querySelectorAll('input[name="alert_window"]');
  radios.forEach((r) => {
    r.checked = Number(r.value) === prefs.windowDays;
  });

  const hikeToggle = document.querySelector('.switch input[type="checkbox"]');
  if (hikeToggle) hikeToggle.checked = prefs.showHikeBanner;

  const saveBtn = document.querySelector('#import-export')
    ? document.querySelector('input[name="alert_window"]')?.closest('.card')?.querySelector('button.btn-primary')
    : null;
  saveBtn?.addEventListener('click', async () => {
    const selected = document.querySelector('input[name="alert_window"]:checked');
    const windowDays = selected ? Number(selected.value) : 7;
    const showHikeBanner = hikeToggle ? hikeToggle.checked : true;
    savePrefs({ windowDays, showHikeBanner });
    try {
      await apiPatch('/api/settings', {
        alertWindowDays: windowDays,
        showHikeBanner,
      });
      refreshRenewalBadge().catch(() => {});
      showToast(`Alert preferences saved & synced (${windowDays} days).`, 'success');
    } catch (err) {
      handleError(err, 'Could not sync preferences.');
    }
  });
}

function wireImport() {
  const fileInput = document.getElementById('import-file');
  const previewBox = document.querySelector('#import-export .alert-info');
  if (!fileInput || !previewBox) return;

  const setPreview = ({ title, desc, canCommit }) => {
    previewBox.innerHTML = `
      <div class="alert-content">
        <div>
          <p class="alert-title">${escapeHtml(title)}</p>
          <p class="alert-desc num">${desc}</p>
        </div>
      </div>
      <button class="btn btn-primary btn-sm" type="button" id="commit-import-btn" ${canCommit ? '' : 'disabled'}>Commit Import</button>
    `;
    const btn = document.getElementById('commit-import-btn');
    btn?.addEventListener('click', commitImport);
  };

  setPreview({
    title: 'Upload a CSV or JSON file to preview',
    desc: 'Rows are validated and deduplicated before anything is saved.',
    canCommit: false,
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const ext = file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv';
    let content;
    try {
      content = await file.text();
    } catch {
      showToast('Could not read the selected file.', 'error');
      return;
    }

    try {
      const result = await apiPost('/api/import-export/import', {
        format: ext,
        content,
        mode: 'preview',
      });
      pendingImport = { format: ext, content, fileName: file.name };
      setPreview({
        title: `Preview: ${file.name}`,
        desc: `<strong>${result.newCount}</strong> new row${result.newCount === 1 ? '' : 's'} ready · <strong>${result.duplicateCount}</strong> duplicate${result.duplicateCount === 1 ? '' : 's'} skipped · <strong>${result.invalidCount}</strong> invalid`,
        canCommit: result.newCount > 0,
      });
    } catch (err) {
      pendingImport = null;
      handleError(err, 'Import preview failed.');
      setPreview({
        title: 'Preview failed',
        desc: escapeHtml(err.message),
        canCommit: false,
      });
    }
  });

  async function commitImport() {
    if (!pendingImport) return;
    const btn = document.getElementById('commit-import-btn');
    if (btn) btn.disabled = true;
    try {
      const res = await apiPost('/api/import-export/import', {
        format: pendingImport.format,
        content: pendingImport.content,
        mode: 'commit',
      });
      showToast(
        `Imported ${res.insertedCount} row(s). ${res.duplicateCount} duplicate(s) skipped.`,
        'success',
        4500
      );
      setPreview({
        title: 'Import complete',
        desc: `<strong>${res.insertedCount}</strong> inserted · <strong>${res.duplicateCount}</strong> duplicates skipped · <strong>${res.invalidCount}</strong> invalid`,
        canCommit: false,
      });
      pendingImport = null;
      fileInput.value = '';
    } catch (err) {
      if (btn) btn.disabled = false;
      handleError(err, 'Import failed.');
    }
  }
}

function wireExports() {
  const cards = document.querySelectorAll('#import-export .export-card button');
  const types = ['expenses-csv', 'subscriptions-csv', 'goals-json', 'backup-json'];
  cards.forEach((btn, idx) => {
    const type = types[idx];
    if (!type) return;
    btn.addEventListener('click', () => {
      window.location.href = `/api/import-export/export?type=${encodeURIComponent(type)}`;
      showToast('Download started.', 'success');
    });
  });
}

function wireAccount(user) {
  const emailEl = document.getElementById('settings-user-email');
  if (emailEl && user?.email) {
    emailEl.textContent = user.email;
  }
  document.getElementById('settings-signout')?.addEventListener('click', handleSignOut);

  const demoBtn = document.getElementById('load-demo-btn');
  demoBtn?.addEventListener('click', async () => {
    demoBtn.disabled = true;
    try {
      const res = await apiPost('/api/demo/seed', {});
      showToast(
        `Loaded ${res.expenses} expenses, ${res.subscriptions} subscriptions & ${res.goals} goals.`,
        'success',
        4500
      );
      refreshRenewalBadge().catch(() => {});
    } catch (err) {
      handleError(err, 'Could not load sample data.');
    } finally {
      demoBtn.disabled = false;
    }
  });
}

async function loadCustomCategories() {
  const host = document.getElementById('custom-categories');
  if (!host) return;
  try {
    const res = await apiGet('/api/categories');
    const rows = res.categories || [];
    if (rows.length === 0) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = rows
      .map(
        (c) => `
        <span class="category-chip">
          <span class="dot" style="--dot-color: ${escapeHtml(c.color)};"></span>
          ${escapeHtml(c.name)}
          <button type="button" data-del-cat="${escapeHtml(c.id)}" aria-label="Delete ${escapeHtml(c.name)}" style="border:0;background:none;padding:0 2px;color:var(--text-muted);font-weight:700;cursor:pointer;">×</button>
        </span>`
      )
      .join('');
  } catch {
    host.innerHTML = '';
  }
}

function wireCategories() {
  const form = document.getElementById('add-category-form');
  const host = document.getElementById('custom-categories');

  form?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = document.getElementById('cat-name').value.trim();
    const kind = document.getElementById('cat-kind').value;
    const color = document.getElementById('cat-color').value || '#4f46e5';
    if (!name) return;
    try {
      await apiPost('/api/categories', { name, kind, color });
      form.reset();
      document.getElementById('cat-color').value = '#4f46e5';
      showToast(`Added category "${name}".`, 'success');
      await loadCustomCategories();
    } catch (err) {
      handleError(err, 'Could not add category.');
    }
  });

  host?.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('button[data-del-cat]');
    if (!btn) return;
    try {
      await apiDelete(`/api/categories/${btn.dataset.delCat}`);
      showToast('Category removed.', 'success');
      await loadCustomCategories();
    } catch (err) {
      handleError(err, 'Could not delete category.');
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  wirePreferences();
  wireCategories();
  wireImport();
  wireExports();
  const shell = await initShell();
  wireAccount(shell.user);
  if (shell.dbReady) {
    // Re-sync radio pills from server settings loaded inside initShell
    const prefs = getPrefs();
    document.querySelectorAll('input[name="alert_window"]').forEach((r) => {
      r.checked = Number(r.value) === prefs.windowDays;
    });
    const hikeToggle = document.querySelector('.switch input[type="checkbox"]');
    if (hikeToggle) hikeToggle.checked = prefs.showHikeBanner;
    await loadCustomCategories();
  }
});
