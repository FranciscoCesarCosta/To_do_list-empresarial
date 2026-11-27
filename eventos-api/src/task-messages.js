// Processa UMA mensagem vinda da todo-api pelo RabbitMQ.
// Fica separado do consumer.js (que só cuida da conexão) para ser fácil de testar.
//
// Formato esperado (montado pelo publisher.js da todo-api):
// { id, type: "tarefa.criada", source, occurred_at, data: { task: {...}, by: "gerente1" } }

const KNOWN_TYPES = ['tarefa.criada', 'tarefa.concluida', 'tarefa.reaberta', 'tarefa.excluida'];

export async function handleTaskMessage(db, notifier, message) {
  const task = message?.data?.task;

  // Mensagem fora do formato: registramos e ignoramos (tentar de novo não vai consertar).
  if (!message?.id || !KNOWN_TYPES.includes(message.type) || !task?.id || !task?.title) {
    console.warn('[eventos] mensagem ignorada (formato inesperado):', JSON.stringify(message));
    return { status: 'ignored' };
  }

  // IDEMPOTÊNCIA: o RabbitMQ garante entregar "pelo menos uma vez", então a MESMA
  // mensagem pode chegar duas vezes (ex.: a API caiu antes de confirmar).
  // message_id é UNIQUE no banco; com ON CONFLICT DO NOTHING a segunda vez não grava nada.
  const { rows } = await db.query(
    `INSERT INTO events (type, title, description, action, task_id, assigned_to, created_by, message_id)
     VALUES ('tarefa', $1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (message_id) DO NOTHING
     RETURNING *`,
    [
      task.title,
      task.description ?? null,
      message.type,
      task.id,
      task.assigned_to ?? null,
      message.data.by ?? 'todo-api',
      message.id,
    ]
  );

  if (rows.length === 0) {
    console.log(`[eventos] mensagem ${message.id} já processada antes. Ignorando.`);
    return { status: 'duplicate' };
  }

  notifier.notify(rows[0], 'criado');
  return { status: 'saved', event: rows[0] };
}
