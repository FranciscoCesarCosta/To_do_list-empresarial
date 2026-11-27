import { Router } from 'express';

// GET /users  (somente gerente) - lista usuários para o gerente escolher
// a quem atribuir uma tarefa. Filtro opcional: ?role=funcionario
// Nunca devolve o password_hash.
export function createUsersRouter(db, { requireRole }) {
  const router = Router();

  router.get('/', requireRole('gerente'), async (req, res) => {
    const { role } = req.query;
    if (role !== undefined && role !== 'gerente' && role !== 'funcionario') {
      return res.status(400).json({ error: '"role" deve ser "gerente" ou "funcionario".' });
    }

    const { rows } = role
      ? await db.query('SELECT id, username, name, role FROM users WHERE role = $1 ORDER BY name', [role])
      : await db.query('SELECT id, username, name, role FROM users ORDER BY name');

    res.json(rows);
  });

  return router;
}
