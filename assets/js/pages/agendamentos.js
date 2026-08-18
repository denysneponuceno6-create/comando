(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  const ctx = renderShell('agendamentos', 'Agendamentos', 'Operação / Agendamentos');
  if(!ctx) return;
  const {user} = ctx;

  // Escrita (criar/editar/excluir) é restrita a admin/colaborador no backend —
  // vendedor só visualiza. Esconde a ação para não mostrar um botão que
  // sempre falharia com 403.
  const canWrite = user.role === 'admin' || user.role === 'colaborador';
  if(!canWrite) document.getElementById('newApptBtn').style.display = 'none';

  document.getElementById('searchIcon').innerHTML = icon('search');
  document.getElementById('apptModalCloseIcon').innerHTML = icon('x');

  const svcSelFilter = document.getElementById('filterService');
  svcSelFilter.innerHTML += DB.all('services').map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
  const respSelFilter = document.getElementById('filterResponsible');
  respSelFilter.innerHTML += DB.all('users').map(u=>`<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');

  let state = {search:'', status:'', service:'', responsible:'', date:''};

  function getFiltered(){
    return DB.all('appointments').filter(a=>{
      if(state.status && a.status!==state.status) return false;
      if(state.service && a.serviceId!==state.service) return false;
      if(state.responsible && a.responsibleId!==state.responsible) return false;
      if(state.date && a.date!==state.date) return false;
      if(state.search){
        const q = state.search.toLowerCase();
        const hay = `${a.code} ${DB.clientName(a.clientId)}`.toLowerCase();
        if(!hay.includes(q)) return false;
      }
      return true;
    }).sort((a,b)=> (b.date+b.time).localeCompare(a.date+a.time));
  }

  function render(){
    const rows = getFiltered();
    const tbody = document.getElementById('apptTbody');
    tbody.innerHTML = rows.map(a=>`
      <tr>
        <td data-label="Código" class="cell-code">${esc(a.code)}</td>
        <td data-label="Cliente" class="cell-primary">${esc(DB.clientName(a.clientId))}</td>
        <td data-label="Serviço">${esc(DB.serviceName(a.serviceId))}</td>
        <td data-label="Data">${esc(formatDateBR(a.date))}</td>
        <td data-label="Horário" class="cell-code">${esc(a.time)}</td>
        <td data-label="Status"><span class="badge badge-${esc(a.status)}">${esc(statusLabel(a.status))}</span></td>
        <td data-label="Responsável" class="cell-muted">${esc(DB.userName(a.responsibleId))}</td>
        <td><div class="row-actions">
          <button class="icon-btn open-care" data-id="${esc(a.id)}" title="Abrir atendimento">${icon('message','icon-sm')}</button>
          ${canWrite ? `<button class="icon-btn edit-appt" data-id="${esc(a.id)}" title="Editar">${icon('edit','icon-sm')}</button>` : ''}
        </div></td>
      </tr>
    `).join('');
    document.getElementById('emptyState').innerHTML = rows.length ? '' : `
      <div class="empty-state">${icon('list','icon-lg')}<h4>Nenhum agendamento encontrado</h4><p>Ajuste os filtros ou cadastre um novo agendamento.</p></div>`;

    tbody.querySelectorAll('.edit-appt').forEach(btn=>{
      btn.addEventListener('click', ()=>openApptModal(btn.dataset.id));
    });
    tbody.querySelectorAll('.open-care').forEach(btn=>{
      btn.addEventListener('click', ()=>openCareModal(btn.dataset.id));
    });
  }

  function populateSelects(){
    document.getElementById('apptClient').innerHTML = DB.all('clients').map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    document.getElementById('apptService').innerHTML = DB.all('services').filter(s=>s.active).map(s=>`<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.duration)}min)</option>`).join('');
    document.getElementById('apptResponsible').innerHTML = DB.all('users').filter(u=>u.status==='ativo').map(u=>`<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
  }

  function openApptModal(id){
    populateSelects();
    const editing = id ? DB.get('appointments', id) : null;
    document.getElementById('apptModalTitle').textContent = editing ? `Editar ${editing.code}` : 'Novo agendamento';
    document.getElementById('apptId').value = editing ? editing.id : '';
    document.getElementById('apptClient').value = editing ? editing.clientId : DB.all('clients')[0]?.id;
    document.getElementById('apptService').value = editing ? editing.serviceId : DB.all('services').filter(s=>s.active)[0]?.id;
    document.getElementById('apptDate').value = editing ? editing.date : todayISO();
    document.getElementById('apptTime').value = editing ? editing.time : '09:00';
    document.getElementById('apptResponsible').value = editing ? editing.responsibleId : user.id;
    document.getElementById('apptStatus').value = editing ? editing.status : 'pendente';
    document.getElementById('apptNotes').value = editing ? (editing.notes||'') : '';
    document.getElementById('apptDeleteBtn').style.display = editing ? 'inline-flex' : 'none';
    openModal('apptModal');
  }

  /* =========================================================
     ATENDIMENTO — ficha objetiva, etapas, WhatsApp e histórico
     ---------------------------------------------------------
     Fluxo do balcão: abrir o atendimento, ver quem é o cliente e o que
     precisa ser feito, mover a etapa em um clique e avisar o cliente
     pelo WhatsApp com o texto já pronto (sempre revisado antes de sair).
     ========================================================= */

  const STAGES = [
    {id:'pendente', label:'Pendente'},
    {id:'confirmado', label:'Confirmado'},
    {id:'em_atendimento', label:'Em atendimento'},
    {id:'concluido', label:'Concluído'},
    {id:'cancelado', label:'Cancelado'},
  ];

  // Etapa pode ser alterada por qualquer perfil autenticado (inclusive
  // vendedor, que costuma receber o cliente). O backend valida de novo.
  let careId = null;

  function renderCareSummary(a){
    const client = DB.get('clients', a.clientId) || {};
    const linhas = [
      ['Cliente', DB.clientName(a.clientId)],
      ['WhatsApp', client.phone || '—'],
      ['Veículo', client.vehicle || '—'],
      ['Serviço', DB.serviceName(a.serviceId)],
      ['Data', formatDateBR(a.date)],
      ['Horário', a.time],
      ['Responsável', DB.userName(a.responsibleId)],
      ['Observação', a.notes || '—'],
    ];
    document.getElementById('careSummary').innerHTML = linhas.map(([k,v])=>`
      <div class="care-row"><span class="care-key">${esc(k)}</span><span class="care-val">${esc(v)}</span></div>
    `).join('');
  }

  function renderStages(current){
    document.getElementById('careStages').innerHTML = STAGES.map(s=>`
      <button type="button" class="stage-btn ${s.id===current?'is-active':''} stage-${esc(s.id)}"
        data-stage="${esc(s.id)}" ${s.id===current?'aria-current="step"':''}>${esc(s.label)}</button>
    `).join('');

    document.getElementById('careStages').querySelectorAll('.stage-btn').forEach(btn=>{
      btn.addEventListener('click', async ()=>{
        const novo = btn.dataset.stage;
        if(novo === current) return;
        if(novo === 'cancelado' && !confirm('Cancelar este atendimento?')) return;
        try{
          const atualizado = await DB.changeAppointmentStatus(careId, novo);
          toast(`Etapa alterada para "${statusLabel(novo)}".`, 'success');
          renderStages(atualizado.status);
          await loadWaMessage(novo);
          await loadHistory();
          render();
        }catch(err){
          toast(err.message || 'Não foi possível alterar a etapa.', 'error');
        }
      });
    });
  }

  async function loadWaMessage(stage){
    const sel = document.getElementById('careWaStage');
    if(stage) sel.value = stage;
    const box = document.getElementById('careWaMessage');
    box.value = 'Carregando…';
    try{
      const wa = await DB.appointmentWhatsapp(careId, sel.value);
      box.value = wa.message || '';
      box.dataset.phoneOk = wa.link ? '1' : '';
    }catch(err){
      box.value = '';
      toast(err.message || 'Não foi possível montar a mensagem.', 'error');
    }
  }

  async function loadHistory(){
    const el = document.getElementById('careHistory');
    el.innerHTML = '<p class="hint">Carregando…</p>';
    try{
      const hist = await DB.appointmentHistory(careId);
      el.innerHTML = hist.length ? hist.slice().reverse().map(h=>`
        <div class="care-hist-item">
          <span class="badge badge-${esc(h.to_status)}">${esc(statusLabel(h.to_status))}</span>
          <div class="care-hist-meta">
            <strong>${esc(h.changed_label || 'Sistema')}</strong>
            <span>${esc(formatDateTimeBR(h.created_at))}</span>
            ${h.from_status ? `<span class="care-hist-from">de ${esc(statusLabel(h.from_status))}</span>` : '<span class="care-hist-from">criação</span>'}
          </div>
          ${h.note ? `<p class="care-hist-note">${esc(h.note)}</p>` : ''}
        </div>
      `).join('') : '<p class="hint">Sem alterações registradas.</p>';
    }catch(err){
      el.innerHTML = '<p class="hint">Não foi possível carregar o histórico.</p>';
    }
  }

  async function openCareModal(id){
    careId = id;
    const a = DB.get('appointments', id);
    if(!a) return;
    document.getElementById('careModalTitle').textContent = `Atendimento ${a.code}`;
    document.getElementById('careEditBtn').style.display = canWrite ? 'inline-flex' : 'none';
    renderCareSummary(a);
    renderStages(a.status);
    openModal('careModal');
    await loadWaMessage(a.status);
    await loadHistory();
  }

  document.getElementById('careModalCloseIcon').innerHTML = icon('x');

  document.getElementById('careWaStage').addEventListener('change', ()=>loadWaMessage());

  document.getElementById('careWaOpen').addEventListener('click', ()=>{
    const a = DB.get('appointments', careId);
    const client = a ? DB.get('clients', a.clientId) : null;
    const texto = document.getElementById('careWaMessage').value.trim();
    if(!texto){ toast('Escreva a mensagem antes de abrir o WhatsApp.', 'error'); return; }
    const digits = String(client && client.phone || '').replace(/\D/g,'');
    if(!digits){ toast('Este cliente não tem WhatsApp cadastrado.', 'error'); return; }
    const numero = digits.startsWith('55') ? digits : `55${digits}`;
    // Abre a conversa no WhatsApp do próprio colaborador, com o texto que
    // ele acabou de revisar (e pode ter editado). O sistema não envia nada.
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
  });

  document.getElementById('careEditBtn').addEventListener('click', ()=>{
    closeModal('careModal');
    openApptModal(careId);
  });

  document.getElementById('newApptBtn').addEventListener('click', ()=>openApptModal(null));
  document.getElementById('searchInput').addEventListener('input', debounce(e=>{ state.search=e.target.value; render(); }, 200));
  document.getElementById('filterStatus').addEventListener('change', e=>{ state.status=e.target.value; render(); });
  document.getElementById('filterService').addEventListener('change', e=>{ state.service=e.target.value; render(); });
  document.getElementById('filterResponsible').addEventListener('change', e=>{ state.responsible=e.target.value; render(); });
  document.getElementById('filterDate').addEventListener('change', e=>{ state.date=e.target.value; render(); });
  document.getElementById('clearFilters').addEventListener('click', ()=>{
    state = {search:'', status:'', service:'', responsible:'', date:''};
    document.getElementById('searchInput').value = '';
    document.getElementById('filterStatus').value = '';
    document.getElementById('filterService').value = '';
    document.getElementById('filterResponsible').value = '';
    document.getElementById('filterDate').value = '';
    render();
  });

  document.getElementById('apptSaveBtn').addEventListener('click', async ()=>{
    const form = document.getElementById('apptForm');
    if(!form.reportValidity()) return;
    const id = document.getElementById('apptId').value;
    const isNew = !id;
    const record = {
      id: id || undefined,
      clientId: document.getElementById('apptClient').value,
      serviceId: document.getElementById('apptService').value,
      date: document.getElementById('apptDate').value,
      time: document.getElementById('apptTime').value,
      responsibleId: document.getElementById('apptResponsible').value,
      status: document.getElementById('apptStatus').value,
      notes: document.getElementById('apptNotes').value,
    };
    try{
      await DB.saveAppointment(record);
      closeModal('apptModal');
      toast(isNew ? 'Agendamento criado.' : 'Agendamento atualizado.', 'success');
      render();
    }catch(err){
      toast(err.message || 'Não foi possível salvar o agendamento.', 'error');
    }
  });

  document.getElementById('apptDeleteBtn').addEventListener('click', async ()=>{
    const id = document.getElementById('apptId').value;
    if(!id) return;
    const a = DB.get('appointments', id);
    if(!confirm(`Cancelar e remover o agendamento ${a.code}?`)) return;
    try{
      await DB.deleteAppointment(id);
      closeModal('apptModal');
      toast('Agendamento removido.', 'success');
      render();
    }catch(err){
      toast(err.message || 'Não foi possível remover o agendamento.', 'error');
    }
  });

  render();
})();
