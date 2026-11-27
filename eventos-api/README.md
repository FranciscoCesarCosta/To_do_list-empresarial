# eventos-api

API de **lista de eventos**. Consome as mudanças de tarefas pelo **RabbitMQ** e avisa os funcionários
num grupo do **Telegram** a cada mudança na lista.

```bash
npm install
cp .env.example .env    # MESMO DATABASE_URL e MESMO JWT_SECRET da todo-api
npm run db:init
npm run telegram:chat-id   # descobre o id do grupo do Telegram
npm run dev
npm test
```

Documentação completa no [README principal](../README.md).
