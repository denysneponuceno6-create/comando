const { Pool, types } = require('pg');
const env = require('../config/env');
const logger = require('../utils/logger');

/**
 * COMPATIBILIDADE DE TIPOS — DATE como texto.
 *
 * O driver `pg` converte colunas DATE em objetos Date do JavaScript,
 * aplicando o fuso horário do processo. Duas consequências ruins aqui:
 *
 *  1. O frontend (e o CSV, e os links de WhatsApp) esperam a string
 *     "2026-08-20", como o SQLite devolvia. Um objeto Date seria
 *     serializado em JSON como "2026-08-19T03:00:00.000Z" — data errada
 *     na tela, no formato errado.
 *  2. A conversão de fuso pode DESLOCAR O DIA: um agendamento salvo em
 *     20/08 aparece como 19/08 para quem está em UTC-3. Em um sistema de
 *     agendamento, isso significa cliente aparecendo no dia errado.
 *
 * A data de um agendamento é um dia de calendário, não um instante no
 * tempo — então tratá-la como texto puro é o comportamento correto.
 * OID 1082 = DATE.
 */
types.setTypeParser(1082, (value) => value);

/**
 * Camada de acesso ao PostgreSQL.
 *
 * Substitui o better-sqlite3 (síncrono, arquivo local) pelo driver `pg`
 * com POOL de conexões — o que é obrigatório para produção no Render:
 *  - o banco fica fora do container, então sobrevive a deploy/restart;
 *  - várias requisições simultâneas usam conexões diferentes do pool,
 *    em vez de serializar tudo em um único arquivo.
 *
 * DIFERENÇA IMPORTANTE EM RELAÇÃO AO CÓDIGO ANTIGO:
 * todas as funções aqui são ASSÍNCRONAS. O `pg` não tem equivalente
 * síncrono, então quem consulta o banco precisa usar `await`.
 */

/**
 * SSL: provedores gerenciados (Render, Heroku, Neon…) exigem TLS, mas
 * usam certificados de uma CA interna que o Node não conhece. Sem
 * `rejectUnauthorized: false` a conexão falha com "self signed
 * certificate in certificate chain".
 *
 * Localmente (Postgres na própria máquina/container) não há TLS, e
 * exigir SSL quebraria a conexão — por isso é condicional.
 * Pode ser forçado com PGSSL=true / desligado com PGSSL=false.
 */
function resolveSsl() {
  if (process.env.PGSSL === 'true') return { rejectUnauthorized: false };
  if (process.env.PGSSL === 'false') return false;
  const url = env.DATABASE_URL || '';
  const isLocal = /@(localhost|127\.0\.0\.1|::1|\/)/.test(url) || url.includes('host=/');
  if (isLocal) return false;
  return env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false;
}

const pool = new Pool({
  connectionString: env.DATABASE_URL,
  ssl: resolveSsl(),
  // Render Free/Starter permite poucas conexões simultâneas. Um pool
  // grande demais faz o banco recusar conexões ("too many clients").
  // 10 atende com folga uma equipe de dezenas de pessoas, já que cada
  // consulta devolve a conexão ao pool em milissegundos.
  max: Number(process.env.PGPOOL_MAX || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

/**
 * Erro em conexão ociosa do pool (ex.: banco reiniciou, rede caiu).
 * Sem este handler, o Node derruba o processo inteiro com uma exceção
 * não tratada — ou seja, o banco piscar levaria a aplicação junto.
 * Aqui apenas registramos: o pool descarta a conexão ruim e abre outra
 * na próxima consulta.
 *
 * A mensagem nunca inclui a connection string (que contém a senha).
 */
pool.on('error', (err) => {
  logger.error({ action: 'db.pool_error', err: { message: err.message, code: err.code } }, 'Erro em conexão ociosa do PostgreSQL');
});

/** Executa uma query parametrizada. Sempre use $1, $2… — nunca concatene entrada do usuário. */
async function query(text, params) {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const ms = Date.now() - start;
    // Consulta lenta é sintoma de índice faltando; registrar ajuda a achar.
    if (ms > 500) logger.warn({ action: 'db.slow_query', ms }, 'Consulta lenta no PostgreSQL');
    return res;
  } catch (err) {
    // Loga o erro SEM a query completa nem os parâmetros: eles podem
    // conter dados pessoais do cliente (nome, telefone) ou hashes.
    logger.error({ action: 'db.query_error', err: { message: err.message, code: err.code } }, 'Falha ao executar consulta');
    throw err;
  }
}

/** Primeira linha do resultado, ou undefined. Equivale ao antigo `.get()`. */
async function one(text, params) {
  const res = await query(text, params);
  return res.rows[0];
}

/** Todas as linhas. Equivale ao antigo `.all()`. */
async function all(text, params) {
  const res = await query(text, params);
  return res.rows;
}

/**
 * Executa uma função dentro de uma transação, com um client dedicado do
 * pool. Commit automático no sucesso, ROLLBACK em qualquer erro.
 *
 * Isto é o que substitui `db.transaction(...)` do better-sqlite3. É
 * essencial usar SEMPRE o mesmo client dentro do bloco — por isso a
 * função recebe `tx` e deve usá-lo, e não o `query` global (que pegaria
 * outra conexão, fora da transação).
 *
 *   await transaction(async (tx) => {
 *     await tx.query('UPDATE ...', [x]);
 *     await tx.query('INSERT ...', [y]);
 *   });
 */
async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      logger.error({ action: 'db.rollback_failed', err: { message: rollbackErr.message } }, 'Falha ao desfazer transação');
    }
    throw err;
  } finally {
    // `release()` no finally é obrigatório: sem ele a conexão nunca volta
    // ao pool e, depois de algumas requisições, a aplicação trava
    // esperando conexão para sempre.
    client.release();
  }
}

/** Verifica se o banco responde — usado pelo /health. */
async function ping() {
  await query('SELECT 1');
  return true;
}

/** Fecha o pool no desligamento gracioso. */
async function close() {
  await pool.end();
}

module.exports = { pool, query, one, all, transaction, ping, close };
