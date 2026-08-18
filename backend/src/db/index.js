/**
 * Ponto único de acesso ao banco de dados da aplicação.
 *
 * Antes: SQLite (better-sqlite3), síncrono, arquivo local.
 * Agora: PostgreSQL (pg), assíncrono, banco externo e persistente.
 *
 * Por que isso mudou: o sistema de arquivos do Render é recriado a cada
 * deploy/reinício, então um banco em arquivo perderia todos os dados na
 * primeira atualização do código. Com PostgreSQL gerenciado, os dados
 * ficam FORA do container e sobrevivem a deploys, restarts e
 * reconstruções do serviço.
 *
 * O SCHEMA NÃO É MAIS CRIADO AQUI. Antes, o schema.sql era executado a
 * cada start; agora a estrutura do banco é responsabilidade das
 * migrations versionadas (backend/migrations/postgres/, aplicadas por
 * scripts/migrate.js). Isso evita que um start acidental altere o schema
 * de um banco com dados reais.
 *
 * Uso:
 *   const db = require('../db');
 *   const usuario = await db.one('SELECT * FROM users WHERE id = $1', [id]);
 *   const linhas  = await db.all('SELECT * FROM clients ORDER BY name');
 *   await db.transaction(async (tx) => { await tx.query(...); });
 */
module.exports = require('./pool');
