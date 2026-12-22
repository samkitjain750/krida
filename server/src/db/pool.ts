import mysql, { type Pool, type PoolConnection, type RowDataPacket, type ResultSetHeader } from 'mysql2/promise';
import { config } from '../config.js';

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    pool = mysql.createPool({
      host: config.DB_HOST,
      port: config.DB_PORT,
      user: config.DB_USER,
      password: config.DB_PASSWORD,
      database: config.DB_NAME,
      connectionLimit: config.DB_POOL_SIZE,
      maxIdle: Math.min(config.DB_POOL_SIZE, 5),
      idleTimeout: 60_000,
      enableKeepAlive: true,
      waitForConnections: true,
      timezone: 'Z',
      dateStrings: false,
      supportBigNumbers: true,
      multipleStatements: false,
      charset: 'utf8mb4',
    });
    // READ COMMITTED: every read inside a transaction sees the latest committed rows once
    // a row lock has been acquired, which keeps claim / call / join checks race-free.
    //
    // time_zone = UTC: every DATETIME is written by CURRENT_TIMESTAMP/NOW() in the *session* zone and read
    // back by mysql2 as UTC (timezone: 'Z'). Without this, a MySQL server running in IST stored timer end
    // times 5 h 30 min ahead, so the Day timer showed "330:50". The two must always agree.
    (pool as any).pool.on('connection', (conn: any) => {
      conn.query("SET time_zone = '+00:00'");
      conn.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED');
    });
  }
  return pool;
}

export async function closePool() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export type Db = Pool | PoolConnection;
export type Row = RowDataPacket;

export async function query<T = Row>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await db.query<RowDataPacket[]>(sql, params);
  return rows as unknown as T[];
}

export async function execute(db: Db, sql: string, params: unknown[] = []): Promise<ResultSetHeader> {
  const [res] = await db.query<ResultSetHeader>(sql, params);
  return res;
}

/** Runs fn inside a transaction; retries on deadlock / lock wait timeout. */
export async function withTransaction<T>(fn: (conn: PoolConnection) => Promise<T>, retries = 3): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      const result = await fn(conn);
      await conn.commit();
      return result;
    } catch (err: any) {
      try { await conn.rollback(); } catch { /* ignore */ }
      const retryable = err?.code === 'ER_LOCK_DEADLOCK' || err?.code === 'ER_LOCK_WAIT_TIMEOUT';
      if (retryable && attempt < retries) continue;
      throw err;
    } finally {
      conn.release();
    }
  }
}
