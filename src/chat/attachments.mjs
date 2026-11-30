import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';

import { attachmentMime } from '../api/file-types.mjs';
export { sendAttachment } from '../api/file-types.mjs';

const FILE_BYTES = 2 * 1024 * 1024;
const TOTAL_BYTES = 5 * 1024 * 1024;
export function normalizeAttachments(files) {
  if (files === undefined) return [];
  if (!Array.isArray(files) || files.length > 3) throw new ApiError(400, 'CHAT_ATTACHMENT_COUNT', 'Anexe até 3 arquivos por mensagem.');
  let total = 0;
  return files.map((file) => {
    const name = typeof file?.name === 'string' ? file.name.trim() : '';
    const data = file?.data;
    if (!name || name.length > 180 || /[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name) || !Buffer.isBuffer(data) || !data.length) {
      throw new ApiError(400, 'CHAT_ATTACHMENT_INVALID', 'Anexo inválido.');
    }
    total += data.length;
    if (data.length > FILE_BYTES || total > TOTAL_BYTES) {
      throw new ApiError(413, 'CHAT_ATTACHMENT_SIZE', 'Use até 2 MB por arquivo e 5 MB por mensagem.');
    }
    const mime = attachmentMime(name, data);
    if (!mime) throw new ApiError(400, 'CHAT_ATTACHMENT_TYPE', 'Formato de anexo não permitido ou incompatível com o arquivo.');
    return { id: randomUUID(), name, mime, size: data.length, data };
  });
}
