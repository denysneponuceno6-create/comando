(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  if(!Auth.requireRole('admin')) return;
  const ctx = renderShell('relatorios', 'Relatórios', 'Gestão / Relatórios');
  if(!ctx) return;
  const {user} = ctx;

  const appts = DB.all('appointments');
  const concluded = appts.filter(a=>a.status==='concluido');
  const cancelled = appts.filter(a=>a.status==='cancelado');

  const stats = [
    {label:'Total de atendimentos', value:appts.length, icon:'list', tone:'tone-red'},
    {label:'Concluídos', value:concluded.length, icon:'checkCircle', tone:'tone-green'},
    {label:'Cancelamentos', value:cancelled.length, icon:'slash', tone:'tone-grey'},
    {label:'Taxa de conclusão', value:appts.length ? `${Math.round(concluded.length/appts.length*100)}%` : '0%', icon:'bar', tone:'tone-blue'},
  ];
  document.getElementById('reportStats').innerHTML = stats.map(s=>`
    <div class="stat-card ${s.tone}">
      <div class="stat-icon">${icon(s.icon)}</div>
      <div class="stat-value">${esc(s.value)}</div>
      <div class="stat-label">${esc(s.label)}</div>
    </div>
  `).join('');

  // bar chart — last 7 days
  const days = [];
  for(let i=6;i>=0;i--){
    const d = new Date(); d.setDate(d.getDate()-i);
    days.push(d.toISOString().slice(0,10));
  }
  const counts = days.map(iso=>appts.filter(a=>a.date===iso).length);
  const max = Math.max(1, ...counts);
  document.getElementById('barChart').innerHTML = days.map((iso,i)=>{
    const d = new Date(iso+'T00:00:00');
    return `
      <div class="bar-col">
        <div class="bar" style="height:${(counts[i]/max)*100}%;" title="${esc(counts[i])} agendamentos"></div>
        <div class="bar-label">${esc(d.toLocaleDateString('pt-BR',{weekday:'short'}).replace('.',''))}</div>
      </div>`;
  }).join('');

  // status distribution
  const statuses = ['pendente','confirmado','em_atendimento','concluido','cancelado'];
  const colors = {pendente:'var(--amber-500)', confirmado:'var(--blue-500)', em_atendimento:'var(--red-500)', concluido:'var(--green-500)', cancelado:'var(--grey-500)'};
  document.getElementById('statusLegend').innerHTML = statuses.map(st=>{
    const count = appts.filter(a=>a.status===st).length;
    return `
      <div class="donut-legend-item">
        <span class="sw" style="background:${colors[st]}"></span>
        <span>${esc(statusLabel(st))}</span>
        <span class="val">${esc(count)}</span>
      </div>`;
  }).join('');

  // services table
  const svcRows = DB.all('services').map(s=>{
    const done = appts.filter(a=>a.serviceId===s.id && a.status==='concluido').length;
    const cancel = appts.filter(a=>a.serviceId===s.id && a.status==='cancelado').length;
    return {...s, done, cancel};
  }).sort((a,b)=>b.done-a.done);
  document.getElementById('svcReportTbody').innerHTML = svcRows.map(s=>`
    <tr>
      <td data-label="Serviço" class="cell-primary">${esc(s.name)}</td>
      <td data-label="Categoria" class="cell-muted">${esc(s.category)}</td>
      <td data-label="Atendimentos">${esc(s.done)}</td>
      <td data-label="Cancelamentos">${esc(s.cancel)}</td>
    </tr>
  `).join('');

  document.getElementById('exportBtn').addEventListener('click', async ()=>{
    const btn = document.getElementById('exportBtn');
    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Exportando…';
    try{
      // Download binário (CSV) — não usa Api.request() porque esse helper
      // sempre tenta interpretar a resposta como JSON. GET é método seguro,
      // então não precisa de token CSRF (ver middleware/csrf.js).
      const res = await fetch(`${Api.BASE}/appointments/export`, { method:'GET', credentials:'include' });
      if(!res.ok){
        let msg = 'Não foi possível exportar os relatórios.';
        try{ const data = await res.json(); msg = data?.error?.message || msg; }catch{}
        throw new Error(msg);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `agendamentos-${todayISO()}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast('Exportação concluída.', 'success');
    }catch(err){
      toast(err.message || 'Não foi possível exportar os relatórios.', 'error');
    }finally{
      btn.disabled = false;
      btn.textContent = originalText;
    }
  });
})();
