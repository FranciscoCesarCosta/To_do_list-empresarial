// Bot do Telegram: inscrição de quem quer receber avisos + envio das notificações.
//
// Como funciona:
//  1. A pessoa abre o bot e manda /start  -> o chat dela é salvo em "telegram_subscribers".
//  2. Cada mudança na lista de eventos    -> a mensagem vai para TODOS os inscritos.
//  3. /sair (ou bloquear o bot)           -> o chat sai da lista.
//
// Para RECEBER os comandos usamos "long polling": a API pergunta ao Telegram
// "chegou mensagem nova?" (getUpdates) e o Telegram segura a resposta por até 30s
// até ter novidade. Não precisa de URL pública nem webhook: funciona local e no deploy.
//
// Regra do Telegram: um bot NÃO pode iniciar conversa com quem nunca falou com ele.
// Por isso o /start é obrigatório.
//
// ATENÇÃO: a URL da API contém o token do bot. Por isso NUNCA logamos a URL.

const POLL_TIMEOUT_S = 30;
const RETRY_MS = 5000;

export function createTelegramBot({
  token,
  db,
  subscribeCode = '',          // se preenchido, só inscreve quem mandar "/start <código>"
  timezone = 'America/Fortaleza',
  fetchFn = fetch,             // injetável para os testes não chamarem o Telegram de verdade
}) {
  const enabled = Boolean(token);
  let polling = false;
  let pollAbort = null;

  // ---------- Chamada à API do Telegram ----------
  // Devolve o JSON do Telegram: { ok: true, result } ou { ok: false, error_code, description }.
  async function callApi(method, body, timeoutMs = 10000) {
    const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any(
        [AbortSignal.timeout(timeoutMs), pollAbort?.signal].filter(Boolean)
      ),
    });
    return res.json();
  }

  // ---------- Inscritos ----------
  async function subscribe(chat) {
    const name = chat.title ?? [chat.first_name, chat.last_name].filter(Boolean).join(' ') ?? null;
    await db.query(
      `INSERT INTO telegram_subscribers (chat_id, name) VALUES ($1, $2)
       ON CONFLICT (chat_id) DO UPDATE SET name = EXCLUDED.name`,
      [chat.id, name || null]
    );
  }

  async function unsubscribe(chatId) {
    await db.query('DELETE FROM telegram_subscribers WHERE chat_id = $1', [chatId]);
  }

  // ---------- Envio ----------
  async function sendTo(chatId, text) {
    try {
      const data = await callApi('sendMessage', { chat_id: chatId, text });
      if (data.ok) return;

      // 403 = a pessoa bloqueou o bot / o bot saiu do grupo. 400 "chat not found" = chat não existe mais.
      // Nos dois casos não adianta tentar de novo: removemos da lista.
      if (data.error_code === 403 || /chat not found/i.test(data.description ?? '')) {
        console.warn(`[telegram] chat ${chatId} indisponível (${data.description}). Removendo da lista.`);
        await unsubscribe(chatId);
      } else {
        console.error(`[telegram] falha ao enviar para ${chatId}: ${data.error_code} ${data.description}`);
      }
    } catch (err) {
      // Telegram fora do ar NÃO pode derrubar a API: só registramos o erro.
      console.error(`[telegram] erro ao enviar para ${chatId}:`, err.message);
    }
  }

  // ---------- Texto das notificações ----------
  const formatDate = (value) =>
    value ? new Date(value).toLocaleString('pt-BR', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }) : null;

  // change: 'criado' | 'atualizado' | 'excluido'
  function buildText(event, change) {
    if (event.type === 'tarefa') {
      const quem = event.assigned_to;
      switch (event.action) {
        case 'tarefa.criada':    return `📝 Nova tarefa para ${quem}: ${event.title}`;
        case 'tarefa.concluida': return `✅ ${quem} concluiu a tarefa: ${event.title}`;
        case 'tarefa.reaberta':  return `↩️ ${quem} reabriu a tarefa: ${event.title}`;
        case 'tarefa.excluida':  return `🗑️ Tarefa excluída por ${event.created_by}: ${event.title}`;
        default:                 return `ℹ️ Tarefa atualizada: ${event.title}`;
      }
    }

    const titulo = { criado: '📅 Novo evento', atualizado: '✏️ Evento atualizado', excluido: '❌ Evento cancelado' }[change];
    const linhas = [`${titulo}: ${event.title}`];
    if (change !== 'excluido') {
      if (event.event_date) linhas.push(`🕒 ${formatDate(event.event_date)}`);
      if (event.location) linhas.push(`📍 ${event.location}`);
      if (event.description) linhas.push(event.description);
    }
    return linhas.join('\n');
  }

  // Envia o aviso para TODOS os inscritos. Usado por events.js e task-messages.js.
  async function notify(event, change) {
    const text = buildText(event, change);
    if (!enabled) {
      console.log('[telegram] (desativado, só log)\n' + text);
      return;
    }
    try {
      const { rows } = await db.query('SELECT chat_id FROM telegram_subscribers');
      // Um por vez: para uma equipe pequena é suficiente e respeita o limite do Telegram (~30 msg/s).
      for (const { chat_id } of rows) await sendTo(String(chat_id), text);
    } catch (err) {
      console.error('[telegram] erro ao notificar:', err.message);
    }
  }

  // ---------- Comandos recebidos (/start, /sair) ----------
  async function handleUpdate(update) {
    // O bot foi removido/bloqueado: tira o chat da lista.
    const member = update.my_chat_member;
    if (member && ['kicked', 'left'].includes(member.new_chat_member?.status)) {
      await unsubscribe(member.chat.id);
      return;
    }

    const message = update.message;
    if (!message?.text) return;

    // Em grupos o comando chega como "/start@NomeDoBot codigo": tiramos o "@NomeDoBot".
    const [rawCommand, ...args] = message.text.trim().split(/\s+/);
    const command = rawCommand.split('@')[0].toLowerCase();
    const chat = message.chat;

    if (command === '/start') {
      if (subscribeCode && args[0] !== subscribeCode) {
        await sendTo(chat.id, '🔒 Para receber os avisos, envie /start seguido do código da empresa.');
        return;
      }
      await subscribe(chat);
      console.log(`[telegram] chat ${chat.id} inscrito.`);
      await sendTo(chat.id, '✅ Pronto! Você vai receber os avisos de tarefas e eventos.\nPara parar, envie /sair.');
    } else if (command === '/sair' || command === '/stop') {
      await unsubscribe(chat.id);
      console.log(`[telegram] chat ${chat.id} saiu.`);
      await sendTo(chat.id, '👋 Você não vai mais receber avisos. Para voltar, envie /start.');
    }
  }

  // Laço do long polling. "offset" diz ao Telegram quais mensagens já processamos.
  async function startPolling() {
    if (!enabled || polling) return;
    polling = true;
    pollAbort = new AbortController();
    let offset = 0;
    console.log('[telegram] bot ativo. Mande /start para ele no Telegram para receber os avisos.');

    while (polling) {
      try {
        const data = await callApi(
          'getUpdates',
          { offset, timeout: POLL_TIMEOUT_S, allowed_updates: ['message', 'my_chat_member'] },
          (POLL_TIMEOUT_S + 10) * 1000
        );
        if (!data.ok) throw new Error(`${data.error_code} ${data.description}`);

        for (const update of data.result) {
          offset = update.update_id + 1;
          await handleUpdate(update).catch((err) =>
            console.error('[telegram] erro ao tratar mensagem:', err.message)
          );
        }
      } catch (err) {
        if (!polling) break; // foi o stopPolling() que cancelou
        // 409 = outra instância do bot está fazendo polling com o mesmo token.
        console.error(`[telegram] erro no polling (${err.message}). Nova tentativa em ${RETRY_MS / 1000}s.`);
        await new Promise((r) => setTimeout(r, RETRY_MS));
      }
    }
  }

  function stopPolling() {
    polling = false;
    pollAbort?.abort();
  }

  return { notify, buildText, handleUpdate, startPolling, stopPolling };
}
