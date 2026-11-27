// Notificações no Telegram.
//
// Para mandar mensagem, o bot chama a API HTTP do Telegram:
//   POST https://api.telegram.org/bot<TOKEN>/sendMessage  { chat_id, text }
// "Notificar todos os funcionários" = mandar no GRUPO onde estão todos eles
// (um bot não pode iniciar conversa privada com quem nunca falou com ele).
//
// ATENÇÃO: a URL contém o token do bot. Por isso NUNCA logamos a URL.

export function createTelegramNotifier({ token, chatId, timezone = 'America/Fortaleza' }) {
  const formatDate = (value) =>
    value ? new Date(value).toLocaleString('pt-BR', { timeZone: timezone, dateStyle: 'short', timeStyle: 'short' }) : null;

  async function send(text) {
    if (!token || !chatId) {
      console.log('[telegram] (desativado, só log)\n' + text);
      return;
    }
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
        signal: AbortSignal.timeout(5000), // não fica esperando para sempre
      });
      if (!res.ok) {
        console.error(`[telegram] falha ao enviar (HTTP ${res.status}):`, await res.text());
      }
    } catch (err) {
      // Telegram fora do ar NÃO pode derrubar a API: só registramos o erro.
      console.error('[telegram] erro ao enviar:', err.message);
    }
  }

  // Monta o texto da notificação a partir do evento e do que aconteceu com ele.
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

  // Ponto de entrada usado pelo resto do código.
  function notify(event, change) {
    return send(buildText(event, change));
  }

  return { notify, buildText };
}
