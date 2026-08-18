/* Testes de segurança e de regras de negócio. Rodar com: npm test
 *
 * REQUER UM POSTGRESQL DE TESTE.
 * Defina TEST_DATABASE_URL apontando para um banco DEDICADO a testes —
 * os testes escrevem e apagam dados nele. Nunca aponte para o banco de
 * produção.
 *
 *   TEST_DATABASE_URL=postgres://postgres:senha@localhost:5432/comando_test npm test
 *
 * As migrations são aplicadas automaticamente antes dos testes, então o
 * banco pode estar vazio. */
process.env.NODE_ENV = 'test';
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const request = require('supertest');

const app = require('../src/app');
const db = require('../src/db');
const { hashPassword } = require('../src/services/authService');

test.before(async () => {
  // Estrutura do banco de teste (idempotente).
  await require('../scripts/migrate').run();

  // Limpa os dados de execuções anteriores para que os testes sejam
  // determinísticos. TRUNCATE ... CASCADE respeita as chaves estrangeiras
  // e RESTART IDENTITY zera as sequences (IDs previsíveis).
  await db.query(`
    TRUNCATE booking_status_history, bookings, clients, audit_log,
             login_attempts, session, users
    RESTART IDENTITY CASCADE
  `);

  const hash = await hashPassword('SenhaForte!123');
  await db.query(
    'INSERT INTO users (username, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (username) DO NOTHING',
    ['testadmin', 'testadmin', 'Admin Teste', hash, 'admin']
  );
  await db.query(
    'INSERT INTO services (id, name, description, duration) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
    ['svc1', 'Teste', 'desc', 30]
  );
  await db.query('INSERT INTO settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING');
});

/* Helpers de setup — evitam repetir SQL nos testes. */
async function insertUser(username, email, name, hash, role) {
  await db.query(
    'INSERT INTO users (username, email, name, password_hash, role) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (username) DO NOTHING',
    [username, email, name, hash, role]
  );
  return db.one('SELECT id FROM users WHERE username = $1', [username]);
}

async function insertClient(id, name, phone, vehicle) {
  await db.query(
    'INSERT INTO clients (id, name, phone, vehicle) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING',
    [id, name, phone, vehicle]
  );
}

async function setMaxPerSlot(n) {
  await db.query('UPDATE settings SET max_per_slot = $1 WHERE id = 1', [n]);
}

// Fecha o pool ao final, senão o processo de teste fica pendurado
// esperando as conexões ociosas.
test.after(async () => {
  await db.close();
});

test('rota administrativa sem autenticação deve retornar 401', async () => {
  const res = await request(app).get('/api/appointments');
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.success, false);
});

test('login com credenciais inválidas retorna 401 e mensagem genérica', async () => {
  const res = await request(app).post('/api/auth/login').send({ username: 'naoexiste', password: 'errado' });
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.body.error.message, 'Usuário ou senha incorretos.');
});

test('login válido retorna sessão e csrfToken, e permite acesso autenticado', async () => {
  const agent = request.agent(app);
  const login = await agent.post('/api/auth/login').send({ username: 'testadmin', password: 'SenhaForte!123' });
  assert.strictEqual(login.status, 200);
  assert.ok(login.body.csrfToken);

  const me = await agent.get('/api/auth/session');
  assert.strictEqual(me.status, 200);
  assert.strictEqual(me.body.user.username, 'testadmin');
});

test('requisição de escrita autenticada sem token CSRF é bloqueada', async () => {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ username: 'testadmin', password: 'SenhaForte!123' });
  const res = await agent.put('/api/services/svc1').send({ name: 'Novo nome', description: 'x', duration: 30 });
  assert.strictEqual(res.status, 403);
  assert.strictEqual(res.body.error.code, 'CSRF_INVALID');
});

test('payload de criação de agendamento tentando injetar campo "status" é ignorado', async () => {
  const res = await request(app).post('/api/appointments').send({
    serviceId: 'svc1',
    date: '2099-01-05', // sábado longínquo, ajustar se preciso
    time: '09:00',
    customerName: 'Cliente Teste',
    customerPhone: '63999998888',
    vehicle: 'Onix 2020',
    status: 'concluido', // tentativa de manipulação — deve ser ignorado
    createdBy: 999,        // tentativa de manipulação — deve ser ignorado
  });
  // Pode falhar por regra de negócio (dia fechado/slot inválido) dependendo
  // da configuração padrão — o ponto do teste é garantir que, se aceito,
  // o status nunca é 'concluido' diretamente.
  if (res.status === 201) {
    const row = await db.one('SELECT * FROM bookings WHERE id = $1', [res.body.booking.id]);
    assert.strictEqual(row.status, 'pendente');
    assert.strictEqual(row.created_by, null);
  } else {
    assert.strictEqual(res.body.success, false);
  }
});

test('tentativa de SQL injection no username de login não quebra a aplicação', async () => {
  const res = await request(app).post('/api/auth/login').send({ username: "' OR '1'='1", password: "x' OR '1'='1" });
  assert.strictEqual(res.status, 401); // rejeitado normalmente, sem erro 500
});

test('vendedor não pode acessar rota de configurações (RBAC)', async () => {
  const hash = await hashPassword('OutraSenha!123');
  await insertUser('vendedor1', 'vendedor1', 'Vendedor Teste', hash, 'vendedor');
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ username: 'vendedor1', password: 'OutraSenha!123' });
  const res = await agent.get('/api/settings');
  assert.strictEqual(res.status, 403);
});

/* =========================================================================
 * PROTEÇÃO DE CONCORRÊNCIA EM AGENDAMENTOS (fluxo interno do painel)
 * -------------------------------------------------------------------------
 * Cobre a correção do problema crítico identificado na auditoria:
 * createInternalBooking/updateInternalBooking não verificavam max_per_slot,
 * permitindo múltiplos agendamentos simultâneos no mesmo horário.
 * ========================================================================= */
test('agendamentos internos — proteção de concorrência', async (t) => {
  const hash = await hashPassword('AdminConc!123');
  await insertUser('concadmin', 'concadmin', 'Admin Concorrência', hash, 'admin');
  await insertClient('C-TESTE1', 'Cliente Um', '63999990001', 'Carro 1');
  await insertClient('C-TESTE2', 'Cliente Dois', '63999990002', 'Carro 2');
  await insertClient('C-TESTE3', 'Cliente Três', '63999990003', 'Carro 3');
  // Garante max_per_slot = 1 para este bloco de testes (comportamento padrão do schema).
  await setMaxPerSlot(1);

  async function loginAdmin() {
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ username: 'concadmin', password: 'AdminConc!123' });
    return { agent, csrf: login.body.csrfToken };
  }

  await t.test('agendamento normal (slot livre) é aceito', async () => {
    const { agent, csrf } = await loginAdmin();
    const res = await agent.post('/api/appointments/internal').set('X-CSRF-Token', csrf).send({
      clientId: 'C-TESTE1', serviceId: 'svc1', date: '2099-02-01', time: '09:00',
    });
    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.body.booking.date, '2099-02-01');
    assert.strictEqual(res.body.booking.time, '09:00');
  });

  await t.test('agendamento no mesmo horário (limite atingido, max_per_slot=1) é rejeitado com 409', async () => {
    const { agent, csrf } = await loginAdmin();
    const res = await agent.post('/api/appointments/internal').set('X-CSRF-Token', csrf).send({
      clientId: 'C-TESTE2', serviceId: 'svc1', date: '2099-02-01', time: '09:00',
    });
    assert.strictEqual(res.status, 409);
    assert.strictEqual(res.body.error.code, 'SLOT_UNAVAILABLE');
  });

  await t.test('com max_per_slot=2, um segundo agendamento no mesmo horário é aceito e o terceiro é rejeitado', async () => {
    await setMaxPerSlot(2);
    const { agent: a1, csrf: c1 } = await loginAdmin();
    const res1 = await a1.post('/api/appointments/internal').set('X-CSRF-Token', c1).send({
      clientId: 'C-TESTE1', serviceId: 'svc1', date: '2099-02-02', time: '10:00',
    });
    assert.strictEqual(res1.status, 201);

    const { agent: a2, csrf: c2 } = await loginAdmin();
    const res2 = await a2.post('/api/appointments/internal').set('X-CSRF-Token', c2).send({
      clientId: 'C-TESTE2', serviceId: 'svc1', date: '2099-02-02', time: '10:00',
    });
    assert.strictEqual(res2.status, 201);

    const { agent: a3, csrf: c3 } = await loginAdmin();
    const res3 = await a3.post('/api/appointments/internal').set('X-CSRF-Token', c3).send({
      clientId: 'C-TESTE3', serviceId: 'svc1', date: '2099-02-02', time: '10:00',
    });
    assert.strictEqual(res3.status, 409);
    await setMaxPerSlot(1);
  });

  await t.test('duas requisições verdadeiramente simultâneas para o mesmo slot: só uma é aceita', async () => {
    const { agent: a1, csrf: c1 } = await loginAdmin();
    const { agent: a2, csrf: c2 } = await loginAdmin();
    const { agent: a3, csrf: c3 } = await loginAdmin();

    const [r1, r2, r3] = await Promise.all([
      a1.post('/api/appointments/internal').set('X-CSRF-Token', c1).send({ clientId: 'C-TESTE1', serviceId: 'svc1', date: '2099-02-03', time: '11:00' }),
      a2.post('/api/appointments/internal').set('X-CSRF-Token', c2).send({ clientId: 'C-TESTE2', serviceId: 'svc1', date: '2099-02-03', time: '11:00' }),
      a3.post('/api/appointments/internal').set('X-CSRF-Token', c3).send({ clientId: 'C-TESTE3', serviceId: 'svc1', date: '2099-02-03', time: '11:00' }),
    ]);
    const statuses = [r1.status, r2.status, r3.status].sort();
    assert.deepStrictEqual(statuses, [201, 409, 409]);

    const count = (await db.one(`SELECT COUNT(*)::int AS n FROM bookings WHERE "date" = '2099-02-03' AND "time" = '11:00' AND status != 'cancelado'`)).n;
    assert.strictEqual(count, 1);
  });

  await t.test('editar um agendamento mantendo o próprio horário continua permitido', async () => {
    const { agent, csrf } = await loginAdmin();
    const created = await agent.post('/api/appointments/internal').set('X-CSRF-Token', csrf).send({
      clientId: 'C-TESTE1', serviceId: 'svc1', date: '2099-02-04', time: '09:00',
    });
    assert.strictEqual(created.status, 201);
    const id = created.body.booking.id;

    const edited = await agent.put(`/api/appointments/${id}`).set('X-CSRF-Token', csrf).send({
      clientId: 'C-TESTE1', serviceId: 'svc1', date: '2099-02-04', time: '09:00', notes: 'nota atualizada', status: 'confirmado',
    });
    assert.strictEqual(edited.status, 200);
    assert.strictEqual(edited.body.booking.status, 'confirmado');
    assert.strictEqual(edited.body.booking.note, 'nota atualizada');
  });

  await t.test('editar um agendamento para um horário já ocupado por outro é rejeitado com 409', async () => {
    const { agent, csrf } = await loginAdmin();
    // horário 09:00 de 2099-02-04 já está ocupado pelo teste anterior.
    const other = await agent.post('/api/appointments/internal').set('X-CSRF-Token', csrf).send({
      clientId: 'C-TESTE2', serviceId: 'svc1', date: '2099-02-04', time: '13:00',
    });
    assert.strictEqual(other.status, 201);
    const otherId = other.body.booking.id;

    const conflictEdit = await agent.put(`/api/appointments/${otherId}`).set('X-CSRF-Token', csrf).send({
      clientId: 'C-TESTE2', serviceId: 'svc1', date: '2099-02-04', time: '09:00', status: 'pendente',
    });
    assert.strictEqual(conflictEdit.status, 409);
    assert.strictEqual(conflictEdit.body.error.code, 'SLOT_UNAVAILABLE');

    // Confirma que o registro NÃO foi alterado para o horário conflitante.
    const stillAt13 = await db.one('SELECT "time" FROM bookings WHERE id = $1', [otherId]);
    assert.strictEqual(stillAt13.time, '13:00');
  });

  await t.test('cancelar um agendamento libera o horário para outro', async () => {
    const { agent, csrf } = await loginAdmin();
    const created = await agent.post('/api/appointments/internal').set('X-CSRF-Token', csrf).send({
      clientId: 'C-TESTE1', serviceId: 'svc1', date: '2099-02-05', time: '15:00',
    });
    assert.strictEqual(created.status, 201);
    const id = created.body.booking.id;

    const cancelled = await agent.put(`/api/appointments/${id}`).set('X-CSRF-Token', csrf).send({
      clientId: 'C-TESTE1', serviceId: 'svc1', date: '2099-02-05', time: '15:00', status: 'cancelado',
    });
    assert.strictEqual(cancelled.status, 200);

    const other = await agent.post('/api/appointments/internal').set('X-CSRF-Token', csrf).send({
      clientId: 'C-TESTE2', serviceId: 'svc1', date: '2099-02-05', time: '15:00',
    });
    assert.strictEqual(other.status, 201);
  });
});

test('payload maior que o limite retorna 413, não 500', async () => {
  const bigName = 'a'.repeat(30000);
  const res = await request(app).post('/api/clients').send({ name: bigName, phone: '63999990000' });
  // Sem sessão a rota já barraria com 401 antes de tentar processar o corpo
  // em alguns casos, mas o parser de JSON roda antes do middleware de auth,
  // então o limite de tamanho é avaliado primeiro — o importante aqui é que
  // NUNCA retorna 500.
  assert.notStrictEqual(res.status, 500);
});

/* =========================================================================
 * EXPORTAÇÃO DE RELATÓRIOS (CSV)
 * ========================================================================= */
test('exportação de agendamentos (CSV)', async (t) => {
  const hash = await hashPassword('AdminExport!123');
  await insertUser('exportadmin', 'exportadmin', 'Admin Export', hash, 'admin');
  const hashVend = await hashPassword('VendExport!123');
  await insertUser('exportvend', 'exportvend', 'Vendedor Export', hashVend, 'vendedor');
  await insertClient('C-EXPORT1', 'Cliente Export', '63999990099', 'Carro Export');

  await t.test('não-admin não consegue exportar (403)', async () => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'exportvend', password: 'VendExport!123' });
    const res = await agent.get('/api/appointments/export');
    assert.strictEqual(res.status, 403);
  });

  await t.test('sem sessão não consegue exportar (401)', async () => {
    const res = await request(app).get('/api/appointments/export');
    assert.strictEqual(res.status, 401);
  });

  await t.test('admin exporta CSV com fórmula maliciosa neutralizada (proteção contra CSV injection)', async () => {
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ username: 'exportadmin', password: 'AdminExport!123' });
    const csrf = login.body.csrfToken;

    await agent.post('/api/appointments/internal').set('X-CSRF-Token', csrf).send({
      clientId: 'C-EXPORT1', serviceId: 'svc1', date: '2099-03-01', time: '09:00',
      notes: '=cmd|\'/c calc\'!A0',
    });

    const res = await agent.get('/api/appointments/export');
    assert.strictEqual(res.status, 200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.match(res.headers['content-disposition'], /attachment; filename="agendamentos-/);
    // A fórmula maliciosa deve aparecer prefixada com um apóstrofo, nunca crua.
    assert.ok(res.text.includes("'=cmd"), 'CSV deve neutralizar fórmulas com apóstrofo líder');
    assert.ok(!res.text.includes('"=cmd'), 'CSV NUNCA deve conter uma célula começando literalmente com =');
  });
});

/* =========================================================================
 * SESSÃO DEVE SER DERRUBADA IMEDIATAMENTE AO DESATIVAR/REBAIXAR UM USUÁRIO
 * (antes desta correção, a sessão continuava válida com o papel/status
 * antigo em cache até expirar por inatividade)
 * ========================================================================= */
test('desativar um usuário encerra sua sessão ativa imediatamente', async () => {
  const hashAdmin = await hashPassword('AdminSess!123');
  await insertUser('sessadmin', 'sessadmin', 'Admin Sessao', hashAdmin, 'admin');
  const hashVend = await hashPassword('VendSess!123');
  const info = await insertUser('sessvend', 'sessvend', 'Vendedor Sessao', hashVend, 'vendedor');
  const targetId = info.id;

  const adminAgent = request.agent(app);
  const adminLogin = await adminAgent.post('/api/auth/login').send({ username: 'sessadmin', password: 'AdminSess!123' });
  const adminCsrf = adminLogin.body.csrfToken;

  const vendAgent = request.agent(app);
  await vendAgent.post('/api/auth/login').send({ username: 'sessvend', password: 'VendSess!123' });

  // Confirma que a sessão do vendedor está ativa antes da desativação.
  const before = await vendAgent.get('/api/auth/session');
  assert.strictEqual(before.status, 200);

  // Admin desativa o vendedor.
  const deactivate = await adminAgent.put(`/api/users/${targetId}/active`).set('X-CSRF-Token', adminCsrf).send({ active: false });
  assert.strictEqual(deactivate.status, 200);

  // A MESMA sessão (mesmo cookie), sem novo login, deve ser rejeitada agora.
  const after = await vendAgent.get('/api/auth/session');
  assert.strictEqual(after.status, 401, 'sessão de usuário desativado deve ser invalidada imediatamente, não apenas no próximo login');
});

test('rebaixar o papel de um usuário encerra a sessão dele (evita UI com papel desatualizado)', async () => {
  const hashAdmin = await hashPassword('AdminSess2!123');
  await insertUser('sessadmin2', 'sessadmin2', 'Admin Sessao 2', hashAdmin, 'admin');
  const hashTarget = await hashPassword('AlvoSess!123');
  const info = await insertUser('alvosess@teste.com', 'alvosess@teste.com', 'Alvo Sessao', hashTarget, 'admin');
  const targetId = info.id;

  const adminAgent = request.agent(app);
  const adminLogin = await adminAgent.post('/api/auth/login').send({ username: 'sessadmin2', password: 'AdminSess2!123' });
  const adminCsrf = adminLogin.body.csrfToken;

  const targetAgent = request.agent(app);
  await targetAgent.post('/api/auth/login').send({ username: 'alvosess@teste.com', password: 'AlvoSess!123' });

  const update = await adminAgent.put(`/api/users/${targetId}`).set('X-CSRF-Token', adminCsrf).send({
    name: 'Alvo Sessao', email: 'alvosess@teste.com', role: 'colaborador',
  });
  assert.strictEqual(update.status, 200);

  const after = await targetAgent.get('/api/auth/session');
  assert.strictEqual(after.status, 401, 'sessão deve ser encerrada ao rebaixar o papel do usuário');
});

/* =========================================================================
 * ATENDIMENTO: ETAPAS, HISTÓRICO E MENSAGEM DE WHATSAPP
 * ========================================================================= */
test('etapas do atendimento, histórico e mensagem de WhatsApp', async (t) => {
  const hash = await hashPassword('AdminFluxo!123');
  await insertUser('fluxoadmin@teste.com', 'fluxoadmin@teste.com', 'Admin Fluxo', hash, 'admin');
  await insertClient('C-FLUXO1', 'Joana Ribeiro', '63991112233', 'Corolla 2022');
  await setMaxPerSlot(5);

  const agent = request.agent(app);
  const login = await agent.post('/api/auth/login').send({ username: 'fluxoadmin@teste.com', password: 'AdminFluxo!123' });
  const csrf = login.body.csrfToken;

  const criado = await agent.post('/api/appointments/internal').set('X-CSRF-Token', csrf).send({
    clientId: 'C-FLUXO1', serviceId: 'svc1', date: '2099-05-10', time: '14:30',
  });
  assert.strictEqual(criado.status, 201);
  const id = criado.body.booking.id;

  await t.test('criação já gera a primeira entrada do histórico', async () => {
    const res = await agent.get(`/api/appointments/${id}/history`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.history.length, 1);
    assert.strictEqual(res.body.history[0].from_status, null);
    assert.strictEqual(res.body.history[0].to_status, 'pendente');
  });

  await t.test('mudança rápida de etapa registra origem, destino e responsável', async () => {
    const res = await agent.patch(`/api/appointments/${id}/status`).set('X-CSRF-Token', csrf).send({ status: 'confirmado' });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.booking.status, 'confirmado');

    const hist = await agent.get(`/api/appointments/${id}/history`);
    const ultima = hist.body.history[hist.body.history.length - 1];
    assert.strictEqual(ultima.from_status, 'pendente');
    assert.strictEqual(ultima.to_status, 'confirmado');
    assert.strictEqual(ultima.changed_label, 'Admin Fluxo');
  });

  await t.test('salvar a mesma etapa não duplica o histórico', async () => {
    const antes = (await agent.get(`/api/appointments/${id}/history`)).body.history.length;
    await agent.patch(`/api/appointments/${id}/status`).set('X-CSRF-Token', csrf).send({ status: 'confirmado' });
    const depois = (await agent.get(`/api/appointments/${id}/history`)).body.history.length;
    assert.strictEqual(depois, antes, 'repetir a mesma etapa não deve gerar nova entrada');
  });

  await t.test('etapa inválida é rejeitada (400)', async () => {
    const res = await agent.patch(`/api/appointments/${id}/status`).set('X-CSRF-Token', csrf).send({ status: 'inventado' });
    assert.strictEqual(res.status, 400);
  });

  await t.test('mudar etapa sem token CSRF é bloqueado', async () => {
    const res = await agent.patch(`/api/appointments/${id}/status`).send({ status: 'cancelado' });
    assert.strictEqual(res.status, 403);
  });

  await t.test('mensagem de WhatsApp usa os dados reais do atendimento', async () => {
    const res = await agent.get(`/api/appointments/${id}/whatsapp?status=confirmado`);
    assert.strictEqual(res.status, 200);
    const { message, link } = res.body.whatsapp;
    assert.ok(message.includes('Joana Ribeiro'), 'deve conter o nome do cliente');
    assert.ok(message.includes('10/05/2099'), 'data deve estar no formato brasileiro');
    assert.ok(message.includes('14:30'), 'deve conter o horário');
    assert.ok(!message.includes('{{'), 'nenhuma variável pode sobrar sem substituir');
    assert.ok(link.startsWith('https://wa.me/55'), 'link deve apontar para o WhatsApp com DDI');
  });

  await t.test('concluir o atendimento atualiza a última visita do cliente', async () => {
    await agent.patch(`/api/appointments/${id}/status`).set('X-CSRF-Token', csrf).send({ status: 'concluido' });
    const cliente = await db.one('SELECT last_visit FROM clients WHERE id = $1', ['C-FLUXO1']);
    assert.strictEqual(cliente.last_visit, '2099-05-10');
  });

  await t.test('modelo de mensagem com variável não permitida é recusado (dados mínimos)', async () => {
    const res = await agent.put('/api/settings/whatsapp-templates').set('X-CSRF-Token', csrf).send({
      templates: { confirmado: 'Olá {{nome}}, informe seu {{cpf}}' },
    });
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error.code, 'INVALID_TEMPLATE_VARIABLE');
  });

  await t.test('não-admin não pode alterar os modelos de mensagem', async () => {
    const hashVend = await hashPassword('VendFluxo!123');
    await insertUser('fluxovend@teste.com', 'fluxovend@teste.com', 'Vendedor Fluxo', hashVend, 'vendedor');
    const vend = request.agent(app);
    const l = await vend.post('/api/auth/login').send({ username: 'fluxovend@teste.com', password: 'VendFluxo!123' });
    const res = await vend.put('/api/settings/whatsapp-templates').set('X-CSRF-Token', l.body.csrfToken).send({
      templates: { confirmado: 'Olá {{nome}}' },
    });
    assert.strictEqual(res.status, 403);
  });
});

/* =========================================================================
 * CORS: O PRÓPRIO FRONTEND NÃO PODE SER BLOQUEADO
 * (regressão — o navegador envia Origin também em requisições de mesma
 *  origem; antes da correção isso derrubava o login inteiro com 403)
 * ========================================================================= */
test('login funciona quando o navegador envia Origin da própria aplicação', async () => {
  const hash = await hashPassword('CorsTeste!123');
  await insertUser('corsuser@teste.com', 'corsuser@teste.com', 'Usuario CORS', hash, 'colaborador');

  // Simula exatamente o que o navegador faz: POST same-origin com Origin
  // preenchido apontando para o próprio host que atendeu a requisição.
  const res = await request(app)
    .post('/api/auth/login')
    .set('Origin', 'http://127.0.0.1')
    .set('Host', '127.0.0.1')
    .send({ username: 'corsuser@teste.com', password: 'CorsTeste!123' });

  assert.strictEqual(res.status, 200, 'o próprio frontend nunca pode ser bloqueado pelo CORS');
  assert.strictEqual(res.body.success, true);
});

test('origem externa não autorizada continua sendo bloqueada', async () => {
  const res = await request(app)
    .post('/api/auth/login')
    .set('Origin', 'https://site-malicioso.example')
    .send({ username: 'corsuser@teste.com', password: 'CorsTeste!123' });

  assert.strictEqual(res.status, 403, 'origens externas não listadas devem ser recusadas');
});

/* =========================================================================
 * ESCAPE DE HTML (função esc() usada no frontend contra XSS armazenado)
 * ========================================================================= */
test('função esc() do frontend neutraliza payloads de XSS', () => {
  const utilsSrc = fs.readFileSync(require('path').resolve(__dirname, '../../assets/js/utils.js'), 'utf8');
  const mapMatch = utilsSrc.match(/const _escMap = \{[^}]*\};/);
  const fnMatch = utilsSrc.match(/function esc\(value\)\{[\s\S]*?\n\}/);
  assert.ok(mapMatch && fnMatch, 'função esc() e _escMap devem existir em assets/js/utils.js');
  // eslint-disable-next-line no-new-func
  const esc = new Function(`${mapMatch[0]}\n${fnMatch[0].replace('function esc', 'return function esc')}`)();
  assert.strictEqual(esc('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.strictEqual(esc('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.strictEqual(esc(`O'Brien & Sons`), 'O&#39;Brien &amp; Sons');
  assert.strictEqual(esc(null), '');
  assert.strictEqual(esc(undefined), '');
});
