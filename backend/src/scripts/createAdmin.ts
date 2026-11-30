/**
 * Create or reset an admin account with a strong generated password (F-01).
 *
 *   npx tsx src/scripts/createAdmin.ts <email> [--main] [--reset] [--reset-mfa]
 *
 *   --main       make this the main system admin (the only one who can manage users)
 *   --reset      the admin exists: give it a new generated password (signs out all sessions)
 *   --reset-mfa  turn off two-step verification (lost phone); it must be set up again at next login
 *
 * The password is printed ONCE. Store it in a password manager and change nothing else.
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import pool from '../config/db';

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((a) => !a.startsWith('--'));
  const makeMain = args.includes('--main');
  const reset = args.includes('--reset');
  const resetMfa = args.includes('--reset-mfa');

  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.error('Usage: npx tsx src/scripts/createAdmin.ts <email> [--main] [--reset] [--reset-mfa]');
    process.exit(1);
  }

  const existing = await pool.query(`SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND role = 'admin'`, [email]);
  const password = crypto.randomBytes(18).toString('base64url'); // 24 chars, ~144 bits
  const hash = await bcrypt.hash(password, 12);

  if (existing.rows[0]) {
    if (!reset && !resetMfa && !makeMain) {
      console.error('This admin already exists. Use --reset for a new password, --reset-mfa, or --main.');
      process.exit(1);
    }
    const id = existing.rows[0].id;
    if (reset) {
      await pool.query(
        `UPDATE users SET password_hash = $1, token_version = token_version + 1, failed_logins = 0, locked_until = NULL,
                is_active = true WHERE id = $2`,
        [hash, id]
      );
    }
    if (resetMfa) {
      await pool.query(
        `UPDATE users SET mfa_enabled = false, mfa_secret = NULL, mfa_pending_secret = NULL, mfa_last_step = NULL,
                token_version = token_version + 1 WHERE id = $1`,
        [id]
      );
    }
    if (makeMain) {
      await pool.query(`UPDATE users SET is_main_admin = (id = $1) WHERE role = 'admin'`, [id]);
    }
    await pool.query(
      `INSERT INTO audit_log (actor_id, action, target, ip, meta) VALUES (NULL, 'cli.admin_update', $1, 'cli', $2)`,
      [String(id), JSON.stringify({ reset, resetMfa, makeMain })]
    );
    console.log(`Admin ${email} updated.${reset ? `\nNew password (shown once): ${password}` : ''}`);
  } else {
    const r = await pool.query(
      `INSERT INTO users (email, password_hash, role, company_name, is_active, is_main_admin)
       VALUES ($1, $2, 'admin', 'CarParts Finder Admin', true, false) RETURNING id`,
      [email, hash]
    );
    if (makeMain) await pool.query(`UPDATE users SET is_main_admin = (id = $1) WHERE role = 'admin'`, [r.rows[0].id]);
    await pool.query(
      `INSERT INTO audit_log (actor_id, action, target, ip, meta) VALUES (NULL, 'cli.admin_create', $1, 'cli', $2)`,
      [String(r.rows[0].id), JSON.stringify({ main: makeMain })]
    );
    console.log(`Admin ${email} created${makeMain ? ' as MAIN admin' : ''}.\nPassword (shown once): ${password}`);
  }
  console.log('Two-step verification setup is required at first login.');
  await pool.end();
}

main().catch(async (err) => {
  console.error('Failed:', err.message);
  await pool.end();
  process.exit(1);
});
