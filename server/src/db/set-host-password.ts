/**
 * Create a host account or change its password, from the server's shell:
 *
 *   node dist/db/set-host-password.js host@example.com            # prompts twice (input hidden)
 *   echo 'new-password' | node dist/db/set-host-password.js host@example.com --stdin
 *   node dist/db/set-host-password.js host@example.com --name "Sam"
 *
 * Every existing sign-in of that host is ended, so a leaked password stops working at once.
 * The password is never printed or logged.
 */
import readline from 'node:readline';
import { runMigrations } from './migrate.js';
import { closePool, execute, getPool, query } from './pool.js';
import { upsertAdmin } from '../services/admins.js';

const args = process.argv.slice(2);
const email = (args.find((a) => !a.startsWith('--') && a.includes('@')) ?? process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
const nameIdx = args.indexOf('--name');
const fromStdin = args.includes('--stdin') || !process.stdin.isTTY;

function ask(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let muted = false;
    out._writeToOutput = (s: string) => { if (!muted || s.includes('\n')) out.output.write(muted ? '\n' : s); };
    rl.question(prompt, (v) => { rl.close(); resolve(v); });
    muted = true;
  });
}
async function readStdin(): Promise<string> {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.replace(/\r?\n$/, '');
}

async function main() {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Usage: node dist/db/set-host-password.js <email> [--name "Display name"] [--stdin]');
  let password: string;
  if (fromStdin) password = await readStdin();
  else {
    password = await ask(`New password for ${email}: `);
    const again = await ask('Repeat the password: ');
    if (password !== again) throw new Error('The two passwords do not match. Nothing was changed.');
  }
  if (password.length < 12) throw new Error('Please use at least 12 characters. Nothing was changed.');
  await runMigrations(undefined, () => undefined);
  const db = getPool();
  const [existing] = await query<{ id: number; display_name: string }>(db, 'SELECT id, display_name FROM admins WHERE email = ?', [email]);
  const name = nameIdx >= 0 ? String(args[nameIdx + 1] ?? '').trim() || 'Host' : existing?.display_name ?? 'Host';
  await upsertAdmin(email, password, name);
  const [row] = await query<{ id: number }>(db, 'SELECT id FROM admins WHERE email = ?', [email]);
  const r = await execute(db, 'UPDATE admin_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE admin_id = ? AND revoked_at IS NULL', [row.id]);
  console.log(`${existing ? 'Password changed' : 'Host account created'} for ${email}. Signed out ${r.affectedRows} existing session(s).`);
}
main().then(() => closePool()).catch(async (e) => { console.error(e instanceof Error ? e.message : e); await closePool(); process.exit(1); });
