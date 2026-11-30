
import { makeD1 } from './d1shim.mjs';
import crypto from 'node:crypto';
import { v2Tables } from './helpers.mjs';
const DB = makeD1(process.argv[2]);
const salt = crypto.randomBytes(16).toString('hex');
DB.raw.exec(`CREATE TABLE admins (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at TEXT NOT NULL)`);
DB.raw.prepare(`INSERT INTO admins (username, pass_hash, salt, created_at) VALUES ('admin', ?, ?, ?)`).run(crypto.pbkdf2Sync(process.argv[3], Buffer.from(salt,'hex'), 20000, 32, 'sha256').toString('hex'), salt, new Date().toISOString());
v2Tables(DB);
DB.raw.exec(`DELETE FROM settings WHERE k='upi_qr'`);
console.log('seeded');
