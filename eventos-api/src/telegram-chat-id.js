// Ajuda a descobrir o TELEGRAM_CHAT_ID do grupo.
// 1. Adicione o bot no grupo dos funcionários e mande qualquer mensagem lá.
// 2. Rode: npm run telegram:chat-id
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('Defina TELEGRAM_BOT_TOKEN no .env primeiro.');
  process.exit(1);
}

const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
const data = await res.json();
if (!data.ok) {
  console.error('Erro do Telegram:', data.description);
  process.exit(1);
}

const chats = new Map();
for (const update of data.result) {
  const chat = (update.message ?? update.my_chat_member ?? update.channel_post)?.chat;
  if (chat) chats.set(chat.id, chat.title ?? chat.username ?? chat.first_name);
}

if (chats.size === 0) {
  console.log('Nenhuma conversa encontrada. Mande uma mensagem no grupo (com o bot dentro) e rode de novo.');
} else {
  for (const [id, name] of chats) console.log(`${id}  ->  ${name}`);
}
