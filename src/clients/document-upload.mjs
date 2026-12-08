import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { attachmentMime } from '../api/file-types.mjs';
import { ApiError } from '../api/validation.mjs';

// The database MEDIUMBLOB supports 16 MiB. Keep a smaller uncompressed limit.
export const CLIENT_DOCUMENT_MAX_BYTES = 12 * 1024 * 1024;
export const CLIENT_DOCUMENT_BODY_LIMIT = 4 * Math.ceil(CLIENT_DOCUMENT_MAX_BYTES / 3) + 65536;
const encodedLimit = 4 * Math.ceil(CLIENT_DOCUMENT_MAX_BYTES / 3);
const safeName = value => typeof value === 'string' && value.trim().length > 0
  && value.trim().length <= 180 && !/[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);

export function decodeClientDocument(file) {
  if (!file || typeof file !== 'object' || !safeName(file.name)
    || typeof file.base64 !== 'string' || !file.base64
    || file.base64.length > encodedLimit || file.base64.length % 4 !== 0) {
    throw new ApiError(400, 'DOCUMENT_UPLOAD_INVALID', 'Informe um documento válido de até 12 MB.');
  }
  const encoding = file.encoding || 'raw';
  if (!['raw','gzip'].includes(encoding)) {
    throw new ApiError(400, 'DOCUMENT_UPLOAD_ENCODING', 'Tipo de compressão não permitido.');
  }
  const transported = Buffer.from(file.base64,'base64');
  if (!transported.length || transported.length > CLIENT_DOCUMENT_MAX_BYTES
    || transported.toString('base64') !== file.base64) {
    throw new ApiError(400, 'DOCUMENT_UPLOAD_INVALID', 'Arquivo codificado inválido.');
  }
  let data = transported;
  if (encoding === 'gzip') {
    if (!Number.isSafeInteger(file.originalSize) || file.originalSize < 1
      || file.originalSize > CLIENT_DOCUMENT_MAX_BYTES) {
      throw new ApiError(400,'DOCUMENT_UPLOAD_INVALID','Tamanho original inválido.');
    }
    try {
      data=gunzipSync(transported,{maxOutputLength:CLIENT_DOCUMENT_MAX_BYTES});
    } catch {
      throw new ApiError(400,'DOCUMENT_UPLOAD_INVALID','Não foi possível conferir o arquivo comprimido.');
    }
    if (data.length !== file.originalSize) {
      throw new ApiError(400,'DOCUMENT_UPLOAD_INVALID','O tamanho do arquivo difere do informado.');
    }
  }
  if (!data.length || data.length > CLIENT_DOCUMENT_MAX_BYTES) {
    throw new ApiError(413,'DOCUMENT_UPLOAD_LIMIT','Use documentos de até 12 MB.');
  }
  const name=file.name.trim();
  const mime=attachmentMime(name,data);
  if (!mime) {
    throw new ApiError(400,'DOCUMENT_UPLOAD_TYPE','Formato não permitido ou conteúdo incompatível.');
  }
  return {id:randomUUID(),name,size:data.length,mime,data,compressedInTransit:encoding==='gzip',
    transferredBytes:transported.length};
}
