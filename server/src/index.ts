import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';
import { attachSocket } from './realtime/socket.js';
import { runMigrations } from './db/migrate.js';
import { seedAdmin } from './db/seed.js';
import { closePool } from './db/pool.js';
import { scheduleRetention } from './services/maintenance.js';
import { restoreAutoCallers } from './services/auto-call.js';

async function main() {
  await runMigrations();
  await seedAdmin();
  const app = createApp();
  const server = http.createServer(app);
  const io = attachSocket(server);
  scheduleRetention();
  await restoreAutoCallers();
  server.listen(config.PORT, config.HOST, () => {
    console.log(`[server] Krida API v${config.version} listening on http://${config.HOST}:${config.PORT}${config.clientOrigins.length ? ` (web app: ${config.clientOrigins.join(', ')})` : ''}`);
  });
  const shutdown = async () => {
    console.log('[server] shutting down');
    io.close();
    server.close();
    await closePool();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => { console.error('[server] failed to start', e); process.exit(1); });
