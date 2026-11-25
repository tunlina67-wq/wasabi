// scripts/seed.js — demo accounts for the prototype, so nobody has to set them up by hand in the SQL editor.
//   npm run seed
// Creates (or resets) one platform admin (active, with the master key for 🔑 Test accounts), one teacher and
// three students. All are active, their email is marked verified, and they skip the emailed login code,
// so the demo works even if email is down. Run it on the DEMO database only (after `npm run migrate -- --all`).
//
// Settings (optional, in .env.local or the environment):
//   SEED_PASSWORD      password for every demo account (default: wasabi-demo-2026)
//   SEED_EMAIL_DOMAIN  email domain of the demo accounts (default: example.com)
// Running it again is safe: existing demo accounts get the password, status and checks reset; nothing else is touched.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const envFile = path.join(root, '.env.local');
if (!fs.existsSync(envFile)) { console.error('No .env.local: copy .env.example to .env.local and fill it in.'); process.exit(1); }
for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

const password = process.env.SEED_PASSWORD || 'wasabi-demo-2026';
const domain = process.env.SEED_EMAIL_DOMAIN || 'example.com';
if (password.length < 8) { console.error('SEED_PASSWORD needs at least 8 characters.'); process.exit(1); }

const ACCOUNTS = [
  { name: 'Demo Admin', email: `admin@${domain}`, role: 'admin', master: 1 },
  { name: 'Demo Teacher', email: `teacher@${domain}`, role: 'teacher', master: 0 },
  { name: 'Student One', email: `student1@${domain}`, role: 'student', master: 0, studentNo: 'S0001' },
  { name: 'Student Two', email: `student2@${domain}`, role: 'student', master: 0, studentNo: 'S0002' },
  { name: 'Student Three', email: `student3@${domain}`, role: 'student', master: 0, studentNo: 'S0003' },
];

(async () => {
  const ca = path.join(root, 'certs', 'isrgrootx1.pem');
  const conn = await mysql.createConnection({
    host: process.env.TIDB_HOST, port: Number(process.env.TIDB_PORT || 4000), user: process.env.TIDB_USER,
    password: process.env.TIDB_PASSWORD, database: process.env.TIDB_DATABASE,
    ssl: fs.existsSync(ca) ? { ca: fs.readFileSync(ca, 'utf8') } : undefined,
  });
  try {
    const hash = await bcrypt.hash(password, 10);
    console.log(`Database: ${process.env.TIDB_DATABASE} on ${process.env.TIDB_HOST}\n`);
    for (const a of ACCOUNTS) {
      const [rows] = await conn.execute('SELECT id, role FROM users WHERE email = ?', [a.email]);
      if (rows[0] && rows[0].role !== a.role) {
        console.error(`  SKIPPED ${a.email}: it already exists as a ${rows[0].role}, not a ${a.role}.`);
        continue;
      }
      if (rows[0]) {
        await conn.execute(
          `UPDATE users SET name = ?, password_hash = ?, status = 'active', email_verified_at = COALESCE(email_verified_at, NOW()),
                  two_step_exempt = 1, failed_logins = 0, locked_until = NULL, master_key = ?,
                  student_no = COALESCE(student_no, ?) WHERE id = ?`,
          [a.name, hash, a.master, a.studentNo ?? null, rows[0].id]);
        console.log(`  reset    ${a.role.padEnd(7)} ${a.email}`);
      } else {
        await conn.execute(
          `INSERT INTO users (id, name, email, password_hash, role, status, email_verified_at, two_step_exempt, master_key, student_no)
           VALUES (?, ?, ?, ?, ?, 'active', NOW(), 1, ?, ?)`,
          [crypto.randomUUID(), a.name, a.email, hash, a.role, a.master, a.studentNo ?? null]);
        console.log(`  created  ${a.role.padEnd(7)} ${a.email}`);
      }
    }
    console.log(`\nPassword for all of them: ${password}\nDone.`);
  } finally {
    await conn.end();
  }
})().catch((e) => { console.error('Seed failed:', e.code ?? '', e.message); process.exit(1); });
