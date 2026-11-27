import express from 'express';
import { createAuth } from './auth.js';
import { createEventsRouter } from './events.js';

// Mesmo middleware de CORS da todo-api (veja o comentário lá).
export function cors(allowed = '*') {
  const origins = allowed.split(',').map((o) => o.trim());
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (origins.includes('*') || origins.includes(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origins.includes('*') ? '*' : origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  };
}

export function createApp({ db, jwtSecret, notifier, corsOrigin }) {
  const app = express();
  const auth = createAuth({ secret: jwtSecret });

  app.use(cors(corsOrigin));
  app.use(express.json());

  app.get('/health', (req, res) => res.json({ status: 'ok', service: 'eventos-api' }));
  app.use('/events', auth.authenticate, createEventsRouter(db, auth, notifier));

  app.use((req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'JSON inválido no corpo da requisição.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Erro interno do servidor.' });
  });

  return app;
}
