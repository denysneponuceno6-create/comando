/* =========================================================
   DB — camada de dados real, apoiada no backend (backend/).
   ---------------------------------------------------------
   Por que uma camada de "cache"? Todas as páginas foram
   escritas originalmente assumindo DB.all()/DB.get() síncronos
   (lendo de localStorage). Para preservar essa mesma API sem
   reescrever cada tela, este arquivo busca os dados reais da
   API UMA VEZ por carregamento de página (via DB.ready, um
   Promise resolvido pelo bootstrap em auth.js) e os mantém em
   um cache local em memória. Leituras (all/get) continuam
   síncronas contra esse cache; toda ESCRITA (save/delete)
   agora é assíncrona e conversa de verdade com o servidor —
   nunca há mais validação de negócio só no cliente.
   ========================================================= */

const DB = {
  _cache: { users: [], clients: [], services: [], appointments: [], logs: [] },

  /* ---------- bootstrap ---------- */
  async bootstrap(role) {
    const tasks = [
      Api.get('/users').then((r) => { this._cache.users = r.users.map(mapUser); }).catch(() => {}),
      Api.get('/services/all').then((r) => { this._cache.services = r.services.map(mapService); }).catch(() => {}),
      Api.get('/clients').then((r) => { this._cache.clients = r.clients.map(mapClient); }).catch(() => {}),
      Api.get('/appointments').then((r) => { this._cache.appointments = r.bookings.map(mapAppointment); }).catch(() => {}),
    ];
    if (role === 'admin') {
      tasks.push(Api.get('/logs').then((r) => { this._cache.logs = r.logs; }).catch(() => {}));
    }
    await Promise.all(tasks);
  },

  /** Recarrega só uma coleção do servidor (usado após criar/editar). */
  async refresh(collection) {
    if (collection === 'users') this._cache.users = (await Api.get('/users')).users.map(mapUser);
    else if (collection === 'services') this._cache.services = (await Api.get('/services/all')).services.map(mapService);
    else if (collection === 'clients') this._cache.clients = (await Api.get('/clients')).clients.map(mapClient);
    else if (collection === 'appointments') this._cache.appointments = (await Api.get('/appointments')).bookings.map(mapAppointment);
    else if (collection === 'logs') this._cache.logs = (await Api.get('/logs')).logs;
  },

  // ---- generic getters (síncronos, contra o cache já carregado) ----
  all(collection) { return this._cache[collection] || []; },
  get(collection, id) { return this.all(collection).find((r) => String(r.id) === String(id)); },

  // ---- users ----
  findUserByEmail(email) {
    return this.all('users').find((u) => u.email.toLowerCase() === String(email).toLowerCase());
  },
  async saveUser(user) {
    const isNew = !user.id;
    const payload = { name: user.name, email: user.email, role: user.role };
    if (isNew) {
      payload.password = user.password;
      await Api.post('/users', payload);
    } else {
      if (user.password) payload.password = user.password;
      await Api.put(`/users/${user.id}`, payload);
      const wantsActive = user.status === 'ativo';
      const current = this.get('users', user.id);
      if (current && (current.status === 'ativo') !== wantsActive) {
        await Api.put(`/users/${user.id}/active`, { active: wantsActive });
      }
    }
    await this.refresh('users');
    return this.findUserByEmail(user.email);
  },
  async deleteUser(id) {
    await Api.del(`/users/${id}`);
    await this.refresh('users');
  },
  async updateOwnProfile(name) {
    await Api.put('/users/me', { name });
  },
  async changeOwnPassword(currentPassword, newPassword) {
    await Api.put('/users/me/password', { currentPassword, newPassword });
  },

  // ---- services ----
  async saveService(svc) {
    const payload = { name: svc.name, category: svc.category, duration: Number(svc.duration), active: !!svc.active, description: svc.description || '' };
    if (svc.id) await Api.put(`/services/${svc.id}`, payload);
    else await Api.post('/services', payload);
    await this.refresh('services');
    return this.all('services').find((s) => s.name === svc.name);
  },
  async deleteService(id) {
    await Api.del(`/services/${id}`);
    await this.refresh('services');
  },

  // ---- clients ----
  async saveClient(c) {
    const payload = { name: c.name, phone: c.phone, vehicle: c.vehicle || '', plate: c.plate || '', notes: c.notes || '' };
    let saved;
    if (c.id) saved = (await Api.put(`/clients/${c.id}`, payload)).client;
    else saved = (await Api.post('/clients', payload)).client;
    await this.refresh('clients');
    return mapClient(saved);
  },
  async deleteClient(id) {
    await Api.del(`/clients/${id}`);
    await this.refresh('clients');
  },

  // ---- appointments ----
  async saveAppointment(a) {
    const payload = {
      clientId: a.clientId, serviceId: a.serviceId, date: a.date, time: a.time,
      responsibleId: a.responsibleId ? Number(a.responsibleId) : undefined,
      status: a.status, notes: a.notes || '',
    };
    let saved;
    if (a.id) saved = (await Api.put(`/appointments/${a.id}`, payload)).booking;
    else saved = (await Api.post('/appointments/internal', payload)).booking;
    await this.refresh('appointments');
    return mapAppointment(saved);
  },
  async deleteAppointment(id) {
    await Api.del(`/appointments/${id}`);
    await this.refresh('appointments');
  },

  /** Muda apenas a etapa do atendimento (fluxo rápido do balcão). */
  async changeAppointmentStatus(id, status, note) {
    const body = note ? { status, note } : { status };
    const saved = (await Api.patch(`/appointments/${id}/status`, body)).booking;
    await this.refresh('appointments');
    return mapAppointment(saved);
  },

  /** Histórico de etapas de um atendimento (do mais antigo ao mais recente). */
  async appointmentHistory(id) {
    return (await Api.get(`/appointments/${id}/history`)).history;
  },

  /**
   * Mensagem de WhatsApp pronta para um atendimento.
   * O texto é montado no backend a partir dos modelos configurados; o
   * colaborador revisa antes de abrir o WhatsApp.
   */
  async appointmentWhatsapp(id, status) {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return (await Api.get(`/appointments/${id}/whatsapp${q}`)).whatsapp;
  },

  // ---- logs ----
  // A auditoria real é gravada automaticamente pelo backend a cada ação
  // de escrita (ver backend/src/services/auditService.js) — este método
  // existe apenas para não quebrar chamadas antigas espalhadas pelas
  // páginas; não faz mais nada no cliente.
  addLog() {},

  // ---- joined helpers ----
  clientName(id) { return this.get('clients', id)?.name || '—'; },
  serviceName(id) { return this.get('services', id)?.name || '—'; },
  userName(id) { return this.get('users', id)?.name || '—'; },
};

function mapUser(row) {
  return {
    id: String(row.id),
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.active ? 'ativo' : 'bloqueado',
    lastAccess: row.last_login_at,
  };
}
function mapClient(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    vehicle: row.vehicle,
    plate: row.plate,
    notes: row.notes,
    lastVisit: row.last_visit,
  };
}
function mapService(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    duration: row.duration,
    active: !!row.active,
    description: row.description,
  };
}
function mapAppointment(row) {
  return {
    id: row.id,
    code: row.id,
    clientId: row.client_id,
    serviceId: row.service_id,
    date: row.date,
    time: row.time,
    status: row.status,
    responsibleId: row.responsible_id ? String(row.responsible_id) : null,
    notes: row.note,
  };
}
