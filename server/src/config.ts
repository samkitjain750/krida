import dotenv from 'dotenv';
import fs from 'node:fs';
import os from 'node:os';
import { z } from 'zod';

/**
 * Settings sources, highest priority first:
 *   1. real environment variables (PM2 / systemd / shell)
 *   2. ENV_FILE — one or more files, comma-separated, e.g. ENV_FILE=~/db.env,~/krida-api/shared/.env
 *      (first file wins for a key that appears twice; `~` means the home folder; `export KEY=…` lines are fine)
 *   3. ./.env in the working directory
 */
for (const raw of (process.env.ENV_FILE ?? '').split(',').map((f) => f.trim()).filter(Boolean)) {
  const file = raw.replace(/^~(?=$|\/)/, os.homedir());
  if (!fs.existsSync(file)) { console.error(`Invalid environment configuration:\n  - ENV_FILE: ${file} does not exist`); process.exit(1); }
  dotenv.config({ path: file, quiet: true });
}
dotenv.config({ quiet: true });

const bool = z
  .string()
  .optional()
  .transform((v) => (v === undefined ? undefined : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().default('0.0.0.0'),
  PUBLIC_URL: z.string().url().optional(), // legacy alias of CLIENT_ORIGIN (single-origin set-ups)
  // Split-origin production: the web app's origin(s), comma-separated, exact match (no wildcards).
  // The first one is used to build join / QR / TV links. Example: https://krida.socialsolicitor.tech
  CLIENT_ORIGIN: z.string().optional(),
  // This API's public URL (practice-phone links point here). Defaults to the request's own host.
  API_PUBLIC_URL: z.string().url().optional(),
  DB_POOL_SIZE: z.coerce.number().int().min(2).max(100).default(10),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().default(3306),
  DB_USER: z.string().default('bingo'),
  DB_PASSWORD: z.string().default(''),
  DB_NAME: z.string().default('krida'),
  APP_SECRET: z.string().min(32, 'APP_SECRET must be at least 32 characters'),
  COOKIE_SECURE: bool,
  TRUST_PROXY: z.string().optional(),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  ADMIN_NAME: z.string().default('Host'),
  ADMIN_CREDENTIALS_FILE: z.string().optional(),
  CLIENT_DIST: z.string().optional(), // optional: also serve a built client (single-origin / local use only)
  RATE_LIMIT_DISABLED: bool,
  // Allow anyone to create a host account from /host/signup. Set false to lock sign-up.
  HOST_SIGNUP_OPEN: bool,
});

// An empty line like `ADMIN_PASSWORD=` in a .env file means "not set", not "set to an empty string".
const parsed = EnvSchema.safeParse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== "")));
if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}

const origins = (parsed.data.CLIENT_ORIGIN ?? '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
for (const o of origins) {
  let ok = false;
  try { const u = new URL(o); ok = (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === o; } catch { /* invalid */ }
  if (!ok) { console.error(`Invalid environment configuration:\n  - CLIENT_ORIGIN: "${o}" must be an exact origin like https://krida.example.com`); process.exit(1); }
}
let version = '0.0.0';
try { version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version ?? version; } catch { /* keep default */ }

export const config = {
  ...parsed.data,
  clientOrigins: origins,
  version,
  isProd: parsed.data.NODE_ENV === 'production',
  cookieSecure: parsed.data.COOKIE_SECURE ?? parsed.data.NODE_ENV === 'production',
  rateLimitDisabled: parsed.data.RATE_LIMIT_DISABLED ?? false,
  // Default open so self-serve hosting works; set HOST_SIGNUP_OPEN=false to close it.
  hostSignupOpen: parsed.data.HOST_SIGNUP_OPEN ?? true,
};
export type AppConfig = typeof config;
