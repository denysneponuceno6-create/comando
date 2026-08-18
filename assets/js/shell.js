/* =========================================================
   SHELL — monta sidebar + topbar em todas as páginas internas
   a partir de um único ponto, evitando duplicar o HTML da
   navegação em cada arquivo .html.
   ========================================================= */

const NAV_ITEMS = [
  {group:'Operação', items:[
    {id:'dashboard', label:'Dashboard', href:'dashboard.html', icon:'dashboard'},
    {id:'agenda', label:'Agenda', href:'agenda.html', icon:'calendar'},
    {id:'agendamentos', label:'Agendamentos', href:'agendamentos.html', icon:'list'},
  ]},
  {group:'Cadastros', items:[
    {id:'clientes', label:'Clientes', href:'clientes.html', icon:'users'},
    {id:'servicos', label:'Serviços', href:'servicos.html', icon:'wrench'},
    {id:'colaboradores', label:'Colaboradores', href:'colaboradores.html', icon:'userCog', adminOnly:true},
  ]},
  {group:'Gestão', items:[
    {id:'relatorios', label:'Relatórios', href:'relatorios.html', icon:'bar', adminOnly:true},
    {id:'logs', label:'Log de atividades', href:'logs.html', icon:'history', adminOnly:true},
    {id:'configuracoes', label:'Configurações', href:'configuracoes.html', icon:'settings', adminOnly:true},
  ]},
  {group:'Conta', items:[
    {id:'perfil', label:'Meu perfil', href:'perfil.html', icon:'userCog'},
  ]},
];

function renderShell(activePage, pageTitle, crumb){
  const session = Auth.requireAuth();
  if(!session) return null;
  const user = DB.get('users', session.userId);
  if(!user){ Auth.logout(true); return null; }

  document.body.insertAdjacentHTML('afterbegin', `
    <div class="sidebar-overlay" id="sidebarOverlay"></div>
    <aside class="sidebar" id="sidebar">
      <div class="sidebar-brand">
        <div class="mark">${icon('shield')}</div>
        <div class="name">COMANDO<small>Sistema Interno</small></div>
      </div>
      <nav class="sidebar-nav">
        ${NAV_ITEMS.map(group=>`
          <div class="nav-group">
            <div class="nav-group-label">${group.group}</div>
            ${group.items.filter(it=>!it.adminOnly || user.role==='admin').map(it=>`
              <a class="nav-item ${it.id===activePage?'active':''}" href="${it.href}">
                ${icon(it.icon)}<span>${it.label}</span>
              </a>
            `).join('')}
          </div>
        `).join('')}
      </nav>
      <div class="sidebar-foot">
        <div class="dropdown">
          <div class="sidebar-user" id="sidebarUserBtn">
            <div class="avatar">${esc(initials(user.name))}</div>
            <div class="who">
              <div class="name-line">${esc(user.name)}</div>
              <div class="role-line">${esc(roleLabel(user.role))}</div>
            </div>
          </div>
          <div class="dropdown-menu" id="sidebarUserMenu" style="bottom:calc(100% + 8px);top:auto;left:0;right:auto;min-width:210px;">
            <a class="dropdown-item" href="perfil.html">${icon('settings')}Meu perfil</a>
            <div class="dropdown-divider"></div>
            <button class="dropdown-item" id="logoutBtn" style="color:#f27b82">${icon('logout')}Sair</button>
          </div>
        </div>
      </div>
    </aside>
  `);

  const main = document.createElement('div');
  main.className = 'main';
  main.id = 'shellMain';
  const pageEl = document.getElementById('page-content');
  main.innerHTML = `
    <header class="topbar">
      <div class="topbar-left">
        <button class="menu-toggle" id="menuToggle">${icon('menu')}</button>
        <div>
          <div class="topbar-title">${pageTitle}</div>
          <div class="topbar-crumb">${crumb || ''}</div>
        </div>
      </div>
      <div class="topbar-right">
        <div class="dropdown">
          <button class="icon-btn" id="notifBtn">${icon('bell')}<span class="dot"></span></button>
          <div class="dropdown-menu" id="notifMenu" style="min-width:300px;padding:0;overflow:hidden;">
            <div class="dropdown-label" style="padding:12px 14px 10px;">Notificações</div>
            <div id="notifList"></div>
          </div>
        </div>
        <div class="dropdown">
          <div class="avatar" id="topProfileBtn" style="cursor:pointer;">${esc(initials(user.name))}</div>
          <div class="dropdown-menu" id="topProfileMenu">
            <div class="dropdown-label">${esc(user.email)}</div>
            <a class="dropdown-item" href="perfil.html">${icon('settings')}Meu perfil</a>
            <div class="dropdown-divider"></div>
            <button class="dropdown-item" id="logoutBtn2" style="color:#f27b82">${icon('logout')}Sair</button>
          </div>
        </div>
      </div>
    </header>
  `;
  document.body.insertBefore(main, pageEl);
  main.appendChild(pageEl);
  pageEl.classList.add('page');

  // notifications (derived from pending appointments — read-only sample)
  const pending = DB.all('appointments').filter(a=>a.status==='pendente').slice(0,5);
  const notifList = document.getElementById('notifList');
  notifList.innerHTML = pending.length ? pending.map(a=>`
    <div class="notif-item">
      <div class="notif-dot"></div>
      <div>
        <div class="notif-text">Agendamento <strong>${esc(a.code)}</strong> de ${esc(DB.clientName(a.clientId))} aguarda confirmação.</div>
        <div class="notif-time">${esc(formatDateBR(a.date))} às ${esc(a.time)}</div>
      </div>
    </div>
  `).join('') : `<div style="padding:28px 14px;text-align:center;color:var(--text-2);font-size:12.5px;">Nenhuma notificação pendente.</div>`;

  // wiring
  document.getElementById('menuToggle').addEventListener('click', toggleSidebar);
  document.getElementById('sidebarOverlay').addEventListener('click', toggleSidebar);
  document.getElementById('sidebarUserBtn').addEventListener('click', ()=>toggleDropdown(document.getElementById('sidebarUserBtn')));
  document.getElementById('notifBtn').addEventListener('click', (e)=>toggleDropdown(e.currentTarget));
  document.getElementById('topProfileBtn').addEventListener('click', (e)=>toggleDropdown(e.currentTarget));
  document.getElementById('logoutBtn').addEventListener('click', ()=>Auth.logout());
  document.getElementById('logoutBtn2').addEventListener('click', ()=>Auth.logout());

  if(new URLSearchParams(location.search).get('denied')){
    toast('Você não tem permissão para acessar essa área.', 'error');
    history.replaceState(null,'',location.pathname);
  }

  return {session, user};
}

function toggleSidebar(){
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebarOverlay').classList.toggle('open');
}
