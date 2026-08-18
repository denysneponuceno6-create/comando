(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  const ctx = renderShell('clientes', 'Clientes', 'Cadastros / Clientes');
  if(!ctx) return;
  const {user} = ctx;

  document.getElementById('searchIcon').innerHTML = icon('search');
  document.getElementById('clientModalCloseIcon').innerHTML = icon('x');

  let search = '';

  function lastVisitFromHistory(clientId){
    const appts = DB.all('appointments').filter(a=>a.clientId===clientId && a.status==='concluido');
    if(!appts.length) return null;
    return appts.sort((a,b)=>b.date.localeCompare(a.date))[0].date;
  }

  function render(){
    const rows = DB.all('clients').filter(c=>{
      if(!search) return true;
      const q = search.toLowerCase();
      return `${c.name} ${c.phone} ${c.plate||''}`.toLowerCase().includes(q);
    }).sort((a,b)=>a.name.localeCompare(b.name));

    document.getElementById('clientTbody').innerHTML = rows.map(c=>{
      const lastVisit = lastVisitFromHistory(c.id) || c.lastVisit;
      return `
      <tr>
        <td data-label="Nome">
          <div style="display:flex;align-items:center;gap:10px;">
            <div class="avatar">${esc(initials(c.name))}</div>
            <span class="cell-primary">${esc(c.name)}</span>
          </div>
        </td>
        <td data-label="Telefone" class="cell-muted">${esc(c.phone)}</td>
        <td data-label="Veículo">${esc(c.vehicle)||'—'}</td>
        <td data-label="Placa" class="cell-code">${esc(c.plate)||'—'}</td>
        <td data-label="Último atendimento" class="cell-muted">${lastVisit ? esc(formatDateBR(lastVisit)) : '—'}</td>
        <td><div class="row-actions">
          <button class="icon-btn view-client" data-id="${esc(c.id)}" title="Abrir ficha">${icon('eye','icon-sm')}</button>
        </div></td>
      </tr>`;
    }).join('');

    document.getElementById('emptyState').innerHTML = rows.length ? '' : `
      <div class="empty-state">${icon('users','icon-lg')}<h4>Nenhum cliente encontrado</h4><p>Tente outro termo de busca ou cadastre um novo cliente.</p></div>`;

    document.querySelectorAll('.view-client').forEach(btn=>{
      btn.addEventListener('click', ()=>openClientModal(btn.dataset.id));
    });
  }

  function openClientModal(id){
    const editing = id ? DB.get('clients', id) : null;
    document.getElementById('clientModalTitle').textContent = editing ? editing.name : 'Novo cliente';
    document.getElementById('clientId').value = editing ? editing.id : '';
    document.getElementById('clientName').value = editing ? editing.name : '';
    document.getElementById('clientPhone').value = editing ? editing.phone : '';
    document.getElementById('clientVehicle').value = editing ? (editing.vehicle||'') : '';
    document.getElementById('clientPlate').value = editing ? (editing.plate||'') : '';
    document.getElementById('clientNotes').value = editing ? (editing.notes||'') : '';

    const historyEl = document.getElementById('clientHistory');
    if(editing){
      const appts = DB.all('appointments').filter(a=>a.clientId===editing.id).sort((a,b)=>b.date.localeCompare(a.date));
      historyEl.innerHTML = appts.length ? appts.map(a=>`
        <div class="log-row">
          <div class="log-icon">${icon('wrench')}</div>
          <div class="log-body">
            <div class="log-title"><strong>${esc(DB.serviceName(a.serviceId))}</strong> — ${esc(a.code)}</div>
            <div class="log-meta">${esc(formatDateBR(a.date))} às ${esc(a.time)} · <span class="badge badge-${esc(a.status)}" style="margin-left:4px;">${esc(statusLabel(a.status))}</span></div>
          </div>
        </div>
      `).join('') : `<p style="font-size:12.5px;color:var(--text-2);">Nenhum atendimento registrado ainda.</p>`;
    }else{
      historyEl.innerHTML = `<p style="font-size:12.5px;color:var(--text-2);">Disponível após o primeiro atendimento.</p>`;
    }
    openModal('clientModal');
  }

  document.getElementById('newClientBtn').addEventListener('click', ()=>openClientModal(null));
  document.getElementById('searchInput').addEventListener('input', debounce(e=>{ search=e.target.value; render(); }, 200));

  document.getElementById('clientSaveBtn').addEventListener('click', async ()=>{
    const form = document.getElementById('clientForm');
    if(!form.reportValidity()) return;
    const id = document.getElementById('clientId').value;
    const isNew = !id;
    const record = {
      id: id || undefined,
      name: document.getElementById('clientName').value.trim(),
      phone: document.getElementById('clientPhone').value.trim(),
      vehicle: document.getElementById('clientVehicle').value.trim(),
      plate: document.getElementById('clientPlate').value.trim().toUpperCase(),
      notes: document.getElementById('clientNotes').value.trim(),
    };
    try{
      await DB.saveClient(record);
      closeModal('clientModal');
      toast(isNew ? 'Cliente cadastrado.' : 'Cliente atualizado.', 'success');
      render();
    }catch(err){
      toast(err.message || 'Não foi possível salvar o cliente.', 'error');
    }
  });

  render();
})();
