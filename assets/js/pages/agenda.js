(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  const ctx = renderShell('agenda', 'Agenda', 'Operação / Agenda');
  if(!ctx) return;
  const {user} = ctx;

  // Escrita (criar/editar) é restrita a admin/colaborador no backend —
  // vendedor só visualiza a agenda.
  const canWrite = user.role === 'admin' || user.role === 'colaborador';
  if(!canWrite) document.getElementById('newApptBtn').style.display = 'none';

  document.getElementById('calPrev').innerHTML = icon('chevronLeft');
  document.getElementById('calNext').innerHTML = icon('chevronRight');
  document.getElementById('apptModalCloseIcon').innerHTML = icon('x');
  document.getElementById('newApptBtn').prepend(iconEl('plus'));
  function iconEl(name){ const d=document.createElement('span'); d.innerHTML=icon(name); d.style.marginRight='2px'; return d.firstChild; }

  let cursor = new Date();
  let selectedDate = todayISO();

  const MONTH_NAMES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];

  function apptsOnDate(iso){
    return DB.all('appointments').filter(a=>a.date===iso).sort((a,b)=>a.time.localeCompare(b.time));
  }

  function renderCalendar(){
    const y = cursor.getFullYear(), m = cursor.getMonth();
    document.getElementById('calLabel').textContent = `${MONTH_NAMES[m]} ${y}`;

    const firstDay = new Date(y,m,1);
    const startOffset = firstDay.getDay();
    const daysInMonth = new Date(y,m+1,0).getDate();
    const daysInPrevMonth = new Date(y,m,0).getDate();
    const todayStr = todayISO();

    let cells = [];
    for(let i=startOffset-1;i>=0;i--) cells.push({day:daysInPrevMonth-i, other:true, m:m-1});
    for(let d=1; d<=daysInMonth; d++) cells.push({day:d, other:false, m});
    let nextDay = 1;
    while(cells.length % 7 !== 0 || cells.length < 35) cells.push({day:nextDay++, other:true, m:m+1});

    const dow = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
    let html = dow.map(d=>`<div class="dow">${d}</div>`).join('');

    cells.forEach(c=>{
      const cellDate = new Date(y, c.m, c.day);
      const iso = cellDate.toISOString().slice(0,10);
      const isToday = iso === todayStr;
      const isPast = iso < todayStr;
      const appts = apptsOnDate(iso);
      const chips = appts.slice(0,3).map(a=>`<div class="day-chip st-${esc(a.status)}">${esc(a.time)} ${esc(DB.clientName(a.clientId).split(' ')[0])}</div>`).join('');
      const more = appts.length>3 ? `<div class="day-more">+${appts.length-3} mais</div>` : '';
      html += `
        <div class="day-cell ${c.other?'other-month':''} ${isToday?'today':''} ${isPast&&!isToday?'past':''}" data-iso="${iso}">
          <span class="d-num">${c.day}</span>
          ${chips}${more}
        </div>`;
    });

    document.getElementById('calContainer').innerHTML = `<div class="week-grid">${html}</div>`;
    document.querySelectorAll('.day-cell').forEach(cell=>{
      cell.addEventListener('click', ()=>{ selectedDate = cell.dataset.iso; renderDayPanel(); });
    });
  }

  function renderDayPanel(){
    const appts = apptsOnDate(selectedDate);
    document.getElementById('dayPanelTitle').textContent = formatDateLong(selectedDate);
    document.getElementById('dayPanelSub').textContent = `${appts.length} agendamento(s)`;
    const list = document.getElementById('dayPanelList');
    list.innerHTML = appts.length ? appts.map(a=>`
      <div class="slot-row">
        <div class="slot-time">${esc(a.time)}</div>
        <div class="slot-card">
          <div>
            <div class="cell-primary">${esc(DB.clientName(a.clientId))}</div>
            <div class="cell-muted" style="font-size:12px;margin-top:2px;">${esc(DB.serviceName(a.serviceId))} · ${esc(DB.userName(a.responsibleId))}</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="badge badge-${esc(a.status)}">${esc(statusLabel(a.status))}</span>
            ${canWrite ? `<button class="icon-btn btn-sm edit-appt" data-id="${esc(a.id)}">${icon('edit','icon-sm')}</button>` : ''}
          </div>
        </div>
      </div>
    `).join('') : `<div class="empty-state">${icon('calendar','icon-lg')}<h4>Nenhum agendamento</h4><p>Não há atendimentos marcados para este dia.</p></div>`;

    list.querySelectorAll('.edit-appt').forEach(btn=>{
      btn.addEventListener('click', ()=>openApptModal(btn.dataset.id));
    });
  }

  function populateSelects(){
    const clientSel = document.getElementById('apptClient');
    clientSel.innerHTML = DB.all('clients').map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
    const svcSel = document.getElementById('apptService');
    svcSel.innerHTML = DB.all('services').filter(s=>s.active).map(s=>`<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.duration)}min)</option>`).join('');
    const respSel = document.getElementById('apptResponsible');
    respSel.innerHTML = DB.all('users').filter(u=>u.status==='ativo').map(u=>`<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
  }

  function openApptModal(id){
    populateSelects();
    const editing = id ? DB.get('appointments', id) : null;
    document.getElementById('apptModalTitle').textContent = editing ? `Editar ${editing.code}` : 'Novo agendamento';
    document.getElementById('apptId').value = editing ? editing.id : '';
    document.getElementById('apptClient').value = editing ? editing.clientId : DB.all('clients')[0]?.id;
    document.getElementById('apptService').value = editing ? editing.serviceId : DB.all('services').filter(s=>s.active)[0]?.id;
    document.getElementById('apptDate').value = editing ? editing.date : selectedDate;
    document.getElementById('apptTime').value = editing ? editing.time : '09:00';
    document.getElementById('apptResponsible').value = editing ? editing.responsibleId : user.id;
    document.getElementById('apptStatus').value = editing ? editing.status : 'pendente';
    document.getElementById('apptNotes').value = editing ? (editing.notes||'') : '';
    openModal('apptModal');
  }

  document.getElementById('newApptBtn').addEventListener('click', ()=>openApptModal(null));
  document.getElementById('calPrev').addEventListener('click', ()=>{ cursor.setMonth(cursor.getMonth()-1); renderCalendar(); });
  document.getElementById('calNext').addEventListener('click', ()=>{ cursor.setMonth(cursor.getMonth()+1); renderCalendar(); });
  document.getElementById('calToday').addEventListener('click', ()=>{ cursor = new Date(); selectedDate = todayISO(); renderCalendar(); renderDayPanel(); });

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
      const saved = await DB.saveAppointment(record);
      closeModal('apptModal');
      toast(isNew ? 'Agendamento criado.' : 'Agendamento atualizado.', 'success');
      renderCalendar();
      renderDayPanel();
    }catch(err){
      toast(err.message || 'Não foi possível salvar o agendamento.', 'error');
    }
  });

  renderCalendar();
  renderDayPanel();
})();
