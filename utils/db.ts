import mysql from 'mysql2/promise';
import fs from 'fs';
import path from 'path';

const caCertPath = path.join(process.cwd(), 'certs', 'isrgrootx1.pem');

export function getConnection() {
  return mysql.createConnection({
    host: process.env.TIDB_HOST,
    port: Number(process.env.TIDB_PORT),
    user: process.env.TIDB_USER,
    timezone: 'Z',
    password: process.env.TIDB_PASSWORD,
    database: process.env.TIDB_DATABASE,
    ssl: {
      ca: fs.readFileSync(caCertPath, 'utf8'),
      minVersion: 'TLSv1.2',
    },
  });
}