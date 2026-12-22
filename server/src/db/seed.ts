import fs from 'node:fs';
import { config } from '../config.js';
import { getPool, query } from './pool.js';
import { upsertAdmin } from '../services/admins.js';
import { randomToken } from '../lib/crypto.js';

/**
 * Creates the initial host account from ADMIN_EMAIL / ADMIN_PASSWORD.
 * If ADMIN_PASSWORD is not set and no admin exists yet, a strong password is generated and
 * written to ADMIN_CREDENTIALS_FILE (never logged).
 */
export async function seedAdmin(log = console.log) {
  const email = config.ADMIN_EMAIL;
  if (!email) { log('[seed] ADMIN_EMAIL not set — skipping admin seed'); return; }
  const [existing] = await query<{ id: number }>(getPool(), 'SELECT id FROM admins WHERE email = ?', [email.toLowerCase()]);
  if (config.ADMIN_PASSWORD) {
    if (!existing) {
      await upsertAdmin(email, config.ADMIN_PASSWORD, config.ADMIN_NAME);
      log(`[seed] created host account ${email}`);
    }
    return;
  }
  if (existing) return;
  const password = randomToken(15);
  await upsertAdmin(email, password, config.ADMIN_NAME);
  const file = config.ADMIN_CREDENTIALS_FILE ?? 'ADMIN_CREDENTIALS.txt';
  fs.writeFileSync(file, `Krida — host login\nEmail: ${email}\nPassword: ${password}\n\nChange this by setting ADMIN_PASSWORD and running: npm run seed -- --reset\n`, { mode: 0o600 });
  log(`[seed] created host account ${email}; generated password written to ${file}`);
}
