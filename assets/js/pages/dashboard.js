(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  const ctx = renderShell('dashboard', 'Dashboard', 'Início / Visão geral');
  if(!ctx) return;
  const {user} = ctx;

  document.getElementById('greeting').textContent = `Olá, ${user.name.split(' ')[0]}`;
  document.getElementById('dateSub').textContent = new Date().toLocaleDateString('pt-BR', {weekday:'long', day:'2-digit', month:'long', year:'numeric'});

  const appts = DB.all('appointments');
  const today = todayISO();
  const todayAppts = appts.filter(a=>a.date===today).sort((a,b)=>a.time.localeCompare(b.time));
  const pending = appts.filter(a=>['pendente','confirmado','em_atendimento'].includes(a.status));
  const doneToday = todayAppts.filter(a=>a.status==='concluido');
  const clients = DB.all('clients');
  const activeServices = DB.all('services').filter(s=>s.active);

  const stats = [
    {label:'Agendamentos hoje', value:todayAppts.length, icon:'calendar', tone:'tone-red', delta:`${todayAppts.length} no total`},
    {label:'Atendimentos pendentes', value:pending.length, icon:'clock', tone:'tone-amber', delta:'aguardando ação'},
    {label:'Concluídos hoje', value:doneToday.length, icon:'checkCircle', tone:'tone-green', delta:'finalizados'},
    {label:'Clientes cadastrados', value:clients.length, icon:'users', tone:'tone-blue', delta:'na base'},
    {label:'Serviços ativos', value:activeServices.length, icon:'wrench', tone:'tone-grey', delta:'disponíveis'},
    {label:'Horários livres hoje', value:Math.max(0, 10-todayAppts.length), icon:'bar', tone:'tone-red', delta:'na agenda padrão'},
  ];
  document.getElementById('statGrid').innerHTML = stats.map(s=>`
    <div class="stat-card ${s.tone}">
      <div class="stat-icon">${icon(s.icon)}</div>
      <div class="stat-value">${esc(s.value)}</div>
      <div class="stat-label">${esc(s.label)}</div>
      <div class="stat-delta flat">${esc(s.delta)}</div>
    </div>
  `).join('');

  const todayList = document.getElementById('todayList');
  todayList.innerHTML = todayAppts.length ? todayAppts.slice(0,6).map(a=>`
    <div class="slot-row">
      <div class="slot-time">${esc(a.time)}</div>
      <div class="slot-card">
        <div>
          <div class="cell-primary">${esc(DB.clientName(a.clientId))}</div>
          <div class="cell-muted" style="font-size:12px;margin-top:2px;">${esc(DB.serviceName(a.serviceId))}</div>
        </div>
        <span class="badge badge-${esc(a.status)}">${esc(statusLabel(a.status))}</span>
      </div>
    </div>
  `).join('') : `<div class="empty-state">${icon('calendar','icon-lg')}<h4>Nenhum agendamento hoje</h4><p>A agenda de hoje está livre.</p></div>`;

  const svcCounts = {};
  appts.forEach(a=>{ svcCounts[a.serviceId] = (svcCounts[a.serviceId]||0)+1; });
  const ranked = Object.entries(svcCounts).sort((a,b)=>b[1]-a[1]).slice(0,5);
  const max = ranked.length ? ranked[0][1] : 1;
  document.getElementById('topServices').innerHTML = ranked.length ? ranked.map(([id,count])=>`
    <div style="margin-bottom:14px;">
      <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:6px;">
        <span class="cell-primary">${esc(DB.serviceName(id))}</span>
        <span class="cell-muted">${esc(count)}</span>
      </div>
      <div style="height:6px;background:var(--bg-4);border-radius:99px;overflow:hidden;">
        <div style="height:100%;width:${(count/max)*100}%;background:linear-gradient(90deg,var(--red-700),var(--red-500));border-radius:99px;"></div>
      </div>
    </div>
  `).join('') : `<div class="empty-state">${icon('wrench','icon-lg')}<h4>Sem dados ainda</h4></div>`;
})();
