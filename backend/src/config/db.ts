import { Pool, PoolConfig } from 'pg';
import fs from 'fs';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Database TLS (F-12 / J-05). In production the server certificate is verified:
 *  - DB_CA_PATH: path to your provider's CA certificate (recommended)
 *  - DB_SSL_REJECT_UNAUTHORIZED=false: temporary escape hatch for providers with self-signed
 *    certificates — logs a warning; do not leave it on.
 */
function sslConfig(): PoolConfig['ssl'] {
  if (process.env.NODE_ENV !== 'production' && process.env.DB_SSL !== 'true') return false;
  if (process.env.DB_SSL_REJECT_UNAUTHORIZED === 'false') {
    console.warn('[db] WARNING: database TLS certificate is NOT verified (DB_SSL_REJECT_UNAUTHORIZED=false)');
    return { rejectUnauthorized: false };
  }
  const caPath = process.env.DB_CA_PATH;
  return caPath ? { ca: fs.readFileSync(caPath, 'utf8'), rejectUnauthorized: true } : { rejectUnauthorized: true };
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: sslConfig(),
  max: Number(process.env.DB_POOL_MAX || 10),
});

// An idle client error (e.g. DB restart) must not crash the process
pool.on('error', (err) => {
  console.error('[db] Idle client error:', err.message);
});

export default pool;
