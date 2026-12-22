import { runMigrations } from './migrate.js';
runMigrations().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
