(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  const ctx = renderShell('servicos', 'Serviços', 'Cadastros / Serviços');
  if(!ctx) return;
  const {user} = ctx;

  // Escrita (criar/editar/excluir) é restrita a admin no backend — esconde
  // as ações de escrita para quem não tem essa permissão, para não mostrar
  // botões que vão sempre falhar com 403.
  const canWrite = user.role === 'admin';
  if(!canWrite) document.getElementById('newServiceBtn').style.display = 'none';

  document.getElementById('svcModalCloseIcon').innerHTML = icon('x');

  function render(){
    const rows = DB.all('services').sort((a,b)=>a.name.localeCompare(b.name));
    document.getElementById('svcTbody').innerHTML = rows.map(s=>`
      <tr>
        <td data-label="Serviço" class="cell-primary">${esc(s.name)}</td>
        <td data-label="Categoria" class="cell-muted">${esc(s.category)}</td>
        <td data-label="Duração">${esc(s.duration)} min</td>
        <td data-label="Status"><span class="badge badge-${s.active?'ativo':'inativo'}">${s.active?'Ativo':'Inativo'}</span></td>
        <td><div class="row-actions">
          ${canWrite ? `<button class="icon-btn edit-svc" data-id="${esc(s.id)}" title="Editar">${icon('edit','icon-sm')}</button>` : ''}
        </div></td>
      </tr>
    `).join('');
    document.getElementById('emptyState').innerHTML = rows.length ? '' : `
      <div class="empty-state">${icon('wrench','icon-lg')}<h4>Nenhum serviço cadastrado</h4><p>Cadastre o primeiro serviço do catálogo.</p></div>`;
    document.querySelectorAll('.edit-svc').forEach(btn=>btn.addEventListener('click', ()=>openModalFor(btn.dataset.id)));
  }

  function openModalFor(id){
    const editing = id ? DB.get('services', id) : null;
    document.getElementById('svcModalTitle').textContent = editing ? 'Editar serviço' : 'Novo serviço';
    document.getElementById('svcId').value = editing ? editing.id : '';
    document.getElementById('svcName').value = editing ? editing.name : '';
    document.getElementById('svcCategory').value = editing ? editing.category : 'Auto Center';
    document.getElementById('svcDuration').value = editing ? editing.duration : 30;
    document.getElementById('svcActive').checked = editing ? editing.active : true;
    document.getElementById('svcDeleteBtn').style.display = editing ? 'inline-flex' : 'none';
    openModal('svcModal');
  }

  document.getElementById('newServiceBtn').addEventListener('click', ()=>openModalFor(null));

  document.getElementById('svcSaveBtn').addEventListener('click', async ()=>{
    const form = document.getElementById('svcForm');
    if(!form.reportValidity()) return;
    const id = document.getElementById('svcId').value;
    const isNew = !id;
    const record = {
      id: id || undefined,
      name: document.getElementById('svcName').value.trim(),
      category: document.getElementById('svcCategory').value,
      duration: Number(document.getElementById('svcDuration').value),
      active: document.getElementById('svcActive').checked,
    };
    try{
      await DB.saveService(record);
      closeModal('svcModal');
      toast(isNew ? 'Serviço criado.' : 'Serviço atualizado.', 'success');
      render();
    }catch(err){
      toast(err.message || 'Não foi possível salvar o serviço.', 'error');
    }
  });

  document.getElementById('svcDeleteBtn').addEventListener('click', async ()=>{
    const id = document.getElementById('svcId').value;
    if(!id) return;
    const s = DB.get('services', id);
    if(!confirm(`Remover o serviço "${s.name}" do catálogo?`)) return;
    try{
      await DB.deleteService(id);
      closeModal('svcModal');
      toast('Serviço removido.', 'success');
      render();
    }catch(err){
      toast(err.message || 'Não foi possível remover o serviço.', 'error');
    }
  });

  render();
})();
