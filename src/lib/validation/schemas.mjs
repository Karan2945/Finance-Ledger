import { z } from 'zod';
import { BILLING_CADENCES, PAYMENT_MODES } from '../../db/schema.mjs';

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const monthKeySchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be YYYY-MM');

export const uuidSchema = z.string().uuid('Invalid record ID');

export const positivePaiseSchema = z
  .number()
  .int('Amount must be an integer in paise')
  .positive('Amount must be greater than zero')
  .max(999_999_999_99, 'Amount exceeds supported limit');

export const createExpenseSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(140),
  amountPaise: positivePaiseSchema,
  category: z.string().trim().min(1).max(60).default('Other'),
  spentAt: isoDateSchema,
  paymentMode: z.enum(PAYMENT_MODES).default('upi'),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const updateExpenseSchema = createExpenseSchema.partial().refine(
  (obj) => Object.keys(obj).length > 0,
  'Provide at least one field to update'
);

export const createSubscriptionSchema = z.object({
  name: z.string().trim().min(1, 'Subscription name is required').max(140),
  amountPaise: positivePaiseSchema,
  cadence: z.enum(BILLING_CADENCES),
  billingAnchorDay: z.number().int().min(1).max(31),
  autoRenew: z.boolean().default(true),
  active: z.boolean().default(true),
  category: z.string().trim().min(1).max(60).default('OTT & Subscriptions'),
  nextBillingDate: isoDateSchema.optional(),
});

export const updateSubscriptionSchema = z
  .object({
    name: z.string().trim().min(1).max(140).optional(),
    amountPaise: positivePaiseSchema.optional(),
    cadence: z.enum(BILLING_CADENCES).optional(),
    billingAnchorDay: z.number().int().min(1).max(31).optional(),
    autoRenew: z.boolean().optional(),
    active: z.boolean().optional(),
    category: z.string().trim().min(1).max(60).optional(),
    nextBillingDate: isoDateSchema.optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, 'Provide at least one field to update');

export const createGoalSchema = z.object({
  name: z.string().trim().min(1, 'Goal name is required').max(140),
  targetPaise: positivePaiseSchema,
  savedPaise: z.number().int().min(0).max(999_999_999_99).default(0),
  targetDate: isoDateSchema.nullable().optional(),
});

export const updateGoalSchema = z
  .object({
    name: z.string().trim().min(1).max(140).optional(),
    targetPaise: positivePaiseSchema.optional(),
    savedPaise: z.number().int().min(0).max(999_999_999_99).optional(),
    targetDate: isoDateSchema.nullable().optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, 'Provide at least one field to update');

export const adjustGoalSchema = z.object({
  deltaPaise: z
    .number()
    .int('Adjustment must be integer paise')
    .refine((v) => v !== 0, 'Adjustment cannot be zero')
    .refine((v) => Math.abs(v) <= 999_999_999_99, 'Adjustment exceeds limit'),
});

export const importPayloadSchema = z.object({
  format: z.enum(['csv', 'json']),
  content: z.string().min(1, 'File content is empty').max(2_000_000, 'File exceeds 2 MB limit'),
  mode: z.enum(['preview', 'commit']).default('preview'),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(160),
  password: z.string().min(1, 'Password is required').max(128),
});

export const signupSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(160),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long')
    .max(128),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(160),
});

export const resetPasswordSchema = z.object({
  accessToken: z.string().min(10, 'Invalid or missing reset token'),
  refreshToken: z.string().min(10).optional(),
  password: z.string().min(8, 'Password must be at least 8 characters long').max(128),
});

export const updateSettingsSchema = z
  .object({
    alertWindowDays: z
      .number()
      .int()
      .refine((v) => [3, 7, 14, 30].includes(v), 'Window must be 3, 7, 14, or 30 days')
      .optional(),
    showHikeBanner: z.boolean().optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, 'Provide at least one setting to update');

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(60),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Color must be a 6-digit hex code')
    .default('#64748b'),
  kind: z.enum(['expense', 'subscription', 'both']).default('both'),
});
