# eventos-api

API de **lista de eventos**. Consome as mudanças de tarefas pelo **RabbitMQ** e avisa os funcionários
pelo **Telegram** a cada mudança na lista (quem quiser receber manda `/start` para o bot).

```bash
npm install
cp .env.example .env    # MESMO DATABASE_URL e MESMO JWT_SECRET da todo-api
npm run db:init
npm run dev
npm test
```

Documentação completa no [README principal](../README.md).
