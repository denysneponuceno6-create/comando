/* =========================================================
   UTILS — ícones inline (sem dependência externa), toasts,
   modais e formatação. Compartilhado por todas as páginas.
   ========================================================= */

const ICONS = {
  dashboard:'<path d="M4 13h6V4H4v9zM4 20h6v-4H4v4zM14 20h6V11h-6v9zM14 4v4h6V4h-6z"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/>',
  list:'<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="4" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4" cy="18" r="1.2" fill="currentColor" stroke="none"/>',
  users:'<path d="M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/>',
  wrench:'<path d="M14.7 6.3a4 4 0 11-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 015.4-5.4l-3-3z"/><path d="M15 3l3 3-2 2-3-3z"/>',
  userCog:'<circle cx="9" cy="8" r="4"/><path d="M2 21v-1a5 5 0 015-5h1.5"/><circle cx="18" cy="17" r="3"/><path d="M18 13v1M18 20v1M21.6 15l-.9.5M15.3 18.5l-.9.5M21.6 19l-.9-.5M15.3 15.5l-.9-.5"/>',
  bar:'<path d="M4 20V10M12 20V4M20 20v-7"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.34 1.87l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.7 1.7 0 00-1.87-.34 1.7 1.7 0 00-1 1.55V21a2 2 0 01-4 0v-.09a1.7 1.7 0 00-1-1.55 1.7 1.7 0 00-1.87.34l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.7 1.7 0 00.34-1.87 1.7 1.7 0 00-1.55-1H3a2 2 0 010-4h.09a1.7 1.7 0 001.55-1 1.7 1.7 0 00-.34-1.87l-.06-.06a2 2 0 112.83-2.83l.06.06a1.7 1.7 0 001.87.34H9a1.7 1.7 0 001-1.55V3a2 2 0 014 0v.09a1.7 1.7 0 001 1.55 1.7 1.7 0 001.87-.34l.06-.06a2 2 0 112.83 2.83l-.06.06a1.7 1.7 0 00-.34 1.87V9a1.7 1.7 0 001.55 1H21a2 2 0 010 4h-.09a1.7 1.7 0 00-1.55 1z"/>',
  bell:'<path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 01-3.4 0"/>',
  chevronDown:'<path d="M6 9l6 6 6-6"/>',
  chevronLeft:'<path d="M15 18l-6-6 6-6"/>',
  chevronRight:'<path d="M9 18l6-6-6-6"/>',
  logout:'<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  menu:'<path d="M3 12h18M3 6h18M3 18h18"/>',
  x:'<path d="M18 6L6 18M6 6l12 12"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>',
  trash:'<path d="M3 6h18"/><path d="M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0l-1 14a2 2 0 01-2 2H7a2 2 0 01-2-2L4 6"/>',
  eye:'<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/>',
  check:'<path d="M4 12l5 5L20 6"/>',
  checkCircle:'<circle cx="12" cy="12" r="9"/><path d="M8.5 12l2.5 2.5L16 9"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  alert:'<path d="M12 9v4"/><circle cx="12" cy="16.2" r=".2" fill="currentColor" stroke="none"/><path d="M10.3 3.6L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.6a2 2 0 00-3.4 0z"/>',
  shield:'<path d="M12 2l8 4v6c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V6l8-4z"/>',
  filter:'<path d="M22 3H2l8 9.5V19l4 2v-8.5L22 3z"/>',
  more:'<circle cx="12" cy="5" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.4" fill="currentColor" stroke="none"/>',
  phone:'<path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3 19.5 19.5 0 01-6-6 19.8 19.8 0 01-3-8.7A2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1 .3 2 .7 3a2 2 0 01-.4 2.1L8 10.3a16 16 0 006 6l1.5-1.5a2 2 0 012.1-.4c1 .4 2 .6 3 .7a2 2 0 011.7 2z"/>',
  car:'<path d="M5 17h14M5 17a2 2 0 01-2-2v-2l2-5h10l2 5v2a2 2 0 01-2 2M5 17v2a1 1 0 001 1h1a1 1 0 001-1v-2m8 0v2a1 1 0 001 1h1a1 1 0 001-1v-2"/><circle cx="7.5" cy="14.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="16.5" cy="14.5" r="1.2" fill="currentColor" stroke="none"/>',
  fileText:'<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8M8 9h2"/>',
  lock:'<rect x="3" y="11" width="18" height="10" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>',
  mail:'<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 6l10 7 10-7"/>',
  arrowUp:'<path d="M12 19V5M5 12l7-7 7 7"/>',
  arrowDown:'<path d="M12 5v14M19 12l-7 7-7-7"/>',
  minus:'<path d="M5 12h14"/>',
  activity:'<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  building:'<path d="M4 21V9l8-6 8 6v12"/><path d="M9 21v-6h6v6M9 12h.01M15 12h.01M9 9h.01M15 9h.01"/>',
  slash:'<circle cx="12" cy="12" r="10"/><path d="M4.9 4.9l14.2 14.2"/>',
  refresh:'<path d="M21 2v6h-6M3 22v-6h6"/><path d="M3.5 9A9 9 0 0119 6l2 2M20.5 15a9 9 0 01-15.5 3l-2-2"/>',
  download:'<path d="M12 3v12M6 11l6 6 6-6"/><path d="M4 21h16"/>',
  keyRound:'<circle cx="8" cy="15" r="4"/><path d="M10.85 12.15L19 4M17 6l2 2M14 9l2 2"/>',
  history:'<path d="M3 3v6h6"/><path d="M3.5 9A9 9 0 1113 21"/><path d="M12 7v5l4 2"/>',
  whatsapp:'<path d="M21 11.5a8.5 8.5 0 01-12.6 7.4L3 20.5l1.7-5.2A8.5 8.5 0 1121 11.5z"/><path d="M8.8 8.4c.2-.5.4-.5.6-.5h.5c.2 0 .4 0 .6.5l.7 1.6c.1.3 0 .5-.1.7l-.4.4c-.1.2-.2.3 0 .6.3.5.8 1.1 1.3 1.5.5.4 1 .6 1.3.7.2.1.4 0 .5-.1l.5-.5c.2-.2.4-.2.6-.1l1.5.7c.3.1.4.3.4.5s0 .8-.3 1.2c-.3.4-.9.7-1.4.8-.5.1-1.1 0-2-.3a9 9 0 01-3.3-2.3 8 8 0 01-1.7-3c-.2-.8-.1-1.5.2-2z"/>',
  message:'<path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>',
};

function icon(name, cls=''){
  return `<svg class="icon ${cls}" viewBox="0 0 24 24">${ICONS[name]||''}</svg>`;
}

/* ---------- ESCAPE (proteção contra XSS armazenado) ---------- */
/* Qualquer dado que veio do usuário (nome de cliente, observação, placa,
   veículo, nome de colaborador, nome de serviço etc.) e que precisa ser
   inserido em HTML via innerHTML/template string DEVE passar por esc()
   antes. A CSP (script-src 'self', script-src-attr 'none') já bloqueia a
   execução de <script>/onerror etc. como uma camada adicional de defesa,
   mas o código não deve depender só disso — o escape aqui garante que o
   dado apareça sempre como texto puro, nunca como HTML interpretado,
   mesmo que a CSP mude no futuro (ex.: para liberar um widget externo). */
const _escMap = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
function esc(value){
  if(value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch)=>_escMap[ch]);
}

/* ---------- TOAST ---------- */
function ensureToastStack(){
  let stack = document.querySelector('.toast-stack');
  if(!stack){
    stack = document.createElement('div');
    stack.className = 'toast-stack';
    document.body.appendChild(stack);
  }
  return stack;
}
function toast(message, type='info'){
  const stack = ensureToastStack();
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const ic = type==='success' ? 'checkCircle' : type==='error' ? 'alert' : 'bell';
  el.innerHTML = `${icon(ic)}<span>${esc(message)}</span>`;
  stack.appendChild(el);
  setTimeout(()=>{
    el.style.transition = 'opacity .25s ease, transform .25s ease';
    el.style.opacity = '0';
    el.style.transform = 'translateX(20px)';
    setTimeout(()=>el.remove(), 260);
  }, 3400);
}

/* ---------- MODAL ---------- */
function openModal(id){
  document.getElementById(id)?.classList.add('open');
}
function closeModal(id){
  document.getElementById(id)?.classList.remove('open');
}
document.addEventListener('click', (e)=>{
  if(e.target.classList.contains('modal-overlay')) e.target.classList.remove('open');
});
/* Fecha modal via elementos com data-close-modal="idDoModal" — usado no
   lugar de atributos onclick inline, que são bloqueados pela política de
   segurança de conteúdo (CSP: script-src-attr 'none') aplicada pelo backend. */
document.addEventListener('click', (e)=>{
  const trigger = e.target.closest('[data-close-modal]');
  if(trigger) closeModal(trigger.getAttribute('data-close-modal'));
});
document.addEventListener('keydown', (e)=>{
  if(e.key === 'Escape') document.querySelectorAll('.modal-overlay.open').forEach(m=>m.classList.remove('open'));
});

/* ---------- FORMATTERS ---------- */
function uid(prefix='ID'){
  return `${prefix}-${Math.random().toString(36).slice(2,7).toUpperCase()}`;
}
function formatDateBR(iso){
  const [y,m,d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
/* Converte o timestamp do banco ("2026-08-17 14:30:05", em UTC) para o
   formato brasileiro com hora. Tolerante a valor ausente ou fora do
   padrão: devolve o texto original em vez de quebrar a tela. */
function formatDateTimeBR(value){
  if(!value) return '';
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if(!m) return String(value);
  const [, y, mo, d, h, mi] = m;
  const dt = new Date(Date.UTC(+y, +mo-1, +d, +h, +mi));
  if(Number.isNaN(dt.getTime())) return String(value);
  return dt.toLocaleString('pt-BR', {day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit'});
}
function formatDateLong(iso){
  const d = new Date(iso+'T00:00:00');
  return d.toLocaleDateString('pt-BR', {weekday:'short', day:'2-digit', month:'short'});
}
function todayISO(){
  const d = new Date();
  return d.toISOString().slice(0,10);
}
function initials(name){
  return name.split(' ').filter(Boolean).slice(0,2).map(w=>w[0]).join('').toUpperCase();
}
function statusLabel(status){
  return ({
    pendente:'Pendente', confirmado:'Confirmado', em_atendimento:'Em atendimento',
    concluido:'Concluído', cancelado:'Cancelado', ativo:'Ativo', bloqueado:'Bloqueado', inativo:'Inativo'
  })[status] || status;
}
function roleLabel(role){
  return ({admin:'Administrador', colaborador:'Colaborador', vendedor:'Vendedor'})[role] || role;
}
function debounce(fn, wait=250){
  let t;
  return (...args)=>{ clearTimeout(t); t=setTimeout(()=>fn(...args), wait); };
}

/* close any open dropdown when clicking outside */
document.addEventListener('click', (e)=>{
  document.querySelectorAll('.dropdown-menu.open').forEach(menu=>{
    if(!menu.parentElement.contains(e.target)) menu.classList.remove('open');
  });
});
function toggleDropdown(el){
  const menu = el.nextElementSibling;
  const wasOpen = menu.classList.contains('open');
  document.querySelectorAll('.dropdown-menu.open').forEach(m=>m.classList.remove('open'));
  if(!wasOpen) menu.classList.add('open');
}
