import { createApp } from './app.js';
import { createDb } from './db.js';
import { createConsumer } from './consumer.js';
import { createTelegramNotifier } from './telegram.js';
import { handleTaskMessage } from './task-messages.js';

for (const name of ['DATABASE_URL', 'JWT_SECRET', 'RABBITMQ_URL']) {
  if (!process.env[name]) {
    console.error(`Defina ${name} (arquivo .env localmente, ou no painel do serviço no deploy).`);
    process.exit(1);
  }
}

const port = process.env.PORT || 3001;
const db = createDb();

try {
  await db.query('SELECT 1');
} catch (err) {
  console.error('Não foi possível conectar ao banco:', err.message);
  process.exit(1);
}

const notifier = createTelegramNotifier({
  token: process.env.TELEGRAM_BOT_TOKEN,
  chatId: process.env.TELEGRAM_CHAT_ID,
  timezone: process.env.TIMEZONE || 'America/Fortaleza',
});
if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) {
  console.warn('[telegram] TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID não definidos: notificações só no log.');
}

// Cada mensagem que chega do RabbitMQ vira um evento no banco + aviso no Telegram.
const consumer = createConsumer({
  url: process.env.RABBITMQ_URL,
  onMessage: (message) => handleTaskMessage(db, notifier, message),
});
await consumer.connect();

const app = createApp({
  db,
  notifier,
  jwtSecret: process.env.JWT_SECRET,
  corsOrigin: process.env.CORS_ORIGIN || '*',
});

const server = app.listen(port, () => console.log(`eventos-api rodando na porta ${port}`));

async function shutdown(signal) {
  console.log(`${signal} recebido. Encerrando...`);
  server.close();
  await consumer.close();
  await db.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
