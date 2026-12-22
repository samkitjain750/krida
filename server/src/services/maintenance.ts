import { execute, getPool } from '../db/pool.js';
import { LIMITS } from '../middleware/guess-limit.js';

/**
 * Data retention (runs at start-up and every 6 hours):
 *  - deletes expired / revoked host sessions older than 7 days,
 *  - blanks IP addresses in audit_logs and mafia_game_events older than IP_RETENTION_DAYS (default 30).
 *    (Session rows, including their IP and user-agent, go with the session delete above.)
 * Game results, names and winners are kept until the host deletes the game (and can be exported as CSV first).
 */
export async function runRetention(ipDays = Number(process.env.IP_RETENTION_DAYS ?? 30)) {
  const db = getPool();
  const days = Number.isFinite(ipDays) && ipDays >= 1 ? Math.floor(ipDays) : 30;
  const s = await execute(db, `DELETE FROM admin_sessions WHERE (expires_at < NOW(3) - INTERVAL 7 DAY) OR (revoked_at IS NOT NULL AND revoked_at < NOW(3) - INTERVAL 7 DAY)`);
  const a = await execute(db, `UPDATE audit_logs SET ip = NULL WHERE ip IS NOT NULL AND created_at < NOW(3) - INTERVAL ${days} DAY`);
  const m = await execute(db, `UPDATE mafia_game_events SET ip = NULL WHERE ip IS NOT NULL AND created_at < NOW(3) - INTERVAL ${days} DAY`);
  for (const c of Object.values(LIMITS)) c.prune();
  return { sessionsDeleted: s.affectedRows, auditIpsCleared: a.affectedRows, mafiaIpsCleared: m.affectedRows };
}

export function scheduleRetention(log = console.log) {
  const run = () => runRetention().then((r) => { if (r.sessionsDeleted || r.auditIpsCleared || r.mafiaIpsCleared) log('[retention]', JSON.stringify(r)); }).catch((e) => console.error('[retention] failed', e));
  void run();
  return setInterval(run, 6 * 60 * 60 * 1000).unref();
}
