(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  const ctx = renderShell('perfil', 'Meu perfil', 'Conta / Meu perfil');
  if(!ctx) return;
  const {user, session} = ctx;

  document.getElementById('profileAvatar').textContent = initials(user.name);
  document.getElementById('profileName').textContent = user.name;
  document.getElementById('profileRoleBadge').className = `badge badge-${user.role}`;
  document.getElementById('profileRoleBadge').textContent = roleLabel(user.role);
  document.getElementById('pfName').value = user.name;
  document.getElementById('pfEmail').value = user.email;
  document.getElementById('sessionInfo').textContent = `Sessão ativa desde ${new Date(session.loginAt).toLocaleString('pt-BR')} · expira por inatividade conforme política do servidor`;

  document.getElementById('profileForm').addEventListener('submit', async (e)=>{
    e.preventDefault();
    const name = document.getElementById('pfName').value.trim();
    try{
      await DB.updateOwnProfile(name);
      await DB.refresh('users');
      toast('Perfil atualizado.', 'success');
      document.getElementById('profileName').textContent = name;
      document.getElementById('profileAvatar').textContent = initials(name);
    }catch(err){
      toast(err.message || 'Não foi possível atualizar o perfil.', 'error');
    }
  });

  document.getElementById('passwordForm').addEventListener('submit', async (e)=>{
    e.preventDefault();
    const current = document.getElementById('pfCurrentPass').value;
    const next = document.getElementById('pfNewPass').value;
    try{
      await DB.changeOwnPassword(current, next);
      toast('Senha atualizada.', 'success');
      e.target.reset();
    }catch(err){
      toast(err.message || 'Não foi possível alterar a senha.', 'error');
    }
  });
})();
