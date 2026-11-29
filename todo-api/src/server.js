import { createApp } from './app.js';
import { createDb } from './db.js';
import { createPublisher } from './publisher.js';

// Falha cedo se faltar configuração: melhor do que quebrar na primeira requisição.
for (const name of ['DATABASE_URL', 'JWT_SECRET', 'RABBITMQ_URL']) {
  if (!process.env[name]) {
    console.error(`Defina ${name} (arquivo .env localmente, ou no painel do serviço no deploy).`);
    process.exit(1);
  }
}

const port = process.env.PORT || 3000;
const db = createDb();

try {
  await db.query('SELECT 1');
} catch (err) {
  console.error('Não foi possível conectar ao banco:', err.message);
  process.exit(1);
}

const publisher = createPublisher({ url: process.env.RABBITMQ_URL });
await publisher.connect(); // se o RabbitMQ estiver fora, a API sobe mesmo assim e tenta reconectar

const app = createApp({
  db,
  publisher,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',
  corsOrigin: process.env.CORS_ORIGIN || '*',
});

const server = app.listen(port, () => console.log(`todo-api rodando na porta ${port}`));

// Desligamento "gracioso": serviços de deploy mandam SIGTERM antes de parar o container.
// Paramos de aceitar requisições e fechamos RabbitMQ e banco com calma.
async function shutdown(signal) {
  console.log(`${signal} recebido. Encerrando...`);
  server.close();
  await publisher.close();
  await db.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
