import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { attachmentMime } from '../api/file-types.mjs';

const MAX_FILES = 5;
const UPLOAD_BYTES = 5 * 1024 * 1024;
const TASK_BYTES = 20 * 1024 * 1024;
export const TASK_BODY_LIMIT = Math.ceil(UPLOAD_BYTES / 3) * 4 + 128_000;

export function parseTaskFiles(input, current = [], actorId) {
  const files = input.attachments ?? [];
  const removed = input.removeAttachmentIds ?? [];
  if (!Array.isArray(files) || files.length > MAX_FILES || !Array.isArray(removed) || removed.length > MAX_FILES
      || new Set(removed).size !== removed.length || removed.some(id => !current.some(file => file.id === id))) {
    throw new ApiError(400, 'TASK_FILES_INVALID', 'Confira os anexos selecionados.');
  }
  if (!files.length && !removed.length) return null;
  const kept = current.filter(file => !removed.includes(file.id));
  if (kept.length + files.length > MAX_FILES) throw new ApiError(400, 'TASK_FILE_COUNT', 'Use até cinco anexos por tarefa.');
  let total = 0;
  const added = files.map(file => {
    const name = typeof file?.name === 'string' ? file.name.trim() : '';
    const base64 = file?.base64;
    if (!name || name.length > 180 || /[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name)
        || typeof base64 !== 'string' || !base64.length || base64.length % 4 !== 0) {
      throw new ApiError(400, 'TASK_FILE_INVALID', 'Nome ou conteúdo do anexo inválido.');
    }
    if (base64.length > Math.ceil(UPLOAD_BYTES / 3) * 4) throw new ApiError(413, 'TASK_FILE_SIZE', 'Use até 5 MiB por envio.');
    const data = Buffer.from(base64, 'base64');
    if (!data.length || data.toString('base64') !== base64) throw new ApiError(400, 'TASK_FILE_INVALID', 'Conteúdo do anexo inválido.');
    total += data.length;
    if (total > UPLOAD_BYTES) throw new ApiError(413, 'TASK_FILE_SIZE', 'Use até 5 MiB por envio.');
    const mimeType = attachmentMime(name, data);
    if (!mimeType || (file.mimeType && file.mimeType !== mimeType && file.mimeType !== 'application/octet-stream')) {
      throw new ApiError(400, 'TASK_FILE_TYPE', 'Formato ou conteúdo do anexo incompatível.');
    }
    return { meta: { id: randomUUID(), name, mimeType, size: data.length, createdBy: actorId, createdAt: new Date().toISOString() }, data };
  });
  const storedBytes = kept.reduce((sum, file) => sum + file.size, 0);
  if (storedBytes + total > TASK_BYTES) throw new ApiError(413, 'TASK_FILE_SIZE', 'Use até 20 MiB de anexos por tarefa.');
  return { added, removed, attachments: [...kept, ...added.map(file => file.meta)] };
}

export async function writeTaskFiles(connection, taskId, batch) {
  if (!batch) return;
  for (const id of batch.removed) {
    await connection.execute('DELETE FROM platform_marketing_task_file_parts WHERE task_id = ? AND file_id = ?', [taskId, id]);
  }
  // Small rows also work on installations that use a 4 MiB max_allowed_packet.
  const bytesPerPart = 512 * 1024;
  for (const { meta, data } of batch.added) {
    for (let offset = 0; offset < data.length; offset += bytesPerPart) {
      await connection.execute('INSERT INTO platform_marketing_task_file_parts (task_id, file_id, part_no, content) VALUES (?, ?, ?, ?)',
        [taskId, meta.id, offset / bytesPerPart, data.subarray(offset, offset + bytesPerPart)]);
    }
  }
}
