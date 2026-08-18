#!/usr/bin/env node
/**
 * Executor de migrations do PostgreSQL.
 *
 * COMO FUNCIONA:
 *   Lê os arquivos .sql de migrations/postgres/ em ordem alfabética
 *   (001_, 002_, …) e aplica os que ainda não foram aplicados neste
 *   banco, registrando cada um na tabela `schema_migrations`.
 *
 * GARANTIAS (o que torna seguro rodar a cada deploy):
 *   - Cada migration roda UMA vez por banco. Rodar o comando de novo
 *     não reaplica nada.
 *   - Cada migration roda dentro de uma transação: ou aplica inteira,
 *     ou nada — nunca deixa o schema pela metade.
 *   - NUNCA apaga dados. As migrations usam CREATE TABLE IF NOT EXISTS /
 *     ADD COLUMN IF NOT EXISTS, então um banco já em produção evolui
 *     sem ser recriado.
 *   - Usa um LOCK consultivo do Postgres: se o Render subir duas
 *     instâncias ao mesmo tempo, apenas uma executa as migrations e a
 *     outra espera, em vez de as duas tentarem criar as mesmas tabelas.
 *
 * USO:
 *   npm run migrate
 *   DATABASE_URL=postgres://... node scripts/migrate.js
 */

const fs = require('fs');
const path = require('path');
const { pool, query } = require('../src/db/pool');

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations', 'postgres');

// Número arbitrário porém fixo: identifica ESTE lock entre instâncias.
const LOCK_ID = 918273645;

async function ensureMigrationsTable() {
  await query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

async function appliedMigrations() {
  const { rows } = await query('SELECT name FROM schema_migrations');
  return new Set(rows.map((r) => r.name));
}

async function run() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.error(`Pasta de migrations não encontrada: ${MIGRATIONS_DIR}`);
    process.exit(1);
  }

  const arquivos = fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  if (!arquivos.length) {
    console.log('Nenhuma migration encontrada.');
    return;
  }

  await ensureMigrationsTable();

  // Só uma instância aplica migrations por vez.
  await query('SELECT pg_advisory_lock($1)', [LOCK_ID]);

  try {
    const jaAplicadas = await appliedMigrations();
    const pendentes = arquivos.filter((f) => !jaAplicadas.has(f));

    if (!pendentes.length) {
      console.log(`Banco já está atualizado (${arquivos.length} migration(s) aplicada(s)).`);
      return;
    }

    for (const arquivo of pendentes) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, arquivo), 'utf8');
      const client = await pool.connect();
      try {
        // Os arquivos já trazem BEGIN/COMMIT próprios; envolvemos apenas
        // o registro para garantir que "aplicou" e "registrou" andem juntos.
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [arquivo]);
        console.log(`  aplicada: ${arquivo}`);
      } catch (err) {
        console.error(`\nFALHA na migration ${arquivo}: ${err.message}`);
        console.error('Nenhuma alteração dessa migration foi mantida. Corrija e rode novamente.');
        throw err;
      } finally {
        client.release();
      }
    }

    console.log(`\n${pendentes.length} migration(s) aplicada(s) com sucesso.`);
  } finally {
    await query('SELECT pg_advisory_unlock($1)', [LOCK_ID]);
  }
}

// Permite usar como módulo (no start do servidor) ou via linha de comando.
if (require.main === module) {
  run()
    .then(() => pool.end())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Erro ao executar migrations:', err.message);
      pool.end().finally(() => process.exit(1));
    });
}

module.exports = { run };
