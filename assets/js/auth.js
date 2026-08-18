/* =========================================================
   AUTH — sessão, login/logout e proteção de rotas.
   ---------------------------------------------------------
   A autenticação de verdade acontece no backend (cookie de
   sessão HttpOnly + CSRF, ver backend/src/routes/auth.js).
   Este módulo é só o espelho, no cliente, do estado dessa
   sessão — usado para desenhar a UI (nome, papel, sidebar) e
   para a checagem de UX (esconder telas antes mesmo da
   resposta do servidor chegar). A autorização real de cada
   ação continua sendo sempre revalidada no backend a cada
   chamada de API, independente do que este módulo decidir.
   ========================================================= */

const HINT_KEY = 'comando_os_hint'; // não-sensível: só evita "flash" de tela protegida (ver guard.js)

const Auth = {
  _session: null, // {userId, name, email, role, loginAt}

  async login(email, password) {
    try {
      const res = await Api.post('/auth/login', { username: email, password });
      const u = res.user;
      this._session = { userId: String(u.id), name: u.name, email: u.email, role: u.role, loginAt: Date.now() };
      sessionStorage.setItem(HINT_KEY, '1');
      this._bindIdleTracking();
      return { ok: true, user: u };
    } catch (err) {
      return { ok: false, error: err.message || 'E-mail ou senha inválidos.' };
    }
  },

  async logout(silent) {
    try { await Api.post('/auth/logout'); } catch { /* mesmo se falhar, seguimos limpando o lado do cliente */ }
    this._session = null;
    sessionStorage.removeItem(HINT_KEY);
    window.location.href = 'login.html';
  },

  /** Consulta o backend e sincroniza o espelho local. Chamado uma vez no bootstrap de cada página. */
  async fetchSession() {
    try {
      const res = await Api.get('/auth/session');
      const u = res.user;
      this._session = { userId: String(u.id), name: u.name, email: u.email, role: u.role, loginAt: this._session?.loginAt || Date.now() };
      sessionStorage.setItem(HINT_KEY, '1');
      return this._session;
    } catch {
      this._session = null;
      sessionStorage.removeItem(HINT_KEY);
      return null;
    }
  },

  /** Síncrono: só é confiável DEPOIS que o bootstrap (APP_READY) resolveu. */
  getSession() { return this._session; },

  /** Chamar no topo de toda página protegida (depois de aguardar APP_READY). */
  requireAuth() {
    if (!this._session) {
      window.location.href = 'login.html';
      return null;
    }
    this._bindIdleTracking();
    return this._session;
  },

  /** Chamar em páginas restritas a administrador. */
  requireRole(role) {
    const s = this.requireAuth();
    if (!s) return null;
    if (role === 'admin' && s.role !== 'admin') {
      window.location.href = 'dashboard.html?denied=1';
      return null;
    }
    return s;
  },

  /** Verifica periodicamente, no servidor, se a sessão ainda é válida (expiração por inatividade é aplicada lá). */
  _bindIdleTracking() {
    if (this._bound) return;
    this._bound = true;
    setInterval(async () => {
      const still = await this.fetchSession();
      if (!still) {
        alert('Sua sessão expirou por inatividade. Faça login novamente.');
        window.location.href = 'login.html';
      }
    }, 30000);
  },
};

/**
 * APP_READY — ponto único de bootstrap de cada página.
 * Busca a sessão real no backend e, se autenticado, carrega as
 * coleções necessárias (usuários, clientes, serviços, agendamentos,
 * e logs para admin) antes de qualquer página desenhar sua tela.
 * Cada script de página faz `await APP_READY;` como primeira linha.
 */
const APP_READY = (async () => {
  const session = await Auth.fetchSession();
  if (session) await DB.bootstrap(session.role);
  return !!session;
})();
