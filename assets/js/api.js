/* =========================================================
   API — cliente HTTP para o backend real (Comando OS).
   ---------------------------------------------------------
   Usa cookies de sessão (HttpOnly, definidos pelo backend) e
   um token CSRF (lido de um cookie não-HttpOnly "csrf_token",
   emitido no login) em toda escrita autenticada — mesmo padrão
   já usado por frontend/data.js para o painel antigo.
   ========================================================= */

const API_BASE = (function () {
  // Mesma origem por padrão (backend servido junto do frontend ou via
  // proxy reverso). Para apontar a um backend hospedado separadamente,
  // troque a linha abaixo pela URL real, ex:
  // 'https://comando-backend.onrender.com/api'
  return `${location.origin}/api`;
})();

const Api = {
  BASE: API_BASE,

  _getCookie(name) {
    const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : null;
  },

  async request(path, { method = 'GET', body } = {}) {
    const headers = {};
    const opts = { method, credentials: 'include', headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    if (method !== 'GET' && method !== 'HEAD') {
      const csrf = this._getCookie('csrf_token');
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }

    let res;
    try {
      res = await fetch(this.BASE + path, opts);
    } catch {
      throw new Error('Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.');
    }

    let data = null;
    try { data = await res.json(); } catch { /* resposta sem corpo JSON */ }

    if (!res.ok) {
      const message = (data && data.error && data.error.message) || 'Ocorreu um erro. Tente novamente.';
      const err = new Error(message);
      err.code = data && data.error && data.error.code;
      err.status = res.status;
      throw err;
    }
    return data;
  },

  get(path) { return this.request(path); },
  post(path, body) { return this.request(path, { method: 'POST', body }); },
  put(path, body) { return this.request(path, { method: 'PUT', body }); },
  patch(path, body) { return this.request(path, { method: 'PATCH', body }); },
  del(path) { return this.request(path, { method: 'DELETE' }); },
};
