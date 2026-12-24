import { and, asc, desc, eq, gte, ilike, inArray, lte, or } from 'drizzle-orm';
import { getDb } from './client.mjs';
import {
  appSettings,
  categories,
  expenses,
  goalContributions,
  savingsGoals,
  subscriptionPriceHistory,
  subscriptions,
} from './schema.mjs';

/**
 * 100% Drizzle ORM repository over Supabase Postgres.
 * Every query, insert, update, and delete is strictly scoped to the authenticated user's ID.
 */

export function getBackendMode() {
  return 'drizzle';
}

function rsToPaise(val) {
  return Math.round(Number(val) * 100);
}

function paiseToRs(paise) {
  return (Number(paise) / 100).toFixed(2);
}

function mapExpIn(data) {
  const out = { ...data };
  if ('amountPaise' in out) {
    out.amountRs = paiseToRs(out.amountPaise);
    delete out.amountPaise;
  }
  return out;
}

function mapSubIn(data) {
  const out = { ...data };
  if ('amountPaise' in out) {
    out.amountRs = paiseToRs(out.amountPaise);
    delete out.amountPaise;
  }
  if ('previousAmountPaise' in out) {
    out.previousAmountRs = out.previousAmountPaise == null ? null : paiseToRs(out.previousAmountPaise);
    delete out.previousAmountPaise;
  }
  return out;
}

function mapGoalIn(data) {
  const out = { ...data };
  if ('targetPaise' in out) {
    out.targetRs = paiseToRs(out.targetPaise);
    delete out.targetPaise;
  }
  if ('savedPaise' in out) {
    out.savedRs = paiseToRs(out.savedPaise);
    delete out.savedPaise;
  }
  return out;
}

function mapExpOut(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    title: row.title,
    amountPaise: rsToPaise(row.amountRs),
    category: row.category,
    spentAt: row.spentAt,
    paymentMode: row.paymentMode,
    notes: row.notes ?? null,
    receiptPath: row.receiptPath ?? null,
    dedupeKey: row.dedupeKey ?? null,
    createdAt: row.createdAt,
  };
}

function mapSubOut(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    amountPaise: rsToPaise(row.amountRs),
    previousAmountPaise: row.previousAmountRs == null ? null : rsToPaise(row.previousAmountRs),
    cadence: row.cadence,
    billingAnchorDay: Number(row.billingAnchorDay),
    autoRenew: Boolean(row.autoRenew),
    nextBillingDate: row.nextBillingDate,
    active: Boolean(row.active),
    category: row.category,
    createdAt: row.createdAt,
  };
}

function mapGoalOut(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    targetPaise: rsToPaise(row.targetRs),
    savedPaise: rsToPaise(row.savedRs),
    targetDate: row.targetDate ?? null,
    createdAt: row.createdAt,
  };
}

/* -------------------------------------------------------------------------- */
/* Expenses                                                                   */
/* -------------------------------------------------------------------------- */
export async function listExpenses(
  ctx,
  { start, end, category, paymentMode, q, sort = 'newest', limit = 500 } = {}
) {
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
      ? [desc(expenses.amountRs), desc(expenses.spentAt)]
      : sort === 'lowest'
        ? [asc(expenses.amountRs), desc(expenses.spentAt)]
        : [desc(expenses.spentAt), desc(expenses.createdAt)];

  const rows = await db
    .select()
    .from(expenses)
    .where(and(...conds))
    .orderBy(...orderBy)
    .limit(limit);
  return rows.map(mapExpOut);
}

export async function getExpenseById(ctx, id) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.userId, ctx.userId)));
  return mapExpOut(row);
}

export async function insertExpense(ctx, data) {
  const db = getDb();
  const [inserted] = await db
    .insert(expenses)
    .values({ ...mapExpIn(data), userId: ctx.userId })
    .returning();
  return mapExpOut(inserted);
}

export async function updateExpense(ctx, id, patch) {
  const db = getDb();
  const [updated] = await db
    .update(expenses)
    .set(mapExpIn(patch))
    .where(and(eq(expenses.id, id), eq(expenses.userId, ctx.userId)))
    .returning();
  return mapExpOut(updated);
}

export async function deleteExpense(ctx, id) {
  const db = getDb();
  const [deleted] = await db
    .delete(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.userId, ctx.userId)))
    .returning();
  return mapExpOut(deleted);
}

export async function findExistingDedupeKeys(ctx, keys) {
  if (!keys.length) return new Set();
  const db = getDb();
  const rows = await db
    .select({ dedupeKey: expenses.dedupeKey })
    .from(expenses)
    .where(and(eq(expenses.userId, ctx.userId), inArray(expenses.dedupeKey, keys)));
  return new Set(rows.map((r) => r.dedupeKey).filter(Boolean));
}

export async function insertExpensesIgnoreDuplicates(ctx, rows) {
  if (!rows.length) return 0;
  const db = getDb();
  const inserted = await db
    .insert(expenses)
    .values(rows.map((r) => ({ ...mapExpIn(r), userId: ctx.userId })))
    .onConflictDoNothing()
    .returning({ id: expenses.id });
  return inserted.length;
}

/* -------------------------------------------------------------------------- */
/* Subscriptions                                                              */
/* -------------------------------------------------------------------------- */
export async function listSubscriptions(ctx) {
  const db = getDb();
  const rows = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, ctx.userId))
    .orderBy(desc(subscriptions.active), asc(subscriptions.nextBillingDate));
  return rows.map(mapSubOut);
}

export async function getSubscriptionById(ctx, id) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, ctx.userId)));
  return mapSubOut(row);
}

export async function insertSubscription(ctx, data) {
  const db = getDb();
  const [inserted] = await db
    .insert(subscriptions)
    .values({ ...mapSubIn(data), userId: ctx.userId })
    .returning();
  return mapSubOut(inserted);
}

export async function updateSubscription(ctx, id, patch) {
  const db = getDb();
  const [updated] = await db
    .update(subscriptions)
    .set(mapSubIn(patch))
    .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, ctx.userId)))
    .returning();
  return mapSubOut(updated);
}

export async function deleteSubscription(ctx, id) {
  const db = getDb();
  const [deleted] = await db
    .delete(subscriptions)
    .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, ctx.userId)))
    .returning();
  return mapSubOut(deleted);
}

/* -------------------------------------------------------------------------- */
/* Savings Goals                                                              */
/* -------------------------------------------------------------------------- */
export async function listGoals(ctx) {
  const db = getDb();
  const rows = await db
    .select()
    .from(savingsGoals)
    .where(eq(savingsGoals.userId, ctx.userId))
    .orderBy(asc(savingsGoals.createdAt));
  return rows.map(mapGoalOut);
}

export async function insertGoal(ctx, data) {
  const db = getDb();
  const [inserted] = await db
    .insert(savingsGoals)
    .values({ ...mapGoalIn(data), userId: ctx.userId })
    .returning();
  return mapGoalOut(inserted);
}

export async function updateGoal(ctx, id, patch) {
  const db = getDb();
  const [updated] = await db
    .update(savingsGoals)
    .set(mapGoalIn(patch))
    .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, ctx.userId)))
    .returning();
  return mapGoalOut(updated);
}

export async function adjustGoalSaved(ctx, id, deltaPaise) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(savingsGoals)
      .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, ctx.userId)));
    if (!current) return { missing: true };
    const nextSaved = rsToPaise(current.savedRs) + deltaPaise;
    if (nextSaved < 0) return { insufficient: true };
    const [row] = await tx
      .update(savingsGoals)
      .set({ savedRs: paiseToRs(nextSaved) })
      .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, ctx.userId)))
      .returning();
    return { row: mapGoalOut(row) };
  });
}

export async function deleteGoal(ctx, id) {
  const db = getDb();
  const [deleted] = await db
    .delete(savingsGoals)
    .where(and(eq(savingsGoals.id, id), eq(savingsGoals.userId, ctx.userId)))
    .returning();
  return mapGoalOut(deleted);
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
  const db = getDb();
  await db.transaction(async (tx) => {
    await tx.insert(expenses).values(expenseSeed.map(mapExpIn)).onConflictDoNothing();
    const insertedSubs = await tx
      .insert(subscriptions)
      .values(subscriptionSeed.map(mapSubIn))
      .returning();
    await tx.insert(savingsGoals).values(goalSeed.map(mapGoalIn));
    const histRows = [];
    for (const s of insertedSubs) {
      if (s.previousAmountRs != null && rsToPaise(s.previousAmountRs) !== rsToPaise(s.amountRs)) {
        histRows.push({
          userId: ctx.userId,
          subscriptionId: s.id,
          amountRs: s.previousAmountRs,
          effectiveDate: '2026-11-28',
          note: 'Previous cycle rate',
        });
        histRows.push({
          userId: ctx.userId,
          subscriptionId: s.id,
          amountRs: s.amountRs,
          effectiveDate: s.nextBillingDate,
          note: 'Price hike detected',
        });
      } else {
        histRows.push({
          userId: ctx.userId,
          subscriptionId: s.id,
          amountRs: s.amountRs,
          effectiveDate: s.nextBillingDate,
          note: 'Current cycle rate',
        });
      }
    }
    if (histRows.length) await tx.insert(subscriptionPriceHistory).values(histRows);
  });
}

/* -------------------------------------------------------------------------- */
/* Subscription Price History                                                 */
/* -------------------------------------------------------------------------- */
export async function listSubscriptionHistory(ctx, subscriptionId) {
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
    .orderBy(
      desc(subscriptionPriceHistory.effectiveDate),
      desc(subscriptionPriceHistory.createdAt)
    );
  return rows.map((r) => ({
    id: r.id,
    subscriptionId: r.subscriptionId,
    amountPaise: rsToPaise(r.amountRs),
    effectiveDate: r.effectiveDate,
    note: r.note || null,
    createdAt: r.createdAt,
  }));
}

export async function recordSubscriptionPrice(
  ctx,
  { subscriptionId, amountPaise, effectiveDate, note }
) {
  const db = getDb();
  const [row] = await db
    .insert(subscriptionPriceHistory)
    .values({
      userId: ctx.userId,
      subscriptionId,
      amountRs: paiseToRs(amountPaise),
      effectiveDate,
      note: note || null,
    })
    .returning();
  return row;
}

/* -------------------------------------------------------------------------- */
/* Goal Contributions Audit Log                                               */
/* -------------------------------------------------------------------------- */
export async function listGoalContributions(ctx, goalId) {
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
    deltaPaise: rsToPaise(r.deltaRs),
    note: r.note || null,
    contributedAt: r.contributedAt,
    createdAt: r.createdAt,
  }));
}

export async function recordGoalContribution(ctx, { goalId, deltaPaise, contributedAt, note }) {
  const db = getDb();
  await db.insert(goalContributions).values({
    userId: ctx.userId,
    goalId,
    deltaRs: paiseToRs(deltaPaise),
    contributedAt,
    note: note || null,
  });
}

/* -------------------------------------------------------------------------- */
/* App Settings (cross-device per user)                                       */
/* -------------------------------------------------------------------------- */
export async function getUserSettings(ctx) {
  const defaults = { alertWindowDays: 7, showHikeBanner: true };
  const db = getDb();
  const [row] = await db.select().from(appSettings).where(eq(appSettings.userId, ctx.userId));
  if (!row) return defaults;
  return {
    alertWindowDays: Number(row.alertWindowDays),
    showHikeBanner: Boolean(row.showHikeBanner),
  };
}

export async function upsertUserSettings(ctx, patch) {
  const current = await getUserSettings(ctx);
  const merged = {
    alertWindowDays: patch.alertWindowDays ?? current.alertWindowDays,
    showHikeBanner: patch.showHikeBanner ?? current.showHikeBanner,
  };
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

/* -------------------------------------------------------------------------- */
/* Custom Categories                                                          */
/* -------------------------------------------------------------------------- */
export async function listCategories(ctx) {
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

export async function insertCategory(ctx, data) {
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

export async function deleteCategory(ctx, id) {
  const db = getDb();
  const [deleted] = await db
    .delete(categories)
    .where(and(eq(categories.id, id), eq(categories.userId, ctx.userId)))
    .returning();
  return deleted || null;
}
