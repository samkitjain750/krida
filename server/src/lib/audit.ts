import type { Db } from '../db/pool.js';
import { execute } from '../db/pool.js';

export interface AuditEntry {
  gameId?: number | null;
  actorType: 'ADMIN' | 'PLAYER' | 'SYSTEM';
  adminId?: number | null;
  playerId?: number | null;
  action: string;
  details?: Record<string, unknown> | null;
  ip?: string | null;
}

export async function audit(db: Db, e: AuditEntry) {
  await execute(
    db,
    `INSERT INTO audit_logs (game_id, actor_type, admin_id, player_id, action, details, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [e.gameId ?? null, e.actorType, e.adminId ?? null, e.playerId ?? null, e.action, e.details ? JSON.stringify(e.details) : null, e.ip ?? null],
  );
}
