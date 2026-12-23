import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { schema } from './schema.mjs';

let cachedDb = null;
let cachedClient = null;
let cachedUrl = null;

export class DatabaseConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DatabaseConfigError';
    this.status = 503;
    this.code = 'DB_NOT_CONFIGURED';
  }
}

function cleanDatabaseUrl() {
  return (process.env.DATABASE_URL || '')
    .trim()
    .replace(/^DATABASE_URL=/i, '')
    .trim()
    .replace(/^["']|["']$/g, '');
}

export function isDatabaseConfigured() {
  const url = cleanDatabaseUrl();
  if (!url) return false;
  if (url.includes('[YOUR-PASSWORD]') || url.includes('YOUR_PASSWORD')) return false;
  return /^postgres(ql)?:\/\//i.test(url);
}

/**
 * Returns a singleton Drizzle instance wired to Supabase Postgres.
 * Uses `prepare: false` for compatibility with Supabase Transaction Pooler (port 6543)
 * and Vercel Functions / Fluid Compute.
 */
export function getDb() {
  const url = cleanDatabaseUrl();
  if (!isDatabaseConfigured()) {
    throw new DatabaseConfigError(
      'Database connection is not configured. Copy .env.example to .env and set DATABASE_URL from Supabase Dashboard (Project Settings → Connect → Transaction pooler).'
    );
  }

  if (cachedDb && cachedUrl === url) {
    return cachedDb;
  }

  const isLocal = /localhost|127\.0\.0\.1/i.test(url);

  cachedClient = postgres(url, {
    prepare: false,
    ssl: isLocal ? false : 'require',
    max: process.env.VERCEL ? 2 : 5,
    idle_timeout: 20,
    connect_timeout: 10,
  });

  cachedDb = drizzle(cachedClient, { schema });
  cachedUrl = url;
  return cachedDb;
}

export async function closeDb() {
  if (cachedClient) {
    await cachedClient.end({ timeout: 5 });
    cachedClient = null;
    cachedDb = null;
    cachedUrl = null;
  }
}
