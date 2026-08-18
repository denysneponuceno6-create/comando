/**
 * Funções de mascaramento para dados pessoais que eventualmente
 * precisem aparecer em logs (ex: para diagnóstico de um agendamento).
 * Nunca logar o dado original ao lado do mascarado.
 */

function maskPhone(phone = '') {
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length <= 4) return '*'.repeat(digits.length);
  return '*'.repeat(digits.length - 4) + digits.slice(-4);
}

function maskName(name = '') {
  const parts = String(name).trim().split(/\s+/);
  if (!parts[0]) return '';
  return parts
    .map((p, i) => (i === 0 ? p : p[0] ? p[0] + '.' : ''))
    .join(' ');
}

/** Remove campos sensíveis de um objeto antes de qualquer log. */
function sanitizeForLog(obj = {}) {
  const clone = { ...obj };
  const sensitive = ['password', 'passwordHash', 'password_hash', 'token', 'secret', 'authorization', 'cookie', 'session'];
  for (const key of Object.keys(clone)) {
    if (sensitive.includes(key.toLowerCase())) {
      delete clone[key];
    }
  }
  if (clone.phone) clone.phone = maskPhone(clone.phone);
  if (clone.customer_phone) clone.customer_phone = maskPhone(clone.customer_phone);
  if (clone.name) clone.name = maskName(clone.name);
  if (clone.customer_name) clone.customer_name = maskName(clone.customer_name);
  return clone;
}

module.exports = { maskPhone, maskName, sanitizeForLog };
