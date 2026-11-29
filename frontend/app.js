// Frontend simples, sem framework. Conversa com as duas APIs usando fetch.
//
// Fluxo:
//  1. login na todo-api -> recebe o token JWT
//  2. guarda o token no localStorage e manda em todas as requisições
//     (header "Authorization: Bearer <token>"), para as DUAS APIs
//  3. a tela muda conforme o perfil (gerente vê os formulários de criação)
//
// SEGURANÇA: todo texto vindo da API é colocado com textContent (nunca innerHTML),
// assim um título como "<script>..." aparece como texto e não é executado (evita XSS).

const { TODO_API, EVENTOS_API } = window.CONFIG;
const $ = (sel) => document.querySelector(sel);

let session = JSON.parse(localStorage.getItem('session') || 'null'); // { token, user }

// ---------- Comunicação com as APIs ----------
async function request(baseUrl, method, path, body) {
  const headers = {};
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(baseUrl + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  // Token expirou ou é inválido: volta para a tela de login.
  if (res.status === 401 && session) {
    logout();
    throw new Error('Sessão expirada. Faça login novamente.');
  }

  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(data?.error || `Erro HTTP ${res.status}`);
  return data;
}

const todoApi = (method, path, body) => request(TODO_API, method, path, body);
const eventosApi = (method, path, body) => request(EVENTOS_API, method, path, body);

function showError(err) {
  $('#app-error').textContent = err ? err.message : '';
}

// Cria um elemento com texto (sempre via textContent).
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const formatDate = (iso) =>
  iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '';

// Texto amigável para o tipo de mensagem que veio da todo-api.
const ACTION_LABELS = {
  'tarefa.criada': 'Tarefa criada',
  'tarefa.concluida': 'Tarefa concluída',
  'tarefa.reaberta': 'Tarefa reaberta',
  'tarefa.excluida': 'Tarefa excluída',
};
const isGerente = () => session?.user.role === 'gerente';

// ---------- Login / logout ----------
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  $('#login-error').textContent = '';

  try {
    session = await todoApi('POST', '/auth/login', {
      username: form.get('username'),
      password: form.get('password'),
    });
    localStorage.setItem('session', JSON.stringify(session));
    e.target.reset();
    showApp();
  } catch (err) {
    $('#login-error').textContent = err.message;
  }
});

function logout() {
  session = null;
  localStorage.removeItem('session');
  $('#app-view').hidden = true;
  $('#login-view').hidden = false;
}
$('#logout').addEventListener('click', logout);

// ---------- Tarefas ----------
async function loadTasks() {
  const tasks = await todoApi('GET', '/tasks');
  const list = $('#task-list');
  list.replaceChildren();

  if (tasks.length === 0) list.append(el('li', 'Nenhuma tarefa.', 'empty'));

  for (const task of tasks) {
    const li = el('li');
    if (task.completed) li.classList.add('done');

    // Funcionário: checkbox para concluir/reabrir a própria tarefa.
    if (!isGerente()) {
      const check = el('input');
      check.type = 'checkbox';
      check.checked = task.completed;
      check.addEventListener('change', () =>
        todoApi('PATCH', `/tasks/${task.id}/completed`, { completed: check.checked })
          .then(refreshAll)
          .catch(showError)
      );
      li.append(check);
    }

    const info = el('div', undefined, 'info');
    info.append(el('div', task.title, 'title'));
    if (task.description) info.append(el('small', task.description));
    info.append(el('small', `Para: ${task.assigned_to} · ${task.completed ? 'Concluída' : 'Pendente'}`));
    li.append(info);

    // Gerente: botão de excluir.
    if (isGerente()) {
      const del = el('button', 'Excluir', 'danger small');
      del.addEventListener('click', () => {
        if (!confirm(`Excluir a tarefa "${task.title}"?`)) return;
        todoApi('DELETE', `/tasks/${task.id}`).then(refreshAll).catch(showError);
      });
      li.append(del);
    }

    list.append(li);
  }
}

$('#task-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  try {
    await todoApi('POST', '/tasks', {
      title: form.get('title'),
      description: form.get('description') || null,
      assigned_to: form.get('assigned_to'),
    });
    e.target.reset();
    await refreshAll();
  } catch (err) {
    showError(err);
  }
});

// Preenche o <select> com os funcionários (só o gerente pode chamar GET /users).
async function loadEmployees() {
  const users = await todoApi('GET', '/users?role=funcionario');
  const select = $('#task-form select');
  select.replaceChildren(el('option', 'Atribuir a...'));
  select.firstChild.value = '';
  for (const u of users) {
    const opt = el('option', `${u.name} (${u.username})`);
    opt.value = u.username;
    select.append(opt);
  }
}

// ---------- Eventos ----------
async function loadEvents() {
  const events = await eventosApi('GET', '/events');
  const list = $('#event-list');
  list.replaceChildren();

  if (events.length === 0) list.append(el('li', 'Nenhum evento.', 'empty'));

  for (const ev of events) {
    const li = el('li');
    const info = el('div', undefined, 'info');

    const title = el('div', undefined, 'title');
    title.append(el('span', ev.type === 'agenda' ? 'Agenda' : 'Tarefa', `badge ${ev.type}`));
    title.append(document.createTextNode(ev.type === 'tarefa' ? `${ACTION_LABELS[ev.action] ?? ev.action}: ${ev.title}` : ev.title));
    info.append(title);

    if (ev.event_date) info.append(el('small', `Quando: ${formatDate(ev.event_date)}`));
    if (ev.location) info.append(el('small', `Local: ${ev.location}`));
    if (ev.description) info.append(el('small', ev.description));
    if (ev.assigned_to) info.append(el('small', `Funcionário: ${ev.assigned_to}`));
    info.append(el('small', `Registrado por ${ev.created_by} em ${formatDate(ev.created_at)}`));
    li.append(info);

    if (isGerente()) {
      const del = el('button', 'Excluir', 'danger small');
      del.addEventListener('click', () => {
        if (!confirm(`Excluir o evento "${ev.title}"?`)) return;
        eventosApi('DELETE', `/events/${ev.id}`).then(loadEvents).catch(showError);
      });
      li.append(del);
    }

    list.append(li);
  }
}

$('#event-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  const date = form.get('event_date');
  try {
    await eventosApi('POST', '/events', {
      title: form.get('title'),
      // datetime-local vem sem fuso ("2026-12-05T14:00"); new Date() usa o fuso do navegador.
      event_date: date ? new Date(date).toISOString() : null,
      location: form.get('location') || null,
      description: form.get('description') || null,
    });
    e.target.reset();
    await loadEvents();
  } catch (err) {
    showError(err);
  }
});

$('#refresh-events').addEventListener('click', () => loadEvents().catch(showError));

// ---------- Tela principal ----------
async function refreshAll() {
  showError(null);
  // Os eventos de tarefa chegam pelo RabbitMQ em milissegundos, mas são assíncronos:
  // esperamos um instante antes de recarregar a lista de eventos.
  await loadTasks();
  setTimeout(() => loadEvents().catch(showError), 500);
}

async function showApp() {
  $('#login-view').hidden = true;
  $('#app-view').hidden = false;
  $('#user-info').textContent = `${session.user.name} (${session.user.role})`;

  for (const node of document.querySelectorAll('.only-gerente')) node.hidden = !isGerente();

  try {
    if (isGerente()) await loadEmployees();
    await loadTasks();
    await loadEvents();
  } catch (err) {
    showError(err);
  }
}

// Atualiza a lista de eventos a cada 15 segundos (mostra mudanças feitas por outras pessoas).
setInterval(() => {
  if (session) loadEvents().catch(showError);
}, 15000);

if (session) showApp();
