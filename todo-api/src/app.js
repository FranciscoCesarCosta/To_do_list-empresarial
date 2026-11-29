import express from 'express';
import { createAuth } from './auth.js';
import { createTasksRouter } from './tasks.js';
import { createUsersRouter } from './users.js';

// CORS: o frontend roda em outro endereço (outra "origem"), então o navegador
// só deixa ele chamar a API se ela responder com estes headers.
// Escrito à mão (são poucas linhas) para não depender de outra biblioteca.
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
    // "preflight": o navegador pergunta antes se pode fazer a requisição
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  };
}

// Monta o app recebendo as dependências como parâmetro (banco, segredo, publicador).
// Isso permite que os testes passem versões "de mentira" (banco em memória, publicador falso).
export function createApp({ db, jwtSecret, jwtExpiresIn, publisher, corsOrigin }) {
  const app = express();
  const auth = createAuth({ db, secret: jwtSecret, expiresIn: jwtExpiresIn });

  app.use(cors(corsOrigin));
  app.use(express.json());

  // Rota pública: usada pelo serviço de deploy para saber se a API está no ar.
  app.get('/health', (req, res) => res.json({ status: 'ok', service: 'todo-api' }));

  app.use('/auth', auth.router);
  app.get('/me', auth.authenticate, (req, res) => res.json(req.user));
  app.use('/users', auth.authenticate, createUsersRouter(db, auth));
  app.use('/tasks', auth.authenticate, createTasksRouter(db, auth, publisher));

  app.use((req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

  // Sempre responde JSON (nunca HTML com stack trace).
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'JSON inválido no corpo da requisição.' });
    }
    console.error(err);
    res.status(500).json({ error: 'Erro interno do servidor.' });
  });

  return app;
}
