const rateLimit = require('express-rate-limit');
const logger = require('../utils/logger');

function makeLimiter({ windowMs, max, name, keyGenerator }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    // Necessário para IP real correto quando atrás de proxy/load balancer
    // (ver app.set('trust proxy', ...) em app.js)
    keyGenerator,
    handler: (req, res /*, next */) => {
      logger.warn({
        requestId: req.id,
        action: `rate_limit.${name}`,
        ip: req.ip,
        route: req.originalUrl,
      }, 'Rate limit atingido');
      res.status(429).json({
        success: false,
        error: { code: 'RATE_LIMITED', message: 'Muitas requisições. Tente novamente em instantes.', requestId: req.id },
      });
    },
  });
}

// Login: janela curta por IP, para dificultar brute force.
// Intencionalmente por IP (não por usuário) — antes do login não existe
// sessão para identificar "quem" está tentando. O bloqueio por CONTA
// (lockout, 5 tentativas/15min por padrão) é tratado separadamente e é a
// defesa PRINCIPAL contra brute force — este limite por IP é uma camada
// adicional contra tentativas em massa vindas de um único endereço.
//
// AJUSTADO (auditoria): o valor anterior (20/15min) tratava toda a loja
// como um único IP compartilhado (NAT do roteador). Uma equipe de até ~20
// pessoas entrando no início do turno em celular + computador facilmente
// ultrapassa 20 tentativas em poucos minutos — não é um ataque, é uso
// normal, mas era bloqueado como se fosse. 60/15min ainda impede brute
// force em volume (o lockout por conta barra tentativas repetidas contra
// uma mesma conta bem antes disso) e acomoda picos legítimos de uso.
const loginLimiter = makeLimiter({ windowMs: 15 * 60 * 1000, max: 60, name: 'login' });

// Endpoints de escrita sensíveis (criar/alterar agendamento, configurações).
//
// Corrigido para não penalizar todos os colaboradores de uma mesma rede: a
// chave do limite passa a ser o ID da sessão autenticada (não apenas o IP)
// sempre que existir uma sessão — assim, cada colaborador tem seu próprio
// orçamento de 30 requisições/min, mesmo compartilhando o IP da rede da
// empresa com outros colegas. Requisições de ESCRITA sem sessão (o único
// caso hoje é o agendamento público, POST /api/appointments, que não exige
// login) continuam limitadas por IP, pois não há usuário para identificar
// e ainda precisam de proteção contra abuso/spam de um mesmo cliente.
const writeLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: 30,
  name: 'write',
  keyGenerator: (req) => (req.session && req.session.user ? `user:${req.session.user.id}` : `ip:${req.ip}`),
});

// Limite geral para toda a API, como rede de segurança contra tráfego
// anômalo/DoS em volume.
//
// CORRIGIDO (segunda auditoria — problema comprovado em teste de carga):
// o limite anterior era 300/min SEMPRE por IP. Como toda a equipe da loja
// sai pela mesma conexão (um único IP público via NAT), esse orçamento era
// COMPARTILHADO por todos os colaboradores ao mesmo tempo.
//
// Isso não é teórico: o bootstrap de cada página do sistema dispara de 5 a
// 6 chamadas de API (/auth/session, /users, /services/all, /clients,
// /appointments e, para admin, /logs). Com ~20 pessoas, UM carregamento de
// página por pessoa já consome ~120 requisições; duas ou três navegações
// no mesmo minuto (início de turno, todo mundo abrindo o sistema) estouram
// as 300 e o sistema passa a responder 429 para a loja inteira — uma
// indisponibilidade autoinfligida, sem ataque nenhum.
//
// Um teste de carga local confirmou o comportamento: das ~9.600
// requisições autenticadas disparadas, apenas 298 foram atendidas e o
// restante recebeu 429.
//
// Agora, requisições AUTENTICADAS são limitadas por usuário (cada
// colaborador tem seu próprio orçamento, mesmo compartilhando o IP), e
// requisições anônimas continuam limitadas por IP — que é onde a proteção
// contra abuso externo realmente precisa agir.
const globalLimiter = makeLimiter({
  windowMs: 60 * 1000,
  max: 300,
  name: 'global',
  keyGenerator: (req) => (req.session && req.session.user ? `user:${req.session.user.id}` : `ip:${req.ip}`),
});

module.exports = { loginLimiter, writeLimiter, globalLimiter };
