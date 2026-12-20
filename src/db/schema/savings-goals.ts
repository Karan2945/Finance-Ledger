import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const savingsGoals = pgTable(
  'savings_goals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    targetPaise: bigint('target_paise', { mode: 'number' }).notNull(),
    savedPaise: bigint('saved_paise', { mode: 'number' }).notNull().default(0),
    targetDate: date('target_date'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      'savings_goals_name_not_empty',
      sql`char_length(trim(${table.name})) > 0`
    ),
    check('savings_goals_target_positive', sql`${table.targetPaise} > 0`),
    check('savings_goals_saved_non_negative', sql`${table.savedPaise} >= 0`),
  ]
);

export type SavingsGoal = typeof savingsGoals.$inferSelect;
export type NewSavingsGoal = typeof savingsGoals.$inferInsert;
