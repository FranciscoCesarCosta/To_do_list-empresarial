import amqp from 'amqplib';

// Consumidor do RabbitMQ: escuta as mudanças de tarefas publicadas pela todo-api.
//
//   exchange "todo" (topic) --[binding "tarefa.*"]--> fila "eventos-api.tarefas" --> esta API
//
// A FILA é durável: se esta API estiver desligada, as mensagens ficam esperando nela.
//
// ack  = "processei, pode apagar da fila"
// nack = "deu errado" (com requeue=true volta para a fila; com false é descartada)
const RETRY_MS = 5000;

export function createConsumer({ url, onMessage, exchange = 'todo', queue = 'eventos-api.tarefas' }) {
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
    conn.on('close', () => {
      connection = null;
      if (!closing) {
        console.warn(`[rabbitmq] conexão fechada. Reconectando em ${RETRY_MS / 1000}s.`);
        setTimeout(connect, RETRY_MS);
      }
    });

    try {
      const ch = await conn.createChannel();
      await ch.assertExchange(exchange, 'topic', { durable: true });
      await ch.assertQueue(queue, { durable: true });
      await ch.bindQueue(queue, exchange, 'tarefa.*');
      // Recebe no máximo 10 mensagens por vez sem confirmar (não sobrecarrega a API).
      await ch.prefetch(10);

      await ch.consume(queue, async (msg) => {
        if (!msg) return; // o RabbitMQ cancelou o consumidor

        let payload;
        try {
          payload = JSON.parse(msg.content.toString());
        } catch {
          console.error('[rabbitmq] mensagem com JSON inválido descartada.');
          ch.nack(msg, false, false);
          return;
        }

        try {
          await onMessage(payload);
          ch.ack(msg);
        } catch (err) {
          // Erro ao processar (ex.: banco fora do ar). Devolve para a fila UMA vez;
          // se falhar de novo (msg.fields.redelivered), descarta para não entrar em loop infinito.
          const requeue = !msg.fields.redelivered;
          console.error(`[rabbitmq] erro ao processar mensagem (${err.message}). ${requeue ? 'Devolvendo para a fila.' : 'Descartando.'}`);
          ch.nack(msg, false, requeue);
        }
      });

      console.log(`[rabbitmq] conectado. Consumindo a fila "${queue}".`);
    } catch (err) {
      console.error('[rabbitmq] falha ao preparar o consumidor:', err.message);
      conn.close().catch(() => {});
    }
  }

  async function close() {
    closing = true;
    if (connection) await connection.close().catch(() => {});
  }

  return { connect, close };
}
