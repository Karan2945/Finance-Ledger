import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

const rawUrl = (process.env.DATABASE_URL || '')
  .trim()
  .replace(/^DATABASE_URL=/i, '')
  .trim()
  .replace(/^["']|["']$/g, '');

// drizzle-kit uses postgres.js with prepared statements enabled by default,
// which breaks on Supabase Transaction Pooler (port 6543). Switch to the
// Session Pooler (port 5432) on the same pooler host for Studio/CLI commands.
let studioUrl = rawUrl;
try {
  const parsed = new URL(rawUrl);
  if (parsed.hostname.endsWith('.pooler.supabase.com') && parsed.port === '6543') {
    parsed.port = '5432';
    studioUrl = parsed.toString();
  }
} catch {
  // Keep rawUrl if not a valid URL yet (e.g., empty during static checks)
}

export default defineConfig({
  schema: './src/db/schema.mjs',
  out: './src/db/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: studioUrl,
  },
});
