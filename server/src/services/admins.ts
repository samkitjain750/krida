import bcrypt from 'bcryptjs';
import { getPool, query, execute } from '../db/pool.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, forbidden, unauthorized } from '../lib/errors.js';
import { config } from '../config.js';

export const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 12);
export const MIN_PASSWORD_LENGTH = 8;

export interface AdminRow {
  id: number; email: string; display_name: string; password_hash: string; is_active: number; is_guest?: number;
}
export interface AdminSession { id: number; email: string; name: string; guest: boolean }

export async function hashPassword(pw: string) { return bcrypt.hash(pw, 12); }

export function assertPasswordStrong(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) throw badRequest('WEAK_PASSWORD', `Please use at least ${MIN_PASSWORD_LENGTH} characters`);
}

export async function upsertAdmin(email: string, password: string, name: string) {
  const db = getPool();
  const hash = await hashPassword(password);
  await execute(
    db,
    `INSERT INTO admins (email, display_name, password_hash, is_guest) VALUES (?, ?, ?, 0)
     ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), display_name = VALUES(display_name), is_active = 1, is_guest = 0`,
    [email.toLowerCase(), name, hash],
  );
}

/** Public self-serve host signup (gated by HOST_SIGNUP_OPEN). Admins only — guests use guest-session. */
export async function signup(email: string, password: string, name: string, ip: string | null) {
  if (!config.hostSignupOpen) throw badRequest('SIGNUP_CLOSED', 'Host sign-up is not open right now.');
  assertPasswordStrong(password);
  const db = getPool();
  const normalised = email.toLowerCase();
  const [existing] = await query<{ id: number }>(db, 'SELECT id FROM admins WHERE email = ?', [normalised]);
  if (existing) throw conflict('EMAIL_TAKEN', 'An account with that email already exists. Sign in instead.');
  const hash = await hashPassword(password);
  const display = name.trim() || 'Host';
  const res = await execute(db, 'INSERT INTO admins (email, display_name, password_hash, is_guest) VALUES (?, ?, ?, 0)', [normalised, display, hash]);
  await audit(db, { actorType: 'ADMIN', adminId: res.insertId, action: 'ADMIN_SIGNUP', details: { email: normalised }, ip });
  return login(normalised, password, ip, null);
}

/** Change password for a real (non-guest) host; revokes every other session. */
export async function changePassword(adminId: number, currentPassword: string, newPassword: string, keepTokenHash: string | null, ip: string | null) {
  assertPasswordStrong(newPassword);
  const db = getPool();
  const [admin] = await query<AdminRow>(db, 'SELECT * FROM admins WHERE id = ? AND is_active = 1', [adminId]);
  if (!admin) throw unauthorized('Please sign in again');
  if (admin.is_guest) throw forbidden('Guest hosts do not have a password');
  const ok = await bcrypt.compare(currentPassword, admin.password_hash);
  if (!ok) throw unauthorized('Current password is incorrect');
  const hash = await hashPassword(newPassword);
  await execute(db, 'UPDATE admins SET password_hash = ? WHERE id = ?', [hash, adminId]);
  if (keepTokenHash) {
    await execute(db, 'UPDATE admin_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE admin_id = ? AND revoked_at IS NULL AND token_hash <> ?', [adminId, keepTokenHash]);
  } else {
    await execute(db, 'UPDATE admin_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE admin_id = ? AND revoked_at IS NULL', [adminId]);
  }
  await audit(db, { actorType: 'ADMIN', adminId, action: 'ADMIN_PASSWORD_CHANGED', ip });
}

async function issueSession(adminId: number, ip: string | null, ua: string | null) {
  const token = randomToken(32);
  await execute(
    getPool(),
    'INSERT INTO admin_sessions (admin_id, token_hash, ip, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)',
    [adminId, sha256(token), ip, ua?.slice(0, 255) ?? null, new Date(Date.now() + ADMIN_SESSION_TTL_MS)],
  );
  return token;
}

export async function login(email: string, password: string, ip: string | null, ua: string | null) {
  const db = getPool();
  const [admin] = await query<AdminRow>(db, 'SELECT * FROM admins WHERE email = ? AND is_active = 1', [email.toLowerCase()]);
  const ok = await bcrypt.compare(password, admin?.password_hash ?? DUMMY_HASH);
  if (!admin || !ok || admin.is_guest) {
    await audit(db, { actorType: 'SYSTEM', action: 'ADMIN_LOGIN_FAILED', details: { email: email.toLowerCase() }, ip });
    throw unauthorized('Incorrect email or password');
  }
  const token = await issueSession(admin.id, ip, ua);
  await execute(db, 'UPDATE admins SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [admin.id]);
  await audit(db, { actorType: 'ADMIN', adminId: admin.id, action: 'ADMIN_LOGIN', ip });
  return { token, admin: { id: admin.id, email: admin.email, name: admin.display_name, guest: false } satisfies AdminSession };
}

/**
 * Start (or reuse) a guest host session on this device — no email/password.
 * Creates an ephemeral admin row so existing game ownership (`created_by`) keeps working.
 */
export async function createGuestSession(existingToken: string | undefined | null, ip: string | null, ua: string | null) {
  const existing = await adminFromToken(existingToken);
  if (existing) return { token: null as string | null, admin: existing, reused: true };

  const db = getPool();
  // Expired guest cookie: re-issue a session for the same guest so their games stay listed.
  if (existingToken) {
    const [prior] = await query<{ id: number; email: string; display_name: string }>(
      db,
      `SELECT a.id, a.email, a.display_name FROM admin_sessions s
         JOIN admins a ON a.id = s.admin_id
        WHERE s.token_hash = ? AND a.is_guest = 1 AND a.is_active = 1
        ORDER BY s.id DESC LIMIT 1`,
      [sha256(existingToken)],
    );
    if (prior) {
      const token = await issueSession(prior.id, ip, ua);
      await execute(db, 'UPDATE admins SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [prior.id]);
      await audit(db, { actorType: 'ADMIN', adminId: prior.id, action: 'GUEST_HOST_RESUMED', ip });
      return { token, admin: { id: prior.id, email: prior.email, name: prior.display_name, guest: true } satisfies AdminSession, reused: true };
    }
  }

  const id = randomToken(12);
  const email = `guest+${id}@krida.local`;
  const hash = await hashPassword(randomToken(24));
  const res = await execute(db, 'INSERT INTO admins (email, display_name, password_hash, is_guest) VALUES (?, ?, ?, 1)', [email, 'Host', hash]);
  const token = await issueSession(res.insertId, ip, ua);
  await execute(db, 'UPDATE admins SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [res.insertId]);
  await audit(db, { actorType: 'ADMIN', adminId: res.insertId, action: 'GUEST_HOST_STARTED', ip });
  return {
    token,
    admin: { id: res.insertId, email, name: 'Host', guest: true } satisfies AdminSession,
    reused: false,
  };
}

export async function adminFromToken(token: string | undefined | null): Promise<AdminSession | null> {
  if (!token) return null;
  const [row] = await query<{ id: number; email: string; display_name: string; is_guest: number }>(
    getPool(),
    `SELECT a.id, a.email, a.display_name, a.is_guest FROM admin_sessions s JOIN admins a ON a.id = s.admin_id
     WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP(3) AND a.is_active = 1`,
    [sha256(token)],
  );
  return row ? { id: row.id, email: row.email, name: row.display_name, guest: !!row.is_guest } : null;
}

export async function logout(token: string | undefined, ip: string | null) {
  if (!token) return;
  const db = getPool();
  const [row] = await query<{ admin_id: number }>(db, 'SELECT admin_id FROM admin_sessions WHERE token_hash = ?', [sha256(token)]);
  await execute(db, 'UPDATE admin_sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE token_hash = ?', [sha256(token)]);
  if (row) await audit(db, { actorType: 'ADMIN', adminId: row.admin_id, action: 'ADMIN_LOGOUT', ip });
}
