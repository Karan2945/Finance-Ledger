import crypto from 'node:crypto';
import { Router } from 'express';
import { eq, sql } from 'drizzle-orm';
import { getDb, isDatabaseConfigured, DatabaseConfigError } from '../db/client.mjs';
import { subscriptions } from '../db/schema.mjs';
import {
  adjustGoalSaved,
  deleteCategory,
  deleteExpense,
  deleteGoal,
  deleteSubscription,
  findExistingDedupeKeys,
  getBackendMode,
  getExpenseById,
  getSubscriptionById,
  getUserSettings,
  hasAnyUserData,
  insertCategory,
  insertExpense,
  insertExpensesIgnoreDuplicates,
  insertGoal,
  insertSubscription,
  listCategories,
  listExpenses,
  listGoalContributions,
  listGoals,
  listSubscriptionHistory,
  listSubscriptions,
  recordGoalContribution,
  recordSubscriptionPrice,
  seedUserDemo,
  updateExpense,
  updateGoal,
  updateSubscription,
  upsertUserSettings,
} from '../db/repo.mjs';
import {
  clearSessionCookies,
  getSupabaseAuthClient,
  getUserSupabaseClient,
  isAuthConfigured,
  requireAuth,
  resolveSessionUser,
  setSessionCookies,
} from '../lib/auth/supabase.mjs';
import {
  annualizedPaise,
  computeInitialNextBillingDate,
  lastDayOfMonth,
  monthlyEquivalentPaise,
  parseMonthKey,
  rolloverBillingDate,
  todayIsoIST,
} from '../lib/billing/dates.mjs';
import { buildAlerts, decorateSubscription } from '../lib/alerts/alerts.mjs';
import { computeAnalytics } from '../lib/analytics/calc.mjs';
import { buildUserDemoData } from '../lib/demo/seed-user.mjs';
import {
  buildExpensesCsv,
  buildSubscriptionsCsv,
  computeExpenseDedupeKey,
  parseExpenseImport,
} from '../lib/import-export/io.mjs';
import {
  adjustGoalSchema,
  createCategorySchema,
  createExpenseSchema,
  createGoalSchema,
  createSubscriptionSchema,
  forgotPasswordSchema,
  importPayloadSchema,
  loginSchema,
  monthKeySchema,
  resetPasswordSchema,
  signupSchema,
  updateExpenseSchema,
  updateGoalSchema,
  updateSettingsSchema,
  updateSubscriptionSchema,
  uuidSchema,
} from '../lib/validation/schemas.mjs';

const router = Router();

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function userCtx(req) {
  return { userId: req.user.id, accessToken: req.accessToken };
}

function getRequestOrigin(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'ledgerflow-finance-tracker.vercel.app')
    .split(',')[0]
    .trim();
  return `${proto}://${host}`;
}

function sendZodError(res, zodError) {
  const details = zodError.issues.map((i) => ({
    path: i.path.join('.'),
    message: i.message,
  }));
  return res.status(400).json({
    error: details[0]?.message || 'Validation failed',
    code: 'VALIDATION_ERROR',
    details,
  });
}

function parseWindowDays(raw) {
  const n = Number(raw);
  if ([3, 7, 14, 30].includes(n)) return n;
  return 7;
}

function computeGoalMeta(goal, today = todayIsoIST()) {
  const targetPaise = Number(goal.targetPaise);
  const savedPaise = Number(goal.savedPaise);
  const remainingPaise = Math.max(0, targetPaise - savedPaise);
  const pct = targetPaise > 0 ? Math.min(100, Math.round((savedPaise / targetPaise) * 100)) : 0;

  let monthlyPacePaise = null;
  if (goal.targetDate && remainingPaise > 0) {
    const [ty, tm, td] = goal.targetDate.split('-').map(Number);
    const [cy, cm, cd] = today.split('-').map(Number);
    const diffDays = (Date.UTC(ty, tm - 1, td) - Date.UTC(cy, cm - 1, cd)) / 86400000;
    const monthsLeft = Math.max(1, Math.ceil(diffDays / 30.4375));
    monthlyPacePaise = Math.ceil(remainingPaise / monthsLeft);
  }

  return {
    id: goal.id,
    name: goal.name,
    targetPaise,
    savedPaise,
    remainingPaise,
    pct,
    monthlyPacePaise,
    targetDate: goal.targetDate,
    createdAt: goal.createdAt,
  };
}

function monthRange(monthKey) {
  const { year, month } = parseMonthKey(monthKey);
  const start = `${monthKey}-01`;
  const end = `${monthKey}-${String(lastDayOfMonth(year, month)).padStart(2, '0')}`;
  return { start, end };
}

/* -------------------------------------------------------------------------- */
/* Public Health & Auth Endpoints                                             */
/* -------------------------------------------------------------------------- */
router.get(
  '/health',
  asyncHandler(async (req, res) => {
    const today = todayIsoIST();
    const dbConfigured = isDatabaseConfigured();
    const authConfigured = isAuthConfigured();
    const backendMode = getBackendMode();

    let dbConnected = false;
    let dbErrorCode = null;
    if (dbConfigured) {
      try {
        const db = getDb();
        await db.execute(sql`select 1`);
        dbConnected = true;
      } catch (err) {
        dbConnected = false;
        dbErrorCode = err?.code || err?.cause?.code || err?.name || 'ERR_UNKNOWN';
      }
    }

    const session = authConfigured ? await resolveSessionUser(req, res) : null;
    const user = session ? { id: session.id, email: session.email } : null;

    return res.status(!dbConfigured || !dbConnected ? 503 : 200).json({
      ok: dbConfigured && dbConnected,
      dbConfigured,
      dbConnected,
      backendMode,
      authConfigured,
      authenticated: Boolean(user),
      user,
      today,
      ...(!dbConfigured
        ? { message: 'DATABASE_URL not set in .env yet.' }
        : !dbConnected
          ? { error: 'Unable to connect to Postgres via Drizzle. Verify DATABASE_URL.', dbErrorCode }
          : {}),
    });
  })
);

router.get(
  '/auth/me',
  asyncHandler(async (req, res) => {
    if (!isAuthConfigured()) {
      return res.status(503).json({
        error: 'Supabase Auth is not configured on the server.',
        code: 'AUTH_NOT_CONFIGURED',
      });
    }
    const session = await resolveSessionUser(req, res);
    if (!session) {
      return res.status(401).json({
        error: 'Not signed in',
        code: 'UNAUTHORIZED',
      });
    }
    return res.json({ authenticated: true, user: { id: session.id, email: session.email } });
  })
);

router.post(
  '/auth/signup',
  asyncHandler(async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);

    const supabase = getSupabaseAuthClient();
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        emailRedirectTo: `${getRequestOrigin(req)}/login?confirmed=1`,
      },
    });

    if (error) {
      return res.status(error.status === 429 ? 429 : 400).json({
        error: error.message || 'Could not create account.',
        code: 'SIGNUP_FAILED',
      });
    }

    if (data.session) {
      setSessionCookies(req, res, data.session);
      return res.status(201).json({
        user: { id: data.user.id, email: data.user.email || '' },
        needsEmailConfirm: false,
      });
    }

    return res.status(201).json({
      user: data.user ? { id: data.user.id, email: data.user.email || '' } : null,
      needsEmailConfirm: true,
      message:
        'Account created! Please check your email inbox to confirm your address before signing in.',
    });
  })
);

router.post(
  '/auth/login',
  asyncHandler(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);

    const supabase = getSupabaseAuthClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });

    if (error || !data?.session) {
      return res.status(401).json({
        error: error?.message || 'Invalid email or password.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    setSessionCookies(req, res, data.session);
    return res.json({
      user: { id: data.user.id, email: data.user.email || '' },
    });
  })
);

router.post(
  '/auth/logout',
  asyncHandler(async (req, res) => {
    clearSessionCookies(req, res);
    return res.json({ ok: true });
  })
);

router.post(
  '/auth/forgot-password',
  asyncHandler(async (req, res) => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);

    const supabase = getSupabaseAuthClient();
    const redirectTo = `${getRequestOrigin(req)}/src/html/login.html?mode=reset`;

    await supabase.auth.resetPasswordForEmail(parsed.data.email, { redirectTo });
    // Always return generic success message to prevent email enumeration
    return res.json({
      ok: true,
      message: 'If an account matches that email, a password reset link has been sent.',
    });
  })
);

router.post(
  '/auth/reset-password',
  asyncHandler(async (req, res) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);

    const supabase = getSupabaseAuthClient();
    const { data: sessionData, error: sessionErr } = await supabase.auth.setSession({
      access_token: parsed.data.accessToken,
      refresh_token: parsed.data.refreshToken || parsed.data.accessToken,
    });
    if (sessionErr || !sessionData?.user) {
      return res.status(401).json({
        error: 'Reset link is invalid or expired. Request a new password reset email.',
        code: 'INVALID_RESET_TOKEN',
      });
    }

    const { error: updateErr } = await supabase.auth.updateUser({
      password: parsed.data.password,
    });
    if (updateErr) {
      return res.status(400).json({
        error: updateErr.message || 'Could not update password.',
        code: 'RESET_FAILED',
      });
    }

    if (sessionData.session) {
      setSessionCookies(req, res, sessionData.session);
    }
    return res.json({
      ok: true,
      user: { id: sessionData.user.id, email: sessionData.user.email || '' },
    });
  })
);

/* -------------------------------------------------------------------------- */
/* Scheduled Billing Rollover (Vercel Schedules — CRON_SECRET protected)      */
/* -------------------------------------------------------------------------- */
router.post(
  '/schedules/rollover',
  asyncHandler(async (req, res) => {
    const secret = process.env.CRON_SECRET?.trim();
    if (secret) {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${secret}`) {
        return res.status(401).json({ error: 'Unauthorized', code: 'UNAUTHORIZED' });
      }
    } else if (process.env.VERCEL) {
      return res.status(403).json({
        error: 'CRON_SECRET must be configured in Vercel environment variables.',
        code: 'CRON_SECRET_MISSING',
      });
    }

    if (!isDatabaseConfigured()) {
      return res.status(503).json({
        error: 'DATABASE_URL required for cross-user scheduled rollover.',
        code: 'DB_NOT_CONFIGURED',
      });
    }

    const db = getDb();
    const today = todayIsoIST();
    const activeSubs = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.active, true));

    const updatedIds = [];
    for (const sub of activeSubs) {
      if (sub.nextBillingDate < today) {
        const nextDate = rolloverBillingDate(
          sub.nextBillingDate,
          sub.cadence,
          sub.billingAnchorDay,
          today
        );
        await db
          .update(subscriptions)
          .set({ nextBillingDate: nextDate })
          .where(eq(subscriptions.id, sub.id));
        updatedIds.push({ id: sub.id, name: sub.name, from: sub.nextBillingDate, to: nextDate });
      }
    }

    return res.json({ today, rolledOverCount: updatedIds.length, updated: updatedIds });
  })
);

/* -------------------------------------------------------------------------- */
/* Authenticated User Routes (strictly isolated per user)                     */
/* -------------------------------------------------------------------------- */
router.use(requireAuth);

router.post(
  '/demo/seed',
  asyncHandler(async (req, res) => {
    const ctx = userCtx(req);
    if (await hasAnyUserData(ctx)) {
      return res.status(409).json({
        error: 'Your account already contains entries. Demo data only loads into an empty account.',
        code: 'ACCOUNT_NOT_EMPTY',
      });
    }

    const seed = buildUserDemoData(ctx.userId);
    await seedUserDemo(ctx, seed);

    return res.status(201).json({
      seeded: true,
      expenses: seed.expenseSeed.length,
      subscriptions: seed.subscriptionSeed.length,
      goals: seed.goalSeed.length,
    });
  })
);

/* Expenses */
router.get(
  '/expenses',
  asyncHandler(async (req, res) => {
    const monthParam = req.query.month ? String(req.query.month) : null;
    let start;
    let end;
    if (monthParam && monthParam !== 'all') {
      const parsed = monthKeySchema.safeParse(monthParam);
      if (!parsed.success) return sendZodError(res, parsed.error);
      ({ start, end } = monthRange(parsed.data));
    }

    const rows = await listExpenses(userCtx(req), {
      start,
      end,
      category: req.query.category ? String(req.query.category).trim() : '',
      paymentMode: req.query.paymentMode ? String(req.query.paymentMode).trim() : '',
      q: req.query.q ? String(req.query.q).trim() : '',
      sort: String(req.query.sort || 'newest'),
      limit: Math.min(Math.max(Number(req.query.limit) || 500, 1), 500),
    });

    const totalPaise = rows.reduce((sum, r) => sum + r.amountPaise, 0);
    return res.json({
      month: monthParam || 'all',
      count: rows.length,
      totalPaise,
      expenses: rows,
    });
  })
);

router.post(
  '/expenses',
  asyncHandler(async (req, res) => {
    const parsed = createExpenseSchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);

    const data = parsed.data;
    const dedupeKey = computeExpenseDedupeKey({
      title: data.title,
      amountPaise: data.amountPaise,
      spentAt: data.spentAt,
      paymentMode: data.paymentMode,
    });

    try {
      const inserted = await insertExpense(userCtx(req), {
        title: data.title,
        amountPaise: data.amountPaise,
        category: data.category,
        spentAt: data.spentAt,
        paymentMode: data.paymentMode,
        notes: data.notes || null,
        dedupeKey,
      });
      return res.status(201).json({ expense: inserted });
    } catch (err) {
      if (err?.code === '23505' || err?.cause?.code === '23505') {
        return res.status(409).json({
          error: 'An identical expense already exists for that date and amount.',
          code: 'DUPLICATE_EXPENSE',
        });
      }
      throw err;
    }
  })
);

router.patch(
  '/expenses/:id',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);
    const bodyCheck = updateExpenseSchema.safeParse(req.body);
    if (!bodyCheck.success) return sendZodError(res, bodyCheck.error);

    const ctx = userCtx(req);
    const existing = await getExpenseById(ctx, idCheck.data);
    if (!existing) {
      return res.status(404).json({ error: 'Expense not found', code: 'NOT_FOUND' });
    }

    const patch = { ...bodyCheck.data };
    if (patch.notes === '') patch.notes = null;

    if (existing.dedupeKey && existing.dedupeKey.startsWith('sha256:')) {
      patch.dedupeKey = computeExpenseDedupeKey({
        title: patch.title ?? existing.title,
        amountPaise: patch.amountPaise ?? existing.amountPaise,
        spentAt: patch.spentAt ?? existing.spentAt,
        paymentMode: patch.paymentMode ?? existing.paymentMode,
      });
    }

    const updated = await updateExpense(ctx, idCheck.data, patch);
    return res.json({ expense: updated });
  })
);

router.delete(
  '/expenses/:id',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);

    const ctx = userCtx(req);
    const deleted = await deleteExpense(ctx, idCheck.data);
    if (!deleted) {
      return res.status(404).json({ error: 'Expense not found', code: 'NOT_FOUND' });
    }
    if (deleted.receiptPath && ctx.accessToken) {
      const sb = getUserSupabaseClient(ctx.accessToken);
      await sb.storage.from('receipts').remove([deleted.receiptPath]).catch(() => {});
    }
    return res.json({ deleted: true, id: deleted.id });
  })
);

function detectReceiptType(buf) {
  if (!buf || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  // PDF: %PDF-
  if (buf.toString('ascii', 0, 5) === '%PDF-') {
    return { mime: 'application/pdf', ext: 'pdf' };
  }
  return null;
}

const MAX_RECEIPT_BYTES = 2_500_000; // 2.5 MB decoded (~3.33 MB base64, safely under Vercel 4.5 MB limit)

router.post(
  '/expenses/:id/receipt',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);

    const ctx = userCtx(req);
    const existing = await getExpenseById(ctx, idCheck.data);
    if (!existing) {
      return res.status(404).json({ error: 'Expense not found', code: 'NOT_FOUND' });
    }

    const dataBase64 = String(req.body?.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
    if (!dataBase64) {
      return res.status(400).json({ error: 'Receipt file data is required.', code: 'MISSING_FILE' });
    }

    const buf = Buffer.from(dataBase64, 'base64');
    if (buf.length === 0 || buf.length > MAX_RECEIPT_BYTES) {
      return res.status(400).json({
        error: 'Receipt file must be under 2.5 MB.',
        code: 'FILE_TOO_LARGE',
      });
    }

    const detected = detectReceiptType(buf);
    if (!detected) {
      return res.status(400).json({
        error: 'Only valid JPG, PNG, WebP images or PDF receipts are allowed.',
        code: 'UNSUPPORTED_FILE_TYPE',
      });
    }

    const sb = getUserSupabaseClient(ctx.accessToken);
    const newPath = `${ctx.userId}/${idCheck.data}-${crypto.randomUUID()}.${detected.ext}`;

    const { error: uploadErr } = await sb.storage
      .from('receipts')
      .upload(newPath, buf, {
        contentType: detected.mime,
        upsert: false,
      });

    if (uploadErr) {
      return res.status(500).json({
        error: uploadErr.message || 'Could not upload receipt.',
        code: 'UPLOAD_FAILED',
      });
    }

    if (existing.receiptPath) {
      await sb.storage.from('receipts').remove([existing.receiptPath]).catch(() => {});
    }

    const updated = await updateExpense(ctx, idCheck.data, { receiptPath: newPath });
    return res.status(201).json({ expense: updated, mime: detected.mime });
  })
);

router.get(
  '/expenses/:id/receipt',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);

    const ctx = userCtx(req);
    const existing = await getExpenseById(ctx, idCheck.data);
    if (!existing) {
      return res.status(404).json({ error: 'Expense not found', code: 'NOT_FOUND' });
    }
    if (!existing.receiptPath) {
      return res.status(404).json({ error: 'No receipt attached to this expense.', code: 'NO_RECEIPT' });
    }

    const sb = getUserSupabaseClient(ctx.accessToken);
    const { data, error } = await sb.storage
      .from('receipts')
      .createSignedUrl(existing.receiptPath, 300);

    if (error || !data?.signedUrl) {
      return res.status(500).json({
        error: 'Could not generate secure receipt link.',
        code: 'SIGNED_URL_FAILED',
      });
    }

    const isPdf = existing.receiptPath.toLowerCase().endsWith('.pdf');
    return res.json({
      url: data.signedUrl,
      isPdf,
      expiresIn: 300,
    });
  })
);

router.delete(
  '/expenses/:id/receipt',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);

    const ctx = userCtx(req);
    const existing = await getExpenseById(ctx, idCheck.data);
    if (!existing) {
      return res.status(404).json({ error: 'Expense not found', code: 'NOT_FOUND' });
    }

    if (existing.receiptPath) {
      const sb = getUserSupabaseClient(ctx.accessToken);
      await sb.storage.from('receipts').remove([existing.receiptPath]).catch(() => {});
    }
    const updated = await updateExpense(ctx, idCheck.data, { receiptPath: null });
    return res.json({ expense: updated });
  })
);

async function ensureUserRollover(ctx, rows, today) {
  const updated = [];
  for (const sub of rows) {
    if (sub.active && sub.nextBillingDate < today) {
      const nextDate = rolloverBillingDate(
        sub.nextBillingDate,
        sub.cadence,
        sub.billingAnchorDay,
        today
      );
      const patched = await updateSubscription(ctx, sub.id, { nextBillingDate: nextDate });
      updated.push(patched || { ...sub, nextBillingDate: nextDate });
    } else {
      updated.push(sub);
    }
  }
  return updated;
}

/* Subscriptions */
router.get(
  '/subscriptions',
  asyncHandler(async (req, res) => {
    const ctx = userCtx(req);
    const windowDays = parseWindowDays(req.query.windowDays);
    const filter = String(req.query.filter || 'all');
    const today = todayIsoIST();

    const rawRows = await listSubscriptions(ctx);
    const rows = await ensureUserRollover(ctx, rawRows, today);
    const decorated = rows.map((r) => decorateSubscription(r, { today, windowDays }));
    const activeSubs = decorated.filter((s) => s.active);
    const pausedSubs = decorated.filter((s) => !s.active);
    const soonSubs = activeSubs.filter((s) => s.renewingSoon || s.overdue);
    const hikeSubs = activeSubs.filter((s) => s.priceHike.hasHike);

    const monthlyBurnPaise = activeSubs.reduce(
      (sum, s) => sum + monthlyEquivalentPaise(s.amountPaise, s.cadence),
      0
    );
    const annualizedPaiseTotal = activeSubs.reduce(
      (sum, s) => sum + annualizedPaise(s.amountPaise, s.cadence),
      0
    );
    const upcomingTotalPaise = soonSubs.reduce((sum, s) => sum + s.amountPaise, 0);
    const totalHikeDiffPaise = hikeSubs.reduce((sum, s) => sum + s.priceHike.diffPaise, 0);

    let filtered = decorated;
    if (filter === 'active') filtered = activeSubs;
    else if (filter === 'soon') filtered = soonSubs;
    else if (filter === 'hikes') filtered = hikeSubs;
    else if (filter === 'paused') filtered = pausedSubs;

    return res.json({
      today,
      windowDays,
      filter,
      summary: {
        activeCount: activeSubs.length,
        pausedCount: pausedSubs.length,
        soonCount: soonSubs.length,
        hikeCount: hikeSubs.length,
        monthlyBurnPaise,
        annualizedPaise: annualizedPaiseTotal,
        upcomingTotalPaise,
        totalHikeDiffPaise,
      },
      subscriptions: filtered,
    });
  })
);

router.post(
  '/subscriptions',
  asyncHandler(async (req, res) => {
    const parsed = createSubscriptionSchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);

    const data = parsed.data;
    const today = todayIsoIST();
    const nextBillingDate =
      data.nextBillingDate ||
      computeInitialNextBillingDate(data.billingAnchorDay, data.cadence, today);

    const ctx = userCtx(req);
    const inserted = await insertSubscription(ctx, {
      name: data.name,
      amountPaise: data.amountPaise,
      previousAmountPaise: data.amountPaise,
      cadence: data.cadence,
      billingAnchorDay: data.billingAnchorDay,
      autoRenew: data.autoRenew,
      nextBillingDate,
      active: data.active,
      category: data.category,
    });

    await recordSubscriptionPrice(ctx, {
      subscriptionId: inserted.id,
      amountPaise: inserted.amountPaise,
      effectiveDate: today,
      note: 'Initial rate',
    }).catch(() => {});

    return res.status(201).json({ subscription: decorateSubscription(inserted, { today }) });
  })
);

router.patch(
  '/subscriptions/:id',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);
    const bodyCheck = updateSubscriptionSchema.safeParse(req.body);
    if (!bodyCheck.success) return sendZodError(res, bodyCheck.error);

    const ctx = userCtx(req);
    const existing = await getSubscriptionById(ctx, idCheck.data);
    if (!existing) {
      return res.status(404).json({ error: 'Subscription not found', code: 'NOT_FOUND' });
    }

    const data = bodyCheck.data;
    const today = todayIsoIST();
    const patch = { ...data };

    if (data.amountPaise !== undefined && data.amountPaise !== existing.amountPaise) {
      patch.previousAmountPaise = existing.amountPaise;
    }

    if (
      !data.nextBillingDate &&
      (data.billingAnchorDay !== undefined || data.cadence !== undefined)
    ) {
      patch.nextBillingDate = computeInitialNextBillingDate(
        data.billingAnchorDay ?? existing.billingAnchorDay,
        data.cadence ?? existing.cadence,
        today
      );
    }

    const updated = await updateSubscription(ctx, idCheck.data, patch);
    if (data.amountPaise !== undefined && data.amountPaise !== existing.amountPaise) {
      await recordSubscriptionPrice(ctx, {
        subscriptionId: updated.id,
        amountPaise: updated.amountPaise,
        effectiveDate: today,
        note:
          updated.amountPaise > existing.amountPaise
            ? `Price hike from ₹${(existing.amountPaise / 100).toFixed(2)}`
            : `Price reduced from ₹${(existing.amountPaise / 100).toFixed(2)}`,
      }).catch(() => {});
    }
    return res.json({ subscription: decorateSubscription(updated, { today }) });
  })
);

router.get(
  '/subscriptions/:id/history',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);
    const ctx = userCtx(req);
    const sub = await getSubscriptionById(ctx, idCheck.data);
    if (!sub) {
      return res.status(404).json({ error: 'Subscription not found', code: 'NOT_FOUND' });
    }
    const history = await listSubscriptionHistory(ctx, idCheck.data);
    return res.json({ subscriptionId: idCheck.data, history });
  })
);

router.delete(
  '/subscriptions/:id',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);

    const deleted = await deleteSubscription(userCtx(req), idCheck.data);
    if (!deleted) {
      return res.status(404).json({ error: 'Subscription not found', code: 'NOT_FOUND' });
    }
    return res.json({ deleted: true, id: deleted.id });
  })
);

/* Savings Goals */
router.get(
  '/goals',
  asyncHandler(async (req, res) => {
    const today = todayIsoIST();
    const rows = await listGoals(userCtx(req));
    const goals = rows.map((g) => computeGoalMeta(g, today));
    const totalTargetPaise = goals.reduce((s, g) => s + g.targetPaise, 0);
    const totalSavedPaise = goals.reduce((s, g) => s + g.savedPaise, 0);
    const totalRemainingPaise = Math.max(0, totalTargetPaise - totalSavedPaise);
    const overallPct =
      totalTargetPaise > 0 ? Math.min(100, Math.round((totalSavedPaise / totalTargetPaise) * 100)) : 0;

    return res.json({
      summary: {
        count: goals.length,
        totalTargetPaise,
        totalSavedPaise,
        totalRemainingPaise,
        overallPct,
      },
      goals,
    });
  })
);

router.post(
  '/goals',
  asyncHandler(async (req, res) => {
    const parsed = createGoalSchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);

    const inserted = await insertGoal(userCtx(req), {
      name: parsed.data.name,
      targetPaise: parsed.data.targetPaise,
      savedPaise: parsed.data.savedPaise,
      targetDate: parsed.data.targetDate || null,
    });

    return res.status(201).json({ goal: computeGoalMeta(inserted) });
  })
);

router.patch(
  '/goals/:id',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);
    const bodyCheck = updateGoalSchema.safeParse(req.body);
    if (!bodyCheck.success) return sendZodError(res, bodyCheck.error);

    const updated = await updateGoal(userCtx(req), idCheck.data, bodyCheck.data);
    if (!updated) {
      return res.status(404).json({ error: 'Savings goal not found', code: 'NOT_FOUND' });
    }
    return res.json({ goal: computeGoalMeta(updated) });
  })
);

router.post(
  '/goals/:id/adjust',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);
    const bodyCheck = adjustGoalSchema.safeParse(req.body);
    if (!bodyCheck.success) return sendZodError(res, bodyCheck.error);

    const ctx = userCtx(req);
    const result = await adjustGoalSaved(ctx, idCheck.data, bodyCheck.data.deltaPaise);
    if (result.missing) {
      return res.status(404).json({ error: 'Savings goal not found', code: 'NOT_FOUND' });
    }
    if (result.insufficient) {
      return res.status(400).json({
        error: 'Cannot withdraw more than the current saved amount.',
        code: 'INSUFFICIENT_FUNDS',
      });
    }
    await recordGoalContribution(ctx, {
      goalId: idCheck.data,
      deltaPaise: bodyCheck.data.deltaPaise,
      contributedAt: todayIsoIST(),
      note: bodyCheck.data.deltaPaise > 0 ? 'Deposit' : 'Withdrawal',
    }).catch(() => {});
    return res.json({ goal: computeGoalMeta(result.row) });
  })
);

router.get(
  '/goals/:id/contributions',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);
    const contributions = await listGoalContributions(userCtx(req), idCheck.data);
    return res.json({ goalId: idCheck.data, contributions });
  })
);

router.delete(
  '/goals/:id',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);

    const deleted = await deleteGoal(userCtx(req), idCheck.data);
    if (!deleted) {
      return res.status(404).json({ error: 'Savings goal not found', code: 'NOT_FOUND' });
    }
    return res.json({ deleted: true, id: deleted.id });
  })
);

/* Settings & Custom Categories */
router.get(
  '/settings',
  asyncHandler(async (req, res) => {
    const settings = await getUserSettings(userCtx(req));
    return res.json({ settings });
  })
);

router.patch(
  '/settings',
  asyncHandler(async (req, res) => {
    const parsed = updateSettingsSchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);
    const settings = await upsertUserSettings(userCtx(req), parsed.data);
    return res.json({ settings });
  })
);

router.get(
  '/categories',
  asyncHandler(async (req, res) => {
    const rows = await listCategories(userCtx(req));
    return res.json({ categories: rows });
  })
);

router.post(
  '/categories',
  asyncHandler(async (req, res) => {
    const parsed = createCategorySchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);
    try {
      const category = await insertCategory(userCtx(req), parsed.data);
      return res.status(201).json({ category });
    } catch (err) {
      if (err?.code === '23505' || err?.cause?.code === '23505') {
        return res.status(409).json({
          error: 'A category with that name already exists.',
          code: 'DUPLICATE_CATEGORY',
        });
      }
      throw err;
    }
  })
);

router.delete(
  '/categories/:id',
  asyncHandler(async (req, res) => {
    const idCheck = uuidSchema.safeParse(req.params.id);
    if (!idCheck.success) return sendZodError(res, idCheck.error);
    const deleted = await deleteCategory(userCtx(req), idCheck.data);
    if (!deleted) {
      return res.status(404).json({ error: 'Category not found', code: 'NOT_FOUND' });
    }
    return res.json({ deleted: true, id: idCheck.data });
  })
);

/* Alerts & Analytics */
router.get(
  '/alerts',
  asyncHandler(async (req, res) => {
    const ctx = userCtx(req);
    const windowDays = parseWindowDays(req.query.windowDays);
    const today = todayIsoIST();
    const rawSubs = await listSubscriptions(ctx);
    const subRows = await ensureUserRollover(ctx, rawSubs, today);
    return res.json(buildAlerts(subRows, { today, windowDays }));
  })
);

router.get(
  '/analytics',
  asyncHandler(async (req, res) => {
    const today = todayIsoIST();
    const monthParam = req.query.month ? String(req.query.month) : today.slice(0, 7);
    const monthCheck = monthKeySchema.safeParse(monthParam);
    if (!monthCheck.success) return sendZodError(res, monthCheck.error);

    const rangeMonths = [3, 6, 12].includes(Number(req.query.range)) ? Number(req.query.range) : 6;
    const windowDays = parseWindowDays(req.query.windowDays);
    const ctx = userCtx(req);

    const [expRows, subRows, goalRows] = await Promise.all([
      listExpenses(ctx, { limit: 500 }),
      listSubscriptions(ctx),
      listGoals(ctx),
    ]);

    const analytics = computeAnalytics({
      expenses: expRows,
      subscriptions: subRows,
      goals: goalRows,
      month: monthCheck.data,
      rangeMonths,
      today,
    });

    const alerts = buildAlerts(subRows, { today, windowDays });
    const recentExpenses = expRows
      .filter((e) => String(e.spentAt).slice(0, 7) === monthCheck.data)
      .slice(0, 5);

    return res.json({ ...analytics, alerts, recentExpenses });
  })
);

/* Import / Export */
router.post(
  '/import-export/import',
  asyncHandler(async (req, res) => {
    const parsed = importPayloadSchema.safeParse(req.body);
    if (!parsed.success) return sendZodError(res, parsed.error);

    let batch;
    try {
      batch = parseExpenseImport({
        format: parsed.data.format,
        content: parsed.data.content,
      });
    } catch (err) {
      return res.status(400).json({ error: err.message, code: 'IMPORT_PARSE_ERROR' });
    }

    const ctx = userCtx(req);
    const candidateKeys = batch.validRows.map((r) => r.dedupeKey);
    const existingKeys = await findExistingDedupeKeys(ctx, candidateKeys);

    const newRows = batch.validRows.filter((r) => !existingKeys.has(r.dedupeKey));
    const dbDuplicateCount = batch.validRows.length - newRows.length;
    const inFileDupCount = batch.invalidRows.filter((r) => r.duplicateInFile).length;
    const invalidCount = batch.invalidRows.filter((r) => !r.duplicateInFile).length;

    if (parsed.data.mode === 'preview') {
      return res.json({
        mode: 'preview',
        totalRows: batch.totalRows,
        newCount: newRows.length,
        duplicateCount: dbDuplicateCount + inFileDupCount,
        invalidCount,
        sampleNew: newRows.slice(0, 5),
        invalidRows: batch.invalidRows.slice(0, 10),
      });
    }

    const insertedCount = await insertExpensesIgnoreDuplicates(ctx, newRows);

    return res.status(201).json({
      mode: 'commit',
      totalRows: batch.totalRows,
      insertedCount,
      duplicateCount: batch.validRows.length - insertedCount + inFileDupCount,
      invalidCount,
    });
  })
);

router.get(
  '/import-export/export',
  asyncHandler(async (req, res) => {
    const type = String(req.query.type || 'backup-json');
    const ctx = userCtx(req);
    const stamp = todayIsoIST();

    if (type === 'expenses-csv') {
      const rows = await listExpenses(ctx, { limit: 1000 });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="ledgerflow-expenses-${stamp}.csv"`);
      return res.send(buildExpensesCsv(rows));
    }

    if (type === 'subscriptions-csv') {
      const rows = await listSubscriptions(ctx);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="ledgerflow-subscriptions-${stamp}.csv"`
      );
      return res.send(buildSubscriptionsCsv(rows));
    }

    if (type === 'goals-json') {
      const rows = await listGoals(ctx);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="ledgerflow-goals-${stamp}.json"`);
      return res.send(JSON.stringify({ exportedAt: stamp, currency: 'INR', goals: rows }, null, 2));
    }

    const [expRows, subRows, goalRows] = await Promise.all([
      listExpenses(ctx, { limit: 1000 }),
      listSubscriptions(ctx),
      listGoals(ctx),
    ]);

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ledgerflow-backup-${stamp}.json"`);
    return res.send(
      JSON.stringify(
        {
          app: 'LedgerFlow',
          exportedAt: stamp,
          currency: 'INR',
          user: req.user.email,
          expenses: expRows,
          subscriptions: subRows,
          savingsGoals: goalRows,
        },
        null,
        2
      )
    );
  })
);

/* Error Handler */
router.use((err, _req, res, _next) => {
  if (err instanceof DatabaseConfigError || err?.code === 'AUTH_NOT_CONFIGURED') {
    return res.status(err.status || 503).json({ error: err.message, code: err.code });
  }
  console.error('[API Error]', err);
  return res.status(err?.status && err.status >= 400 && err.status < 600 ? err.status : 500).json({
    error: err?.status === 409 ? err.message : 'Unexpected server error. Please try again.',
    code: err?.code || 'INTERNAL_ERROR',
  });
});

export default router;
