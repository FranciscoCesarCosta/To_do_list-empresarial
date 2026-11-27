// Cria (ou atualiza a senha de) um usuário.
// Uso: npm run user:create -- <username> "<nome>" <gerente|funcionario>
// A senha é pedida no terminal, para não ficar salva no histórico de comandos.
import { createInterface } from 'node:readline/promises';
import { createDb } from './db.js';
import { hashPassword } from './auth.js';

const [username, name, role] = process.argv.slice(2);

if (!username || !name || !['gerente', 'funcionario'].includes(role)) {
  console.error('Uso: npm run user:create -- <username> "<nome>" <gerente|funcionario>');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('Defina DATABASE_URL no arquivo .env.');
  process.exit(1);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const password = await rl.question(`Senha para "${username}" (mínimo 6 caracteres): `);
rl.close();

if (password.length < 6) {
  console.error('Senha muito curta.');
  process.exit(1);
}

const db = createDb();
try {
  // ON CONFLICT: se o username já existe, atualiza nome, perfil e senha.
  await db.query(
    `INSERT INTO users (username, name, password_hash, role)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (username) DO UPDATE
       SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, role = EXCLUDED.role`,
    [username, name, await hashPassword(password), role]
  );
  console.log(`Usuário "${username}" (${role}) salvo.`);
} catch (err) {
  console.error('Falha ao salvar usuário:', err.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
