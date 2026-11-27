import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { SignJWT } from 'jose';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';

// Estes testes não precisam de Supabase nem de RabbitMQ:
//  - o banco é um Postgres em memória (PGlite), criado com o MESMO sql/schema.sql;
//  - o "publisher" é falso: só guarda as mensagens num array para conferirmos.

const JWT_SECRET = 'segredo-de-teste-com-mais-de-32-caracteres!!';
const published = [];
const fakePublisher = { publish: (type, data) => published.push({ type, data }) };

let db;
let server;
let baseUrl;

async function api(method, path, { token, body, rawBody } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined || rawBody !== undefined) headers['content-type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
}

async function login(username, password) {
  const res = await api('POST', '/auth/login', { body: { username, password } });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.token;
}

let gerente, func1, func2;

before(async () => {
  db = new PGlite();
  await db.exec(readFileSync(new URL('../sql/schema.sql', import.meta.url), 'utf8'));

  for (const [username, name, role] of [
    ['gerente1', 'Ana Gerente', 'gerente'],
    ['funcionario1', 'Bruno Func', 'funcionario'],
    ['funcionario2', 'Carla Func', 'funcionario'],
  ]) {
    await db.query('INSERT INTO users (username, name, password_hash, role) VALUES ($1, $2, $3, $4)', [
      username, name, await hashPassword('senha123'), role,
    ]);
  }

  const app = createApp({ db, jwtSecret: JWT_SECRET, publisher: fakePublisher, corsOrigin: '*' });
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  gerente = await login('gerente1', 'senha123');
  func1 = await login('funcionario1', 'senha123');
  func2 = await login('funcionario2', 'senha123');
});

after(async () => {
  server.close();
  await db.close();
});

test('health é público', async () => {
  const res = await api('GET', '/health');
  assert.equal(res.status, 200);
});

test('login com senha errada ou usuário inexistente -> 401 com a mesma mensagem', async () => {
  const a = await api('POST', '/auth/login', { body: { username: 'gerente1', password: 'errada' } });
  const b = await api('POST', '/auth/login', { body: { username: 'naoexiste', password: 'x' } });
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.body.error, b.body.error);
});

test('login sem campos -> 400', async () => {
  const res = await api('POST', '/auth/login', { body: {} });
  assert.equal(res.status, 400);
});

test('/me devolve o usuário do token (sem senha)', async () => {
  const res = await api('GET', '/me', { token: gerente });
  assert.equal(res.status, 200);
  assert.equal(res.body.username, 'gerente1');
  assert.equal(res.body.role, 'gerente');
  assert.equal(res.body.password_hash, undefined);
});

test('sem token -> 401; token assinado com outro segredo -> 401; token expirado -> 401', async () => {
  assert.equal((await api('GET', '/tasks')).status, 401);

  const fake = await new SignJWT({ username: 'gerente1', role: 'gerente' })
    .setProtectedHeader({ alg: 'HS256' }).setSubject('1').setIssuer('todo-api').setExpirationTime('5m')
    .sign(new TextEncoder().encode('outro-segredo-qualquer-com-32-caracteres-ou-mais'));
  assert.equal((await api('GET', '/tasks', { token: fake })).status, 401);

  const expired = await new SignJWT({ username: 'gerente1', role: 'gerente' })
    .setProtectedHeader({ alg: 'HS256' }).setSubject('1').setIssuer('todo-api')
    .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
    .sign(new TextEncoder().encode(JWT_SECRET));
  assert.equal((await api('GET', '/tasks', { token: expired })).status, 401);
});

test('GET /users: gerente lista funcionários; funcionário recebe 403', async () => {
  const ok = await api('GET', '/users?role=funcionario', { token: gerente });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.map((u) => u.username).sort(), ['funcionario1', 'funcionario2']);
  assert.ok(ok.body.every((u) => u.password_hash === undefined));

  assert.equal((await api('GET', '/users', { token: func1 })).status, 403);
});

test('gerente cria tarefa -> 201 e publica "tarefa.criada"', async () => {
  published.length = 0;
  const res = await api('POST', '/tasks', {
    token: gerente,
    body: { title: 'Relatório mensal', assigned_to: 'funcionario1' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.created_by, 'gerente1');

  assert.equal(published.length, 1);
  assert.equal(published[0].type, 'tarefa.criada');
  assert.equal(published[0].data.task.id, res.body.id);
  assert.equal(published[0].data.by, 'gerente1');
});

test('não cria tarefa para funcionário inexistente (nem publica)', async () => {
  published.length = 0;
  const res = await api('POST', '/tasks', { token: gerente, body: { title: 'X', assigned_to: 'fantasma' } });
  assert.equal(res.status, 400);
  assert.equal(published.length, 0);
});

test('funcionário não cria tarefa -> 403', async () => {
  const res = await api('POST', '/tasks', { token: func1, body: { title: 'X', assigned_to: 'funcionario1' } });
  assert.equal(res.status, 403);
});

test('funcionário só vê e altera as próprias tarefas', async () => {
  const { body: task } = await api('POST', '/tasks', {
    token: gerente, body: { title: 'Só do func1', assigned_to: 'funcionario1' },
  });

  const lista2 = await api('GET', '/tasks', { token: func2 });
  assert.ok(lista2.body.every((t) => t.assigned_to === 'funcionario2'));

  assert.equal((await api('GET', `/tasks/${task.id}`, { token: func2 })).status, 403);
  assert.equal(
    (await api('PATCH', `/tasks/${task.id}/completed`, { token: func2, body: { completed: true } })).status,
    403
  );
});

test('concluir publica "tarefa.concluida"; repetir não publica; reabrir publica "tarefa.reaberta"', async () => {
  const { body: task } = await api('POST', '/tasks', {
    token: gerente, body: { title: 'Concluir', assigned_to: 'funcionario1' },
  });
  published.length = 0;

  const done = await api('PATCH', `/tasks/${task.id}/completed`, { token: func1, body: { completed: true } });
  assert.equal(done.status, 200);
  assert.equal(done.body.completed, true);

  await api('PATCH', `/tasks/${task.id}/completed`, { token: func1, body: { completed: true } });
  await api('PATCH', `/tasks/${task.id}/completed`, { token: func1, body: { completed: false } });

  assert.deepEqual(published.map((m) => m.type), ['tarefa.concluida', 'tarefa.reaberta']);
});

test('gerente exclui -> 204 e publica "tarefa.excluida" com os dados da tarefa', async () => {
  const { body: task } = await api('POST', '/tasks', {
    token: gerente, body: { title: 'Apagar', assigned_to: 'funcionario2' },
  });
  published.length = 0;

  assert.equal((await api('DELETE', `/tasks/${task.id}`, { token: gerente })).status, 204);
  assert.equal((await api('GET', `/tasks/${task.id}`, { token: gerente })).status, 404);
  assert.equal(published[0].type, 'tarefa.excluida');
  assert.equal(published[0].data.task.title, 'Apagar');
});

test('JSON inválido -> 400; id inválido -> 404', async () => {
  assert.equal((await api('POST', '/tasks', { token: gerente, rawBody: '{oops' })).status, 400);
  assert.equal((await api('GET', '/tasks/abc', { token: gerente })).status, 404);
  assert.equal((await api('GET', '/tasks/99999999999', { token: gerente })).status, 404);
});

test('CORS: responde ao preflight com os headers', async () => {
  const res = await fetch(`${baseUrl}/tasks`, {
    method: 'OPTIONS',
    headers: { origin: 'http://localhost:5500', 'access-control-request-method': 'POST' },
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});
