import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// config.ts reads the environment once at import, so each case runs in a fresh Node process.
const root = path.resolve(__dirname, '..');
const TSX = pathToFileURL(path.join(root, 'node_modules/tsx/dist/loader.mjs')).href; // resolve from the project, not the temp cwd
function load(env: Record<string, string>, cwd = os.tmpdir()) {
  const code = `import(${JSON.stringify(path.join(root, 'src/config.ts'))}).then((m) => console.log(JSON.stringify({ pw: m.config.DB_PASSWORD, port: m.config.DB_PORT, admin: m.config.ADMIN_PASSWORD ?? null, name: m.config.DB_NAME })))`;
  const base: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: env.HOME ?? os.homedir() };
  return spawnSync(process.execPath, ['--import', TSX, '-e', code], { cwd, env: { ...base, ...env }, encoding: 'utf8' });
}

describe('settings files (ENV_FILE) and empty values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krida-cfg-'));
  fs.writeFileSync(path.join(dir, 'db.env'), 'export DB_PASSWORD="from-db-env"\nDB_PORT=3310\n');
  fs.writeFileSync(path.join(dir, '.env'), 'DB_PASSWORD=from-dotenv\nDB_PORT=3306\nDB_NAME=krida\nADMIN_PASSWORD=\nAPP_SECRET=0123456789abcdef0123456789abcdef0123\n');

  it('reads ENV_FILE before ./.env, and treats ADMIN_PASSWORD= as not set', () => {
    const r = load({ ENV_FILE: path.join(dir, 'db.env') }, dir);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ pw: 'from-db-env', port: 3310, admin: null, name: 'krida' });
  });
  it('expands ~ in ENV_FILE and real environment variables still win', () => {
    const r = load({ HOME: dir, ENV_FILE: '~/db.env', DB_PORT: '3399' }, dir);
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ pw: 'from-db-env', port: 3399 });
  });
  it('stops with a clear message when ENV_FILE does not exist', () => {
    const r = load({ ENV_FILE: path.join(dir, 'missing.env') }, dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ENV_FILE');
  });
});
