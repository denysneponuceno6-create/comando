# Implantação e Operação

Sistema de agendamento **Comando OS** — aplicação interna da equipe
(admin / colaborador / vendedor) com agendamento de serviços, cadastro de
clientes, mensagens de WhatsApp e trilha de auditoria.

---

## Arquitetura

```
GitHub
   ↓  (push dispara o deploy)
Render Web Service — Node.js + Express
   ↓  DATABASE_URL
Render PostgreSQL — dados persistentes
```

| Item | Tecnologia |
|---|---|
| Runtime | Node.js ≥ 18 (testado em 22) |
| Framework | Express 4 |
| Banco | **PostgreSQL** (driver `pg`, com pool de conexões) |
| Sessões | `connect-pg-simple` (tabela `session` no PostgreSQL) |
| Senhas | Argon2id |
| Validação | Zod (todo `body`/`query` validado) |
| Logs | Pino (JSON estruturado, com redação de campos sensíveis) |
| Frontend | HTML/CSS/JS estático, servido pelo mesmo processo |

**Os dados vivem fora do contêiner.** Por isso sobrevivem a deploy,
reinício, hibernação e reconstrução do serviço. Não há mais banco em
arquivo nem necessidade de Persistent Disk.

**Frontend e backend na mesma origem é proposital.** O cookie de sessão
usa `SameSite=Strict`; hospedar o frontend em outro domínio faria o
navegador não enviar o cookie, quebrando o login.

---

## Variáveis de ambiente

Copie `backend/.env.example` para `backend/.env` no ambiente local. Em
produção, os valores vêm do painel do Render (ver `render.yaml`) —
**nunca** faça commit do `.env`.

| Variável | Obrigatória | Descrição |
|---|---|---|
| `DATABASE_URL` | **sim** | `postgres://usuario:senha@host:5432/banco`. No Render é preenchida automaticamente. |
| `SESSION_SECRET` | **sim** | Mín. 20 caracteres. Gere com `openssl rand -base64 48`. Trocar desloga todo mundo. |
| `NODE_ENV` | sim | `development` \| `test` \| `production` |
| `COOKIE_SECURE` | sim em prod | `true` obrigatoriamente em produção (HTTPS) |
| `CORS_ORIGIN` | sim | Origens externas autorizadas, separadas por vírgula, sem barra final |
| `SEED_ADMIN_USER` | sim | Login do admin inicial |
| `SEED_ADMIN_PASSWORD` | sim | Senha do admin inicial — **troque no primeiro acesso** |
| `PORT` | não | O Render define automaticamente |
| `PGSSL` | não | `true`/`false` força SSL; vazio = detecção automática |
| `PGPOOL_MAX` | não | Tamanho do pool (padrão 10) |
| `LOGIN_MAX_ATTEMPTS` | não | Padrão `5` (bloqueio por conta) |
| `LOGIN_LOCKOUT_MINUTES` | não | Padrão `15` |
| `SESSION_IDLE_TIMEOUT_MINUTES` | não | Padrão `30` |

A aplicação **valida tudo no start e falha imediatamente** se algo estiver
ausente ou inseguro (`src/config/env.js`). Em produção ela se recusa a
subir com `SESSION_SECRET` padrão ou `COOKIE_SECURE=false` — é proposital:
melhor não subir do que subir inseguro.

---

## Deploy no Render

### Passos

1. Suba o repositório no GitHub.
2. No Render: **New → Blueprint**, aponte para o repositório (ele lê o
   `render.yaml`, que já cria o Web Service **e** o banco PostgreSQL).
3. Preencha `SEED_ADMIN_PASSWORD` quando solicitado (é `sync: false` —
   nunca fica no repositório).
4. Após o primeiro deploy, ajuste `CORS_ORIGIN` para a URL real gerada.
5. Acesse, faça login com o admin inicial e **troque a senha**.

### Comandos

| Etapa | Comando |
|---|---|
| Build | `npm ci` |
| Start | `npm start` |
| Health check | `/health` |

Não há etapa de build de frontend: o HTML/CSS/JS é estático e servido
pelo Express. `npm ci` é usado em vez de `npm install` por ser
reprodutível (respeita o `package-lock.json`).

### ⚠️ Plano do banco

O `render.yaml` traz `plan: free` para o PostgreSQL, o que serve para
**testar**. O plano gratuito de banco do Render **expira e o banco é
removido**. Para uso diário da empresa, mude para um plano pago.
Confirme planos e prazos atuais em <https://render.com/docs/postgresql>,
pois isso muda com o tempo.

---

## Migrations

A estrutura do banco é versionada em `backend/migrations/postgres/`.

```bash
npm run migrate    # aplica as migrations pendentes
```

**Rodam automaticamente no start da aplicação** (ver `src/server.js`), de
modo que um `git push` já deixa o banco atualizado. Garantias:

- Cada migration roda **uma única vez por banco** (registro em
  `schema_migrations`).
- Cada uma roda **em transação**: ou aplica inteira, ou nada.
- **Nunca apagam dados** — usam `CREATE TABLE IF NOT EXISTS` /
  `ADD COLUMN IF NOT EXISTS`, então um banco em produção evolui sem ser
  recriado.
- Usam **lock consultivo**: se duas instâncias subirem juntas, apenas uma
  migra e a outra espera.
- Se uma migration falhar, **a aplicação não sobe** — rodar contra um
  schema desatualizado produziria erros difíceis de diagnosticar.

### Tabelas

`users`, `clients`, `services`, `bookings`, `booking_status_history`,
`settings`, `audit_log`, `login_attempts`, `session`, `schema_migrations`.

Índices existentes: `bookings(date,time)`, `bookings(status)`,
`bookings(client_id)`, índice **parcial** `bookings(date,time) WHERE
status != 'cancelado'` (cobre a consulta mais quente — disponibilidade de
horário), `booking_status_history(booking_id,created_at)`,
`audit_log(created_at)`, `audit_log(actor_user_id)`, `login_attempts`
por usuário e por IP, `session(expire)`.

---

## Concorrência: reserva dupla

Vários colaboradores usam o sistema ao mesmo tempo. Impedir que dois
reservem o mesmo horário é regra de negócio crítica — e é validada **no
backend**, nunca só na tela.

No SQLite, contar e inserir dentro de uma transação bastava, porque o
banco serializava tudo. **No PostgreSQL isso não vale**: com várias
conexões e isolamento READ COMMITTED, duas transações podem contar o
mesmo valor e ambas inserirem.

A solução usada é um **lock consultivo por horário**
(`pg_advisory_xact_lock`): a primeira transação trava aquele slot
específico; outra tentando o mesmo horário espera e então enxerga a
contagem já atualizada. Horários diferentes não bloqueiam entre si.

**Comprovado em teste:** 10 reservas simultâneas para o mesmo horário com
`max_per_slot = 1` → **1 aceita, 9 rejeitadas com 409**. Com o lock
desativado de propósito, **2 passaram** — ou seja, a proteção é
necessária, não decorativa.

---

## Backup e restauração

Requerem `pg_dump`/`pg_restore` (pacote `postgresql-client`).

```bash
npm run backup                                   # gera e VALIDA o dump
npm run restore ./backups/comando-<data>.dump    # restaura (pede confirmação)
```

O backup é validado logo após ser gerado (`pg_restore -l`) — um backup
que ninguém abriu não é backup, é um arquivo. A retenção só apaga dumps
antigos **depois** de o novo passar na validação.

A restauração valida o arquivo **antes** de tocar no banco, salva um dump
do estado atual (`pre-restore-*.dump`) e exige confirmação digitada.
**Pare a aplicação antes de restaurar.**

**Backup guardado só no mesmo lugar não protege contra perder o lugar.**
Copie os dumps para fora (S3, Backblaze, Drive). Eles contêm dados
pessoais de clientes e hashes de senha — acesso restrito, e já estão no
`.gitignore`.

---

## GitHub — o que vai e o que não vai

**Vai:** código-fonte, `package.json`/`package-lock.json`, migrations,
scripts, documentação, `.env.example`, `render.yaml`, frontend estático.

**Não vai** (bloqueado pelo `.gitignore`): `.env` e variantes,
`node_modules/`, backups (`*.dump`), bancos em arquivo (`*.db`,
`*.sqlite`), logs, certificados e chaves (`*.pem`, `*.key`).

Varredura executada: nenhuma senha, token ou credencial no código. As
únicas senhas presentes estão em arquivos de teste, para usuários criados
pelos próprios testes.

---

## Rodando localmente

```bash
# 1. Suba um PostgreSQL local e crie o banco
createdb comando

# 2. Configure o ambiente
cd backend
cp .env.example .env      # preencha DATABASE_URL e SESSION_SECRET
npm install

# 3. Estrutura e dados iniciais
npm run migrate
npm run seed              # dados de demonstração (não roda em produção)

# 4. Suba
npm start                 # http://localhost:3000
```

Testes (exigem um PostgreSQL **dedicado a testes** — eles apagam dados):

```bash
createdb comando_test
TEST_DATABASE_URL=postgres://usuario:senha@localhost:5432/comando_test npm test
```

---

## Dados de demonstração

O seed cria dados fictícios, incluindo usuários com senhas conhecidas
(`admin123`, `colab123`), que estão visíveis em `scripts/seed.js`.

**A proteção é automática:** com `NODE_ENV=production`, o seed **não cria**
nenhum usuário, cliente ou agendamento de demonstração — apenas o catálogo
de serviços, as configurações padrão e o admin definido em
`SEED_ADMIN_USER`/`SEED_ADMIN_PASSWORD`.

⚠️ Se o banco de produção já foi populado alguma vez **sem**
`NODE_ENV=production`, esses usuários existem lá com senha pública.
Remova-os pelo painel de colaboradores antes de liberar o sistema.

---

## Monitoramento

`GET /health` retorna `{"success":true,"status":"ok"}` e **verifica se o
PostgreSQL responde**; se o banco estiver inacessível, responde **503**.
Uma aplicação no ar sem banco não atende ninguém, e reportar "ok" nesse
estado faria o Render manter no ar uma versão quebrada.

O endpoint não expõe `DATABASE_URL`, credenciais, versão nem stack
trace — é público e serviria de reconhecimento para um atacante.

Logs em JSON estruturado (Pino), com `requestId` correlacionando cada
requisição, latência e status. Campos sensíveis (`cookie`,
`authorization`, `password`, `token`) são redigidos automaticamente.

**Recomendado:** um monitor externo de uptime (UptimeRobot, Better Stack)
apontando para `/health`. Sem isso, ninguém descobre que o sistema caiu
no domingo até segunda de manhã.

---

## Desligamento gracioso

Ao receber `SIGTERM` (que o Render envia antes de trocar a versão), o
servidor para de aceitar novas conexões, aguarda as requisições em
andamento e **só então** fecha o pool do PostgreSQL — fechar o pool antes
cortaria transações no meio. Timeout de 10 s para encerrar à força.

---

## Segurança em produção — conferir antes de liberar

- [ ] `NODE_ENV=production`
- [ ] `DATABASE_URL` apontando para o PostgreSQL gerenciado (plano pago)
- [ ] `SESSION_SECRET` forte e único
- [ ] `COOKIE_SECURE=true` e domínio com HTTPS válido
- [ ] `CORS_ORIGIN` com a URL real
- [ ] Senha do admin inicial trocada
- [ ] Usuários de demonstração inexistentes ou removidos
- [ ] Backup agendado **e** replicado para fora do Render
- [ ] Monitor externo de uptime configurado
