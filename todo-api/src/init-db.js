// Cria as tabelas no banco de DATABASE_URL. Uso: npm run db:init
import { readFileSync } from 'node:fs';
import { createDb } from './db.js';

if (!process.env.DATABASE_URL) {
  console.error('Defina DATABASE_URL no arquivo .env (veja o .env.example).');
  process.exit(1);
}

const sql = readFileSync(new URL('../sql/schema.sql', import.meta.url), 'utf8');
const db = createDb();

try {
  await db.query(sql);
  console.log('Tabelas "users" e "tasks" prontas no banco.');
} catch (err) {
  console.error('Falha ao criar as tabelas:', err.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
