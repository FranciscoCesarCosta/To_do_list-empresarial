import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { SignJWT } from 'jose';
import { createApp } from '../src/app.js';
import { handleTaskMessage } from '../src/task-messages.js';
import { createTelegramBot } from '../src/telegram.js';

// Sem Supabase, sem RabbitMQ e sem Telegram:
//  - banco em memória (PGlite) com o mesmo sql/schema.sql;
//  - "notifier" falso que só guarda o que seria enviado ao Telegram;
//  - tokens assinados aqui com o mesmo segredo (simulando a todo-api).

const JWT_SECRET = 'segredo-de-teste-com-mais-de-32-caracteres!!';
const sent = [];
const fakeNotifier = { notify: (event, change) => sent.push({ event, change }) };

let db, server, baseUrl, gerente, func1;

function makeToken(username, role, secret = JWT_SECRET) {
  return new SignJWT({ username, name: username, role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('1')
    .setIssuer('todo-api')
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(secret));
}

async function api(method, path, { token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const taskMessage = (id, type, task) => ({
  id, type, source: 'todo-api', occurred_at: new Date().toISOString(),
  data: { task, by: 'gerente1' },
});

before(async () => {
  db = new PGlite();
  await db.exec(readFileSync(new URL('../sql/schema.sql', import.meta.url), 'utf8'));

  const app = createApp({ db, jwtSecret: JWT_SECRET, notifier: fakeNotifier, corsOrigin: '*' });
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  gerente = await makeToken('gerente1', 'gerente');
  func1 = await makeToken('funcionario1', 'funcionario');
});

after(async () => {
  server.close();
  await db.close();
});

test('sem token -> 401; token com outro segredo -> 401', async () => {
  assert.equal((await api('GET', '/events')).status, 401);
  const fake = await makeToken('gerente1', 'gerente', 'outro-segredo-qualquer-com-32-caracteres-ou-mais');
  assert.equal((await api('GET', '/events', { token: fake })).status, 401);
});

test('gerente cria evento de agenda -> 201 e notifica', async () => {
  sent.length = 0;
  const res = await api('POST', '/events', {
    token: gerente,
    body: { title: 'Reunião geral', event_date: '2026-12-05T14:00:00-03:00', location: 'Sala 2' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.type, 'agenda');
  assert.equal(res.body.created_by, 'gerente1');
  assert.deepEqual(sent.map((s) => s.change), ['criado']);
});

test('validação: sem título ou com data inválida -> 400', async () => {
  assert.equal((await api('POST', '/events', { token: gerente, body: {} })).status, 400);
  assert.equal(
    (await api('POST', '/events', { token: gerente, body: { title: 'X', event_date: 'amanhã' } })).status,
    400
  );
});

test('funcionário lê a lista, mas não cria/edita/exclui (403)', async () => {
  const { body: ev } = await api('POST', '/events', { token: gerente, body: { title: 'Treinamento' } });

  assert.equal((await api('GET', '/events', { token: func1 })).status, 200);
  assert.equal((await api('POST', '/events', { token: func1, body: { title: 'X' } })).status, 403);
  assert.equal((await api('PUT', `/events/${ev.id}`, { token: func1, body: { title: 'X' } })).status, 403);
  assert.equal((await api('DELETE', `/events/${ev.id}`, { token: func1 })).status, 403);
});

test('gerente edita e exclui evento de agenda, notificando cada mudança', async () => {
  const { body: ev } = await api('POST', '/events', { token: gerente, body: { title: 'Confraternização' } });
  sent.length = 0;

  const upd = await api('PUT', `/events/${ev.id}`, { token: gerente, body: { title: 'Confraternização de fim de ano' } });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.title, 'Confraternização de fim de ano');

  assert.equal((await api('DELETE', `/events/${ev.id}`, { token: gerente })).status, 204);
  assert.equal((await api('GET', `/events/${ev.id}`, { token: gerente })).status, 404);
  assert.deepEqual(sent.map((s) => s.change), ['atualizado', 'excluido']);
});

test('mensagem do RabbitMQ vira evento "tarefa" e notifica', async () => {
  sent.length = 0;
  const result = await handleTaskMessage(db, fakeNotifier, taskMessage('msg-1', 'tarefa.criada', {
    id: 7, title: 'Relatório mensal', assigned_to: 'funcionario1',
  }));

  assert.equal(result.status, 'saved');
  assert.equal(result.event.type, 'tarefa');
  assert.equal(result.event.action, 'tarefa.criada');
  assert.equal(result.event.task_id, 7);
  assert.equal(sent.length, 1);

  const lista = await api('GET', '/events?type=tarefa', { token: func1 });
  assert.ok(lista.body.some((e) => e.message_id === 'msg-1'));
});

test('idempotência: a mesma mensagem duas vezes grava e notifica só uma vez', async () => {
  const msg = taskMessage('msg-dup', 'tarefa.concluida', { id: 8, title: 'Planilha', assigned_to: 'funcionario1' });
  sent.length = 0;

  assert.equal((await handleTaskMessage(db, fakeNotifier, msg)).status, 'saved');
  assert.equal((await handleTaskMessage(db, fakeNotifier, msg)).status, 'duplicate');
  assert.equal(sent.length, 1);

  const { rows } = await db.query("SELECT count(*)::int AS n FROM events WHERE message_id = 'msg-dup'");
  assert.equal(rows[0].n, 1);
});

test('mensagem em formato inesperado é ignorada (não quebra nada)', async () => {
  assert.equal((await handleTaskMessage(db, fakeNotifier, { foo: 'bar' })).status, 'ignored');
  assert.equal((await handleTaskMessage(db, fakeNotifier, taskMessage('x', 'tarefa.inventada', { id: 1, title: 'a' }))).status, 'ignored');
});

test('evento de tarefa não pode ser editado (409)', async () => {
  const { event } = await handleTaskMessage(db, fakeNotifier, taskMessage('msg-409', 'tarefa.criada', {
    id: 9, title: 'Histórico', assigned_to: 'funcionario1',
  }));
  const res = await api('PUT', `/events/${event.id}`, { token: gerente, body: { title: 'Mudado' } });
  assert.equal(res.status, 409);
});

test('textos do Telegram', () => {
  const { buildText } = createTelegramBot({ db, timezone: 'America/Fortaleza' });

  assert.equal(
    buildText({ type: 'tarefa', action: 'tarefa.concluida', title: 'Planilha', assigned_to: 'funcionario1' }),
    '✅ funcionario1 concluiu a tarefa: Planilha'
  );

  const agenda = buildText(
    { type: 'agenda', title: 'Reunião', event_date: '2026-12-05T17:00:00Z', location: 'Sala 2' },
    'criado'
  );
  assert.match(agenda, /^📅 Novo evento: Reunião/);
  assert.match(agenda, /05\/12\/2026.*14:00/); // 17h UTC = 14h em Fortaleza
  assert.match(agenda, /📍 Sala 2/);
});

// ---------- Bot do Telegram (inscrição por /start) ----------
// "Telegram falso": guarda cada chamada e responde como a API real responderia.
function fakeTelegram({ blockedChats = [] } = {}) {
  const calls = [];
  const fetchFn = async (url, options) => {
    const method = url.split('/').pop();
    const body = JSON.parse(options.body);
    calls.push({ method, body });
    const blocked = blockedChats.includes(String(body.chat_id));
    const json = blocked
      ? { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }
      : { ok: true, result: {} };
    return { json: async () => json };
  };
  return { calls, fetchFn };
}

const startMessage = (chatId, text, extra = {}) => ({
  update_id: 1,
  message: { text, chat: { id: chatId, type: 'private', first_name: 'Teste', ...extra } },
});

async function subscriberIds() {
  const { rows } = await db.query('SELECT chat_id FROM telegram_subscribers ORDER BY chat_id');
  return rows.map((r) => String(r.chat_id));
}

test('bot: /start inscreve, /sair remove, e cada um recebe resposta', async () => {
  await db.query('DELETE FROM telegram_subscribers');
  const tg = fakeTelegram();
  const bot = createTelegramBot({ token: 'fake', db, fetchFn: tg.fetchFn });

  await bot.handleUpdate(startMessage(111, '/start'));
  await bot.handleUpdate(startMessage(-222, '/start@MeuBot', { type: 'group', title: 'Equipe' }));
  assert.deepEqual(await subscriberIds(), ['-222', '111']);

  await bot.handleUpdate(startMessage(111, '/sair'));
  assert.deepEqual(await subscriberIds(), ['-222']);

  assert.equal(tg.calls.filter((c) => c.method === 'sendMessage').length, 3); // 2 boas-vindas + 1 despedida
});

test('bot: notify envia para TODOS os inscritos', async () => {
  await db.query('DELETE FROM telegram_subscribers');
  const tg = fakeTelegram();
  const bot = createTelegramBot({ token: 'fake', db, fetchFn: tg.fetchFn });
  await bot.handleUpdate(startMessage(1, '/start'));
  await bot.handleUpdate(startMessage(2, '/start'));
  tg.calls.length = 0;

  await bot.notify({ type: 'agenda', title: 'Reunião' }, 'criado');

  assert.deepEqual(tg.calls.map((c) => String(c.body.chat_id)).sort(), ['1', '2']);
  assert.ok(tg.calls.every((c) => c.body.text.startsWith('📅 Novo evento: Reunião')));
});

test('bot: quem bloqueou o bot (403) sai da lista automaticamente', async () => {
  await db.query('DELETE FROM telegram_subscribers');
  const tg = fakeTelegram({ blockedChats: ['3'] });
  const bot = createTelegramBot({ token: 'fake', db, fetchFn: tg.fetchFn });
  await db.query("INSERT INTO telegram_subscribers (chat_id) VALUES (3), (4)");

  await bot.notify({ type: 'agenda', title: 'X' }, 'criado');
  assert.deepEqual(await subscriberIds(), ['4']);
});

test('bot: com código de inscrição, /start sem o código certo não inscreve', async () => {
  await db.query('DELETE FROM telegram_subscribers');
  const tg = fakeTelegram();
  const bot = createTelegramBot({ token: 'fake', db, subscribeCode: 'empresa123', fetchFn: tg.fetchFn });

  await bot.handleUpdate(startMessage(5, '/start'));
  await bot.handleUpdate(startMessage(6, '/start errado'));
  await bot.handleUpdate(startMessage(7, '/start empresa123'));

  assert.deepEqual(await subscriberIds(), ['7']);
});

test('bot: sem token, notify só registra no log (não chama o Telegram)', async () => {
  const tg = fakeTelegram();
  const bot = createTelegramBot({ token: '', db, fetchFn: tg.fetchFn });
  await bot.notify({ type: 'agenda', title: 'X' }, 'criado');
  assert.equal(tg.calls.length, 0);
});
