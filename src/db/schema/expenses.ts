import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const PAYMENT_MODES = [
  'upi',
  'card',
  'debit',
  'cash',
  'bank',
  'other',
] as const;

export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    category: text('category').notNull().default('Other'),
    spentAt: date('spent_at').notNull(),
    paymentMode: text('payment_mode')
      .notNull()
      .default('upi')
      .$type<PaymentMode>(),
    notes: text('notes'),
    dedupeKey: text('dedupe_key').unique(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('expenses_spent_at_idx').on(table.spentAt.desc()),
    index('expenses_category_idx').on(table.category),
    check('expenses_title_not_empty', sql`char_length(trim(${table.title})) > 0`),
    check('expenses_amount_positive', sql`${table.amountPaise} > 0`),
    check(
      'expenses_payment_mode_valid',
      sql`${table.paymentMode} in ('upi', 'card', 'debit', 'cash', 'bank', 'other')`
    ),
  ]
);

export type Expense = typeof expenses.$inferSelect;
export type NewExpense = typeof expenses.$inferInsert;
