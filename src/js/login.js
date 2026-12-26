import { apiGet, apiPost } from './api.js';

let mode = 'login';
let resetTokens = null;

function setMessage(text, type = 'error') {
  const el = document.getElementById('auth-message');
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = '';
    el.className = 'auth-message';
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.className = `auth-message is-${type}`;
}

function setMode(nextMode) {
  mode = nextMode;
  setMessage('');

  const heading = document.getElementById('auth-heading');
  const subtitle = document.getElementById('auth-subtitle');
  const submit = document.getElementById('auth-submit');
  const pwdField = document.getElementById('password-field');
  const emailField = document.getElementById('email-field');
  const pwd = document.getElementById('auth-password');
  const pwdLabel = document.getElementById('password-label');
  const hint = document.getElementById('password-hint');
  const tabs = document.getElementById('auth-tabs');
  const forgotBtn = document.getElementById('forgot-toggle');

  document.querySelectorAll('.auth-tab').forEach((btn) => {
    const active = btn.dataset.mode === nextMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  tabs.hidden = nextMode === 'forgot' || nextMode === 'reset';
  emailField.hidden = nextMode === 'reset';
  pwdField.hidden = nextMode === 'forgot';
  hint.hidden = nextMode !== 'signup' && nextMode !== 'reset';

  if (nextMode === 'signup') {
    heading.textContent = 'Create your private workspace';
    subtitle.textContent = 'Track your INR expenses, recurring bills, and savings goals separately from others.';
    pwdLabel.textContent = 'Password';
    submit.textContent = 'Create Account';
    pwd.setAttribute('autocomplete', 'new-password');
    forgotBtn.textContent = 'Already have an account? Sign in';
    forgotBtn.hidden = false;
  } else if (nextMode === 'forgot') {
    heading.textContent = 'Reset your password';
    subtitle.textContent = 'Enter your account email and we will send you a password reset link.';
    submit.textContent = 'Send Reset Link';
    forgotBtn.textContent = '← Back to Sign In';
    forgotBtn.hidden = false;
  } else if (nextMode === 'reset') {
    heading.textContent = 'Choose a new password';
    subtitle.textContent = 'Enter a new password (at least 8 characters) for your LedgerFlow account.';
    pwdLabel.textContent = 'New Password';
    submit.textContent = 'Update Password';
    pwd.setAttribute('autocomplete', 'new-password');
    forgotBtn.textContent = '← Back to Sign In';
    forgotBtn.hidden = false;
  } else {
    heading.textContent = 'Welcome back';
    subtitle.textContent = 'Sign in to access your private expense ledger and renewal alerts.';
    pwdLabel.textContent = 'Password';
    submit.textContent = 'Sign In';
    pwd.setAttribute('autocomplete', 'current-password');
    forgotBtn.textContent = 'Forgot password?';
    forgotBtn.hidden = false;
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  // Detect Supabase password-recovery redirect hash (#access_token=...&type=recovery)
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const accessToken = hashParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token');
  if (accessToken && (hashParams.get('type') === 'recovery' || window.location.search.includes('mode=reset'))) {
    resetTokens = { accessToken, refreshToken: refreshToken || undefined };
    setMode('reset');
  } else if (hashParams.get('type') === 'signup' || window.location.search.includes('confirmed=1')) {
    showMessage('Email confirmed! You can now sign in with your account.', 'ok');
    if (window.location.hash || window.location.search) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  } else {
    // If already signed in, jump straight to Dashboard
    try {
      const me = await apiGet('/api/auth/me');
      if (me?.authenticated) {
        window.location.replace('index.html');
        return;
      }
    } catch {
      // Expected when signed out
    }
  }

  document.querySelectorAll('.auth-tab').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  document.getElementById('forgot-toggle')?.addEventListener('click', () => {
    setMode(mode === 'login' ? 'forgot' : 'login');
  });

  const form = document.getElementById('auth-form');
  const submit = document.getElementById('auth-submit');

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    setMessage('');

    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;

    if (mode === 'forgot') {
      if (!email) {
        setMessage('Please enter your email address.', 'error');
        return;
      }
      submit.disabled = true;
      submit.textContent = 'Sending link…';
      try {
        const res = await apiPost('/api/auth/forgot-password', { email });
        setMessage(res.message || 'Check your email for a password reset link.', 'success');
      } catch (err) {
        setMessage(err?.message || 'Could not send reset link.', 'error');
      } finally {
        submit.disabled = false;
        submit.textContent = 'Send Reset Link';
      }
      return;
    }

    if (mode === 'reset') {
      if (!password || password.length < 8) {
        setMessage('New password must be at least 8 characters long.', 'error');
        return;
      }
      if (!resetTokens?.accessToken) {
        setMessage('Reset token missing. Request a new reset link.', 'error');
        return;
      }
      submit.disabled = true;
      submit.textContent = 'Updating password…';
      try {
        await apiPost('/api/auth/reset-password', {
          accessToken: resetTokens.accessToken,
          refreshToken: resetTokens.refreshToken,
          password,
        });
        window.location.replace('index.html');
      } catch (err) {
        setMessage(err?.message || 'Could not update password.', 'error');
        submit.disabled = false;
        submit.textContent = 'Update Password';
      }
      return;
    }

    if (!email || !password) {
      setMessage('Please enter both your email address and password.', 'error');
      return;
    }
    if (mode === 'signup' && password.length < 8) {
      setMessage('Password must be at least 8 characters long.', 'error');
      return;
    }

    submit.disabled = true;
    submit.textContent = mode === 'signup' ? 'Creating account…' : 'Signing in…';

    try {
      if (mode === 'signup') {
        const res = await apiPost('/api/auth/signup', { email, password });
        if (res.needsEmailConfirm) {
          setMessage(
            res.message ||
              'Account created! Check your email inbox to confirm your account, then sign in.',
            'success'
          );
          submit.disabled = false;
          submit.textContent = 'Create Account';
          return;
        }
        window.location.replace('index.html');
      } else {
        await apiPost('/api/auth/login', { email, password });
        window.location.replace('index.html');
      }
    } catch (err) {
      setMessage(err?.message || 'Authentication failed. Please try again.', 'error');
      submit.disabled = false;
      submit.textContent = mode === 'signup' ? 'Create Account' : 'Sign In';
    }
  });
});
