(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  if(!Auth.requireRole('admin')) return; // bloqueia colaboradores mesmo que cheguem direto pela URL
  const ctx = renderShell('colaboradores', 'Colaboradores', 'Cadastros / Colaboradores');
  if(!ctx) return;
  const {user} = ctx;

  document.getElementById('userModalCloseIcon').innerHTML = icon('x');

  function render(){
    const rows = DB.all('users').sort((a,b)=>a.name.localeCompare(b.name));
    document.getElementById('userTbody').innerHTML = rows.map(u=>`
      <tr>
        <td data-label="Colaborador">
          <div style="display:flex;align-items:center;gap:10px;">
            <div class="avatar">${esc(initials(u.name))}</div>
            <span class="cell-primary">${esc(u.name)}${u.id===user.id?' <span class=\"cell-muted\">(você)</span>':''}</span>
          </div>
        </td>
        <td data-label="E-mail" class="cell-muted">${esc(u.email)}</td>
        <td data-label="Nível"><span class="badge badge-${esc(u.role)}">${esc(roleLabel(u.role))}</span></td>
        <td data-label="Status"><span class="badge badge-${esc(u.status)}">${esc(statusLabel(u.status))}</span></td>
        <td data-label="Último acesso" class="cell-muted">${u.lastAccess ? esc(new Date(u.lastAccess).toLocaleString('pt-BR')) : '—'}</td>
        <td><div class="row-actions">
          <button class="icon-btn edit-user" data-id="${esc(u.id)}" title="Editar">${icon('edit','icon-sm')}</button>
        </div></td>
      </tr>
    `).join('');
    document.getElementById('emptyState').innerHTML = rows.length ? '' : `
      <div class="empty-state">${icon('userCog','icon-lg')}<h4>Nenhum colaborador cadastrado</h4></div>`;
    document.querySelectorAll('.edit-user').forEach(btn=>btn.addEventListener('click', ()=>openModalFor(btn.dataset.id)));
  }

  function openModalFor(id){
    const editing = id ? DB.get('users', id) : null;
    document.getElementById('userModalTitle').textContent = editing ? 'Editar colaborador' : 'Novo colaborador';
    document.getElementById('userId').value = editing ? editing.id : '';
    document.getElementById('userName').value = editing ? editing.name : '';
    document.getElementById('userEmail').value = editing ? editing.email : '';
    document.getElementById('userPassword').value = '';
    document.getElementById('userRole').value = editing ? editing.role : 'colaborador';
    document.getElementById('userActive').checked = editing ? editing.status==='ativo' : true;
    const delBtn = document.getElementById('userDeleteBtn');
    delBtn.style.display = editing && editing.id!==user.id ? 'inline-flex' : 'none';
    openModal('userModal');
  }

  document.getElementById('newUserBtn').addEventListener('click', ()=>openModalFor(null));

  document.getElementById('userSaveBtn').addEventListener('click', async ()=>{
    const form = document.getElementById('userForm');
    if(!form.reportValidity()) return;
    const id = document.getElementById('userId').value;
    const isNew = !id;
    const name = document.getElementById('userName').value.trim();
    const email = document.getElementById('userEmail').value.trim();
    const password = document.getElementById('userPassword').value;
    const existing = DB.findUserByEmail(email);
    if(existing && existing.id !== id){
      toast('Já existe um colaborador com este e-mail.', 'error');
      return;
    }
    if(isNew && (!password || password.length < 8)){
      toast('Defina uma senha temporária com pelo menos 8 caracteres.', 'error');
      return;
    }
    if(!isNew && id===user.id && document.getElementById('userRole').value !== 'admin'){
      toast('Você não pode remover o próprio nível de administrador.', 'error');
      return;
    }
    const record = {
      id: id || undefined,
      name, email, password: password || undefined,
      role: document.getElementById('userRole').value,
      status: document.getElementById('userActive').checked ? 'ativo' : 'bloqueado',
    };
    try{
      await DB.saveUser(record);
      closeModal('userModal');
      toast(isNew ? 'Colaborador criado.' : 'Colaborador atualizado.', 'success');
      render();
    }catch(err){
      toast(err.message || 'Não foi possível salvar o colaborador.', 'error');
    }
  });

  document.getElementById('userDeleteBtn').addEventListener('click', async ()=>{
    const id = document.getElementById('userId').value;
    if(!id || id===user.id) return;
    const u = DB.get('users', id);
    if(!confirm(`Remover o acesso de ${u.name}?`)) return;
    try{
      await DB.deleteUser(id);
      closeModal('userModal');
      toast('Colaborador removido.', 'success');
      render();
    }catch(err){
      toast(err.message || 'Não foi possível remover o colaborador.', 'error');
    }
  });

  render();
})();
