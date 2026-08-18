const db = require('../db');

/**
 * Mensagens de WhatsApp por etapa do atendimento.
 *
 * COMO FUNCIONA:
 *  - Cada status tem um modelo de texto com variáveis: {{nome}},
 *    {{veiculo}}, {{servico}}, {{data}}, {{horario}}.
 *  - O colaborador SEMPRE vê a mensagem montada antes de abrir o
 *    WhatsApp (nada é enviado automaticamente pelo sistema).
 *  - Os modelos são editáveis pelo admin nas Configurações.
 *
 * DECISÃO DE PRIVACIDADE (importante):
 *  O sistema NÃO envia mensagem sozinho e NÃO se conecta a nenhuma API
 *  externa de WhatsApp. Ele apenas monta o texto e abre a conversa no
 *  aplicativo do próprio colaborador (link wa.me). Isso evita:
 *    - enviar dados pessoais do cliente para um serviço terceiro;
 *    - mensagens automáticas disparadas por engano;
 *    - guardar histórico de conversas dentro do sistema.
 *  O contato continua sendo uma ação humana, consciente e revisada.
 */

const DEFAULT_TEMPLATES = {
  pendente: 'Olá, {{nome}}! Recebemos sua solicitação de agendamento para o serviço de {{servico}}. Em breve confirmaremos seu horário.',
  confirmado: 'Olá, {{nome}}! Seu agendamento foi confirmado para {{data}}, às {{horario}}. Serviço: {{servico}}. Será um prazer atender você!',
  em_atendimento: 'Olá, {{nome}}! Seu atendimento já foi iniciado. Estamos cuidando do seu {{veiculo}}.',
  concluido: 'Olá, {{nome}}! Seu atendimento foi concluído. Agradecemos pela preferência e confiança!',
  cancelado: 'Olá, {{nome}}! Seu agendamento foi cancelado. Caso queira, podemos ajudar você a escolher um novo horário.',
};

const VALID_STATUSES = Object.keys(DEFAULT_TEMPLATES);

/** Variáveis aceitas nos modelos — qualquer outra é rejeitada na validação. */
const ALLOWED_VARS = ['nome', 'veiculo', 'servico', 'data', 'horario'];

/**
 * Lê os modelos salvos, caindo para os padrões quando a loja ainda não
 * personalizou nada (ou quando o JSON salvo está corrompido — nesse caso
 * é melhor usar o padrão do que quebrar a tela do colaborador).
 */
async function getTemplates() {
  const row = await db.one('SELECT wa_templates FROM settings WHERE id = 1');
  if (!row || !row.wa_templates) return { ...DEFAULT_TEMPLATES };
  try {
    const saved = JSON.parse(row.wa_templates);
    return { ...DEFAULT_TEMPLATES, ...saved };
  } catch {
    return { ...DEFAULT_TEMPLATES };
  }
}

async function saveTemplates(templates) {
  const merged = { ...DEFAULT_TEMPLATES, ...templates };
  await db.query(`UPDATE settings SET wa_templates = $1, updated_at = now() WHERE id = 1`, [JSON.stringify(merged)]);
  return merged;
}

/** Converte 2026-08-20 em 20/08/2026 (formato que o cliente entende). */
function formatDateBR(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Monta a mensagem final substituindo as variáveis pelos dados reais do
 * atendimento. Variáveis sem valor viram string vazia em vez de aparecer
 * como "{{veiculo}}" cru para o cliente.
 */
function renderMessage(template, booking) {
  const values = {
    nome: booking.customer_name || '',
    veiculo: booking.vehicle || '',
    servico: booking.service_name || '',
    data: formatDateBR(booking.date),
    horario: booking.time || '',
  };
  return String(template).replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match
  );
}

/**
 * Monta o link wa.me para o telefone do cliente.
 * Assume Brasil (55) quando o número vem sem DDI, que é o caso de todos
 * os cadastros feitos no balcão.
 */
function buildWhatsappLink(phone, message) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  const withCountry = digits.startsWith('55') ? digits : `55${digits}`;
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(message)}`;
}

/** Mensagem pronta + link, para uma etapa específica de um atendimento. */
async function buildForBooking(booking, status) {
  const templates = await getTemplates();
  const key = status || booking.status;
  const template = templates[key] || '';
  const message = renderMessage(template, booking);
  return {
    status: key,
    message,
    link: buildWhatsappLink(booking.customer_phone, message),
  };
}

module.exports = {
  DEFAULT_TEMPLATES,
  VALID_STATUSES,
  ALLOWED_VARS,
  getTemplates,
  saveTemplates,
  renderMessage,
  buildWhatsappLink,
  buildForBooking,
  formatDateBR,
};
