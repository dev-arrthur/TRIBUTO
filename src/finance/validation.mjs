import { ApiError } from '../api/validation.mjs';
import { validCnpj } from '../platform/brazilian-documents.mjs';

export const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
export const KINDS = Object.freeze(['receivables', 'service-orders', 'nfse']);
export const FINANCE_ACTIONS = Object.freeze(['financeRead', 'financeSync', 'financeReceivableCreate', 'financeReceivableEdit',
  'financeReceivableCancel', 'financeBoletoGenerate', 'financeBoletoEdit', 'financeBoletoCancel', 'financeServiceOrderCreate',
  'financeServiceOrderEdit', 'financeServiceOrderCancel', 'financeNfseIssue', 'financeNfseCancel', 'financeConnectionsManage']);
export const invalid = message => new ApiError(400, 'FINANCE_INVALID_INPUT', message || 'Confira os dados informados para esta operação financeira.');
export function fields(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !allowed.includes(k))) throw invalid();
  return input;
}
export function text(value, max, name, { optional = false } = {}) {
  if (optional && value == null) return '';
  if (typeof value !== 'string' || value.trim().length > max || (!optional && !value.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw invalid('Confira o campo ' + name + '.');
  return value.trim();
}
export function uuid(value) { if (typeof value !== 'string' || !UUID.test(value)) throw invalid(); return value.toLowerCase(); }
export function document(value) {
  const clean = typeof value === 'string' ? value.toUpperCase().replace(/[.\/\-\s]/g, '') : '';
  if (!validCnpj(clean)) throw invalid('Informe um CNPJ válido.');
  return clean;
}
export function code(value, name = 'código Omie') {
  const result = typeof value === 'number' && Number.isSafeInteger(value) ? value : typeof value === 'string' && /^[1-9]\d{0,14}$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(result) || result < 1) throw invalid('Selecione um ' + name + ' válido.');
  return result;
}
export function date(value, name = 'data') {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value) || Number.isNaN(Date.parse(value + 'T12:00:00Z')) || new Date(value + 'T12:00:00Z').toISOString().slice(0, 10) !== value) throw invalid('Informe uma ' + name + ' válida.');
  return value;
}
export function amount(value) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 999_999_999_99) throw invalid('Informe um valor positivo em centavos.');
  return value;
}
const category = value => {
  if (typeof value !== 'string' || !/^\d{1,3}(?:\.\d{1,4}){0,5}$/.test(value) || value.length > 20) throw invalid('Selecione uma categoria Omie válida.');
  return value;
};
export function connectionInput(input, partial = false) {
  fields(input, ['name', 'issuerDocument', 'appKey', 'appSecret', 'allowWrites', 'active']);
  const result = {};
  for (const key of ['name', 'issuerDocument', 'appKey', 'appSecret']) {
    if (partial && !Object.hasOwn(input, key)) continue;
    if (key === 'name') result.name = text(input.name, 120, 'nome da conexão');
    else if (key === 'issuerDocument') result.issuerDocument = document(input.issuerDocument);
    else {
      if (typeof input[key] !== 'string' || !/^[A-Za-z0-9_-]{8,256}$/.test(input[key])) throw invalid('Confira as credenciais Omie.');
      result[key] = input[key];
    }
  }
  if (Object.hasOwn(result, 'appKey') !== Object.hasOwn(result, 'appSecret')) throw invalid('Atualize a chave e o segredo juntos.');
  for (const key of ['active', 'allowWrites']) {
    if (Object.hasOwn(input, key)) { if (typeof input[key] !== 'boolean') throw invalid(); result[key] = input[key]; }
  }
  if (!partial) { result.active ??= true; result.allowWrites ??= false; }
  if (!Object.keys(result).length) throw invalid();
  return result;
}
export function receivableInput(input, partial = false) {
  const allowed = ['description', 'dueDate', 'expectedDate', 'amountCents', 'categoryCode', 'accountCode', 'documentNumber'];
  fields(input, allowed);
  const result = {}, required = ['description', 'dueDate', 'amountCents', 'categoryCode', 'accountCode'];
  for (const key of allowed) {
    if (!Object.hasOwn(input, key)) { if (!partial && required.includes(key)) throw invalid('Preencha todos os dados da cobrança.'); continue; }
    result[key] = key.endsWith('Date') ? date(input[key]) : key === 'amountCents' ? amount(input[key]) : key === 'categoryCode' ? category(input[key])
      : key === 'accountCode' ? code(input[key], 'conta corrente') : text(input[key], key === 'documentNumber' ? 20 : 2000, key, { optional: key === 'documentNumber' });
  }
  if (!Object.keys(result).length) throw invalid();
  if (!partial) result.expectedDate ??= result.dueDate;
  return result;
}
export function serviceOrderInput(input, partial = false) {
  const allowed = ['description', 'expectedDate', 'categoryCode', 'accountCode', 'paymentTermsCode', 'items'];
  fields(input, allowed);
  const result = {};
  for (const key of allowed) {
    if (!Object.hasOwn(input, key)) { if (!partial && key !== 'paymentTermsCode') throw invalid('Preencha todos os dados da ordem de serviço.'); continue; }
    if (key === 'items') {
      if (!Array.isArray(input.items) || !input.items.length || input.items.length > 50) throw invalid('Inclua de 1 a 50 serviços cadastrados no Omie.');
      result.items = input.items.map(item => {
        fields(item, ['serviceCode', 'description', 'quantity', 'unitAmountCents']);
        if (typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity <= 0 || item.quantity > 100_000 || Math.abs(item.quantity * 10000 - Math.round(item.quantity * 10000)) > .0001) throw invalid('Confira a quantidade do serviço.');
        return { serviceCode: code(item.serviceCode, 'serviço'), description: text(item.description, 2000, 'descrição do serviço', { optional: true }), quantity: item.quantity, unitAmountCents: amount(item.unitAmountCents) };
      });
      const total = result.items.reduce((sum, item) => sum + Math.round(item.quantity * item.unitAmountCents), 0);
      amount(total);
    } else if (key === 'paymentTermsCode') {
      if (typeof input[key] !== 'string' || !/^[A-Z0-9]{3}$/.test(input[key]) || input[key] === '999') throw invalid('Selecione uma condição de pagamento cadastrada. Parcelas manuais devem ser ajustadas no Omie.');
      result[key] = input[key];
    } else result[key] = key === 'expectedDate' ? date(input[key]) : key === 'categoryCode' ? category(input[key]) : key === 'accountCode' ? code(input[key], 'conta corrente') : text(input[key], 2000, 'descrição');
  }
  if (!Object.keys(result).length) throw invalid();
  if (!partial) result.paymentTermsCode ??= '000';
  return result;
}
export function cancellationInput(input) { fields(input, ['reason']); const reason = text(input.reason, 500, 'motivo do cancelamento'); if (reason.length < 10) throw invalid('Descreva o motivo do cancelamento com pelo menos 10 caracteres.'); return { reason }; }
export function pagination(params) {
  const page = Number(params.page ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 10000) throw invalid();
  return { page, search: text(params.search ?? '', 120, 'busca', { optional: true }) };
}
export const omieDate = value => date(value).split('-').reverse().join('/');
export function isoDate(value) { const match = /^(\d\d)\/(\d\d)\/(20\d\d)$/.exec(value || ''); if (!match) return null; try { return date(match[3] + '-' + match[2] + '-' + match[1]); } catch { return null; } }
export function safeString(value, max = 2000) { return typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, max).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '') : ''; }
export function moneyCents(value) { const n = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN; const cents = Math.round(n * 100); return Number.isSafeInteger(cents) && cents >= 0 && cents <= 999_999_999_99 ? cents : null; }
