/* Popula o banco com usuários, serviços, clientes e agendamentos de
   demonstração do Comando OS.
   Rodar com: npm run seed
   Idempotente: pode ser executado múltiplas vezes sem duplicar dados.

   PROTEÇÃO DE PRODUÇÃO (importante):
   Os usuários/clientes/agendamentos de DEMONSTRAÇÃO abaixo têm senhas
   fixas e conhecidas (ex.: "admin123", "colab123") documentadas neste
   próprio arquivo-fonte, público no repositório. Isso é aceitável em
   desenvolvimento, mas NUNCA pode virar credencial real de produção.
   Por isso, quando NODE_ENV=production, este script:
     - AINDA cria o usuário admin definido em SEED_ADMIN_USER/
       SEED_ADMIN_PASSWORD (variáveis de ambiente que o próprio time de
       operação define no deploy — nunca hardcoded aqui), porque sem
       isso ninguém conseguiria fazer o primeiro login;
     - NÃO cria nenhum dos usuários/clientes/agendamentos de demonstração
       com senha fixa listados abaixo;
     - imprime um aviso bem visível explicando isso.
   Isso vale tanto para execução manual (`npm run seed`) quanto para o
   auto-seed disparado pelo server.js quando o banco está vazio. */
const crypto = require('crypto');
const db = require('../src/db');
const env = require('../src/config/env');
const { hashPassword } = require('../src/services/authService');

const IS_PRODUCTION = env.NODE_ENV === 'production';

const DEFAULT_SERVICES = [
  ['alinhamento', 'Alinhamento eletrônico', 'Alinhamento eletrônico de direção para dirigir com precisão e segurança.', 'Auto Center', 40, true],
  ['balanceamento', 'Balanceamento', 'Balanceamento das rodas para eliminar vibrações e desgaste irregular.', 'Auto Center', 30, true],
  ['troca-oleo', 'Troca de óleo', 'Troca de óleo e filtro conforme especificação do fabricante.', 'Manutenção', 25, true],
  ['revisao-freios', 'Revisão de freios', 'Inspeção e manutenção completa do sistema de freios.', 'Manutenção', 50, true],
  ['instalacao-acessorios', 'Instalação de acessórios', 'Instalação de acessórios e peças adquiridas na loja.', 'Loja', 35, true],
  ['diagnostico', 'Diagnóstico eletrônico', 'Diagnóstico eletrônico completo do veículo.', 'Auto Center', 45, false],
];

const DEFAULT_USERS = [
  ['admin@comando.com', 'Rafael Nunes', 'admin123', 'admin', true],
  ['bruna@comando.com', 'Bruna Alencar', 'colab123', 'colaborador', true],
  ['diego@comando.com', 'Diego Farias', 'colab123', 'colaborador', true],
  ['karina@comando.com', 'Karina Souza', 'colab123', 'colaborador', false],
];

const DEFAULT_CLIENTS = [
  ['Marcos Vinícius Teixeira', '(63) 99101-2233', 'HB20 2021', 'QOT4B12', 'Prefere atendimento pela manhã.'],
  ['Ana Paula Ribeiro', '(63) 99234-5566', 'Onix 2020', 'PXR9A45', ''],
  ['João Pedro Castro', '(63) 98877-1122', 'Strada 2019', 'NEP2C88', 'Cliente frota — 3 veículos.'],
  ['Fernanda Lopes', '(63) 99555-8890', 'Compass 2022', 'RTA1D09', ''],
  ['Carlos Eduardo Sá', '(63) 98123-4477', 'Gol 2018', 'QIL5E67', 'Pneu direito com desgaste irregular.'],
];

function uid(prefix) {
  return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function main() {
  if (IS_PRODUCTION) {
    console.warn('='.repeat(70));
    console.warn('AVISO: NODE_ENV=production detectado.');
    console.warn('Os usuários/clientes/agendamentos de DEMONSTRAÇÃO (senhas fixas como');
    console.warn('"admin123"/"colab123") NÃO serão criados. Apenas o serviço de catálogo,');
    console.warn('as configurações padrão e o usuário admin definido em SEED_ADMIN_USER/');
    console.warn('SEED_ADMIN_PASSWORD (variáveis de ambiente) serão criados.');
    console.warn('='.repeat(70));
  }

  /* ---------- serviços (catálogo — não é credencial, seguro em produção) ---------- */
  // ON CONFLICT (id) DO NOTHING é idêntico em PostgreSQL — o seed pode
  // rodar de novo sem duplicar o catálogo.
  for (let i = 0; i < DEFAULT_SERVICES.length; i++) {
    const sv = DEFAULT_SERVICES[i];
    await db.query(
      `INSERT INTO services (id, name, description, category, duration, active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [sv[0], sv[1], sv[2], sv[3], sv[4], sv[5], i]
    );
  }

  /* ---------- configurações padrão (não é credencial, seguro em produção) ---------- */
  await db.query(`
    INSERT INTO settings (id, whatsapp, address, phone_display, hours_display)
    VALUES (1, '5563999999999', 'Palmas / TO — endereço a confirmar com a equipe', '(63) 3225-3251', 'Segunda a sábado')
    ON CONFLICT (id) DO NOTHING
  `);

  /* ---------- usuários de demonstração (NUNCA em produção) ---------- */
  const userIds = {};
  if (!IS_PRODUCTION) {
    for (const [email, name, password, role, active] of DEFAULT_USERS) {
      const existing = await db.one('SELECT id FROM users WHERE username = $1', [email]);
      if (existing) {
        userIds[email] = existing.id;
        continue;
      }
      const hash = await hashPassword(password);
      // RETURNING id substitui o lastInsertRowid do SQLite.
      const criado = await db.one(
        `INSERT INTO users (username, email, name, password_hash, role, active)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [email, email, name, hash, role, active]
      );
      userIds[email] = criado.id;
    }
  }

  // Garante que o admin real (definido via variáveis de ambiente, nunca
  // hardcoded) exista — isso roda SEMPRE, inclusive em produção, pois sem
  // ele ninguém conseguiria fazer o primeiro login no sistema.
  const existingAdmin = await db.one('SELECT id FROM users WHERE username = $1', [env.SEED_ADMIN_USER]);
  if (!existingAdmin) {
    const hash = await hashPassword(env.SEED_ADMIN_PASSWORD);
    await db.query(
      'INSERT INTO users (username, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5)',
      [env.SEED_ADMIN_USER, env.SEED_ADMIN_USER, 'Administrador', hash, env.SEED_ADMIN_ROLE]
    );
    console.log(`Usuário admin "${env.SEED_ADMIN_USER}" criado. TROQUE A SENHA no primeiro acesso.`);
  }

  /* ---------- clientes de demonstração (NUNCA em produção) ---------- */
  const clientCount = (await db.one('SELECT COUNT(*)::int AS n FROM clients')).n;
  const clientIds = [];
  if (!IS_PRODUCTION && clientCount === 0) {
    for (const [name, phone, vehicle, plate, notes] of DEFAULT_CLIENTS) {
      const id = uid('C');
      await db.query(
        'INSERT INTO clients (id, name, phone, vehicle, plate, notes) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, name, phone, vehicle, plate, notes]
      );
      clientIds.push(id);
    }
  } else {
    (await db.all('SELECT id FROM clients')).forEach((r) => clientIds.push(r.id));
  }

  /* ---------- agendamentos de exemplo (NUNCA em produção) ---------- */
  const bookingCount = (await db.one('SELECT COUNT(*)::int AS n FROM bookings')).n;
  if (!IS_PRODUCTION && bookingCount === 0 && clientIds.length) {
    const services = await db.all('SELECT id, name FROM services');
    const clients = await db.all('SELECT id, name, phone, vehicle, plate FROM clients');
    const staffIds = [userIds['bruna@comando.com'], userIds['diego@comando.com']].filter(Boolean);

    const iso = (offset) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return d.toISOString().slice(0, 10);
    };

    const rows = [
      [0, '09:00', 'confirmado', ''],
      [0, '10:00', 'pendente', ''],
      [0, '11:00', 'em_atendimento', 'Cliente aguardando na recepção.'],
      [0, '14:00', 'confirmado', ''],
      [0, '15:30', 'pendente', ''],
      [1, '09:30', 'confirmado', ''],
      [1, '11:00', 'pendente', ''],
      [2, '10:00', 'confirmado', ''],
      [-1, '09:00', 'concluido', 'Serviço concluído sem intercorrências.'],
      [-1, '13:00', 'concluido', ''],
      [-2, '10:00', 'cancelado', 'Cliente remarcou por telefone.'],
      [3, '16:00', 'pendente', ''],
      [-3, '09:00', 'concluido', ''],
    ];

    for (let i = 0; i < rows.length; i++) {
      const [offset, time, status, note] = rows[i];
      const client = clients[i % clients.length];
      const service = services[i % services.length];
      const responsibleId = staffIds.length ? staffIds[i % staffIds.length] : null;
      const bookingId = uid('AG');

      // "date" e "time" são nomes de tipo no PostgreSQL — por isso citados.
      await db.query(`
        INSERT INTO bookings (id, client_id, service_id, service_name, "date", "time",
                              customer_name, customer_phone, vehicle, plate, note,
                              status, responsible_id, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13)
      `, [
        bookingId, client.id, service.id, service.name, iso(offset), time,
        client.name, client.phone, client.vehicle, client.plate, note || null,
        status, responsibleId,
      ]);

      // Primeira entrada do histórico do atendimento, para que os
      // agendamentos de exemplo já abram com histórico coerente.
      await db.query(
        `INSERT INTO booking_status_history (booking_id, from_status, to_status, changed_by, changed_label, note)
         VALUES ($1, NULL, $2, $3, 'Seed inicial', $4)`,
        [bookingId, status, responsibleId, note || null]
      );
    }
  }

  console.log('Seed concluído.');
}

module.exports = { seed: main };

// Só roda sozinho se for chamado diretamente (`node scripts/seed.js` /
// `npm run seed`). Quando importado por server.js (auto-seed), quem
// decide chamar main() é o próprio server.js.
if (require.main === module) {
  main().catch((err) => { console.error('Erro no seed:', err); process.exit(1); });
}
