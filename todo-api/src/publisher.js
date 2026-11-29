import amqp from 'amqplib';
import { randomUUID } from 'node:crypto';

// Publicador de mensagens no RabbitMQ.
//
// Como funciona a comunicação entre as APIs:
//   todo-api --(publica)--> EXCHANGE "todo" (tipo topic) --(routing key "tarefa.*")--> FILA da eventos-api
//
// A todo-api não conhece a eventos-api: ela só "avisa" que algo aconteceu.
// Se a eventos-api estiver fora do ar, as mensagens ficam guardadas na fila e são
// processadas quando ela voltar. Isso é o "desacoplamento" que o RabbitMQ oferece.
const RETRY_MS = 5000;

export function createPublisher({ url, exchange = 'todo' }) {
  let channel = null;
  let connection = null;
  let closing = false;

  async function connect() {
    if (closing) return;

    let conn;
    try {
      conn = await amqp.connect(url);
    } catch (err) {
      console.error(`[rabbitmq] falha ao conectar (${err.message}). Nova tentativa em ${RETRY_MS / 1000}s.`);
      setTimeout(connect, RETRY_MS);
      return;
    }

    connection = conn;
    conn.on('error', (err) => console.error('[rabbitmq] erro na conexão:', err.message));
    // Se a conexão cair (RabbitMQ reiniciou, rede caiu...), reconecta sozinho.
    conn.on('close', () => {
      channel = null;
      connection = null;
      if (!closing) {
        console.warn(`[rabbitmq] conexão fechada. Reconectando em ${RETRY_MS / 1000}s.`);
        setTimeout(connect, RETRY_MS);
      }
    });

    try {
      const ch = await conn.createChannel();
      // durable: o exchange sobrevive a um restart do RabbitMQ.
      await ch.assertExchange(exchange, 'topic', { durable: true });
      channel = ch;
      console.log(`[rabbitmq] conectado. Publicando no exchange "${exchange}".`);
    } catch (err) {
      console.error('[rabbitmq] falha ao preparar o canal:', err.message);
      conn.close().catch(() => {}); // o evento "close" agenda a reconexão
    }
  }

  // Publica uma mensagem. "type" vira a routing key (ex.: "tarefa.criada").
  // Cada mensagem ganha um id único: a eventos-api usa esse id para não
  // gravar a mesma mensagem duas vezes (idempotência).
  function publish(type, data) {
    const message = {
      id: randomUUID(),
      type,
      source: 'todo-api',
      occurred_at: new Date().toISOString(),
      data,
    };

    if (!channel) {
      console.warn(`[rabbitmq] sem conexão: mensagem "${type}" NÃO foi enviada.`);
      return false;
    }

    channel.publish(exchange, type, Buffer.from(JSON.stringify(message)), {
      persistent: true, // a mensagem é gravada em disco no RabbitMQ
      contentType: 'application/json',
      messageId: message.id,
    });
    return true;
  }

  async function close() {
    closing = true;
    if (connection) await connection.close().catch(() => {});
  }

  return { connect, publish, close };
}
