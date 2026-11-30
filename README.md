# To-Do List Empresarial + Lista de Eventos

Continuação do projeto [To_do_list-empresarial](https://github.com/FranciscoCesarCosta/To_do_list-empresarial).
O gerente atribui tarefas aos funcionários, como antes. Agora o projeto também tem:

- **Login próprio com JWT** (sai o Keycloak / OpenID Connect);
- uma **segunda API, de lista de eventos**, integrada à de tarefas pelo **RabbitMQ**;
- um **bot do Telegram** que avisa **todos que mandarem `/start` para ele** quando a lista de eventos muda;
- um **frontend simples** (HTML + CSS + JavaScript, sem framework).

## Sumário

1. [Arquitetura](#1-arquitetura)
2. [Estrutura do projeto (divisão da equipe)](#2-estrutura-do-projeto-divisão-da-equipe)
3. [O que mudou em relação à versão com OpenID](#3-o-que-mudou-em-relação-à-versão-com-openid)
4. [Rodando localmente](#4-rodando-localmente)
5. [Configurando o bot do Telegram](#5-configurando-o-bot-do-telegram)
6. [Endpoints](#6-endpoints)
7. [Mensagens no RabbitMQ](#7-mensagens-no-rabbitmq)
8. [Testes](#8-testes)
9. [Deploy](#9-deploy)
10. [Decisões de projeto](#10-decisões-de-projeto)
11. [Limitações e próximos passos](#11-limitações-e-próximos-passos)
12. [Problemas comuns](#12-problemas-comuns)

---

## 1. Arquitetura

```mermaid
flowchart LR
    F[Frontend<br/>HTML/JS] -- login + tarefas --> T[todo-api<br/>porta 3000]
    F -- eventos --> E[eventos-api<br/>porta 3001]
    T -- publica tarefa.* --> R[(RabbitMQ<br/>exchange 'todo')]
    R -- fila 'eventos-api.tarefas' --> E
    E -- sendMessage --> TG[Bot do Telegram<br/>todos os inscritos]
    T --- DB[(Supabase<br/>PostgreSQL)]
    E --- DB
```

Exemplo de fluxo: **o gerente cria uma tarefa**.

1. O frontend chama `POST /tasks` na **todo-api** com o token JWT.
2. A todo-api grava a tarefa no Supabase e **publica** a mensagem `tarefa.criada` no RabbitMQ.
3. A **eventos-api** consome a mensagem da fila e grava um evento do tipo `tarefa`.
4. A eventos-api manda para todos os inscritos no bot do Telegram: `📝 Nova tarefa para funcionario1: Relatório mensal`.

O gerente também cadastra **eventos de agenda** (reunião, treinamento...) direto na eventos-api.
Criar, editar ou cancelar um evento de agenda também gera aviso no Telegram.

**Por que RabbitMQ e não uma chamada HTTP direta?** A todo-api não precisa saber que a eventos-api
existe: ela só publica "aconteceu isso". Se a eventos-api estiver fora do ar, as mensagens **ficam
guardadas na fila** e são processadas quando ela voltar, e a criação de tarefas continua funcionando.

## 2. Estrutura do projeto (divisão da equipe)

O projeto tem **3 partes independentes**, e cada integrante pode ficar responsável por uma:

```
.
├── todo-api/        # Parte 1: login JWT + tarefas + publicação no RabbitMQ
│   ├── src/
│   │   ├── server.js       # inicia a API (lê variáveis de ambiente, conecta banco e RabbitMQ)
│   │   ├── app.js          # monta as rotas e o CORS
│   │   ├── auth.js         # hash de senha (scrypt), geração/validação do JWT, POST /auth/login
│   │   ├── tasks.js        # rotas /tasks (publica as mudanças no RabbitMQ)
│   │   ├── users.js        # GET /users (gerente escolhe o funcionário)
│   │   ├── publisher.js    # conexão com o RabbitMQ (com reconexão automática)
│   │   ├── db.js           # pool de conexões com o Postgres
│   │   ├── init-db.js      # npm run db:init
│   │   └── create-user.js  # npm run user:create
│   ├── sql/schema.sql
│   └── test/api.test.js
│
├── eventos-api/     # Parte 2: lista de eventos + consumidor RabbitMQ + bot do Telegram
│   ├── src/
│   │   ├── server.js           # inicia a API e o consumidor
│   │   ├── app.js
│   │   ├── auth.js             # só VALIDA o JWT emitido pela todo-api
│   │   ├── events.js           # rotas /events (CRUD da agenda)
│   │   ├── consumer.js         # escuta a fila do RabbitMQ (ack/nack, reconexão)
│   │   ├── task-messages.js    # transforma cada mensagem em evento (idempotente)
│   │   └── telegram.js         # bot: inscrição (/start, /sair) e envio dos avisos
│   ├── sql/schema.sql
│   └── test/api.test.js
│
├── frontend/        # Parte 3: interface web
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   └── config.js    # URLs das APIs (trocar no deploy)
│
├── bruno/              # coleção do Bruno para testar as duas APIs
├── docker-compose.yml  # RabbitMQ local
└── README.md
```

## 3. O que mudou em relação à versão com OpenID

| Antes (OpenID / Keycloak) | Agora (JWT) |
|---|---|
| O Keycloak fazia o login e guardava os usuários | A **todo-api** faz o login (`POST /auth/login`) e os usuários ficam na tabela `users` |
| Token assinado pelo Keycloak (RS256, chave pública via JWKS) | Token assinado pela todo-api (**HS256**, segredo `JWT_SECRET`) |
| Roles em `realm_access.roles` (lista) | Um campo `role`: `gerente` ou `funcionario` |
| Usuários criados no painel do Keycloak | `npm run user:create` |
| `docker-compose` subia o Keycloak | `docker-compose` sobe o **RabbitMQ** |

A tabela `tasks` **não mudou**, então as tarefas que já estão no Supabase continuam valendo. Basta criar
os usuários com os **mesmos usernames** que vocês usavam no Keycloak.

### Como o JWT funciona aqui

1. O usuário manda usuário e senha para `POST /auth/login`.
2. A todo-api confere a senha com o hash salvo (`scrypt`, que já vem no Node) e devolve um token:
   `header.payload.assinatura`. O payload tem `sub` (id), `username`, `name`, `role` e `exp` (validade).
3. Nas próximas requisições, o cliente manda `Authorization: Bearer <token>`.
4. **As duas APIs** verificam a assinatura com o mesmo `JWT_SECRET`. Se alguém alterar o payload
   (por exemplo, trocar `funcionario` por `gerente`), a assinatura deixa de bater e a resposta é `401`.

> O payload do JWT é só **codificado** (Base64), **não criptografado**: qualquer pessoa consegue ler.
> Por isso não colocamos dados sensíveis nele. A segurança está na **assinatura**.

## 4. Rodando localmente

Pré-requisitos: **Node.js 22.9+**, **Docker** (para o RabbitMQ) e o projeto no **Supabase**.

```bash
# 1. RabbitMQ (painel em http://localhost:15672, guest/guest)
docker compose up -d

# 2. todo-api
cd todo-api
npm install
cp .env.example .env          # preencha DATABASE_URL e JWT_SECRET
npm run db:init               # cria as tabelas users e tasks
npm run user:create -- gerente1 "Ana Gerente" gerente
npm run user:create -- funcionario1 "Bruno Silva" funcionario
npm run dev                   # http://localhost:3000

# 3. eventos-api (em outro terminal)
cd eventos-api
npm install
cp .env.example .env          # MESMO DATABASE_URL e MESMO JWT_SECRET da todo-api
npm run db:init               # cria a tabela events
npm run dev                   # http://localhost:3001

# 4. frontend: sirva a pasta em qualquer servidor estático, por exemplo:
cd frontend
npx serve -l 5500             # ou a extensão "Live Server" do VS Code
```

Para gerar um `JWT_SECRET` forte:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

## 5. Configurando o bot do Telegram

1. No Telegram, fale com o **@BotFather**, mande `/newbot` e escolha nome e username. Ele devolve o **token**.
2. Coloque o token em `TELEGRAM_BOT_TOKEN` no `.env` da **eventos-api** e reinicie a API.
3. Pronto. **Qualquer pessoa** que abrir o bot e mandar **`/start`** passa a receber os avisos.
   Para parar, basta mandar **`/sair`**. Também funciona em grupo: adicione o bot e mande `/start@UsernameDoBot`.

Como funciona por dentro:

- Quem manda `/start` é salvo na tabela `telegram_subscribers` (só o id e o nome do chat).
- Cada mudança na lista de eventos é enviada para **todos os inscritos**.
- Se alguém bloquear o bot, ele percebe no próximo envio (erro 403) e tira a pessoa da lista sozinho.
- Para receber os comandos, a API usa **long polling** (`getUpdates`): ela pergunta ao Telegram se chegou
  mensagem nova. Por isso não precisa de URL pública nem webhook, e funciona igual local e no deploy.

**Opcional: restringir quem pode se inscrever.** Preencha `TELEGRAM_SUBSCRIBE_CODE` (ex.: `empresa123`).
Aí só entra quem mandar `/start empresa123`. Vazio = qualquer um entra.

> O Telegram não deixa um bot puxar conversa com quem nunca falou com ele. Por isso cada pessoa precisa mandar `/start` uma vez.
>
> O token do bot dá controle total sobre ele: trate como senha. Ele só fica no `.env`
> e nas variáveis de ambiente do deploy, nunca no código nem no Git.
>
> Rode **só uma** eventos-api por token: duas ao mesmo tempo (ex.: uma local e outra no deploy) disputam as
> mensagens, e o log mostra `409 Conflict`.

## 6. Endpoints

### todo-api (porta 3000)

| Método | Rota | Sem token | `gerente` | `funcionario` |
|---|---|---|---|---|
| GET | `/health` | 200 | 200 | 200 |
| POST | `/auth/login` | 200 / 401 | – | – |
| GET | `/me` | 401 | 200 | 200 |
| GET | `/users?role=funcionario` | 401 | 200 | 403 |
| GET | `/tasks` | 401 | 200 (todas, filtro `?assigned_to=`) | 200 (só as suas) |
| GET | `/tasks/:id` | 401 | 200 | 200 se for dono / 403 |
| POST | `/tasks` | 401 | 201 | 403 |
| PATCH | `/tasks/:id/completed` | 401 | 403 | 200 se for dono / 403 |
| DELETE | `/tasks/:id` | 401 | 204 | 403 |

### eventos-api (porta 3001)

| Método | Rota | Sem token | `gerente` | `funcionario` |
|---|---|---|---|---|
| GET | `/health` | 200 | 200 | 200 |
| GET | `/events?type=agenda\|tarefa` | 401 | 200 | 200 |
| GET | `/events/:id` | 401 | 200 | 200 |
| POST | `/events` | 401 | 201 | 403 |
| PUT | `/events/:id` | 401 | 200 (só agenda; tarefa → 409) | 403 |
| DELETE | `/events/:id` | 401 | 204 | 403 |

Corpo de `POST/PUT /events`:

```json
{
  "title": "Reunião geral",
  "event_date": "2026-12-05T14:00:00-03:00",
  "location": "Sala 2",
  "description": "Alinhamento de fim de ano"
}
```

Só `title` é obrigatório.

## 7. Mensagens no RabbitMQ

- **Exchange:** `todo` (tipo `topic`, durável)
- **Routing keys:** `tarefa.criada`, `tarefa.concluida`, `tarefa.reaberta`, `tarefa.excluida`
- **Fila da eventos-api:** `eventos-api.tarefas` (durável), ligada ao exchange com `tarefa.*`

Formato da mensagem:

```json
{
  "id": "6f1c0c4e-...",
  "type": "tarefa.concluida",
  "source": "todo-api",
  "occurred_at": "2026-11-27T12:00:00.000Z",
  "data": {
    "task": { "id": 7, "title": "Relatório mensal", "assigned_to": "funcionario1", "completed": true },
    "by": "funcionario1"
  }
}
```

Com o exchange do tipo `topic`, outro serviço no futuro (ex.: um de relatórios) pode criar a **sua própria fila**
e receber as mesmas mensagens, sem mudar nada na todo-api.

## 8. Testes

```bash
cd todo-api && npm test      # 14 testes
cd eventos-api && npm test   # 15 testes
```

Os testes **não precisam** de Supabase, RabbitMQ nem Telegram:

- o banco é um PostgreSQL em memória ([PGlite](https://pglite.dev/)) criado com o mesmo `sql/schema.sql`;
- o publicador do RabbitMQ, o notificador e a própria API do Telegram são substituídos por versões "falsas" que só
  guardam o que seria enviado. Por isso `createApp` recebe as dependências como parâmetro.

Para testar manualmente, use a coleção em `bruno/` (ambiente `local`; preencha as senhas nos *secrets*).

## 9. Deploy

Sugestão com planos gratuitos:

| Parte | Serviço | Observação |
|---|---|---|
| Banco | **Supabase** (já usado) | use a URL do *Session pooler* |
| RabbitMQ | **[CloudAMQP](https://www.cloudamqp.com/)** (plano *Little Lemur*) | copie a URL `amqps://...` para `RABBITMQ_URL` |
| todo-api | **Render** ou **Railway** (Web Service) | *Root Directory* `todo-api`, build `npm install`, start `npm start`, health check `/health` |
| eventos-api | **Render** ou **Railway** (Web Service) | *Root Directory* `eventos-api`, mesmas configurações |
| frontend | **Netlify**, **Vercel** ou **GitHub Pages** | site estático da pasta `frontend` |

Passos:

1. Crie a instância no CloudAMQP e anote a URL.
2. Crie os dois serviços no Render/Railway e cadastre as variáveis do `.env.example` de cada um no painel.
   - `JWT_SECRET` **igual** nas duas APIs.
   - `CORS_ORIGIN` = URL do frontend (ex.: `https://todo-empresa.netlify.app`).
3. Edite `frontend/config.js` com as URLs públicas das APIs e publique a pasta `frontend`.

O que já está pronto para o deploy:

- toda a configuração vem de **variáveis de ambiente**, e o arquivo `.env` é opcional (`--env-file-if-exists`);
- `PORT` é lido do ambiente (Render e Railway definem sozinhos);
- rota `/health` para o *health check*;
- **CORS** configurável;
- **desligamento gracioso** (`SIGTERM`): fecha o servidor, o RabbitMQ e o banco antes de sair;
- **reconexão automática** ao RabbitMQ.

> No plano grátis do Render o serviço "dorme" sem uso. Enquanto a eventos-api dorme, as mensagens
> ficam esperando na fila do CloudAMQP e são processadas quando ela acordar.

## 10. Decisões de projeto

- **Publicar só depois do banco confirmar.** A mensagem `tarefa.criada` só sai depois do `INSERT` dar certo.
  Nunca avisamos algo que não aconteceu.
- **Idempotência no consumidor.** O RabbitMQ entrega "pelo menos uma vez", então uma mensagem pode chegar
  repetida. A coluna `events.message_id` é `UNIQUE`, e o `INSERT ... ON CONFLICT DO NOTHING` ignora a repetição.
- **ack/nack com limite.** Se processar uma mensagem falhar (ex.: banco fora do ar), ela volta para a fila
  **uma vez**. Se falhar de novo, é descartada e registrada no log, para não ficar em loop infinito.
- **Telegram não derruba nada.** O envio tem *timeout* de 5 s, os erros só vão para o log, e a resposta
  da API não espera o Telegram.
- **Eventos de tarefa são histórico:** não podem ser editados (`409`).
- **scrypt em vez de bcrypt:** já vem no Node, então não precisa de biblioteca extra.
- **Mesma mensagem de erro** para "usuário não existe" e "senha errada", para não revelar quais usuários existem.
- **Frontend sem `innerHTML`** para dados da API (usa `textContent`), o que evita XSS.

## 11. Limitações e próximos passos

- **Mensagem perdida se o RabbitMQ estiver fora no momento exato da publicação.** A tarefa é salva, mas
  o aviso não sai (fica um *warning* no log). A solução profissional é o padrão **Transactional Outbox**:
  gravar a mensagem numa tabela na mesma transação da tarefa e publicar depois.
- **Mensagens descartadas** poderiam ir para uma **Dead Letter Queue** em vez de só para o log.
- **Segredo compartilhado (HS256):** quem tem o `JWT_SECRET` consegue **emitir** tokens. Com mais serviços,
  o ideal é RS256 (a todo-api assina com chave privada, os outros só verificam com a pública).
- **Sem refresh token:** quando o token expira (`JWT_EXPIRES_IN`), é preciso logar de novo.
- **Token no `localStorage`** fica acessível a scripts da página. Uma alternativa mais segura é cookie `HttpOnly`.
- **Sem limite de tentativas de login** (*rate limit*): vale adicionar antes de produção real.
- Sem o código de inscrição, **qualquer pessoa** que encontrar o bot recebe os avisos (títulos de tarefas e eventos).
  Para uso real numa empresa, preencha `TELEGRAM_SUBSCRIBE_CODE` ou ligue os inscritos aos usuários do sistema.

## 12. Problemas comuns

| Sintoma | Causa provável |
|---|---|
| `401` na eventos-api com token que funciona na todo-api | `JWT_SECRET` diferente entre as duas APIs |
| `JWT_SECRET precisa ter pelo menos 32 caracteres` | segredo curto; gere um com o comando da seção 4 |
| `[rabbitmq] falha ao conectar (ECONNREFUSED)` | RabbitMQ não está rodando (`docker compose up -d`) ou `RABBITMQ_URL` errada |
| Tarefa criada mas nenhum evento aparece | eventos-api desligada (a mensagem está esperando na fila: veja no painel do RabbitMQ) |
| Erro de CORS no navegador | `CORS_ORIGIN` não inclui o endereço do frontend |
| Ninguém recebe os avisos | ninguém mandou `/start` para o bot ainda, ou `TELEGRAM_BOT_TOKEN` está vazio |
| Telegram `401 Unauthorized` no log | `TELEGRAM_BOT_TOKEN` errado |
| Telegram `409 Conflict` no log | duas eventos-api rodando com o mesmo token |
| `Não foi possível conectar ao banco` | `DATABASE_URL` errada; no Supabase use a URL do *Session pooler* |
