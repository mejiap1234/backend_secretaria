import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { initDatabase, pool, query } from './db.js';

async function setup() {
  if (!process.env.JWT_SECRET) throw new Error('Falta JWT_SECRET en backend/.env');

  await initDatabase();

  const name = process.env.SECRETARY_NAME || 'Secretaria';
  const email = (process.env.SECRETARY_EMAIL || 'secretaria@navidad.local').trim().toLowerCase();
  const password = process.env.SECRETARY_PASSWORD || 'Navidad2026*';
  const passwordHash = await bcrypt.hash(password, 12);

  await query(
    `INSERT INTO users (name, email, password_hash, role, active)
     VALUES ($1,$2,$3,'secretary',TRUE)
     ON CONFLICT (email) DO UPDATE SET
       name=EXCLUDED.name,
       password_hash=EXCLUDED.password_hash,
       active=TRUE,
       updated_at=NOW()`,
    [name, email, passwordHash],
  );

  console.log('Base de datos preparada sin borrar información existente.');
  console.log(`Usuario de Secretaría: ${email}`);
  console.log(`Contraseña: ${password}`);
  await pool.end();
}

setup().catch(async (error) => {
  console.error(error);
  await pool.end();
  process.exit(1);
});
