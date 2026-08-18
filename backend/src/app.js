const express = require('express');
const path = require('path');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const pinoHttp = require('pino-http');

const env = require('./config/env');
const logger = require('./utils/logger');
const pgSession = require('connect-pg-simple')(session);
const { pool } = require('./db/pool');
const requestId = require('./middleware/requestId');
const { globalLimiter } = require('./middleware/rateLimit');
const { notFoundHandler, errorHandler, AppError } = require('./middleware/errorHandler');

const authRoutes = require('./routes/auth');
const appointmentsRoutes = require('./routes/appointments');
const servicesRoutes = require('./routes/services');
const settingsRoutes = require('./routes/settings');
const usersRoutes = require('./routes/users');
const clientsRoutes = require('./routes/clients');
const logsRoutes = require('./routes/logs');

const app = express();

// Necessário para que req.ip / rate limiting funcionem corretamente
// atrás de um proxy reverso (nginx, Render, Railway, etc). Ajustar o
// número de "hops" conforme a infraestrutura real de deploy.
app.set('trust proxy', 1);

app.use(requestId);
app.use(pinoHttp({
  logger,
  genReqId: (req) => req.id,
  // Evita logar automaticamente headers sensíveis: pino redact (logger.js) já cobre isso.
  autoLogging: { ignore: (req) => req.url === '/health' },
}));

/* ---------- headers de segurança ---------- */
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      // As fontes do projeto (Sora, Inter, IBM Plex Mono) vêm do Google
      // Fonts via @import em assets/css/base.css. Sem liberar esses dois
      // domínios, a CSP bloqueia o carregamento e o sistema inteiro cai
      // para a fonte padrão do navegador — o visual profissional some,
      // silenciosamente, sem nenhum erro visível ao usuário.
      // (Confirmado em teste com navegador real: a CSP anterior bloqueava
      //  a folha de estilo das fontes.)
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"],
    },
  },
  crossOriginResourcePolicy: { policy: 'same-site' },
  referrerPolicy: { policy: 'no-referrer' },
  // HSTS só faz sentido quando servido via HTTPS (produção).
  hsts: env.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
}));

/* ---------- CORS restritivo (nunca '*' com credenciais) ----------
 * IMPORTANTE — requisições de MESMA ORIGEM:
 * O navegador envia o header `Origin` também em requisições de mesma
 * origem quando são POST/PUT/PATCH/DELETE com JSON. Como este serviço
 * entrega o frontend E a API na mesma URL, a própria tela de login
 * mandava `Origin: https://<a-url-do-sistema>` — e era BLOQUEADA se essa
 * URL não estivesse listada em CORS_ORIGIN, quebrando o login inteiro
 * com "Origem não autorizada".
 *
 * Isso é uma armadilha real de configuração: bastava alguém acessar o
 * sistema por outro domínio/subdomínio válido (ou esquecer de atualizar
 * CORS_ORIGIN após o deploy) para ninguém conseguir entrar.
 *
 * Por isso, requisições cuja origem é o PRÓPRIO host que respondeu são
 * sempre aceitas — isso não enfraquece a proteção, já que uma página
 * hospedada em outro domínio nunca consegue forjar esse valor: o
 * navegador é quem preenche o `Origin`. Origens externas continuam
 * precisando estar explicitamente autorizadas em CORS_ORIGIN.
 */
function isSameOrigin(origin, req) {
  if (!origin) return false;
  const host = req.headers.host;
  if (!host) return false;
  // Atrás de proxy/CDN o protocolo real vem em x-forwarded-proto.
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  return origin === `${proto}://${host}` || origin === `http://${host}` || origin === `https://${host}`;
}

// O `cors` aceita uma função (req, callback) que monta as opções por
// requisição — é a única forma de decidir olhando o `req`, já que a
// variante `origin(origin, cb)` NÃO recebe a requisição.
app.use(cors((req, callback) => {
  const requestOrigin = req.headers.origin;
  callback(null, {
    origin(origin, cb) {
      if (!origin) return cb(null, true);                  // curl, apps nativos, same-origin GET
      if (env.CORS_ORIGINS.includes(origin)) return cb(null, true);
      if (isSameOrigin(origin, req)) return cb(null, true);
      logger.warn({ action: 'cors.rejected', origin: requestOrigin }, 'Origem não autorizada bloqueada pelo CORS');
      cb(new AppError('CORS_REJECTED', 'Origem não autorizada para esta API.', 403));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id'],
  });
}));

app.use(express.json({ limit: '20kb' })); // limite de tamanho de payload
app.use(cookieParser());

/* ---------- sessão segura (PostgreSQL) ----------
 * As sessões vivem na tabela `session` do PostgreSQL (criada pela
 * migration 001), usando connect-pg-simple.
 *
 * Por que não MemoryStore nem arquivo local:
 *  - MemoryStore perde todas as sessões a cada deploy/restart, ou seja,
 *    a equipe inteira era deslogada a cada atualização do sistema;
 *  - um store em arquivo não sobrevive ao filesystem efêmero do Render;
 *  - com o store no Postgres, as sessões são compartilhadas entre
 *    instâncias, o que permite escalar horizontalmente sem que o usuário
 *    "perca o login" ao cair em outra instância.
 *
 * Reaproveita o MESMO pool de conexões da aplicação, em vez de abrir uma
 * segunda conexão só para sessões.
 */
const sessionStore = new pgSession({
  pool,
  tableName: 'session',
  // A tabela já é criada pelas migrations versionadas — deixar a
  // biblioteca criá-la sozinha faria o schema divergir do controlado.
  createTableIfMissing: false,
  // Limpeza periódica das sessões expiradas (a cada 15 min).
  pruneSessionInterval: 900,
});

sessionStore.on('error', (err) => {
  logger.error({ action: 'session.store_error', err: { message: err.message } }, 'Erro no armazenamento de sessões');
});

app.use(session({
  name: 'comando.sid',
  secret: env.SESSION_SECRET,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    secure: env.COOKIE_SECURE,      // true obrigatório em produção (HTTPS)
    sameSite: 'strict',
    maxAge: env.SESSION_IDLE_TIMEOUT_MINUTES * 60 * 1000,
  },
}));

/**
 * Encerra todas as sessões de um usuário (logout global).
 * Usado ao desativar, remover ou rebaixar alguém: não é seguro deixar
 * uma sessão antiga continuar autenticando requisições até o cookie
 * expirar sozinho.
 *
 * O connect-pg-simple não oferece "destruir por usuário", então
 * consultamos a própria tabela `session`: o payload JSON guarda
 * `user.id`, e o operador ->> extrai esse campo para comparação.
 * `exceptSid` permite manter viva a sessão do próprio admin que
 * executou a ação.
 */
app.locals.destroySessionsForUser = async (userId, exceptSid = null) => {
  if (!userId) return 0;
  const sql = exceptSid
    ? `DELETE FROM session WHERE (sess -> 'user' ->> 'id') = $1 AND sid <> $2`
    : `DELETE FROM session WHERE (sess -> 'user' ->> 'id') = $1`;
  const params = exceptSid ? [String(userId), exceptSid] : [String(userId)];
  try {
    const res = await pool.query(sql, params);
    return res.rowCount;
  } catch (err) {
    logger.error({ action: 'session.destroy_for_user_failed', err: { message: err.message } }, 'Falha ao encerrar sessões do usuário');
    return 0;
  }
};

app.use(globalLimiter);

/**
 * Health check usado pelo Render para decidir se o deploy subiu.
 *
 * Verifica também se o PostgreSQL responde: uma aplicação no ar mas sem
 * banco não consegue atender ninguém, e reportar "ok" nesse estado faria
 * o Render manter no ar uma versão quebrada.
 *
 * NUNCA expõe DATABASE_URL, credenciais, versão, stack trace ou detalhes
 * internos — o endpoint é público e serviria de reconhecimento para um
 * atacante. Em caso de falha, apenas 503 com uma mensagem genérica; o
 * detalhe real vai para os logs do servidor.
 */
app.get('/health', async (req, res) => {
  try {
    await require('./db').ping();
    res.json({ success: true, status: 'ok' });
  } catch (err) {
    logger.error({ action: 'health.db_unreachable', err: { message: err.message } }, 'Health check falhou: banco inacessível');
    res.status(503).json({ success: false, status: 'unavailable' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/appointments', appointmentsRoutes);
app.use('/api/services', servicesRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/clients', clientsRoutes);
app.use('/api/logs', logsRoutes);

/* ---------- frontend estático (Comando OS) ----------
 * Serve as páginas e assets do sistema a partir do MESMO domínio/porta
 * da API. Isso é proposital: cookies de sessão com SameSite=Strict só
 * são enviados em requisições de mesma origem — hospedar frontend e
 * backend em domínios/subdomínios diferentes (ex.: dois serviços
 * separados no Render) quebraria o login.
 *
 * Só expomos EXPLICITAMENTE a pasta assets/ e os arquivos .html da
 * raiz do projeto — nunca a pasta backend/ inteira (que ficaria ao
 * lado no repositório), para não vazar código-fonte do servidor.
 */
const FRONTEND_DIR = path.resolve(__dirname, '../../');

app.use('/assets', express.static(path.join(FRONTEND_DIR, 'assets')));

app.get(/^\/[a-zA-Z0-9_-]+\.html$/, (req, res, next) => {
  res.sendFile(path.join(FRONTEND_DIR, req.path), (err) => { if (err) next(); });
});

app.get('/', (req, res) => res.redirect('/index.html'));

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
