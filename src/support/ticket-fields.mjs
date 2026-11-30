import { ApiError } from '../api/validation.mjs';
import { attachmentMime } from '../api/file-types.mjs';
import { saoPauloDate } from '../platform/employment.mjs';

const priorityDays = new Map([['low',15], ['medium',10], ['high',7], ['urgent',3]]);
export function ticketPriority(value) {
  const priority = value === 'normal' ? 'medium' : value;
  if (!priorityDays.has(priority)) throw new ApiError(400, 'INVALID_INPUT', 'Prioridade inválida.');
  return priority;
}

export function ticketDueAt(creation, priority) {
  const day = saoPauloDate(creation);
  const result = new Date(day + 'T00:00:00Z');
  result.setUTCDate(result.getUTCDate() + priorityDays.get(priority));
  return result.toISOString().slice(0, 10);
}

const maxFileBytes = 2 * 1024 * 1024;
export const ticketBodyBytes = Math.ceil(maxFileBytes / 3) * 4 + 40_000;

export function ticketAttachment(file) {
  if (file == null) return null;
  const name = typeof file.name === 'string' ? file.name.trim() : '';
  if (!name || name.length > 180 || /[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name) ||
      typeof file.base64 !== 'string' || !file.base64.length) throw new ApiError(400, 'INVALID_ATTACHMENT', 'Anexo inválido.');
  if (file.base64.length > Math.ceil(maxFileBytes / 3) * 4) throw new ApiError(413, 'ATTACHMENT_SIZE', 'O anexo deve ter até 2 MB.');
  const data = Buffer.from(file.base64, 'base64');
  if (data.length > maxFileBytes) throw new ApiError(413, 'ATTACHMENT_SIZE', 'O anexo deve ter até 2 MB.');
  if (!data.length || data.toString('base64') !== file.base64) throw new ApiError(400, 'INVALID_ATTACHMENT', 'Conteúdo do anexo inválido.');
  const mimeType = attachmentMime(name, data);
  if (!mimeType || (file.mimeType && file.mimeType !== mimeType && file.mimeType !== 'application/octet-stream')) {
    throw new ApiError(400, 'ATTACHMENT_TYPE', 'Conteúdo ou formato do anexo incompatível.');
  }
  return { name, mimeType, size: data.length, data };
}
