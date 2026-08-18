const app = require('./app');
const env = require('./config/env');
const logger = require('./utils/logger');
const db = require('./db');

// Rede de segurança: nunca deixar o processo cair silenciosamente nem
// continuar rodando em estado indefinido após erro não tratado. Registrado
// já no topo (não depende do servidor estar de pé) para cobrir também
// qualquer erro durante o auto-seed abaixo.
process.on('unhandledRejection', (reason) => {
  logger.fatal({ action: 'process.unhandled_rejection', reason: String(reason) }, 'Promise rejeitada sem tratamento');
});
process.on('uncaughtException', (err) => {
  logger.fatal({ action: 'process.uncaught_exception', err: { message: err.message, stack: err.stack } }, 'Exceção não capturada');
  process.exit(1);
});

/**
 * Aplica as migrations pendentes ANTES de aceitar tráfego.
 *
 * É isto que faz o deploy no Render funcionar sozinho: ao subir uma
 * versão nova do código, a estrutura do banco é atualizada
 * automaticamente. As migrations são idempotentes e nunca apagam dados,
 * então um banco já em produção evolui sem ser recriado.
 *
 * Se falhar, o processo NÃO sobe: rodar a aplicação contra um schema
 * desatualizado produziria erros aleatórios e difíceis de diagnosticar.
 */
async function runMigrations() {
  logger.info({ action: 'migrations.start' }, 'Verificando migrations do banco...');
  await require('../scripts/migrate').run();
  logger.info({ action: 'migrations.done' }, 'Banco atualizado.');
}

/**
 * Auto-seed sem depender de acesso a Shell (indisponível no plano
 * gratuito de vários provedores, incluindo o Render). Só roda a carga
 * inicial se o banco estiver genuinamente vazio (nenhum usuário
 * cadastrado) — nunca sobrescreve dados já existentes.
 *
 * Com PostgreSQL, isso acontece UMA única vez: como os dados agora são
 * persistentes, os deploys seguintes encontram o banco populado e não
 * fazem nada.
 */
async function autoSeedIfEmpty() {
  try {
    const { n } = await db.one('SELECT COUNT(*)::int AS n FROM users');
    if (n > 0) return;
    logger.info({ action: 'autoseed.start' }, 'Banco vazio detectado — populando dados iniciais automaticamente...');
    await require('../scripts/seed').seed();
    logger.info({ action: 'autoseed.done' }, 'Dados iniciais criados com sucesso.');
  } catch (err) {
    logger.error({ action: 'autoseed.failed', err: { message: err.message } }, 'Falha ao popular dados iniciais automaticamente.');
  }
}

async function start() {
  await runMigrations();
  await autoSeedIfEmpty();

  // `0.0.0.0` é obrigatório em contêineres (Render/Docker): escutar
  // apenas em localhost faria o health check externo nunca alcançar a
  // aplicação, e o deploy seria marcado como falho.
  const server = app.listen(env.PORT, '0.0.0.0', () => {
    logger.info({ action: 'server.started', port: env.PORT, env: env.NODE_ENV }, `Servidor rodando na porta ${env.PORT}`);
  });

  /**
   * Encerramento gracioso: o Render envia SIGTERM antes de trocar a
   * versão. Paramos de aceitar novas conexões, aguardamos as requisições
   * em andamento e só então fechamos o pool do PostgreSQL — fechar o
   * pool antes cortaria transações no meio.
   */
  let encerrando = false;
  async function shutdown(signal) {
    if (encerrando) return;
    encerrando = true;
    logger.info({ action: 'server.shutdown_signal', signal }, 'Encerrando servidor...');

    const forcar = setTimeout(() => {
      logger.warn({ action: 'server.shutdown_forced' }, 'Tempo esgotado — encerrando à força.');
      process.exit(1);
    }, 10000);
    forcar.unref();

    server.close(async () => {
      try {
        await db.close();
        logger.info({ action: 'server.shutdown_complete' }, 'Servidor e conexões encerrados.');
      } catch (err) {
        logger.error({ action: 'server.shutdown_error', err: { message: err.message } }, 'Falha ao fechar o pool do banco');
      } finally {
        process.exit(0);
      }
    });
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  logger.fatal({ action: 'server.start_failed', err: { message: err.message } }, 'Não foi possível iniciar a aplicação');
  process.exit(1);
});
