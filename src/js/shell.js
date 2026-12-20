import { apiGet, apiPost, showToast } from './api.js';
import {
  formatMonthLabel,
  getActiveMonth,
  getPrefs,
  savePrefs,
  setActiveMonth,
  shiftMonth,
} from './format.js';

/**
 * Initializes shared app chrome:
 * - Enforces authenticated session (redirects to login.html when signed out)
 * - Renders signed-in email + Sign Out button in sidebar footer
 * - Month switcher wired to sessionStorage + callback
 * - Live sidebar renewal badge count
 * - Database connection status indicator
 */
export async function initShell({ onMonthChange } = {}) {
  const statusTag = document.querySelector('.preview-tag');
  if (statusTag) {
    statusTag.textContent = 'Checking session…';
  }

  // Wire exact +100 / -100 amount steppers (no snap-to-multiple)
  initAmountSteppers();

  // Month switcher
  let activeMonth = getActiveMonth();
  const labelEl = document.querySelector('.month-label');
  const monthBtns = document.querySelectorAll('.month-switcher .month-btn');

  const syncLabel = () => {
    if (labelEl) labelEl.textContent = formatMonthLabel(activeMonth);
  };
  syncLabel();

  if (monthBtns.length >= 2) {
    monthBtns[0].addEventListener('click', () => {
      activeMonth = shiftMonth(activeMonth, -1);
      setActiveMonth(activeMonth);
      syncLabel();
      onMonthChange?.(activeMonth);
    });
    monthBtns[1].addEventListener('click', () => {
      activeMonth = shiftMonth(activeMonth, 1);
      setActiveMonth(activeMonth);
      syncLabel();
      onMonthChange?.(activeMonth);
    });
  }

  let dbReady = false;
  let user = null;

  try {
    const health = await apiGet('/api/health');

    if (health.authConfigured && !health.authenticated) {
      window.location.replace('login.html');
      return { activeMonth, dbReady: false, user: null, getMonth: () => activeMonth };
    }

    user = health.user || null;
    if (user) {
      renderUserChip(user);
    }

    if (health.dbConnected) {
      dbReady = true;
      if (statusTag) {
        statusTag.textContent = 'Supabase Connected';
        statusTag.classList.add('is-live');
      }
      // Sync per-user settings from Postgres (cross-device) before badge refresh
      try {
        const sRes = await apiGet('/api/settings');
        if (sRes?.settings) {
          savePrefs({
            windowDays: sRes.settings.alertWindowDays,
            showHikeBanner: sRes.settings.showHikeBanner,
          });
        }
      } catch {
        // fallback to cached prefs
      }
      refreshRenewalBadge().catch(() => {});
    } else if (!health.dbConfigured) {
      if (statusTag) {
        statusTag.textContent = 'DB Setup Needed';
        statusTag.classList.add('is-warn');
      }
      renderSetupBanner(
        'Connect your Supabase database: paste your Transaction Pooler DATABASE_URL into .env, then restart open.bat.'
      );
    } else {
      if (statusTag) {
        statusTag.textContent = 'DB Offline';
        statusTag.classList.add('is-error');
      }
      renderSetupBanner(health.error || 'Unable to connect to Supabase Postgres.');
    }
  } catch (err) {
    if (statusTag) {
      statusTag.textContent = 'API Offline';
      statusTag.classList.add('is-error');
    }
    renderSetupBanner(err.message);
  }

  return { activeMonth, dbReady, user, getMonth: () => activeMonth };
}

function renderUserChip(user) {
  const footer = document.querySelector('.sidebar-footer');
  if (!footer || footer.querySelector('.user-chip')) return;

  const chip = document.createElement('div');
  chip.className = 'user-chip';

  const emailSpan = document.createElement('span');
  emailSpan.className = 'user-chip-email';
  emailSpan.textContent = user.email || 'Signed in';
  emailSpan.title = user.email || '';

  const signOutBtn = document.createElement('button');
  signOutBtn.type = 'button';
  signOutBtn.className = 'signout-btn';
  signOutBtn.textContent = 'Sign out';
  signOutBtn.addEventListener('click', handleSignOut);

  chip.append(emailSpan, signOutBtn);
  footer.appendChild(chip);
}

/**
 * Adds exact +100 / -100 stepping to every INR amount input (`input[name="amount"]`, `input[name="target"]`),
 * adding 100 to the existing value (e.g. 249 -> 349) instead of snapping to multiples of 100.
 */
function adjustAmountInput(input, delta) {
  const raw = String(input.value || '').trim();
  const current = raw === '' ? 0 : Number(raw);
  if (!Number.isFinite(current)) return;
  const next = Math.max(0, Math.round((current + delta) * 100) / 100);
  input.value = Number.isInteger(next) ? String(next) : next.toFixed(2);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function enhanceAmountInput(input) {
  const wrap = input.closest('.input-prefix-wrap');
  if (!wrap || wrap.classList.contains('has-stepper')) return;
  wrap.classList.add('has-stepper');

  const box = document.createElement('span');
  box.className = 'amount-stepper';

  const minusBtn = document.createElement('button');
  minusBtn.type = 'button';
  minusBtn.className = 'step-btn num';
  minusBtn.textContent = '−';
  minusBtn.title = 'Subtract ₹100';
  minusBtn.setAttribute('aria-label', 'Subtract 100 rupees');
  minusBtn.addEventListener('click', () => adjustAmountInput(input, -100));

  const plusBtn = document.createElement('button');
  plusBtn.type = 'button';
  plusBtn.className = 'step-btn num';
  plusBtn.textContent = '+100';
  plusBtn.title = 'Add ₹100 to existing amount';
  plusBtn.setAttribute('aria-label', 'Add 100 rupees to existing amount');
  plusBtn.addEventListener('click', () => adjustAmountInput(input, 100));

  box.append(minusBtn, plusBtn);
  wrap.appendChild(box);
}

let steppersInitialized = false;
function initAmountSteppers() {
  if (steppersInitialized) return;
  steppersInitialized = true;

  const selector = '.input-prefix-wrap input[type="number"]';
  document.querySelectorAll(selector).forEach(enhanceAmountInput);

  // Keyboard ArrowUp / ArrowDown also adds/subtracts exact 100 from current value
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
    if (!ev.target.matches?.(selector)) return;
    ev.preventDefault();
    adjustAmountInput(ev.target, ev.key === 'ArrowUp' ? 100 : -100);
  });

  // Automatically enhance dynamically rendered inputs (goal cards, subscription rows)
  const observer = new MutationObserver(() => {
    document.querySelectorAll(selector).forEach(enhanceAmountInput);
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

/**
 * Appends custom user-created categories into a <select> dropdown (deduplicated).
 */
export async function hydrateCategorySelect(selectEl, kind = 'expense') {
  if (!selectEl) return;
  try {
    const res = await apiGet('/api/categories');
    const existing = new Set(Array.from(selectEl.options).map((o) => o.textContent.trim().toLowerCase()));
    for (const c of res.categories || []) {
      if (c.kind !== 'both' && c.kind !== kind) continue;
      if (existing.has(c.name.trim().toLowerCase())) continue;
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = c.name;
      selectEl.appendChild(opt);
      existing.add(c.name.trim().toLowerCase());
    }
  } catch {
    // non-fatal
  }
}

export async function handleSignOut() {
  try {
    await apiPost('/api/auth/logout', {});
  } catch {
    // proceed to login regardless
  }
  window.location.replace('login.html');
}

export async function refreshRenewalBadge() {
  const badge = document.querySelector('.sidebar .nav-count');
  if (!badge) return;
  const { windowDays } = getPrefs();
  try {
    const alerts = await apiGet(`/api/alerts?windowDays=${windowDays}`);
    badge.textContent = String(alerts.upcomingCount);
    badge.title = `${alerts.upcomingCount} renewal(s) due in next ${windowDays} days`;
    badge.style.display = alerts.upcomingCount > 0 ? '' : 'none';
  } catch {
    // non-fatal
  }
}

export function renderSetupBanner(message) {
  const main = document.getElementById('main-content');
  if (!main || main.querySelector('[data-db-banner]')) return;
  const banner = document.createElement('div');
  banner.className = 'alert alert-warning';
  banner.setAttribute('role', 'alert');
  banner.setAttribute('data-db-banner', 'true');
  banner.innerHTML = `
    <div class="alert-content">
      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>
      <div>
        <p class="alert-title">Database connection required</p>
        <p class="alert-desc"></p>
      </div>
    </div>
  `;
  banner.querySelector('.alert-desc').textContent = message;
  const header = main.querySelector('.page-header');
  if (header && header.nextSibling) {
    main.insertBefore(banner, header.nextSibling);
  } else {
    main.prepend(banner);
  }
}

export function handleError(err, fallback = 'Something went wrong.') {
  const msg = err?.message || fallback;
  showToast(msg, 'error', 4800);
}
