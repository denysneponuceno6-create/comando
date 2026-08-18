(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  if(!Auth.requireRole('admin')) return;
  const ctx = renderShell('logs', 'Log de atividades', 'Gestão / Auditoria');
  if(!ctx) return;

  document.getElementById('searchIcon').innerHTML = icon('search');

  const TYPE_ICON = {
    login:'lock', seguranca:'alert', usuario:'userCog', agendamento:'calendar',
    cliente:'users', servico:'wrench', configuracao:'settings', relatorio:'bar',
  };

  let state = {search:'', type:''};

  function render(){
    const rows = DB.all('logs').filter(l=>{
      if(state.type && l.type!==state.type) return false;
      if(state.search){
        const q = state.search.toLowerCase();
        if(!`${l.user} ${l.action}`.toLowerCase().includes(q)) return false;
      }
      return true;
    }).sort((a,b)=>new Date(b.at)-new Date(a.at));

    // NOTA DE SEGURANÇA: l.user (actor_label) pode conter texto enviado por
    // um usuário NÃO autenticado (ex.: o campo "username" digitado em uma
    // tentativa de login que falhou é gravado literalmente na auditoria).
    // Por isso este é o local de maior risco de XSS armazenado do sistema
    // e o escape aqui é obrigatório, não opcional.
    document.getElementById('logList').innerHTML = rows.length ? rows.map(l=>`
      <div class="log-row">
        <div class="log-icon">${icon(TYPE_ICON[l.type]||'activity')}</div>
        <div class="log-body">
          <div class="log-title"><strong>${esc(l.user)}</strong> — ${esc(l.action)}</div>
          <div class="log-meta">${esc(new Date(l.at).toLocaleString('pt-BR'))}</div>
        </div>
      </div>
    `).join('') : `<div class="empty-state">${icon('history','icon-lg')}<h4>Nenhum registro encontrado</h4><p>Ajuste os filtros para ver mais eventos.</p></div>`;
  }

  document.getElementById('searchInput').addEventListener('input', debounce(e=>{ state.search=e.target.value; render(); }, 200));
  document.getElementById('filterType').addEventListener('change', e=>{ state.type=e.target.value; render(); });

  render();
})();
