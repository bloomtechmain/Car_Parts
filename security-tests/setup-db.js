// (Re)creates the isolated test database "carparts_sectest" next to the database in backend/.env.
// It never touches your real database: everything happens in a separate database that is dropped first.
const path = require('path');
const fs = require('fs');
const BACKEND = path.resolve(__dirname, '../backend');
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
const { Client } = require(path.join(BACKEND, 'node_modules', 'pg'));

(async () => {
  const admin = new Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS carparts_sectest WITH (FORCE)');
  await admin.query('CREATE DATABASE carparts_sectest');
  await admin.end();

  const u = new URL(process.env.DATABASE_URL);
  u.pathname = '/carparts_sectest';
  const db = new Client({ connectionString: u.toString() });
  await db.connect();
  await db.query(fs.readFileSync(path.join(BACKEND, 'src/migrations/001_init.sql'), 'utf8'));
  for (const f of ['migration_new_flow.sql', 'migration_selected_reply.sql']) {
    await db.query(fs.readFileSync(path.join(BACKEND, f), 'utf8'));
  }
  await db.end();
  console.log('carparts_sectest ready. The backend adds the remaining columns on first start.');
})().catch((e) => {
  console.error('Setup failed:', e.message);
  process.exit(1);
});
