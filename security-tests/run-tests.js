/* eslint-disable */
// Automated security test suite for CarParts Finder — test IDs follow Security_Testing_and_Fix_Plan.pdf (Section 5).
// Runs ONLY against the isolated test server (:3101) and the carparts_sectest database.
const path = require('path');
const fs = require('fs');
const BACKEND = path.resolve(__dirname, '../backend');
const req_ = (m) => require(path.join(BACKEND, 'node_modules', m));
require(path.join(BACKEND, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND, '.env') });
const { Pool } = req_('pg');
const bcrypt = req_('bcryptjs');
const { authenticator } = req_('otplib');
const sharp = req_('sharp');

const BASE = 'http://localhost:3101';
const MAIL_DIR = path.join(__dirname, 'mail');
const dbUrl = new URL(process.env.DATABASE_URL); dbUrl.pathname = '/carparts_sectest';
if (!dbUrl.pathname.endsWith('carparts_sectest')) throw new Error('refusing to run against a non-test DB');
const db = new Pool({ connectionString: dbUrl.toString() });

const results = [];
function record(id, name, pass, detail = '') {
  results.push({ id, name, pass: !!pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${id.padEnd(6)} ${name}${detail ? `  — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ipCounter = 10;

class Client {
  constructor(label) { this.label = label; this.cookie = null; this.ip = `198.51.100.${ipCounter++}`; }
  async req(method, url, body, opt = {}) {
    const ip = opt.ip || `198.51.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
    const headers = { 'X-Forwarded-For': ip, ...(opt.headers || {}) };
    if (!opt.noXrw) headers['X-Requested-With'] = 'XMLHttpRequest';
    if (this.cookie && !opt.noCookie) headers.Cookie = opt.cookieOverride || this.cookie;
    else if (opt.cookieOverride) headers.Cookie = opt.cookieOverride;
    let payload;
    if (opt.form) payload = opt.form;
    else if (opt.rawBody !== undefined) { payload = opt.rawBody; headers['Content-Type'] = 'application/json'; }
    else if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    const t0 = Date.now();
    const res = await fetch(BASE + url, { method, headers, body: payload, redirect: 'manual' });
    const ms = Date.now() - t0;
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) {
      const [kv] = c.split(';');
      if (kv.startsWith('cpf_session=')) this.cookie = kv.endsWith('=') ? null : kv;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    let json = null; const text = buf.toString('utf8');
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text, buf, headers: res.headers, setCookie: sc, ms };
  }
  get(u, o) { return this.req('GET', u, undefined, o); }
  post(u, b, o) { return this.req('POST', u, b, o); }
  patch(u, b, o) { return this.req('PATCH', u, b, o); }
  del(u, o) { return this.req('DELETE', u, undefined, o); }
}

const PW = {
  main: 'Main-Admin-Pass-9f3K!x', admin2: 'Second-Admin-Pass-7q!Lm', supX: 'SupplierX-Pass-4kd9!', supY: 'SupplierY-Pass-8ue2!',
  supZ: 'SupplierZ-Pass-3mz1!', supP: 'SupplierP-Pass-6xq5!', custA: 'CustomerA-Pass-2hj7!', custB: 'CustomerB-Pass-5ty3!',
  dualS: 'DualSupplier-Pass-1az8!', dualC: 'DualCustomer-Pass-9wq2!', newC: 'Fresh-Signup-Pass-7rk4!',
};

async function seed() {
  await db.query(`TRUNCATE audit_log, customers, supplier_replies, tickets, users RESTART IDENTITY CASCADE`);
  const ins = async (email, role, pw, extra = {}) => {
    const cols = { email, role, password_hash: await bcrypt.hash(pw, 12), ...extra };
    const keys = Object.keys(cols);
    const r = await db.query(`INSERT INTO users (${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING id`, keys.map((k) => cols[k]));
    return r.rows[0].id;
  };
  const ids = {};
  ids.main = await ins('main.admin@test.local', 'admin', PW.main, { is_main_admin: true, company_name: 'Admin' });
  ids.admin2 = await ins('ops.admin2@test.local', 'admin', PW.admin2, { company_name: 'Ops' });
  // The old default admin (F-01) — exists in the test DB with the known hash to prove it is NOT how you get in after the fix?
  // No: the fix removes the seed. We do NOT insert it; B-01 checks a fresh install has no such login.
  ids.supX = await ins('supplier.x@test.local', 'supplier', PW.supX, { company_name: 'X Motors', phone: '0712223334' });
  ids.supY = await ins('supplier.y@test.local', 'supplier', PW.supY, { company_name: 'Y Parts', phone: '0715556667' });
  ids.supZ = await ins('supplier.z@test.local', 'supplier', PW.supZ, { company_name: 'Z Spares', phone: '0718889990' });
  ids.supP = await ins('supplier.p@test.local', 'supplier', PW.supP, { company_name: 'Pending Co', is_active: false, approval_status: 'pending' });
  ids.custA = await ins('customer.a@test.local', 'customer', PW.custA, { phone: '0771112223' });
  ids.custB = await ins('customer.b@test.local', 'customer', PW.custB, { phone: '0774445556' });
  // Same person, both sides: supplier phone in a different format than the customer phone
  ids.dualS = await ins('Dual.Person@test.local', 'supplier', PW.dualS, { company_name: 'Dual Garage', phone: '+94 76 123 4567' });
  ids.dualC = await ins('dual.person@test.local', 'customer', PW.dualC, { phone: '076-1234567' });
  return ids;
}

async function adminLoginWithMfa(client, email, pw) {
  // First login: MFA not set up yet -> session with mfa=false -> set it up
  let r = await client.post('/api/auth/login', { email, password: pw, role: 'admin' });
  if (r.json?.mfa_required) return { r, secret: null };
  const setup = await client.post('/api/auth/mfa/setup');
  const secret = setup.json.secret;
  const en = await client.post('/api/auth/mfa/enable', { otp: authenticator.generate(secret) });
  return { r, setup, en, secret };
}

async function nextWindowCode(secret) {
  const remaining = 30 - (Math.floor(Date.now() / 1000) % 30);
  await sleep(remaining * 1000 + 300);
  return authenticator.generate(secret);
}

function readMails() {
  if (!fs.existsSync(MAIL_DIR)) return [];
  return fs.readdirSync(MAIL_DIR).sort().map((f) => {
    const raw = fs.readFileSync(path.join(MAIL_DIR, f), 'utf8');
    // decode quoted-printable / base64 bodies roughly
    let decoded = raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const b64 = raw.match(/Content-Transfer-Encoding: base64\r?\n(?:[^\r\n]+\r?\n)*\r?\n([A-Za-z0-9+/=\r\n]+)/g);
    if (b64) for (const b of b64) { const body = b.split(/\r?\n\r?\n/)[1] || ''; try { decoded += '\n' + Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8'); } catch {} }
    const decSubj = (raw.match(/^Subject: (.*(?:\r?\n[ \t].*)*)/m) || [])[1] || '';
    const subject = decSubj.replace(/\r?\n[ \t]/g, '').replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (_, enc, t) => enc.toUpperCase() === 'B' ? Buffer.from(t, 'base64').toString('utf8') : t.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
    const rcpt = (raw.match(/^X-Rcpt: (.*)$/m) || [])[1] || '';
    const bcc = /^Bcc:/mi.test(raw.split(/\r?\n\r?\n/)[0]);
    // The text/html MIME part, decoded — what a mail client actually renders
    let html = '';
    for (const part of raw.split(/\r?\n--[^\r\n]+\r?\n/)) {
      if (!/Content-Type: text\/html/i.test(part)) continue;
      const enc = (part.match(/Content-Transfer-Encoding: (\S+)/i) || [])[1] || '';
      let body = part.split(/\r?\n\r?\n/).slice(1).join('\n');
      if (/base64/i.test(enc)) body = Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8');
      else if (/quoted/i.test(enc)) body = Buffer.from(body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
      html += body;
    }
    return { file: f, raw, decoded, html, subject, rcpt, bcc };
  });
}
const clearMails = () => { if (fs.existsSync(MAIL_DIR)) for (const f of fs.readdirSync(MAIL_DIR)) fs.unlinkSync(path.join(MAIL_DIR, f)); };

async function main() {
  const ids = await seed();
  clearMails();
  const anon = new Client('anon');
  const main = new Client('main'), admin2 = new Client('admin2');
  const supX = new Client('supX'), supY = new Client('supY'), supZ = new Client('supZ'), supP = new Client('supP');
  const custA = new Client('custA'), custB = new Client('custB'), dualS = new Client('dualS'), dualC = new Client('dualC');

  /* ───────── A. Recon / config ───────── */
  {
    const r = await anon.get('/api/health');
    const h = r.headers;
    record('A-01', 'No X-Powered-By / version banner', !h.get('x-powered-by'), h.get('x-powered-by') || '');
    const need = { 'content-security-policy': /default-src 'self'/, 'strict-transport-security': /max-age=31536000/, 'x-content-type-options': /nosniff/,
      'x-frame-options': /SAMEORIGIN|DENY/, 'referrer-policy': /no-referrer/, 'permissions-policy': /camera=\(\)/ };
    const missing = Object.entries(need).filter(([k, re]) => !re.test(h.get(k) || '')).map(([k]) => k);
    record('J-02', 'Security headers present (CSP, HSTS, nosniff, frame, referrer, permissions)', missing.length === 0, missing.join(', '));
    record('J-02b', "CSP blocks framing and plugins (frame-ancestors 'none', object-src 'none')", /frame-ancestors 'none'/.test(h.get('content-security-policy')) && /object-src 'none'/.test(h.get('content-security-policy')));
    const paths = ['/.env', '/.git/config', '/uploads/', '/uploads/replies/', '/backend/.env', '/api/../.env', '/src/server.ts'];
    const exposed = [];
    for (const p of paths) { const x = await anon.get(p); if (x.status === 200 && !/<!doctype html/i.test(x.text)) exposed.push(`${p}=${x.status}`); }
    record('A-02', 'No .env/.git/source/upload listing exposed', exposed.length === 0, exposed.join(' '));
    const nf = await anon.get('/api/does-not-exist');
    record('A-02b', 'Unknown API route returns JSON 404', nf.status === 404 && nf.json?.error === 'Not found');
    const bad = await anon.post('/api/auth/login', undefined, { rawBody: '{"email": "x", bad json' });
    record('A-05', 'Malformed JSON → generic 400, no stack trace', bad.status === 400 && !/at |stack|SyntaxError|node_modules/i.test(bad.text), `${bad.status} ${bad.text.slice(0, 80)}`);
    const cors = await anon.get('/api/health', { headers: { Origin: 'https://evil.example' } });
    record('J-03', 'CORS does not allow an untrusted origin', cors.headers.get('access-control-allow-origin') !== 'https://evil.example', cors.headers.get('access-control-allow-origin') || 'none');
    const nullO = await anon.get('/api/health', { headers: { Origin: 'null' } });
    record('J-03b', 'CORS does not allow Origin: null', nullO.headers.get('access-control-allow-origin') !== 'null');
  }

  /* ───────── B. Authentication ───────── */
  {
    const r = await anon.post('/api/auth/login', { email: 'admin@carpartsfinder.com', password: 'AdminPass123!', role: 'admin' });
    record('B-01', 'Default admin credentials rejected', r.status === 401, String(r.status));
    const r2 = await anon.post('/api/auth/login', { email: 'admin@admin.com', password: 'admin', role: 'admin' });
    record('B-01b', 'Common admin/admin rejected', r2.status === 401);

    // B-02: password oracle — register a customer with the main admin's email and the admin's real password
    const probe = new Client('probe');
    const okGuess = await probe.post('/api/auth/register', { email: 'main.admin@test.local', phone: '0779990001', password: PW.main });
    const leak = /another account|this password/i.test(okGuess.text);
    record('B-02', 'Registration does not reveal whether a password matches another account', !leak && okGuess.status !== 400, `${okGuess.status} ${okGuess.json?.error || ''}`);
    const supApplyRight = await new Client('p').post('/api/auth/register-supplier', { company_name: 'Probe', email: 'supplier.x@test.local', phone: '0770000000', address: 'Somewhere', password: PW.supX });
    const supApplyWrong = await new Client('p').post('/api/auth/register-supplier', { company_name: 'Probe', email: 'supplier.x@test.local', phone: '0770000000', address: 'Somewhere', password: 'Wrong-Guess-Pass-77!' });
    record('B-02b', 'Supplier application: same answer for right and wrong password', supApplyRight.status === supApplyWrong.status && supApplyRight.json?.message === supApplyWrong.json?.message, `${supApplyRight.status}/${supApplyWrong.status}`);
    // The customer account just created with the admin email must not open the admin account
    const cross = await probe.post('/api/auth/login', { email: 'main.admin@test.local', password: PW.main, role: 'customer' });
    record('B-02c', 'Customer login with admin email+password opens only a customer session', cross.json?.user?.role === 'customer');
    // undo: delete the probe customer
    await db.query(`DELETE FROM users WHERE LOWER(email)='main.admin@test.local' AND role='customer'`);

    // B-05: enumeration — unknown email vs known email with wrong password
    const t = { known: [], unknown: [] }; let same = true;
    for (let i = 0; i < 4; i++) {
      const a = await new Client('e').post('/api/auth/login', { email: 'customer.b@test.local', password: 'Wrong-Password-' + i, role: 'customer' });
      const b = await new Client('e').post('/api/auth/login', { email: `nobody${i}@test.local`, password: 'Wrong-Password-' + i, role: 'customer' });
      t.known.push(a.ms); t.unknown.push(b.ms);
      if (a.status !== b.status || a.json?.error !== b.json?.error) same = false;
    }
    const avg = (x) => x.reduce((s, v) => s + v, 0) / x.length;
    record('B-05', 'Login: same status+message for unknown vs existing email', same);
    record('B-05b', 'Login: similar timing for unknown vs existing email', Math.abs(avg(t.known) - avg(t.unknown)) < 150, `known ${avg(t.known).toFixed(0)}ms / unknown ${avg(t.unknown).toFixed(0)}ms`);
    await db.query(`UPDATE users SET failed_logins = 0, locked_until = NULL`);

    // B-06: password policy
    const weak = ['12345678', 'password123', 'Password1', 'aaaaaaaaaaaa', 'x'.repeat(300)];
    const accepted = [];
    for (const [i, pw] of weak.entries()) {
      const r = await new Client('w').post('/api/auth/register', { email: `weak${i}@test.local`, phone: '0770000001', password: pw });
      if (r.status === 201) accepted.push(pw.slice(0, 12));
    }
    record('B-06', 'Weak / common / over-long passwords rejected', accepted.length === 0, accepted.join(','));
    const pwned = await new Client('w').post('/api/auth/register', { email: 'pwned@test.local', phone: '0770000001', password: 'iloveyou12345' });
    record('B-06b', 'Breached password (HIBP) rejected', pwned.status === 400 && /breach|common/i.test(pwned.json?.error || ''), pwned.json?.error || String(pwned.status));

    // B-07: pending supplier
    const p = await supP.post('/api/auth/login', { email: 'supplier.p@test.local', password: PW.supP, role: 'supplier' });
    record('B-07', 'Pending supplier cannot log in (no session issued)', p.status === 403 && !supP.cookie, String(p.status));
  }

  /* ───────── Log everyone in ───────── */
  const L = async (c, email, pw, role) => (await c.post('/api/auth/login', { email, password: pw, role }));
  const lx = await L(supX, 'supplier.x@test.local', PW.supX, 'supplier');
  await L(supY, 'supplier.y@test.local', PW.supY, 'supplier');
  await L(supZ, 'supplier.z@test.local', PW.supZ, 'supplier');
  await L(custA, 'customer.a@test.local', PW.custA, 'customer');
  await L(custB, 'customer.b@test.local', PW.custB, 'customer');
  await L(dualS, 'dual.person@test.local', PW.dualS, 'supplier');
  await L(dualC, 'dual.person@test.local', PW.dualC, 'customer');

  /* ───────── C. Session ───────── */
  {
    const sc = lx.setCookie.find((c) => c.startsWith('cpf_session=')) || '';
    record('C-06', 'Session cookie is HttpOnly + SameSite=Strict; no token in JSON body', /HttpOnly/i.test(sc) && /SameSite=Strict/i.test(sc) && !lx.json?.token, sc.split(';').slice(1).join(';'));
    const payloadB64 = supX.cookie.split('=')[1].split('.')[1];
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString());
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ ...payload, role: 'admin', mfa: true })).toString('base64url') + '.';
    const rNone = await anon.get('/api/admin/tickets', { cookieOverride: `cpf_session=${none}` });
    record('C-01', 'alg=none forged token rejected', rNone.status === 401, String(rNone.status));
    const crypto = require('crypto');
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const b = Buffer.from(JSON.stringify({ ...payload, role: 'admin', mfa: true })).toString('base64url');
    const worked = [];
    for (const guess of ['secret', 'changeme', 'change_this_to_a_long_random_secret_string', 'carparts']) {
      const sig = crypto.createHmac('sha256', guess).update(`${h}.${b}`).digest('base64url');
      const rr = await anon.get('/api/admin/tickets', { cookieOverride: `cpf_session=${h}.${b}.${sig}` });
      if (rr.status !== 401) worked.push(guess);
    }
    record('C-02', 'Guessed signing keys do not work (4 common keys tried)', worked.length === 0, worked.join(','));
    const parts = supX.cookie.split('=')[1].split('.');
    const tampered = `${parts[0]}.${Buffer.from(JSON.stringify({ ...payload, role: 'admin', mfa: true })).toString('base64url')}.${parts[2]}`;
    const rT = await anon.get('/api/admin/tickets', { cookieOverride: `cpf_session=${tampered}` });
    record('C-03', 'Role claim tampering (unsigned change) rejected', rT.status === 401, String(rT.status));
    const legacy = await anon.get('/api/supplier/tickets', { headers: { Authorization: 'Bearer ' + supX.cookie.split('=')[1] } });
    record('C-06b', 'Bearer tokens no longer accepted (localStorage tokens dead)', legacy.status === 401);

    const csrf = await supX.post('/api/supplier/tickets/1/reply', { delivery_days: 3 }, { noXrw: true });
    record('C-07', 'State-changing request without X-Requested-With blocked (CSRF)', csrf.status === 403, String(csrf.status));
  }

  /* ───────── B-09 / F-14: admin MFA + main admin ───────── */
  let mainSecret, admin2Secret;
  {
    const first = await main.post('/api/auth/login', { email: 'main.admin@test.local', password: PW.main, role: 'admin' });
    const before = await main.get('/api/admin/tickets');
    record('B-09a', 'Admin without MFA set up is blocked from admin API', before.status === 403 && before.json?.code === 'MFA_SETUP_REQUIRED', `${first.status} → ${before.status} ${before.json?.code}`);
    const setup = await main.post('/api/auth/mfa/setup');
    record('B-09b', 'MFA setup returns a QR code', setup.status === 200 && /^data:image\/png;base64,/.test(setup.json?.qr || ''));
    const wrong = await main.post('/api/auth/mfa/enable', { otp: '000000' });
    record('B-09c', 'MFA enable rejects a wrong code', wrong.status === 400);
    mainSecret = setup.json.secret;
    fs.writeFileSync(path.join(__dirname, 'main_secret.txt'), mainSecret);
    const code1 = authenticator.generate(mainSecret);
    const en = await main.post('/api/auth/mfa/enable', { otp: code1 });
    const after = await main.get('/api/admin/tickets');
    record('B-09d', 'After MFA is enabled the admin API opens', en.status === 200 && after.status === 200, `${en.status}/${after.status}`);
    const stored = (await db.query('SELECT mfa_secret FROM users WHERE id=$1', [ids.main])).rows[0].mfa_secret;
    record('B-09e', 'TOTP secret encrypted at rest (not stored in clear)', stored && !stored.includes(mainSecret));
    // login now requires the code
    const fresh = new Client('main2');
    const noOtp = await fresh.post('/api/auth/login', { email: 'main.admin@test.local', password: PW.main, role: 'admin' });
    record('B-09f', 'Admin login without code → mfa_required, no session', noOtp.json?.mfa_required === true && !fresh.cookie);
    const replay = await fresh.post('/api/auth/login', { email: 'main.admin@test.local', password: PW.main, role: 'admin', otp: code1 });
    record('B-09g', 'Re-using an already used TOTP code is rejected', replay.status === 401, String(replay.status));
    const badOtp = await fresh.post('/api/auth/login', { email: 'main.admin@test.local', password: PW.main, role: 'admin', otp: '123456' });
    record('B-09h', 'Wrong TOTP code rejected', badOtp.status === 401);
    await db.query('UPDATE users SET failed_logins = 0 WHERE id=$1', [ids.main]);

    // admin2: non-main admin, with MFA
    await admin2.post('/api/auth/login', { email: 'ops.admin2@test.local', password: PW.admin2, role: 'admin' });
    const s2 = await admin2.post('/api/auth/mfa/setup');
    admin2Secret = s2.json.secret;
    await admin2.post('/api/auth/mfa/enable', { otp: authenticator.generate(admin2Secret) });
  }

  /* ───────── Tickets for later tests ───────── */
  const mk = (over = {}) => ({ car_make: 'Toyota', car_model: 'Corolla', car_year: 2012, part_name: 'Headlight assembly', part_category: 'Lighting', part_description: 'Left side, original if possible', ...over });
  const tA = await custA.post('/api/tickets', mk());
  const tB = await custB.post('/api/tickets', mk({ part_name: 'Alternator', part_category: 'Electrical' }));
  const tDual = await dualC.post('/api/tickets', mk({ part_name: 'Radiator', part_category: 'Cooling' }));
  record('SETUP', 'Customers can raise requests', tA.status === 201 && tB.status === 201 && tDual.status === 201, `${tA.status}/${tB.status}/${tDual.status} ${tA.json?.error || ''}`);
  const idA = tA.json.ticket_id, idB = tB.json.ticket_id, idDual = tDual.json.ticket_id;

  /* ───────── E-05 / F-05: anonymity guard ───────── */
  {
    const smuggle = [
      ['part_description', 'call me 0771234567'], ['part_description', 'Call 077 123 4567 after 5'], ['part_description', '+94 77 123 4567'],
      ['part_description', 'mail me: me@gmail.com'], ['part_description', 'me at gmail dot com'], ['part_description', 'WhatsApp me'],
      ['part_description', 'see wa.me/94771234567'], ['part_description', 'insta @carguy_lk'], ['part_description', 'visit www.myshop.lk'],
      ['part_name', 'Headlight 0712345678'], ['car_vin', '0771234567'], ['car_model', 'Corolla viber'],
    ];
    const leaked = [];
    for (const [field, val] of smuggle) {
      const r = await custA.post('/api/tickets', mk({ [field]: val }));
      if (r.status !== 400) leaked.push(`${field}="${val}"→${r.status}`);
    }
    record('E-05', `Contact details blocked in request fields (${smuggle.length} variants)`, leaked.length === 0, leaked.join('; '));
    const legit = [
      { part_description: 'Turn signal lamp, fits 2010 2011 2012 models' }, { car_vin: 'KDH200-0012345' }, { car_vin: 'JTDBR32E720123456' },
      { part_description: 'Part no 90915-YZZD4, size 205/55 R16, approx 12,500 rupees' },
    ];
    const blocked = [];
    for (const l of legit) { const r = await custB.post('/api/tickets', mk(l)); if (r.status !== 201) blocked.push(`${JSON.stringify(l)}→${r.status} ${r.json?.error || ''}`); }
    record('E-05b', 'Legitimate part text is NOT blocked (no false positives)', blocked.length === 0, blocked.join('; '));
  }

  /* ───────── Supplier replies + uploads ───────── */
  const jpegWithGps = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#cc8800' } })
    .jpeg().withMetadata({ exif: { IFD0: { Make: 'SpyPhone', Model: 'OwnerCam', Artist: 'Supplier Real Name' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '6/1 55/1 0/1' } } }).toBuffer();
  const replyForm = (fields, file, name = 'photo.jpg', type = 'image/jpeg') => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    if (file) fd.append('image', new Blob([file], { type }), name);
    return fd;
  };
  const rX = await supX.post(`/api/supplier/tickets/${idA}/reply`, undefined, { form: replyForm({ price: 15000, delivery_days: 3, notes: 'Genuine part' }, jpegWithGps, '../../evil.jpg') });
  record('SETUP2', 'Supplier can reply with an image', rX.status === 201, `${rX.status} ${rX.json?.error || ''}`);
  const imgUrl = rX.json?.image_url || '';
  const imgPath = new URL(imgUrl).pathname;

  {
    // E-06: EXIF stripped
    const own = await supX.get(imgPath);
    let meta = {};
    try { meta = await sharp(own.buf).metadata(); } catch {}
    record('E-06', 'Uploaded image has no EXIF/GPS metadata (re-encoded)', own.status === 200 && !meta.exif && meta.format === 'webp', `status ${own.status} format ${meta.format} exif ${meta.exif ? 'PRESENT' : 'none'}`);
    record('F-10', 'Upload filename with ../ is ignored (random server name)', /\/[0-9a-f-]{36}\.webp$/.test(imgPath), imgPath);
    record('G-04', 'Served image headers: image/webp, nosniff, CSP sandbox', own.headers.get('content-type') === 'image/webp' && own.headers.get('x-content-type-options') === 'nosniff' && /sandbox/.test(own.headers.get('content-security-policy') || ''));
    const a = await anon.get(imgPath); const y = await supY.get(imgPath); const c = await custA.get(imgPath); const m = await main.get(imgPath);
    record('D-09', 'Image access: anon 401, other supplier 404, customer 403, admin 200', a.status === 401 && y.status === 404 && c.status === 403 && m.status === 200, `${a.status}/${y.status}/${c.status}/${m.status}`);
    const trav = await main.get('/api/files/replies/..%2f..%2f.env'); const trav2 = await main.get('/uploads/replies/..%2F..%2Fpackage.json');
    record('F-10b', 'Path traversal on file route blocked', trav.status === 404 && trav2.status === 404, `${trav.status}/${trav2.status}`);

    // F-05: HTML disguised as image
    const html = Buffer.from('<html><script>fetch("/api/auth/me").then(r=>r.text()).then(alert)</script></html>');
    const h1 = await supY.post(`/api/supplier/tickets/${idA}/reply`, undefined, { form: replyForm({ price: 1, delivery_days: 1 }, html, 'evil.html', 'image/png') });
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    const h2 = await supY.post(`/api/supplier/tickets/${idA}/reply`, undefined, { form: replyForm({ price: 1, delivery_days: 1 }, svg, 'x.svg', 'image/svg+xml') });
    record('F-05', 'HTML/SVG disguised as image rejected', h1.status === 400 && h2.status === 400, `${h1.status}/${h2.status}`);
    // Polyglot: real JPEG + appended HTML → accepted but payload gone
    const poly = Buffer.concat([jpegWithGps, Buffer.from('<script>alert(document.cookie)</script>')]);
    const h3 = await supY.post(`/api/supplier/tickets/${idA}/reply`, undefined, { form: replyForm({ price: 14000, delivery_days: 5 }, poly, 'poly.jpg.html') });
    let polyClean = false;
    if (h3.status === 201) { const f = await supY.get(new URL(h3.json.image_url).pathname); polyClean = f.status === 200 && !f.buf.toString('latin1').includes('<script>'); }
    record('G-01', 'Polyglot JPEG+HTML: stored copy contains no script', polyClean, String(h3.status));
    // G-02 size + bomb
    const big = Buffer.alloc(6 * 1024 * 1024, 1);
    const g1 = await supZ.post(`/api/supplier/tickets/${idB}/reply`, undefined, { form: replyForm({ price: 1, delivery_days: 1 }, big, 'big.jpg') });
    const bomb = await sharp({ create: { width: 20000, height: 20000, channels: 3, background: '#000' }, limitInputPixels: false }).png({ compressionLevel: 9 }).toBuffer();
    const g2 = await supZ.post(`/api/supplier/tickets/${idB}/reply`, undefined, { form: replyForm({ price: 1, delivery_days: 1 }, bomb, 'bomb.png', 'image/png') });
    record('G-02', 'Oversized file → 413, decompression bomb → 400', g1.status === 413 && g2.status === 400, `${g1.status}/${g2.status} (bomb ${(bomb.length / 1024).toFixed(0)}KB)`);
    const fd = replyForm({ price: 1, delivery_days: 1 }, jpegWithGps); fd.append('image', new Blob([jpegWithGps], { type: 'image/jpeg' }), 'b.jpg');
    const g3 = await supZ.post(`/api/supplier/tickets/${idB}/reply`, undefined, { form: fd });
    record('G-03', 'Multiple files in one upload rejected', g3.status === 400, String(g3.status));
  }

  /* ───────── D. Authorization ───────── */
  {
    const adminEps = [['GET', '/api/admin/tickets'], ['GET', `/api/admin/tickets/${idA}`], ['PATCH', `/api/admin/tickets/${idA}/status`], ['POST', `/api/admin/tickets/${idA}/send-options`],
      ['GET', '/api/admin/suppliers'], ['POST', '/api/admin/suppliers'], ['DELETE', `/api/admin/suppliers/${ids.supY}`], ['GET', '/api/admin/customers'],
      ['PATCH', `/api/admin/customers/${ids.custB}`], ['GET', '/api/admin/supplier-requests'], ['POST', `/api/admin/supplier-requests/${ids.supP}/approve`], ['GET', '/api/admin/audit-log']];
    const bad = [];
    for (const [m, u] of adminEps) {
      for (const [c, exp] of [[anon, 401], [custA, 403], [supX, 403]]) {
        const r = await c.req(m, u, m === 'GET' || m === 'DELETE' ? undefined : {});
        if (r.status !== exp) bad.push(`${c.label} ${m} ${u}→${r.status}`);
      }
    }
    record('D-01', `Admin API refused for anon/customer/supplier (${adminEps.length * 3} checks)`, bad.length === 0, bad.join('; '));
    const g1 = await custA.get(`/api/customer/tickets/${idB}`);
    const g2 = await custA.post(`/api/customer/tickets/${idB}/select`, { reply_id: 1 });
    record('D-02', "Customer can't read or act on another customer's request", g1.status === 404 && g2.status === 404, `${g1.status}/${g2.status}`);
    const cs = await custA.get('/api/supplier/tickets'); const sc = await supX.get('/api/customer/tickets');
    record('D-01b', 'Customer ↔ supplier APIs cross-blocked', cs.status === 403 && sc.status === 403);
    // D-04 / E-07: same person's supplier account must not see own customer request
    const dl = await dualS.get('/api/supplier/tickets');
    const seesOwn = (dl.json?.tickets || []).some((t) => t.id === idDual);
    const one = await dualS.get(`/api/supplier/tickets/${idDual}`);
    const rep = await dualS.post(`/api/supplier/tickets/${idDual}/reply`, undefined, { form: replyForm({ price: 10, delivery_days: 1 }) });
    record('E-07', 'Supplier never sees a request raised by their own customer account (email case + phone format differ)', !seesOwn && one.status === 404 && rep.status === 404, `list:${seesOwn} get:${one.status} reply:${rep.status}`);
    // D-06 mass assignment
    const ma = await new Client('ma').post('/api/auth/register', { email: 'mass@test.local', phone: '0770000002', password: 'Strong-Assign-Pass-81!', role: 'admin', is_active: true, is_main_admin: true, email_verified: true, token_version: 99 });
    const row = (await db.query(`SELECT role, is_main_admin, email_verified, token_version FROM users WHERE email='mass@test.local'`)).rows[0];
    record('D-06', 'Mass assignment on register ignored (role/is_main_admin/email_verified)', ma.status === 201 && row.role === 'customer' && !row.is_main_admin && row.email_verified === false && row.token_version === 0, JSON.stringify(row));
    const mp = await custA.patch('/api/customer/profile', { email: 'hijack@test.local', role: 'admin', is_active: false });
    const rowA = (await db.query(`SELECT email, role, is_active FROM users WHERE id=$1`, [ids.custA])).rows[0];
    record('D-06b', 'Mass assignment on profile update ignored', rowA.email === 'customer.a@test.local' && rowA.role === 'customer' && rowA.is_active, `${mp.status}`);
    // D-07 price tampering
    const neg = await supY.post(`/api/supplier/tickets/${idB}/reply`, undefined, { form: replyForm({ price: -5, delivery_days: 2 }) });
    const huge = await supY.post(`/api/supplier/tickets/${idB}/reply`, undefined, { form: replyForm({ price: 1e12, delivery_days: 2 }) });
    const withAdmin = await supY.post(`/api/supplier/tickets/${idB}/reply`, undefined, { form: replyForm({ price: 9000, delivery_days: 2, admin_price: 1 }) });
    const ap = withAdmin.status === 201 ? (await db.query('SELECT admin_price FROM supplier_replies WHERE id=$1', [withAdmin.json.id])).rows[0].admin_price : 'n/a';
    record('D-07', 'Supplier cannot set admin price; negative/huge prices rejected', neg.status === 400 && huge.status === 400 && ap === null, `neg ${neg.status}, huge ${huge.status}, admin_price ${ap}`);
    // D-08 main-admin-only users
    const u1 = await admin2.get('/api/admin/customers'), u2 = await admin2.get('/api/admin/suppliers'), u3 = await admin2.get('/api/admin/audit-log'), u4 = await admin2.patch(`/api/admin/customers/${ids.custB}`, { is_active: false });
    const tk = await admin2.get('/api/admin/tickets');
    const mainU = await main.get('/api/admin/customers');
    record('D-08', 'Only the main admin can view/manage users (secondary admin 403)', [u1, u2, u3, u4].every((r) => r.status === 403) && mainU.status === 200, `${u1.status}/${u2.status}/${u3.status}/${u4.status}, main ${mainU.status}`);
    const masked = (tk.json?.tickets || []).every((t) => !t.customer_email || t.customer_email.includes('***'));
    record('D-08b', 'Secondary admin sees tickets but customer emails are masked', tk.status === 200 && masked);
    // D-10 path tricks
    const tricks = [['GET', '/api/Admin/tickets'], ['GET', '/api/admin/tickets/'], ['GET', '/api/ADMIN/customers'], ['GET', '/api/admin/./customers'], ['GET', '/api/admin/customers?_method=GET']];
    const tb = [];
    for (const [m, u] of tricks) { const r = await custA.req(m, u); if (r.status === 200) tb.push(`${u}→200`); }
    record('D-10', 'Case/slash/dot path tricks do not bypass auth', tb.length === 0, tb.join(' '));
  }

  /* ───────── E. Anonymity (responses) ───────── */
  {
    const sup = JSON.stringify([(await supX.get('/api/supplier/tickets')).json, (await supX.get(`/api/supplier/tickets/${idA}`)).json, (await supX.get('/api/supplier/replies')).json]);
    const customerSecrets = ['customer.a@test.local', 'customer.b@test.local', '0771112223', '0774445556', 'customer.a', 'full_name', 'customer_user_id', 'location'];
    const leakS = customerSecrets.filter((s) => sup.includes(s));
    record('E-02', 'Supplier API responses contain no customer identity fields', leakS.length === 0, leakS.join(','));
    // set admin prices and send options to A so the customer sees options
    const det = await main.get(`/api/admin/tickets/${idA}`);
    const replyIds = det.json.replies.map((r) => r.id);
    for (const rid of replyIds) await main.patch(`/api/admin/tickets/${idA}/replies/${rid}`, { admin_price: 17500 });
    clearMails();
    const so = await main.post(`/api/admin/tickets/${idA}/send-options`, { reply_ids: replyIds });
    const cust = JSON.stringify([(await custA.get('/api/customer/tickets')).json, (await custA.get(`/api/customer/tickets/${idA}`)).json]);
    const supplierSecrets = ['supplier.x@test.local', 'supplier.y@test.local', 'X Motors', 'Y Parts', '15000', '14000', 'Genuine part', '/api/files/', 'image_url', 'company_name', 'supplier_email', 'supplier_id', '"notes"', '"price"'];
    const leakC = supplierSecrets.filter((s) => cust.includes(s));
    record('E-01', 'Customer API responses contain no supplier identity, supplier price, notes or images', so.status === 200 && leakC.length === 0, leakC.join(','));
    const detJ = JSON.stringify(det.json);
    record('E-09', 'Admin ticket detail does not expose the selection token hash', !/options_token"/.test(detJ));
  }

  /* ───────── H. Business logic: selection token ───────── */
  {
    await sleep(800);
    const mails = readMails();
    const optMail = mails.find((m) => /Pricing Options Ready/.test(m.subject));
    const link = optMail && (optMail.decoded.match(/select-option\?token=([0-9a-f]{64})&(?:amp;)?reply=(\d+)/) || []);
    const token = link[1], replyId = Number(link[2]);
    record('H-00', 'Options email contains a selection link', !!token);
    const stored = (await db.query('SELECT options_token, options_token_expires_at FROM tickets WHERE id=$1', [idA])).rows[0];
    record('F-08', 'Selection token stored hashed + has expiry', stored.options_token !== token && !!stored.options_token_expires_at);
    const prev = await anon.get(`/api/tickets/select-option?token=${token}&reply=${replyId}`);
    const pj = JSON.stringify(prev.json);
    record('E-10', 'Email-link preview shows no supplier identity', prev.status === 200 && !/supplier|company|X Motors|Y Parts/i.test(pj), String(prev.status));
    const badFmt = await anon.get(`/api/tickets/select-option?token=abc'%20OR%201=1--&reply=1`);
    const rnd = await anon.get(`/api/tickets/select-option?token=${'a'.repeat(64)}&reply=${replyId}`);
    record('H-03', 'Malformed/guessed selection tokens rejected', badFmt.status === 400 && rnd.status === 404, `${badFmt.status}/${rnd.status}`);
    // H-01 race: 20 parallel confirmations
    const racers = Array.from({ length: 20 }, (_, i) => new Client('race' + i).post('/api/tickets/confirm-selection', { token, reply_id: replyId }));
    const rr = await Promise.all(racers);
    const oks = rr.filter((r) => r.status === 200).length;
    record('H-01', 'Parallel double-selection: exactly one succeeds', oks === 1, `${oks} succeeded, others ${[...new Set(rr.filter((r) => r.status !== 200).map((r) => r.status))]}`);
    const again = await anon.post('/api/tickets/confirm-selection', { token, reply_id: replyId });
    record('H-02', 'Token cannot be reused after the order is closed', again.status === 404 || again.status === 410, String(again.status));
    // expired token
    const det = await main.get(`/api/admin/tickets/${idB}`);
    const ridB = det.json.replies.map((r) => r.id);
    for (const rid of ridB) await main.patch(`/api/admin/tickets/${idB}/replies/${rid}`, { admin_price: 22000 });
    clearMails();
    await main.post(`/api/admin/tickets/${idB}/send-options`, { reply_ids: ridB });
    await sleep(800);
    const m2 = readMails().find((m) => /Pricing Options Ready/.test(m.subject));
    const t2 = (m2.decoded.match(/token=([0-9a-f]{64})/) || [])[1];
    await db.query(`UPDATE tickets SET options_token_expires_at = NOW() - INTERVAL '1 minute' WHERE id=$1`, [idB]);
    const exp = await anon.get(`/api/tickets/select-option?token=${t2}&reply=${ridB[0]}`);
    record('H-02b', 'Expired selection token rejected', exp.status === 404, String(exp.status));
    await db.query(`UPDATE tickets SET options_token_expires_at = NOW() + INTERVAL '1 day' WHERE id=$1`, [idB]);
    // H-04 workflow
    const tC = await custA.post('/api/tickets', mk({ part_name: 'Brake pads', part_category: 'Brakes' }));
    const early = await custA.post(`/api/customer/tickets/${tC.json.ticket_id}/select`, { reply_id: 1 });
    const closedReply = await supZ.post(`/api/supplier/tickets/${idA}/reply`, undefined, { form: replyForm({ price: 10, delivery_days: 1 }) });
    const noPrice = await main.post(`/api/admin/tickets/${tC.json.ticket_id}/send-options`, { reply_ids: [999999] });
    const notOffered = await custB.post(`/api/customer/tickets/${idB}/select`, { reply_id: rX.json.id });
    record('H-04', 'Workflow skipping blocked (early select, reply to closed, send w/o price, select un-offered reply)', early.status === 400 && closedReply.status === 404 && noPrice.status === 400 && notOffered.status === 404, `${early.status}/${closedReply.status}/${noPrice.status}/${notOffered.status}`);
    // H-05 duplicate parallel replies
    const tD = await custB.post('/api/tickets', mk({ part_name: 'Wiper motor', part_category: 'Electrical' }));
    const dup = await Promise.all([1, 2, 3].map(() => supY.post(`/api/supplier/tickets/${tD.json.ticket_id}/reply`, undefined, { form: replyForm({ price: 5000, delivery_days: 2 }) })));
    const created = dup.filter((r) => r.status === 201).length;
    record('H-05', 'Parallel duplicate replies: exactly one stored', created === 1, dup.map((r) => r.status).join(','));
  }

  /* ───────── F. Injection ───────── */
  {
    const payloads = ["1' OR '1'='1", '1;SELECT pg_sleep(5)--', '1) UNION SELECT NULL--', "'||(SELECT version())||'", '1 AND 1=CAST((SELECT version()) AS int)'];
    const issues = [];
    for (const p of payloads) {
      const e = encodeURIComponent(p);
      for (const [c, u] of [[custA, `/api/customer/tickets/${e}`], [supX, `/api/supplier/tickets/${e}`], [main, `/api/admin/tickets/${e}`], [anon, `/api/tickets/select-option?token=${e}&reply=${e}`]]) {
        const r = await c.get(u);
        if (r.status === 200 || r.status >= 500 || r.ms > 4000 || /syntax|postgres|relation|column|pg_/i.test(r.text)) issues.push(`${u.slice(0, 40)}→${r.status}/${r.ms}ms`);
      }
      const l = await new Client('sqli').post('/api/auth/login', { email: `a${Math.random().toString(36).slice(2, 6)}@x.lk' OR 1=1--`, password: p, role: 'customer' });
      if (l.status === 200 || l.status >= 500) issues.push(`login→${l.status}`);
    }
    record('F-02', `Manual SQL injection payloads (${payloads.length} payloads × 5 entry points) — no 200/500/delay/DB error`, issues.length === 0, issues.join('; '));
    const big = await custA.get('/api/customer/tickets/99999999999999999999');
    record('I-01', 'Out-of-range id → 400, server stays up', big.status === 400 && (await anon.get('/api/health')).status === 200, String(big.status));
    const proto = await new Client('pp').post('/api/auth/login', JSON.parse('{"__proto__":{"role":"admin","isAdmin":true},"email":"customer.a@test.local","password":"x","role":"customer"}'));
    const after = await new Client('pp2').get('/api/admin/tickets');
    record('F-09', 'Prototype pollution payload has no effect', proto.status === 401 && after.status === 401 && ({}).isAdmin === undefined);
    // F-06 email HTML injection (no links — those are blocked by the PII guard)
    clearMails();
    const inj = await custA.post('/api/tickets', mk({ part_name: '<h1>URGENT</h1> Gearbox', part_description: '<img src=x onerror=alert(1)><b>bold</b> <a href=javascript:alert(1)>click</a>' }));
    await sleep(1200);
    const sm = readMails().filter((m) => /New Part Request/.test(m.subject));
    const rawHtml = sm.map((m) => m.html).join('\n');
    record('F-06', 'User text is HTML-escaped in supplier emails', inj.status === 201 && sm.length > 0 && !/<h1>URGENT|<img src=x|<a href=javascript/i.test(rawHtml) && /&lt;h1&gt;URGENT/.test(rawHtml), `status ${inj.status}, emails ${sm.length}`);
    // F-07 header injection
    clearMails();
    await anon.post('/api/tickets/contact', { name: 'Eve\r\nBcc: victim@evil.example', email: 'eve@test.local', subject: 'Hi\r\nBcc: victim@evil.example', message: 'hello <script>x</script>' });
    await sleep(1200);
    const cm = readMails().filter((m) => /Contact Form/.test(m.subject));
    const ok = cm.length === 1 && !/evil\.example/.test(cm[0].rcpt) && !cm[0].bcc && !/<script>x/.test(cm[0].html) && /&lt;script&gt;x/.test(cm[0].html);
    record('F-07', 'Contact form: no header injection (no extra Bcc), body escaped', ok, cm.length ? `rcpt ${cm[0].rcpt}` : 'no mail');
  }

  /* ───────── E-03: email anonymity audit ───────── */
  {
    const all = readMails();
    // Everything sent so far in this phase + a fresh full flow
    clearMails();
    const t = await custB.post('/api/tickets', mk({ part_name: 'Fuel pump', part_category: 'Fuel' }));
    await supX.post(`/api/supplier/tickets/${t.json.ticket_id}/reply`, undefined, { form: replyForm({ price: 30000, delivery_days: 4, notes: 'Used, tested' }) });
    const d = await main.get(`/api/admin/tickets/${t.json.ticket_id}`);
    await main.patch(`/api/admin/tickets/${t.json.ticket_id}/replies/${d.json.replies[0].id}`, { admin_price: 34000 });
    await main.post(`/api/admin/tickets/${t.json.ticket_id}/send-options`, { reply_ids: [d.json.replies[0].id] });
    await custB.post(`/api/customer/tickets/${t.json.ticket_id}/select`, { reply_id: d.json.replies[0].id });
    await sleep(2000);
    const mails = readMails();
    const toSupplier = mails.filter((m) => /supplier\.[xyz]@test\.local/.test(m.rcpt));
    const toCustomer = mails.filter((m) => /customer\.b@test\.local/.test(m.rcpt));
    const custIds = ['customer.b@test.local', '0774445556', 'customer.b'];
    const supIds = ['supplier.x@test.local', 'X Motors', '30000', 'Used, tested'];
    const leakToSup = toSupplier.filter((m) => custIds.some((s) => m.decoded.includes(s)));
    const leakToCust = toCustomer.filter((m) => supIds.some((s) => m.decoded.includes(s)));
    const multi = mails.filter((m) => m.rcpt.split(',').length > 1);
    record('E-03', `Email audit: ${toSupplier.length} supplier + ${toCustomer.length} customer emails carry no counterparty identity; one recipient each`,
      toSupplier.length > 0 && toCustomer.length > 0 && leakToSup.length === 0 && leakToCust.length === 0 && multi.length === 0,
      `${leakToSup.map((m) => m.subject)} ${leakToCust.map((m) => m.subject)} multi:${multi.length}`);
  }

  /* ───────── B-10 / F-11: email verification + held requests ───────── */
  {
    clearMails();
    const n = new Client('newcomer');
    const reg = await n.post('/api/auth/register', { email: 'newcomer@test.local', phone: '0770001234', password: PW.newC });
    const t = await n.post('/api/tickets', mk({ part_name: 'Side mirror', part_category: 'Body' }));
    const visible = (await supX.get('/api/supplier/tickets')).json.tickets.some((x) => x.id === t.json.ticket_id);
    await sleep(1000);
    const supMails1 = readMails().filter((m) => /New Part Request/.test(m.subject)).length;
    record('B-10a', 'Unverified account: request saved but held from suppliers (no supplier emails)', reg.status === 201 && t.json?.held === true && !visible && supMails1 === 0, `held=${t.json?.held} visible=${visible} mails=${supMails1}`);
    const vm = readMails().find((m) => /Verify your email/.test(m.subject));
    const vtok = vm && (vm.decoded.match(/verify-email\?token=([0-9a-f]{64})/) || [])[1];
    const bad = await anon.post('/api/auth/verify-email', { token: 'f'.repeat(64) });
    const ok = await anon.post('/api/auth/verify-email', { token: vtok });
    const reuse = await anon.post('/api/auth/verify-email', { token: vtok });
    await sleep(1500);
    const nowVisible = (await supX.get('/api/supplier/tickets')).json.tickets.some((x) => x.id === t.json.ticket_id);
    const supMails2 = readMails().filter((m) => /New Part Request/.test(m.subject)).length;
    record('B-10b', 'Verification link works once; request then released to suppliers', bad.status === 400 && ok.status === 200 && reuse.status === 400 && nowVisible && supMails2 > 0, `bad ${bad.status}, ok ${ok.status}, reuse ${reuse.status}, visible ${nowVisible}, mails ${supMails2}`);
  }

  /* ───────── C-04 / C-05 / B-08 revocation ───────── */
  {
    const before = await supZ.get('/api/supplier/tickets');
    await main.patch(`/api/admin/suppliers/${ids.supZ}`, { is_active: false });
    const afterDeact = await supZ.get('/api/supplier/tickets');
    record('C-04', 'Deactivated supplier is locked out immediately (same cookie)', before.status === 200 && afterDeact.status === 401, `${before.status} → ${afterDeact.status}`);
    const saved = supY.cookie;
    await supY.post('/api/auth/logout');
    const replay = await supY.get('/api/supplier/tickets', { cookieOverride: saved });
    record('C-05', 'Logged-out session cookie cannot be replayed', replay.status === 401, String(replay.status));
    // B-08: password change ends other sessions
    const other = new Client('custA-phone');
    await other.post('/api/auth/login', { email: 'customer.a@test.local', password: PW.custA, role: 'customer' });
    const wrongCur = await custA.patch('/api/customer/profile', { current_password: 'nope', new_password: 'Brand-New-Pass-55!x' });
    const chg = await custA.patch('/api/customer/profile', { current_password: PW.custA, new_password: 'Brand-New-Pass-55!x' });
    const me = await custA.get('/api/customer/profile'); const oth = await other.get('/api/customer/profile');
    record('B-08', 'Password change: wrong current rejected; other sessions signed out, this one kept', wrongCur.status === 400 && chg.status === 200 && me.status === 200 && oth.status === 401, `${wrongCur.status}/${chg.status}/${me.status}/${oth.status}`);
    // deleted admin2 session
    await db.query(`UPDATE users SET is_active = false WHERE id=$1`, [ids.admin2]);
    const a2 = await admin2.get('/api/admin/tickets');
    record('C-04b', 'Deactivated admin is locked out immediately', a2.status === 401);
  }

  /* ───────── K. Audit + logs ───────── */
  {
    const acts = (await db.query('SELECT DISTINCT action FROM audit_log')).rows.map((r) => r.action);
    const need = ['auth.login', 'auth.login_failed', 'auth.mfa_enabled', 'reply.admin_price', 'ticket.send_options', 'user.supplier_update', 'auth.logout', 'account.password_changed', 'ticket.blocked_contact_info'];
    const miss = need.filter((a) => !acts.includes(a));
    record('K-02', 'Audit log records security-relevant actions', miss.length === 0, miss.length ? 'missing ' + miss.join(',') : `${acts.length} action types`);
    const log = fs.readFileSync(path.join(__dirname, 'server.log'), 'utf8');
    const leaks = ['customer.a@test.local', 'customer.b@test.local', 'supplier.x@test.local', 'newcomer@test.local', '0771112223', PW.custA, PW.supX].filter((s) => log.includes(s));
    const tokenLeak = /[0-9a-f]{64}/.test(log);
    record('K-01', 'Server log contains no full emails, phones, passwords or tokens', leaks.length === 0 && !tokenLeak, leaks.join(',') + (tokenLeak ? ' token' : ''));
  }

  /* ───────── H-06 / I-02 ───────── */
  {
    const spam = new Client('spammer');
    await spam.post('/api/auth/login', { email: 'customer.b@test.local', password: PW.custB, role: 'customer' });
    let last;
    for (let i = 0; i < 12; i++) last = await spam.post('/api/tickets', mk({ part_name: `Part ${i}` }), { ip: `203.0.113.${i + 1}` });
    record('H-06', 'Per-account daily request limit enforced', last.status === 429, String(last.status));
    const huge = await anon.post('/api/auth/login', undefined, { rawBody: JSON.stringify({ email: 'a@b.lk', password: 'x'.repeat(200 * 1024), role: 'customer' }) });
    record('I-02', 'Oversized JSON body → 413', huge.status === 413, String(huge.status));
  }

  /* ───────── B-03 brute force (last: it trips limits) ───────── */
  {
    const atk = new Client('attacker');
    let lockedAt = null;
    for (let i = 1; i <= 11; i++) {
      const r = await atk.post('/api/auth/login', { email: 'supplier.x@test.local', password: 'Guess-' + i, role: 'supplier' }, { ip: `192.0.2.${i}` });
      if (r.status === 429) { lockedAt = i; break; }
    }
    const real = await new Client('owner').post('/api/auth/login', { email: 'supplier.x@test.local', password: PW.supX, role: 'supplier' });
    await sleep(800);
    const alert = readMails().some((m) => /sign-in temporarily locked/i.test(m.subject) && /supplier\.x@test\.local/.test(m.rcpt));
    record('B-03', 'Per-account lockout after 10 failures (attacker rotating IPs); owner alerted by email', lockedAt === 11 && real.status === 429 && alert, `locked at attempt ${lockedAt}, owner ${real.status}, alert ${alert}`);
    const one = new Client('flood');
    let blockedAt = null;
    for (let i = 1; i <= 32; i++) {
      // the real client IP is the LAST X-Forwarded-For entry (added by the proxy); the first one is attacker-controlled
      const r = await one.post('/api/auth/login', { email: `x${i}@test.local`, password: 'x', role: 'customer' }, { ip: `10.9.${i}.1, 192.0.2.250` });
      if (r.status === 429) { blockedAt = i; break; }
    }
    record('B-03b', 'IP rate limit (30/15 min) holds even when the client forges X-Forwarded-For', blockedAt === 31, `blocked at request ${blockedAt}`);
  }

  await db.end();
  const pass = results.filter((r) => r.pass).length;
  console.log(`\n${pass}/${results.length} passed`);
  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(results, null, 2));
  process.exit(pass === results.length ? 0 : 1);
}

main().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
