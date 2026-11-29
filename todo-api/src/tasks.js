import { Router } from 'express';

// Rotas de tarefas. Todas passam antes pelo "authenticate" (app.js),
// então aqui sempre existe req.user = { id, username, name, role }.
//
// NOVO: depois de cada mudança gravada no banco, publicamos uma mensagem no
// RabbitMQ (publisher.publish). A eventos-api recebe e guarda como evento.
// Publicamos SÓ depois do banco confirmar: nunca avisamos algo que não aconteceu.
export function createTasksRouter(db, { requireRole }, publisher) {
  const router = Router();

  const isManager = (user) => user.role === 'gerente';

  // Devolve a tarefa ou undefined (ids inválidos também viram undefined).
  async function findTask(idParam) {
    const id = Number(idParam);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) return undefined;

    const { rows } = await db.query('SELECT * FROM tasks WHERE id = $1', [id]);
    return rows[0];
  }

  router.use(requireRole('gerente', 'funcionario'));

  // GET /tasks  -> gerente: todas (filtro ?assigned_to=) | funcionário: só as suas
  router.get('/', async (req, res) => {
    let result;

    if (isManager(req.user)) {
      const { assigned_to } = req.query;
      if (assigned_to !== undefined && typeof assigned_to !== 'string') {
        return res.status(400).json({ error: '"assigned_to" deve ser um único valor.' });
      }
      result = assigned_to
        ? await db.query('SELECT * FROM tasks WHERE assigned_to = $1 ORDER BY id', [assigned_to])
        : await db.query('SELECT * FROM tasks ORDER BY id');
    } else {
      result = await db.query('SELECT * FROM tasks WHERE assigned_to = $1 ORDER BY id', [req.user.username]);
    }

    res.json(result.rows);
  });

  // GET /tasks/:id
  router.get('/:id', async (req, res) => {
    const task = await findTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Tarefa não encontrada.' });

    if (!isManager(req.user) && task.assigned_to !== req.user.username) {
      return res.status(403).json({ error: 'Você só pode ver as suas próprias tarefas.' });
    }
    res.json(task);
  });

  // POST /tasks  (somente gerente)
  router.post('/', requireRole('gerente'), async (req, res) => {
    const { title, description = null, assigned_to } = req.body ?? {};

    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: '"title" é obrigatório (texto).' });
    }
    if (typeof assigned_to !== 'string' || !assigned_to.trim()) {
      return res.status(400).json({ error: '"assigned_to" é obrigatório (username do funcionário).' });
    }
    if (description !== null && typeof description !== 'string') {
      return res.status(400).json({ error: '"description" deve ser texto.' });
    }

    // NOVO: agora os usuários estão no nosso banco, então dá para conferir
    // se o funcionário existe antes de atribuir a tarefa.
    const { rows: found } = await db.query(
      "SELECT 1 FROM users WHERE username = $1 AND role = 'funcionario'",
      [assigned_to.trim()]
    );
    if (found.length === 0) {
      return res.status(400).json({ error: `Funcionário "${assigned_to.trim()}" não encontrado.` });
    }

    // $1, $2... = parâmetros (protege contra SQL Injection).
    const { rows } = await db.query(
      `INSERT INTO tasks (title, description, assigned_to, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [title.trim(), description, assigned_to.trim(), req.user.username]
    );

    publisher.publish('tarefa.criada', { task: rows[0], by: req.user.username });
    res.status(201).json(rows[0]);
  });

  // PATCH /tasks/:id/completed  (somente o funcionário dono da tarefa)
  router.patch('/:id/completed', requireRole('funcionario'), async (req, res) => {
    const task = await findTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Tarefa não encontrada.' });

    if (task.assigned_to !== req.user.username) {
      return res.status(403).json({ error: 'Você só pode alterar as suas próprias tarefas.' });
    }

    const { completed } = req.body ?? {};
    if (typeof completed !== 'boolean') {
      return res.status(400).json({ error: '"completed" deve ser true ou false.' });
    }

    const { rows } = await db.query(
      'UPDATE tasks SET completed = $1 WHERE id = $2 RETURNING *',
      [completed, task.id]
    );

    // Só publica se o status MUDOU (marcar como concluída duas vezes não gera evento repetido).
    if (task.completed !== completed) {
      publisher.publish(completed ? 'tarefa.concluida' : 'tarefa.reaberta', {
        task: rows[0],
        by: req.user.username,
      });
    }
    res.json(rows[0]);
  });

  // DELETE /tasks/:id  (somente gerente)
  router.delete('/:id', requireRole('gerente'), async (req, res) => {
    const task = await findTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Tarefa não encontrada.' });

    await db.query('DELETE FROM tasks WHERE id = $1', [task.id]);

    publisher.publish('tarefa.excluida', { task, by: req.user.username });
    res.status(204).end();
  });

  return router;
}
