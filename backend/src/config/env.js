require('dotenv').config();
const { z } = require('zod');

/**
 * Validamos as variáveis de ambiente na inicialização.
 * Se algo essencial estiver faltando ou malformado, a aplicação
 * falha imediatamente (fail-fast) em vez de rodar em estado inseguro.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  SESSION_SECRET: z.string().min(20, 'SESSION_SECRET deve ter pelo menos 20 caracteres'),
  // Conexão com o PostgreSQL. É a ÚNICA fonte de persistência do
  // sistema — não existe mais banco em arquivo local. No Render, o valor
  // vem automaticamente do banco gerenciado (ver render.yaml).
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória (postgres://...)'),
  CORS_ORIGIN: z.string().min(1),
  SEED_ADMIN_USER: z.string().min(3),
  SEED_ADMIN_PASSWORD: z.string().min(8),
  SEED_ADMIN_ROLE: z.enum(['admin', 'colaborador', 'vendedor']).default('admin'),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  LOGIN_LOCKOUT_MINUTES: z.coerce.number().int().positive().default(15),
  SESSION_IDLE_TIMEOUT_MINUTES: z.coerce.number().int().positive().default(30),
  COOKIE_SECURE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Não usamos o logger estruturado aqui pois ele ainda não foi criado.
  console.error('Configuração de ambiente inválida:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;

if (env.NODE_ENV === 'production') {
  if (env.SESSION_SECRET.includes('troque-este-valor')) {
    console.error('SESSION_SECRET padrão detectado em produção. Abortando.');
    process.exit(1);
  }
  if (!env.COOKIE_SECURE) {
    console.error('COOKIE_SECURE deve ser true em produção (aplicação servida via HTTPS).');
    process.exit(1);
  }
}

module.exports = {
  ...env,
  CORS_ORIGINS: env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean),
};
