// scripts/migrate.js — run the database migrations (db/migrations/NNN_*.sql) against the database in .env.local.
//   npm run migrate -- --all                          every file in order: for a NEW, empty database
//   npm run migrate -- db/migrations/030_x.sql        one file: for a database that already has the ones before it
// Each file is run statement by statement; it stops at the first error.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const envFile = path.join(root, '.env.local');
if (!fs.existsSync(envFile)) { console.error('No .env.local: copy .env.example to .env.local and fill it in.'); process.exit(1); }
for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const mysql = require('mysql2/promise');

const args = process.argv.slice(2);
const dir = path.join(root, 'db', 'migrations');
const files = args.includes('--all')
  ? fs.readdirSync(dir).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort().map((f) => path.join(dir, f))
  : args.map((f) => path.resolve(root, f));
if (!files.length) { console.log('Usage: npm run migrate -- --all   |   npm run migrate -- db/migrations/NNN_name.sql'); process.exit(1); }

const statements = (file) => fs.readFileSync(file, 'utf8')
  .split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).map((l) => l.replace(/\s--\s.*$/, '')).join('\n')
  .split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean).filter((s) => !/^USE\s/i.test(s));

(async () => {
  const ca = path.join(root, 'certs', 'isrgrootx1.pem');
  const conn = await mysql.createConnection({
    host: process.env.TIDB_HOST, port: Number(process.env.TIDB_PORT || 4000), user: process.env.TIDB_USER,
    password: process.env.TIDB_PASSWORD, database: process.env.TIDB_DATABASE, multipleStatements: false,
    ssl: fs.existsSync(ca) ? { ca: fs.readFileSync(ca, 'utf8') } : undefined,
  });
  try {
    for (const file of files) {
      const list = statements(file);
      console.log(`\n${path.basename(file)} (${list.length} statement(s))`);
      for (const [i, s] of list.entries()) {
        try {
          await conn.query(s);
          console.log(`  ok ${i + 1}/${list.length}: ${s.split('\n')[0].slice(0, 80)}`);
        } catch (e) {
          console.error(`  FAILED ${i + 1}/${list.length}: ${s.split('\n')[0].slice(0, 80)}\n  → ${e.code}: ${e.message}`);
          process.exit(1);
        }
      }
    }
    console.log('\nDone.');
  } finally {
    await conn.end();
  }
})().catch((e) => { console.error('Could not connect:', e.code ?? '', e.message); process.exit(1); });
