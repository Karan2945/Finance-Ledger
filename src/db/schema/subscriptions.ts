import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const BILLING_CADENCES = ['monthly', 'quarterly', 'yearly'] as const;

export type BillingCadence = (typeof BILLING_CADENCES)[number];

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    previousAmountPaise: bigint('previous_amount_paise', { mode: 'number' }),
    cadence: text('cadence').notNull().$type<BillingCadence>(),
    billingAnchorDay: smallint('billing_anchor_day').notNull(),
    autoRenew: boolean('auto_renew').notNull().default(true),
    nextBillingDate: date('next_billing_date').notNull(),
    active: boolean('active').notNull().default(true),
    category: text('category').notNull().default('Subscriptions'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('subscriptions_active_next_billing_idx').on(
      table.active,
      table.nextBillingDate
    ),
    check(
      'subscriptions_name_not_empty',
      sql`char_length(trim(${table.name})) > 0`
    ),
    check('subscriptions_amount_positive', sql`${table.amountPaise} > 0`),
    check(
      'subscriptions_previous_amount_positive',
      sql`${table.previousAmountPaise} is null or ${table.previousAmountPaise} > 0`
    ),
    check(
      'subscriptions_cadence_valid',
      sql`${table.cadence} in ('monthly', 'quarterly', 'yearly')`
    ),
    check(
      'subscriptions_anchor_day_range',
      sql`${table.billingAnchorDay} between 1 and 31`
    ),
  ]
);

export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
