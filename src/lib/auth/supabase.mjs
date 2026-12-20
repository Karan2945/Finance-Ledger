import { createClient } from '@supabase/supabase-js';

export const ACCESS_COOKIE = 'lf_access_token';
export const REFRESH_COOKIE = 'lf_refresh_token';

const DEFAULT_SUPABASE_URL = 'https://qzojspcbmdyhwdexffbz.supabase.co';
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_W3FjopIZjg3PSw2m8r2Pnw_82DRZmpf';

function getSupabaseUrl() {
  return (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).trim();
}

function getSupabasePublishableKey() {
  return (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_PUBLISHABLE_KEY
  ).trim();
}

export function isAuthConfigured() {
  return Boolean(getSupabaseUrl() && getSupabasePublishableKey());
}

/**
 * Stateless Supabase Auth client (never persists sessions across requests).
 */
export function getSupabaseAuthClient() {
  const url = getSupabaseUrl();
  const key = getSupabasePublishableKey();

  if (!url || !key) {
    const err = new Error('Supabase Auth is not configured.');
    err.status = 503;
    err.code = 'AUTH_NOT_CONFIGURED';
    throw err;
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * User-scoped Supabase client enforcing Postgres RLS policies via the verified JWT.
 */
export function getUserSupabaseClient(accessToken) {
  return createClient(getSupabaseUrl(), getSupabasePublishableKey(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

function cookieBaseOptions(req) {
  const isSecure = Boolean(
    process.env.VERCEL || req.secure || req.headers['x-forwarded-proto'] === 'https'
  );
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    path: '/',
  };
}

export function setSessionCookies(req, res, session) {
  if (!session?.access_token) return;
  const base = cookieBaseOptions(req);
  const accessMaxAge = Math.max(60, Number(session.expires_in) || 3600) * 1000;

  res.cookie(ACCESS_COOKIE, session.access_token, {
    ...base,
    maxAge: accessMaxAge,
  });

  if (session.refresh_token) {
    res.cookie(REFRESH_COOKIE, session.refresh_token, {
      ...base,
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }
}

export function clearSessionCookies(req, res) {
  const base = cookieBaseOptions(req);
  res.clearCookie(ACCESS_COOKIE, base);
  res.clearCookie(REFRESH_COOKIE, base);
}

/**
 * Validates the current user from HttpOnly cookies, refreshing automatically when needed.
 * Returns { id, email, accessToken } or null.
 */
export async function resolveSessionUser(req, res) {
  if (!isAuthConfigured()) return null;

  const accessToken = req.cookies?.[ACCESS_COOKIE];
  const refreshToken = req.cookies?.[REFRESH_COOKIE];
  if (!accessToken && !refreshToken) return null;

  const supabase = getSupabaseAuthClient();

  if (accessToken) {
    const { data, error } = await supabase.auth.getUser(accessToken);
    if (!error && data?.user) {
      return { id: data.user.id, email: data.user.email || '', accessToken };
    }
  }

  if (refreshToken) {
    const { data, error } = await supabase.auth.refreshSession({
      refresh_token: refreshToken,
    });
    if (!error && data?.session && data?.user) {
      setSessionCookies(req, res, data.session);
      return {
        id: data.user.id,
        email: data.user.email || '',
        accessToken: data.session.access_token,
      };
    }
  }

  clearSessionCookies(req, res);
  return null;
}

export function requireAuth(req, res, next) {
  resolveSessionUser(req, res)
    .then((user) => {
      if (!user) {
        return res.status(401).json({
          error: 'Please sign in to access your finance tracker.',
          code: 'UNAUTHORIZED',
        });
      }
      req.user = { id: user.id, email: user.email };
      req.accessToken = user.accessToken;
      return next();
    })
    .catch((err) => next(err));
}
