import { and, asc, desc, eq, gte, ilike, inArray, lte, or } from 'drizzle-orm';
import { getDb, isDatabaseConfigured } from './client.mjs';
import {
  appSettings,
  categories,
  expenses,
  goalContributions,
  savingsGoals,
  subscriptionPriceHistory,
  subscriptions,
} from './schema.mjs';
import { getUserSupabaseClient, isAuthConfigured } from '../lib/auth/supabase.mjs';

/**
 * Dual-mode data repository:
 * - Uses Drizzle ORM over Postgres when DATABASE_URL is configured.
 * - Falls back automatically to Supabase's RLS-enforced PostgREST client
 *   authenticated with the signed-in user's verified JWT (zero DB password needed).
 * Every single operation is strictly scoped to the authenticated user's ID.
 */

export function getBackendMode() {
  if (isDatabaseConfigured()) return 'drizzle';
  if (isAuthConfigured()) return 'supabase-rls';
  return 'none';
}

function mapExpOut(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId ?? row.user_id,
    title: row.title,
    amountPaise: Number(row.amountPaise ?? row.amount_paise),
    category: row.category,
    spentAt: row.spentAt ?? row.spent_at,
    paymentMode: row.paymentMode ?? row.payment_mode,
    notes: row.notes ?? null,
    receiptPath: row.receiptPath ?? row.receipt_path ?? null,
    dedupeKey: row.dedupeKey ?? row.dedupe_key ?? null,
    createdAt: row.createdAt ?? row.created_at,
  };
}

function mapExpIn(row) {
  const out = {};
  if (row.userId !== undefined) out.user_id = row.userId;
  if (row.title !== undefined) out.title = row.title;
  if (row.amountPaise !== undefined) out.amount_paise = row.amountPaise;
  if (row.category !== undefined) out.category = row.category;
  if (row.spentAt !== undefined) out.spent_at = row.spentAt;
  if (row.paymentMode !== undefined) out.payment_mode = row.paymentMode;
  if (row.notes !== undefined) out.notes = row.notes;
  if (row.receiptPath !== undefined) out.receipt_path = row.receiptPath;
  if (row.dedupeKey !== undefined) out.dedupe_key = row.dedupeKey;
  return out;
}

function mapSubOut(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId ?? row.user_id,
    name: row.name,
    amountPaise: Number(row.amountPaise ?? row.amount_paise),
    previousAmountPaise:
      row.previousAmountPaise !== undefined
        ? row.previousAmountPaise == null
          ? null
          : Number(row.previousAmountPaise)
        : row.previous_amount_paise == null
          ? null
          : Number(row.previous_amount_paise),
    cadence: row.cadence,
    billingAnchorDay: Number(row.billingAnchorDay ?? row.billing_anchor_day),
    autoRenew: Boolean(row.autoRenew ?? row.auto_renew),
    nextBillingDate: row.nextBillingDate ?? row.next_billing_date,
    active: Boolean(row.active),
    category: row.category,
    createdAt: row.createdAt ?? row.created_at,
  };
}

function mapSubIn(row) {
  const out = {};
  if (row.userId !== undefined) out.user_id = row.userId;
  if (row.name !== undefined) out.name = row.name;
  if (row.amountPaise !== undefined) out.amount_paise = row.amountPaise;
  if (row.previousAmountPaise !== undefined) out.previous_amount_paise = row.previousAmountPaise;
  if (row.cadence !== undefined) out.cadence = row.cadence;
  if (row.billingAnchorDay !== undefined) out.billing_anchor_day = row.billingAnchorDay;
  if (row.autoRenew !== undefined) out.auto_renew = row.autoRenew;
  if (row.nextBillingDate !== undefined) out.next_billing_date = row.nextBillingDate;
  if (row.active !== undefined) out.active = row.active;
  if (row.category !== undefined) out.category = row.category;
  return out;
}

function mapGoalOut(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId ?? row.user_id,
    name: row.name,
    targetPaise: Number(row.targetPaise ?? row.target_paise),
    savedPaise: Number(row.savedPaise ?? row.saved_paise),
    targetDate: row.targetDate ?? row.target_date ?? null,
    createdAt: row.createdAt ?? row.created_at,
  };
}

function mapGoalIn(row) {
  const out = {};
  if (row.userId !== undefined) out.user_id = row.userId;
  if (row.name !== undefined) out.name = row.name;
  if (row.targetPaise !== undefined) out.target_paise = row.targetPaise;
  if (row.savedPaise !== undefined) out.saved_paise = row.savedPaise;
  if (row.targetDate !== undefined) out.target_date = row.targetDate;
  return out;
}

function unwrap(res) {
  if (res.error) {
    const err = new Error(res.error.message || 'Database error');
    err.code = res.error.code;
    throw err;
  }
  return res.data;
}

/* -------------------------------------------------------------------------- */
/* Expenses                                                                   */
/* -------------------------------------------------------------------------- */
export async function listExpenses(ctx, { start, end, category, paymentMode, q, sort = 'newest', limit = 500 } = {}) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const conds = [eq(expenses.userId, ctx.userId)];
    if (start) conds.push(gte(expenses.spentAt, start));
    if (end) conds.push(lte(expenses.spentAt, end));
    if (category && category !== 'all') conds.push(eq(expenses.category, category));
    if (paymentMode && paymentMode !== 'all') conds.push(eq(expenses.paymentMode, paymentMode));
    if (q) {
      const pattern = `%${q.replace(/[%_]/g, '\\$&')}%`;
      conds.push(or(ilike(expenses.title, pattern), ilike(expenses.notes, pattern)));
    }
    const orderBy =
      sort === 'highest'
        ? [desc(expenses.amountPaise), desc(expenses.spentAt)]
        : sort === 'lowest'
          ? [asc(expenses.amountPaise), desc(expenses.spentAt)]
          : [desc(expenses.spentAt), desc(expenses.createdAt)];

    const rows = await db
      .select()
      .from(expenses)
      .where(and(...conds))
      .orderBy(...orderBy)
      .limit(limit);
    return rows.map(mapExpOut);
  }

  const sb = getUserSupabaseClient(ctx.accessToken);
  let query = sb.from('expenses').select('*').eq('user_id', ctx.userId);
  if (start) query = query.gte('spent_at', start);
  if (end) query = query.lte('spent_at', end);
  if (category && category !== 'all') query = query.eq('category', category);
  if (paymentMode && paymentMode !== 'all') query = query.eq('payment_mode', paymentMode);
  if (q) {
    const safe = q.replace(/[%,()]/g, ' ').trim();
    if (safe) query = query.or(`title.ilike.%${safe}%,notes.ilike.%${safe}%`);
  }
  if (sort === 'highest') {
    query = query.order('amount_paise', { ascending: false }).order('spent_at', { ascending: false });
  } else if (sort === 'lowest') {
    query = query.order('amount_paise', { ascending: true }).order('spent_at', { ascending: false });
  } else {
    query = query.order('spent_at', { ascending: false }).order('created_at', { ascending: false });
  }
  const data = unwrap(await query.limit(limit));
  return data.map(mapExpOut);
}

export async function getExpenseById(ctx, id) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [row] = await db
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, id), eq(expenses.userId, ctx.userId)));
    return mapExpOut(row);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const res = await sb
    .from('expenses')
    .select('*')
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  return mapExpOut(unwrap(res));
}

export async function insertExpense(ctx, data) {
  const row = { ...data, userId: ctx.userId };
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [inserted] = await db.insert(expenses).values(row).returning();
    return mapExpOut(inserted);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const inserted = unwrap(await sb.from('expenses').insert(mapExpIn(row)).select('*').single());
  return mapExpOut(inserted);
}

export async function updateExpense(ctx, id, patch) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [updated] = await db
      .update(expenses)
      .set(patch)
      .where(and(eq(expenses.id, id), eq(expenses.userId, ctx.userId)))
      .returning();
    return mapExpOut(updated);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const res = await sb
    .from('expenses')
    .update(mapExpIn(patch))
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .select('*')
    .maybeSingle();
  return mapExpOut(unwrap(res));
}

export async function deleteExpense(ctx, id) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [deleted] = await db
      .delete(expenses)
      .where(and(eq(expenses.id, id), eq(expenses.userId, ctx.userId)))
      .returning();
    return mapExpOut(deleted);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const res = await sb
    .from('expenses')
    .delete()
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .select('*')
    .maybeSingle();
  return mapExpOut(unwrap(res));
}

export async function findExistingDedupeKeys(ctx, keys) {
  if (!keys.length) return new Set();
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select({ dedupeKey: expenses.dedupeKey })
      .from(expenses)
      .where(and(eq(expenses.userId, ctx.userId), inArray(expenses.dedupeKey, keys)));
    return new Set(rows.map((r) => r.dedupeKey).filter(Boolean));
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const data = unwrap(
    await sb
      .from('expenses')
      .select('dedupe_key')
      .eq('user_id', ctx.userId)
      .in('dedupe_key', keys)
  );
  return new Set(data.map((r) => r.dedupe_key).filter(Boolean));
}

export async function insertExpensesIgnoreDuplicates(ctx, rows) {
  if (!rows.length) return 0;
  const withUser = rows.map((r) => ({ ...r, userId: ctx.userId }));
  if (isDatabaseConfigured()) {
    const db = getDb();
    const inserted = await db
      .insert(expenses)
      .values(withUser)
      .onConflictDoNothing()
      .returning({ id: expenses.id });
    return inserted.length;
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const payload = withUser.map(mapExpIn);
  const res = await sb
    .from('expenses')
    .upsert(payload, { onConflict: 'user_id,dedupe_key', ignoreDuplicates: true })
    .select('id');
  // Fallback if PostgREST doesn't match partial unique index on upsert: insert row-by-row skipping 23505
  if (res.error) {
    let count = 0;
    for (const item of payload) {
      const r = await sb.from('expenses').insert(item).select('id').single();
      if (!r.error) count += 1;
      else if (r.error.code !== '23505') throw new Error(r.error.message);
    }
    return count;
  }
  return res.data?.length || 0;
}

/* -------------------------------------------------------------------------- */
/* Subscriptions                                                              */
/* -------------------------------------------------------------------------- */
export async function listSubscriptions(ctx) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, ctx.userId))
      .orderBy(desc(subscriptions.active), asc(subscriptions.nextBillingDate));
    return rows.map(mapSubOut);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const data = unwrap(
    await sb
      .from('subscriptions')
      .select('*')
      .eq('user_id', ctx.userId)
      .order('active', { ascending: false })
      .order('next_billing_date', { ascending: true })
  );
  return data.map(mapSubOut);
}

export async function getSubscriptionById(ctx, id) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [row] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, ctx.userId)));
    return mapSubOut(row);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const res = await sb
    .from('subscriptions')
    .select('*')
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  return mapSubOut(unwrap(res));
}

export async function insertSubscription(ctx, data) {
  const row = { ...data, userId: ctx.userId };
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [inserted] = await db.insert(subscriptions).values(row).returning();
    return mapSubOut(inserted);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const inserted = unwrap(
    await sb.from('subscriptions').insert(mapSubIn(row)).select('*').single()
  );
  return mapSubOut(inserted);
}

export async function updateSubscription(ctx, id, patch) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [updated] = await db
      .update(subscriptions)
      .set(patch)
      .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, ctx.userId)))
      .returning();
    return mapSubOut(updated);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const res = await sb
    .from('subscriptions')
    .update(mapSubIn(patch))
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .select('*')
    .maybeSingle();
  return mapSubOut(unwrap(res));
}

export async function deleteSubscription(ctx, id) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [deleted] = await db
      .delete(subscriptions)
      .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, ctx.userId)))
      .returning();
    return mapSubOut(deleted);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const res = await sb
    .from('subscriptions')
    .delete()
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .select('*')
    .maybeSingle();
  return mapSubOut(unwrap(res));
}

/* -------------------------------------------------------------------------- */
/* Savings Goals                                                              */
/* -------------------------------------------------------------------------- */
export async function listGoals(ctx) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(savingsGoals)
      .where(eq(savingsGoals.userId, ctx.userId))
      .orderBy(asc(savingsGoals.createdAt));
    return rows.map(mapGoalOut);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const data = unwrap(
    await sb
      .from('savings_goals')
      .select('*')
      .eq('user_id', ctx.userId)
      .order('created_at', { ascending: true })
  );
  return data.map(mapGoalOut);
}

export async function insertGoal(ctx, data) {
  const row = { ...data, userId: ctx.userId };
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [inserted] = await db.insert(savingsGoals).values(row).returning();
    return mapGoalOut(inserted);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const inserted = unwrap(
    await sb.from('savings_goals').insert(mapGoalIn(row)).select('*').single()
  );
  return mapGoalOut(inserted);
}

export async function updateGoal(ctx, id, patch) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [updated] = await db
      .update(savingsGoals)
      .set(patch)
      .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, ctx.userId)))
      .returning();
    return mapGoalOut(updated);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const res = await sb
    .from('savings_goals')
    .update(mapGoalIn(patch))
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .select('*')
    .maybeSingle();
  return mapGoalOut(unwrap(res));
}

export async function adjustGoalSaved(ctx, id, deltaPaise) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    return db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(savingsGoals)
        .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, ctx.userId)));
      if (!current) return { missing: true };
      const nextSaved = Number(current.savedPaise) + deltaPaise;
      if (nextSaved < 0) return { insufficient: true };
      const [row] = await tx
        .update(savingsGoals)
        .set({ savedPaise: nextSaved })
        .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, ctx.userId)))
        .returning();
      return { row: mapGoalOut(row) };
    });
  }

  const sb = getUserSupabaseClient(ctx.accessToken);
  const curRes = await sb
    .from('savings_goals')
    .select('*')
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .maybeSingle();
  const current = unwrap(curRes);
  if (!current) return { missing: true };
  const nextSaved = Number(current.saved_paise) + deltaPaise;
  if (nextSaved < 0) return { insufficient: true };
  const updRes = await sb
    .from('savings_goals')
    .update({ saved_paise: nextSaved })
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .eq('saved_paise', current.saved_paise)
    .select('*')
    .maybeSingle();
  const row = unwrap(updRes);
  if (!row) {
    const err = new Error('Goal was updated concurrently. Please retry.');
    err.status = 409;
    throw err;
  }
  return { row: mapGoalOut(row) };
}

export async function deleteGoal(ctx, id) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [deleted] = await db
      .delete(savingsGoals)
      .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, ctx.userId)))
      .returning();
    return mapGoalOut(deleted);
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const res = await sb
    .from('savings_goals')
    .delete()
    .eq('id', id)
    .eq('user_id', ctx.userId)
    .select('*')
    .maybeSingle();
  return mapGoalOut(unwrap(res));
}

/* -------------------------------------------------------------------------- */
/* Demo Seed Helper                                                           */
/* -------------------------------------------------------------------------- */
export async function hasAnyUserData(ctx) {
  const [exps, subs, goals] = await Promise.all([
    listExpenses(ctx, { limit: 1 }),
    listSubscriptions(ctx),
    listGoals(ctx),
  ]);
  return exps.length > 0 || subs.length > 0 || goals.length > 0;
}

export async function seedUserDemo(ctx, { expenseSeed, subscriptionSeed, goalSeed }) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    await db.transaction(async (tx) => {
      await tx.insert(expenses).values(expenseSeed).onConflictDoNothing();
      const insertedSubs = await tx.insert(subscriptions).values(subscriptionSeed).returning();
      await tx.insert(savingsGoals).values(goalSeed);
      const histRows = [];
      for (const s of insertedSubs) {
        if (s.previousAmountPaise && Number(s.previousAmountPaise) !== Number(s.amountPaise)) {
          histRows.push({
            userId: ctx.userId,
            subscriptionId: s.id,
            amountPaise: Number(s.previousAmountPaise),
            effectiveDate: '2026-11-28',
            note: 'Previous cycle rate',
          });
          histRows.push({
            userId: ctx.userId,
            subscriptionId: s.id,
            amountPaise: Number(s.amountPaise),
            effectiveDate: s.nextBillingDate,
            note: 'Price hike detected',
          });
        } else {
          histRows.push({
            userId: ctx.userId,
            subscriptionId: s.id,
            amountPaise: Number(s.amountPaise),
            effectiveDate: s.nextBillingDate,
            note: 'Current cycle rate',
          });
        }
      }
      if (histRows.length) await tx.insert(subscriptionPriceHistory).values(histRows);
    });
    return;
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  unwrap(await sb.from('expenses').insert(expenseSeed.map(mapExpIn)));
  const insertedSubs = unwrap(
    await sb.from('subscriptions').insert(subscriptionSeed.map(mapSubIn)).select('*')
  );
  unwrap(await sb.from('savings_goals').insert(goalSeed.map(mapGoalIn)));

  const histRows = [];
  for (const s of insertedSubs || []) {
    if (s.previous_amount_paise && Number(s.previous_amount_paise) !== Number(s.amount_paise)) {
      histRows.push({
        user_id: ctx.userId,
        subscription_id: s.id,
        amount_paise: Number(s.previous_amount_paise),
        effective_date: '2026-11-28',
        note: 'Previous cycle rate',
      });
      histRows.push({
        user_id: ctx.userId,
        subscription_id: s.id,
        amount_paise: Number(s.amount_paise),
        effective_date: s.next_billing_date,
        note: 'Price hike detected',
      });
    } else {
      histRows.push({
        user_id: ctx.userId,
        subscription_id: s.id,
        amount_paise: Number(s.amount_paise),
        effective_date: s.next_billing_date,
        note: 'Current cycle rate',
      });
    }
  }
  if (histRows.length) {
    unwrap(await sb.from('subscription_price_history').insert(histRows));
  }
}

/* -------------------------------------------------------------------------- */
/* Subscription Price History                                                 */
/* -------------------------------------------------------------------------- */
export async function listSubscriptionHistory(ctx, subscriptionId) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(subscriptionPriceHistory)
      .where(
        and(
          eq(subscriptionPriceHistory.userId, ctx.userId),
          eq(subscriptionPriceHistory.subscriptionId, subscriptionId)
        )
      )
      .orderBy(desc(subscriptionPriceHistory.effectiveDate), desc(subscriptionPriceHistory.createdAt));
    return rows.map((r) => ({
      id: r.id,
      subscriptionId: r.subscriptionId,
      amountPaise: Number(r.amountPaise),
      effectiveDate: r.effectiveDate,
      note: r.note || null,
      createdAt: r.createdAt,
    }));
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const data = unwrap(
    await sb
      .from('subscription_price_history')
      .select('*')
      .eq('user_id', ctx.userId)
      .eq('subscription_id', subscriptionId)
      .order('effective_date', { ascending: false })
      .order('created_at', { ascending: false })
  );
  return data.map((r) => ({
    id: r.id,
    subscriptionId: r.subscription_id,
    amountPaise: Number(r.amount_paise),
    effectiveDate: r.effective_date,
    note: r.note || null,
    createdAt: r.created_at,
  }));
}

export async function recordSubscriptionPrice(ctx, { subscriptionId, amountPaise, effectiveDate, note }) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [row] = await db
      .insert(subscriptionPriceHistory)
      .values({
        userId: ctx.userId,
        subscriptionId,
        amountPaise,
        effectiveDate,
        note: note || null,
      })
      .returning();
    return row;
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  return unwrap(
    await sb
      .from('subscription_price_history')
      .insert({
        user_id: ctx.userId,
        subscription_id: subscriptionId,
        amount_paise: amountPaise,
        effective_date: effectiveDate,
        note: note || null,
      })
      .select('*')
      .single()
  );
}

/* -------------------------------------------------------------------------- */
/* Goal Contributions Audit Log                                               */
/* -------------------------------------------------------------------------- */
export async function listGoalContributions(ctx, goalId) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(goalContributions)
      .where(and(eq(goalContributions.userId, ctx.userId), eq(goalContributions.goalId, goalId)))
      .orderBy(desc(goalContributions.contributedAt), desc(goalContributions.createdAt))
      .limit(50);
    return rows.map((r) => ({
      id: r.id,
      goalId: r.goalId,
      deltaPaise: Number(r.deltaPaise),
      note: r.note || null,
      contributedAt: r.contributedAt,
      createdAt: r.createdAt,
    }));
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const data = unwrap(
    await sb
      .from('goal_contributions')
      .select('*')
      .eq('user_id', ctx.userId)
      .eq('goal_id', goalId)
      .order('contributed_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(50)
  );
  return data.map((r) => ({
    id: r.id,
    goalId: r.goal_id,
    deltaPaise: Number(r.delta_paise),
    note: r.note || null,
    contributedAt: r.contributed_at,
    createdAt: r.created_at,
  }));
}

export async function recordGoalContribution(ctx, { goalId, deltaPaise, contributedAt, note }) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    await db.insert(goalContributions).values({
      userId: ctx.userId,
      goalId,
      deltaPaise,
      contributedAt,
      note: note || null,
    });
    return;
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  unwrap(
    await sb.from('goal_contributions').insert({
      user_id: ctx.userId,
      goal_id: goalId,
      delta_paise: deltaPaise,
      contributed_at: contributedAt,
      note: note || null,
    })
  );
}

/* -------------------------------------------------------------------------- */
/* App Settings (cross-device per user)                                       */
/* -------------------------------------------------------------------------- */
export async function getUserSettings(ctx) {
  const defaults = { alertWindowDays: 7, showHikeBanner: true };
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [row] = await db.select().from(appSettings).where(eq(appSettings.userId, ctx.userId));
    if (!row) return defaults;
    return {
      alertWindowDays: Number(row.alertWindowDays),
      showHikeBanner: Boolean(row.showHikeBanner),
    };
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const res = await sb
    .from('app_settings')
    .select('*')
    .eq('user_id', ctx.userId)
    .maybeSingle();
  const row = unwrap(res);
  if (!row) return defaults;
  return {
    alertWindowDays: Number(row.alert_window_days),
    showHikeBanner: Boolean(row.show_hike_banner),
  };
}

export async function upsertUserSettings(ctx, patch) {
  const current = await getUserSettings(ctx);
  const merged = {
    alertWindowDays: patch.alertWindowDays ?? current.alertWindowDays,
    showHikeBanner: patch.showHikeBanner ?? current.showHikeBanner,
  };
  if (isDatabaseConfigured()) {
    const db = getDb();
    await db
      .insert(appSettings)
      .values({
        userId: ctx.userId,
        alertWindowDays: merged.alertWindowDays,
        showHikeBanner: merged.showHikeBanner,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: appSettings.userId,
        set: {
          alertWindowDays: merged.alertWindowDays,
          showHikeBanner: merged.showHikeBanner,
          updatedAt: new Date(),
        },
      });
    return merged;
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  unwrap(
    await sb.from('app_settings').upsert(
      {
        user_id: ctx.userId,
        alert_window_days: merged.alertWindowDays,
        show_hike_banner: merged.showHikeBanner,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    )
  );
  return merged;
}

/* -------------------------------------------------------------------------- */
/* Custom Categories                                                          */
/* -------------------------------------------------------------------------- */
export async function listCategories(ctx) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const rows = await db
      .select()
      .from(categories)
      .where(eq(categories.userId, ctx.userId))
      .orderBy(asc(categories.name));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      kind: r.kind,
    }));
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const data = unwrap(
    await sb
      .from('categories')
      .select('*')
      .eq('user_id', ctx.userId)
      .order('name', { ascending: true })
  );
  return data.map((r) => ({
    id: r.id,
    name: r.name,
    color: r.color,
    kind: r.kind,
  }));
}

export async function insertCategory(ctx, data) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [inserted] = await db
      .insert(categories)
      .values({ userId: ctx.userId, name: data.name, color: data.color, kind: data.kind })
      .returning();
    return {
      id: inserted.id,
      name: inserted.name,
      color: inserted.color,
      kind: inserted.kind,
    };
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  const row = unwrap(
    await sb
      .from('categories')
      .insert({
        user_id: ctx.userId,
        name: data.name,
        color: data.color,
        kind: data.kind,
      })
      .select('*')
      .single()
  );
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    kind: row.kind,
  };
}

export async function deleteCategory(ctx, id) {
  if (isDatabaseConfigured()) {
    const db = getDb();
    const [deleted] = await db
      .delete(categories)
      .where(and(eq(categories.id, id), eq(categories.userId, ctx.userId)))
      .returning();
    return deleted || null;
  }
  const sb = getUserSupabaseClient(ctx.accessToken);
  return unwrap(
    await sb
      .from('categories')
      .delete()
      .eq('id', id)
      .eq('user_id', ctx.userId)
      .select('*')
      .maybeSingle()
  );
}
