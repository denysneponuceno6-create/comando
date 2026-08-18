(async function(){
  const ok = await APP_READY;
  if(!ok) return;
  if(!Auth.requireRole('admin')) return;
  const ctx = renderShell('configuracoes', 'Configurações', 'Gestão / Configurações');
  if(!ctx) return;

  document.querySelectorAll('#settingsNav button').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      document.querySelectorAll('#settingsNav button').forEach(b=>b.classList.remove('active'));
      document.querySelectorAll('.settings-section').forEach(s=>s.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  /* ---------- carrega e salva as configurações reais (GET/PUT /api/settings) ---------- */
  let current = null;
  try{
    current = (await Api.get('/settings')).settings;
  }catch(err){
    toast(err.message || 'Não foi possível carregar as configurações.', 'error');
    return;
  }

  function fillForm(s){
    document.getElementById('cfgWhatsapp').value = s.whatsapp || '';
    document.getElementById('cfgAddress').value = s.address || '';
    document.getElementById('cfgPhoneDisplay').value = s.phone_display || '';
    document.getElementById('cfgHoursDisplay').value = s.hours_display || '';
    document.getElementById('cfgSlotStep').value = s.slot_step_min;
    document.getElementById('cfgMaxPerSlot').value = s.max_per_slot;
    document.getElementById('cfgOpenTime').value = s.open_time;
    document.getElementById('cfgCloseTime').value = s.close_time;
    document.getElementById('cfgLunchStart').value = s.lunch_start;
    document.getElementById('cfgLunchEnd').value = s.lunch_end;
    const openDays = JSON.parse(s.open_days || '[]');
    document.querySelectorAll('#cfgOpenDays input[type="checkbox"]').forEach(cb=>{
      cb.checked = openDays.includes(Number(cb.value));
    });
  }
  fillForm(current);

  function readOpenDays(){
    return Array.from(document.querySelectorAll('#cfgOpenDays input[type="checkbox"]:checked')).map(cb=>Number(cb.value));
  }

  document.getElementById('saveGeralBtn').addEventListener('click', async ()=>{
    const payload = {
      whatsapp: document.getElementById('cfgWhatsapp').value.trim(),
      address: document.getElementById('cfgAddress').value.trim(),
      phoneDisplay: document.getElementById('cfgPhoneDisplay').value.trim(),
      hoursDisplay: document.getElementById('cfgHoursDisplay').value.trim(),
      openDays: readOpenDays(),
      openTime: document.getElementById('cfgOpenTime').value,
      closeTime: document.getElementById('cfgCloseTime').value,
      lunchStart: document.getElementById('cfgLunchStart').value,
      lunchEnd: document.getElementById('cfgLunchEnd').value,
      slotStepMinutes: Number(document.getElementById('cfgSlotStep').value),
      maxPerSlot: Number(document.getElementById('cfgMaxPerSlot').value),
      closedDates: JSON.parse(current.closed_dates || '[]'),
    };
    try{
      await Api.put('/settings', payload);
      toast('Identidade e contato atualizados.', 'success');
      current = (await Api.get('/settings')).settings;
    }catch(err){
      toast(err.message || 'Não foi possível salvar. Confira os campos.', 'error');
    }
  });

  document.getElementById('saveOperacaoBtn').addEventListener('click', async ()=>{
    const payload = {
      whatsapp: document.getElementById('cfgWhatsapp').value.trim(),
      address: document.getElementById('cfgAddress').value.trim(),
      phoneDisplay: document.getElementById('cfgPhoneDisplay').value.trim(),
      hoursDisplay: document.getElementById('cfgHoursDisplay').value.trim(),
      openDays: readOpenDays(),
      openTime: document.getElementById('cfgOpenTime').value,
      closeTime: document.getElementById('cfgCloseTime').value,
      lunchStart: document.getElementById('cfgLunchStart').value,
      lunchEnd: document.getElementById('cfgLunchEnd').value,
      slotStepMinutes: Number(document.getElementById('cfgSlotStep').value),
      maxPerSlot: Number(document.getElementById('cfgMaxPerSlot').value),
      closedDates: JSON.parse(current.closed_dates || '[]'),
    };
    try{
      await Api.put('/settings', payload);
      toast('Parâmetros de operação atualizados.', 'success');
      current = (await Api.get('/settings')).settings;
    }catch(err){
      toast(err.message || 'Não foi possível salvar. Confira os campos.', 'error');
    }
  });
})();
