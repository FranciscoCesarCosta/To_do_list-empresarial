// Endereços das APIs.
// Abrindo o front na sua máquina (localhost), usa as APIs locais.
// Em qualquer outro endereço (ex.: Vercel), usa as APIs publicadas no Render.
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);

window.CONFIG = isLocal
  ? {
      TODO_API: 'http://localhost:3000',
      EVENTOS_API: 'http://localhost:3001',
    }
  : {
      TODO_API: 'https://to-do-list-empresarial-2.onrender.com',
      EVENTOS_API: 'https://to-do-list-empresarial-1.onrender.com',
    };
