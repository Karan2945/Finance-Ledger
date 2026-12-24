import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const PAYMENT_MODES = ['upi', 'card', 'debit', 'cash', 'bank', 'other'];
export const BILLING_CADENCES = ['monthly', 'quarterly', 'yearly'];
export const CATEGORY_KINDS = ['expense', 'subscription', 'both'];

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id'),
    title: text('title').notNull(),
    amountRs: numeric('amount_rs', { precision: 12, scale: 2 }).notNull(),
    category: text('category').notNull().default('Other'),
    spentAt: date('spent_at').notNull(),
    paymentMode: text('payment_mode').notNull().default('upi'),
    notes: text('notes'),
    receiptPath: text('receipt_path'),
    dedupeKey: text('dedupe_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('expenses_spent_at_idx').on(table.spentAt.desc()),
    index('expenses_category_idx').on(table.category),
    index('expenses_user_spent_at_idx').on(table.userId, table.spentAt.desc()),
    check('expenses_title_not_empty', sql`char_length(trim(${table.title})) > 0`),
    check('expenses_amount_positive', sql`${table.amountRs} > 0`),
    check(
      'expenses_payment_mode_valid',
      sql`${table.paymentMode} in ('upi', 'card', 'debit', 'cash', 'bank', 'other')`
    ),
  ]
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id'),
    name: text('name').notNull(),
    amountRs: numeric('amount_rs', { precision: 12, scale: 2 }).notNull(),
    previousAmountRs: numeric('previous_amount_rs', { precision: 12, scale: 2 }),
    cadence: text('cadence').notNull(),
    billingAnchorDay: smallint('billing_anchor_day').notNull(),
    autoRenew: boolean('auto_renew').notNull().default(true),
    nextBillingDate: date('next_billing_date').notNull(),
    active: boolean('active').notNull().default(true),
    category: text('category').notNull().default('OTT & Subscriptions'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('subscriptions_active_next_billing_idx').on(table.active, table.nextBillingDate),
    index('subscriptions_user_active_next_billing_idx').on(
      table.userId,
      table.active,
      table.nextBillingDate
    ),
    check('subscriptions_name_not_empty', sql`char_length(trim(${table.name})) > 0`),
    check('subscriptions_amount_positive', sql`${table.amountRs} > 0`),
    check(
      'subscriptions_previous_amount_positive',
      sql`${table.previousAmountRs} is null or ${table.previousAmountRs} > 0`
    ),
    check('subscriptions_cadence_valid', sql`${table.cadence} in ('monthly', 'quarterly', 'yearly')`),
    check('subscriptions_anchor_day_range', sql`${table.billingAnchorDay} between 1 and 31`),
  ]
);

export const subscriptionPriceHistory = pgTable(
  'subscription_price_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'cascade' }),
    amountRs: numeric('amount_rs', { precision: 12, scale: 2 }).notNull(),
    effectiveDate: date('effective_date').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('sub_price_history_user_sub_idx').on(
      table.userId,
      table.subscriptionId,
      table.effectiveDate.desc()
    ),
  ]
);

export const savingsGoals = pgTable(
  'savings_goals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id'),
    name: text('name').notNull(),
    targetRs: numeric('target_rs', { precision: 12, scale: 2 }).notNull(),
    savedRs: numeric('saved_rs', { precision: 12, scale: 2 }).notNull().default('0.00'),
    targetDate: date('target_date'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('savings_goals_user_created_at_idx').on(table.userId, table.createdAt),
    check('savings_goals_name_not_empty', sql`char_length(trim(${table.name})) > 0`),
    check('savings_goals_target_positive', sql`${table.targetRs} > 0`),
    check('savings_goals_saved_non_negative', sql`${table.savedRs} >= 0`),
  ]
);

export const goalContributions = pgTable(
  'goal_contributions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').notNull(),
    goalId: uuid('goal_id')
      .notNull()
      .references(() => savingsGoals.id, { onDelete: 'cascade' }),
    deltaRs: numeric('delta_rs', { precision: 12, scale: 2 }).notNull(),
    note: text('note'),
    contributedAt: date('contributed_at').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('goal_contributions_user_goal_idx').on(
      table.userId,
      table.goalId,
      table.contributedAt.desc(),
      table.createdAt.desc()
    ),
  ]
);

export const appSettings = pgTable('app_settings', {
  userId: uuid('user_id').primaryKey(),
  alertWindowDays: smallint('alert_window_days').notNull().default(7),
  showHikeBanner: boolean('show_hike_banner').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const categories = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  color: text('color').notNull().default('#64748b'),
  kind: text('kind').notNull().default('both'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const schema = {
  expenses,
  subscriptions,
  subscriptionPriceHistory,
  savingsGoals,
  goalContributions,
  appSettings,
  categories,
};
