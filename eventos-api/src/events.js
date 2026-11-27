import { Router } from 'express';

// Valida o corpo de POST/PUT. Devolve { error } ou { value } com os campos limpos.
function validateEventBody(body) {
  const { title, description = null, event_date = null, location = null } = body ?? {};

  if (typeof title !== 'string' || !title.trim()) return { error: '"title" é obrigatório (texto).' };
  if (description !== null && typeof description !== 'string') return { error: '"description" deve ser texto.' };
  if (location !== null && typeof location !== 'string') return { error: '"location" deve ser texto.' };
  if (event_date !== null && (typeof event_date !== 'string' || Number.isNaN(Date.parse(event_date)))) {
    return { error: '"event_date" deve ser uma data válida (ex.: 2026-12-05T14:00:00-03:00).' };
  }

  return {
    value: {
      title: title.trim(),
      description: description?.trim() || null,
      location: location?.trim() || null,
      event_date: event_date ? new Date(event_date).toISOString() : null,
    },
  };
}

// Rotas de eventos. Todas exigem token (app.js).
//  - qualquer funcionário ou gerente LÊ a lista
//  - só o gerente cria, edita e exclui
//  - toda mudança gera notificação no Telegram
export function createEventsRouter(db, { requireRole }, notifier) {
  const router = Router();

  async function findEvent(idParam) {
    const id = Number(idParam);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) return undefined;
    const { rows } = await db.query('SELECT * FROM events WHERE id = $1', [id]);
    return rows[0];
  }

  router.use(requireRole('gerente', 'funcionario'));

  // GET /events  (filtro opcional ?type=agenda|tarefa). Mais recentes primeiro.
  router.get('/', async (req, res) => {
    const { type } = req.query;
    if (type !== undefined && type !== 'agenda' && type !== 'tarefa') {
      return res.status(400).json({ error: '"type" deve ser "agenda" ou "tarefa".' });
    }

    const { rows } = type
      ? await db.query('SELECT * FROM events WHERE type = $1 ORDER BY created_at DESC, id DESC', [type])
      : await db.query('SELECT * FROM events ORDER BY created_at DESC, id DESC');
    res.json(rows);
  });

  router.get('/:id', async (req, res) => {
    const event = await findEvent(req.params.id);
    if (!event) return res.status(404).json({ error: 'Evento não encontrado.' });
    res.json(event);
  });

  // POST /events  (gerente) - cria um evento de agenda
  router.post('/', requireRole('gerente'), async (req, res) => {
    const { error, value } = validateEventBody(req.body);
    if (error) return res.status(400).json({ error });

    const { rows } = await db.query(
      `INSERT INTO events (type, title, description, event_date, location, created_by)
       VALUES ('agenda', $1, $2, $3, $4, $5)
       RETURNING *`,
      [value.title, value.description, value.event_date, value.location, req.user.username]
    );

    // Sem "await": a resposta não espera o Telegram. Se ele falhar, só vai para o log.
    notifier.notify(rows[0], 'criado');
    res.status(201).json(rows[0]);
  });

  // PUT /events/:id  (gerente) - edita um evento de agenda
  router.put('/:id', requireRole('gerente'), async (req, res) => {
    const event = await findEvent(req.params.id);
    if (!event) return res.status(404).json({ error: 'Evento não encontrado.' });
    if (event.type !== 'agenda') {
      return res.status(409).json({ error: 'Eventos de tarefa são histórico e não podem ser editados.' });
    }

    const { error, value } = validateEventBody(req.body);
    if (error) return res.status(400).json({ error });

    const { rows } = await db.query(
      `UPDATE events
          SET title = $1, description = $2, event_date = $3, location = $4, updated_at = now()
        WHERE id = $5
        RETURNING *`,
      [value.title, value.description, value.event_date, value.location, event.id]
    );

    notifier.notify(rows[0], 'atualizado');
    res.json(rows[0]);
  });

  // DELETE /events/:id  (gerente)
  router.delete('/:id', requireRole('gerente'), async (req, res) => {
    const event = await findEvent(req.params.id);
    if (!event) return res.status(404).json({ error: 'Evento não encontrado.' });

    await db.query('DELETE FROM events WHERE id = $1', [event.id]);

    // Só avisa quando um evento de AGENDA é cancelado (apagar histórico não interessa à equipe).
    if (event.type === 'agenda') notifier.notify(event, 'excluido');
    res.status(204).end();
  });

  return router;
}
