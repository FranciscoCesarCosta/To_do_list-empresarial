import { createApp } from './app.js';
import { createDb } from './db.js';
import { createConsumer } from './consumer.js';
import { createTelegramBot } from './telegram.js';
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

// O "notifier" é o bot do Telegram: envia avisos para todos que mandaram /start.
const notifier = createTelegramBot({
  token: process.env.TELEGRAM_BOT_TOKEN,
  db,
  subscribeCode: process.env.TELEGRAM_SUBSCRIBE_CODE || '',
  timezone: process.env.TIMEZONE || 'America/Fortaleza',
});
if (process.env.TELEGRAM_BOT_TOKEN) {
  notifier.startPolling(); // sem await: fica rodando em paralelo, escutando /start e /sair
} else {
  console.warn('[telegram] TELEGRAM_BOT_TOKEN não definido: notificações só no log.');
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
  notifier.stopPolling();
  await consumer.close();
  await db.end();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
