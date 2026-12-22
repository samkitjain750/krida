import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { config } from '../config.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Applies every *.sql file in ./migrations once, in filename order. */
export async function runMigrations(dbName = config.DB_NAME, log = console.log): Promise<string[]> {
  const conn = await mysql.createConnection({
    host: config.DB_HOST,
    port: config.DB_PORT,
    user: config.DB_USER,
    password: config.DB_PASSWORD,
    database: dbName,
    multipleStatements: false,
    timezone: 'Z',
  });
  await conn.query("SET time_zone = '+00:00'");
  const applied: string[] = [];
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(190) NOT NULL PRIMARY KEY,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB`);
    const [rows] = await conn.query<any[]>('SELECT name FROM schema_migrations');
    const done = new Set(rows.map((r) => r.name));
    const dir = path.join(here, 'migrations');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      const statements = sql
        .split(/;\s*$/m)
        .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
        .filter(Boolean);
      for (const stmt of statements) await conn.query(stmt);
      await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
      applied.push(file);
      log(`[migrate] applied ${file}`);
    }
    if (!applied.length) log('[migrate] schema up to date');
  } finally {
    await conn.end();
  }
  return applied;
}
