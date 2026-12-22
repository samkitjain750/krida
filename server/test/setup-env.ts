import dotenv from 'dotenv';
import path from 'node:path';
// Integration tests use a separate database so the live event data is never touched.
dotenv.config({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true } as any);
process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME ?? 'krida_test';
process.env.RATE_LIMIT_DISABLED = 'true';
process.env.COOKIE_SECURE = 'false';
delete process.env.ADMIN_EMAIL;
