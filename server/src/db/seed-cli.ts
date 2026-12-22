import { config } from '../config.js';
import { runMigrations } from './migrate.js';
import { seedAdmin } from './seed.js';
import { upsertAdmin } from '../services/admins.js';
import { closePool } from './pool.js';

async function main() {
  await runMigrations();
  if (process.argv.includes('--reset')) {
    if (!config.ADMIN_EMAIL || !config.ADMIN_PASSWORD) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD to reset the host password');
    await upsertAdmin(config.ADMIN_EMAIL, config.ADMIN_PASSWORD, config.ADMIN_NAME);
    console.log(`[seed] password reset for ${config.ADMIN_EMAIL}`);
  } else {
    await seedAdmin();
  }
  await closePool();
}
main().catch((e) => { console.error(e); process.exit(1); });
