# todo-api

API de tarefas com **login JWT**. Publica cada mudança de tarefa no **RabbitMQ**.

```bash
npm install
cp .env.example .env    # preencha DATABASE_URL e JWT_SECRET
npm run db:init
npm run user:create -- gerente1 "Ana Gerente" gerente
npm run dev
npm test
```

Documentação completa no [README principal](../README.md).
