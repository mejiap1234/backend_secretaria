import 'dotenv/config';
import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error('Falta DATABASE_URL en backend/.env');
}

const useSsl = !process.env.DATABASE_URL.includes('localhost');

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
});

export function query(text, params = []) {
  return pool.query(text, params);
}

export async function initDatabase() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const schema = await fs.readFile(path.join(here, '..', 'sql', 'schema.sql'), 'utf8');
  await pool.query(schema);
  await pool.query(`
    INSERT INTO raffle_numbers (number)
    SELECT generate_series(0, 99)
    ON CONFLICT (number) DO NOTHING
  `);
}
