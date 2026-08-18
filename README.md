# Comando OS

Sistema interno de agendamento e atendimento — Comando Peças e Serviços.
Gestão de agendamentos, clientes, serviços, colaboradores e trilha de
auditoria, com agendamento público pelo site.

---

## Começando

```bash
createdb comando            # PostgreSQL é obrigatório

cd backend
cp .env.example .env        # preencha DATABASE_URL e SESSION_SECRET
npm install
npm run migrate             # cria as tabelas
npm run seed                # dados de demonstração (não roda em produção)
npm start                   # http://localhost:3000
```

Login de demonstração: `admin@comando.com` / `admin123`
*(criado apenas fora de produção — ver `docs/DEPLOY.md`)*

---

## Documentação

| Documento | Conteúdo |
|---|---|
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | Arquitetura, variáveis de ambiente, deploy, rollback, monitoramento e migração para PostgreSQL |
| [`docs/RELATORIO-AUDITORIA.md`](docs/RELATORIO-AUDITORIA.md) | Auditoria técnica: problemas encontrados, correções, evidências e pendências |

---

## Comandos

| Comando | Descrição |
|---|---|
| `npm start` | Inicia o servidor |
| `npm run dev` | Servidor com recarga automática |
| `npm run migrate` | Aplica as migrations (também roda sozinho no start) |
| `npm test` | Suíte de testes (35 testes — exige PostgreSQL de teste) |
| `npm run seed` | Popula dados iniciais |
| `npm run backup` | Backup do banco (`pg_dump`) |
| `npm run restore <arquivo>` | Restaura um backup (**pare a aplicação antes**) |

---

## Stack

Node.js + Express · **PostgreSQL** (pool de conexões) · sessões em
`connect-pg-simple` · Argon2id · Zod · Pino · frontend estático
(HTML/CSS/JS) servido pelo mesmo processo.

Arquitetura de produção: **GitHub → Render Web Service → Render PostgreSQL**.

---

## Antes de usar com dados reais

Leia a seção **"Segurança em produção"** de `docs/DEPLOY.md`. Os pontos
inegociáveis:

1. **PostgreSQL em plano pago** — o plano gratuito do Render expira e o
   banco é removido
2. **`NODE_ENV=production`** — impede a criação de usuários com senha
   pública (`admin123`)
3. **`SESSION_SECRET` forte** e **`COOKIE_SECURE=true`** com HTTPS
4. **Trocar a senha do admin** no primeiro acesso
5. **Backup agendado e replicado para fora do Render**
