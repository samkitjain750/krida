// PM2 process file for the Krida API (CloudPanel box, user krida-backend, Node + PM2 via nvm).
// The deploy script runs `pm2 startOrReload` with this file on every release. Once, after the first
// deploy:  pm2 save   (and `pm2 startup` if PM2 is not yet started on boot for this user).
const os = require('os');
const fs = require('fs');

const dir = process.env.KRIDA_API_DIR || `${os.homedir()}/krida-api`;
// Secrets file(s) the API reads before ./.env (DB_PASSWORD lives in ~/db.env). Comma-separated.
const envFiles = (process.env.KRIDA_ENV_FILE || `${os.homedir()}/db.env`).split(',').map((f) => f.trim()).filter((f) => f && fs.existsSync(f));

module.exports = {
  apps: [
    {
      name: 'krida-api',
      cwd: `${dir}/current`, // ./.env here is a link to ../../shared/.env
      script: 'dist/index.js',
      // One process: live game state is pushed over Socket.IO from this process.
      // Do not switch to cluster mode without adding a Socket.IO adapter (e.g. Redis).
      exec_mode: 'fork',
      instances: 1,
      node_args: '--enable-source-maps',
      max_memory_restart: '400M',
      kill_timeout: 10000, // lets the server close sockets and the DB pool on SIGINT
      env: { NODE_ENV: 'production', ...(envFiles.length ? { ENV_FILE: envFiles.join(',') } : {}) },
      out_file: `${dir}/shared/logs/out.log`,
      error_file: `${dir}/shared/logs/error.log`,
      time: true,
    },
  ],
};
