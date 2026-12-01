import { ApiError } from '../api/validation.mjs';
import { attachmentMime } from '../api/file-types.mjs';

export const gobAttachmentVersion = 3;
export const gobSafeId = /^[a-z\d_-]{1,128}$/i;
export const gobFileLimit = 10 * 1024 * 1024;
const textFormats = new Set(['txt', 'csv', 'dec', 'rec', 'sped']);
const formats = ['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'docx', 'xlsx', 'pptx', 'xml', ...textFormats];
const unsafeName = /[\\/:\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const sensitiveName = /(?:^|[._\s-])(?:pfx|p12|pem|key|p8|jks|keystore|senhas?|passwords?|credencia(?:l|is)|private.?key|chave.?privada)(?:[._\s-]|$)/i;
const fiscalField = /^(?:c|url)?(?:anexos?|attachments?|files?|arquivos?|pdfs?|xmls?)(?:pdf|xml|recibo|relatorio|documento|entrega|guia|darf|declaracao|certidao|cnd|federal|estadual|trabalhista|fgts|original|comprovante|pagamento|transmissao)*$/i;
const namedFiscalField = /^(?:c)?(?:certid(?:ao|oes)|recibos?|guias?|declarac(?:ao|oes)|declaracoes|comprovantes?|extratos?|relatorios?|documentos?|boletos?|darf|das)(?:[A-Z][a-zA-Z0-9]*)?$/;
const forbiddenField = /certificado|private|secret|token|password|senha|credencial|pfx|base64|bank|bancari|procura[cç][aã]oSenha/i;
const hasId = value => typeof value === 'string' && gobSafeId.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validName = value => typeof value === 'string' && Boolean(value.trim()) && value.length <= 200 &&
  !unsafeName.test(value) && !sensitiveName.test(value) && value !== '.' && value !== '..';
const extension = name => /\.([a-z0-9]{1,9})$/i.exec(name)?.[1]?.toLowerCase();
const unsupported = () => new ApiError(415, 'GOB_ATTACHMENT_TYPE', 'O formato do arquivo do GOB não permite a abertura como documento fiscal.');

export function gobAllowsAttachments(entity) {
  return Boolean(entity && !['Certificado', 'Account'].includes(entity));
}

export function cleanGobAttachmentRefs(refs) {
  if (!Array.isArray(refs)) return [];
  const seen = new Map();
  for (const ref of refs) {
    if (!object(ref) || !hasId(ref.id) || !validName(ref.name)) continue;
    if (!seen.has(ref.id)) seen.set(ref.id, { id: ref.id, name: ref.name.trim() });
  }
  return [...seen.values()];
}

function referenceName(value) {
  return object(value) ? value.name ?? value.fileName ?? value.filename ?? value.nome : undefined;
}

function referenceValue(value) {
  if (object(value)) {
    if (value.entityType && value.entityType !== 'Attachment') return null;
    return value.id ?? value.attachmentId ?? value.fileId;
  }
  // A published file URL is only a reference. Rebuild the request from its ID
  // against the configured GOB origin. Never request a user/provider URL.
  if (typeof value !== 'string') return null;
  const link = /^(?:https:\/\/integracao\.gob\.com\.br)?\/api\/v1\/Attachment\/file\/([a-zA-Z0-9_-]{1,128})$/.exec(value);
  if (link) return link[1];
  return /^(?:[a-f0-9]{16,40}|[0-9a-f]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(value) ? value : null;
}

export function gobRecordAttachments(record, entity) {
  const checkedState = { attachmentsChecked: true, attachmentVersion: gobAttachmentVersion };
  if (!gobAllowsAttachments(entity)) return { attachments: [], ...checkedState };
  const refs = [];
  let checked = false;
  for (const [field, value] of Object.entries(record)) {
    if (forbiddenField.test(field)) continue;
    // These single-file fields are returned by the fiscal record API. Keep
    // the obligation-specific pairs separate from ordinary entity links.
    if (field === 'downloadfileId' || field === 'reciboFileId' || field === 'arquivoTransmitidoId') {
      if (field !== 'downloadfileId' && entity !== 'ObrigacoesAcessoriasReg') continue;
      const nameField = field.slice(0, -2) + 'Name';
      if (Object.hasOwn(record, nameField)) {
        const name = record[nameField];
        if (hasId(value) && validName(name)) {
          const ext = extension(name.trim());
          if (field === 'downloadfileId' || !ext || formats.includes(ext)) refs.push({id:value, name:name.trim()});
        }
        checked = true;
      }
      continue;
    }
    // A file/link field has an Id with a corresponding Name, or an Ids list
    // with Names keyed by attachment ID. Record IDs and ordinary relation IDs
    // carry no proof that an Attachment belongs to this fiscal record.
    const suffix = /(Ids?)$/.exec(field)?.[0];
    const stem = suffix ? field.slice(0, -suffix.length) : field;
    const normalized = stem[0]?.toLowerCase() + stem.slice(1);
    const fileField = fiscalField.test(normalized);
    const needsFileName = !fileField && namedFiscalField.test(normalized);
    if (!fileField && !needsFileName) continue;
    const add = (id, provided) => {
      if (!hasId(id) || (provided != null && !validName(provided))) return;
      if (needsFileName && !(provided && formats.includes(extension(provided)))) return;
      refs.push({ id, name: provided?.trim() || 'Documento ' + id });
    };
    if (suffix === 'Id') {
      add(value, record[stem + 'Name'] ?? record[stem + 'Filename']);
      checked ||= fileField || refs.length > 0;
    } else if (suffix === 'Ids' && Array.isArray(value)) {
      const names = record[stem + 'Names'];
      for (const [index, id] of value.entries()) {
        const name = Array.isArray(names) && names.length === value.length ? names[index] :
          hasId(id) && object(names) && Object.hasOwn(names, id) ? names[id] : undefined;
        add(id, name);
      }
      checked ||= fileField || refs.length > 0;
    } else if (!suffix && (Array.isArray(value) || object(value) || typeof value === 'string')) {
      const values = Array.isArray(value) ? value : [value];
      for (const item of values) {
        const id = referenceValue(item);
        if (id) add(id, referenceName(item) ?? record[stem + 'Name']);
      }
      checked ||= (fileField && (Array.isArray(value) || values.some(item => referenceValue(item)))) || refs.length > 0;
    }
  }
  return { attachments: cleanGobAttachmentRefs(refs), ...(checked ? checkedState : {}) };
}

// Describe only provider field names and JSON shapes. Nested keys and all
// values can carry company information, URLs, credentials or file content.
export function gobAttachmentFields(record) {
  const result = [];
  const candidate = /anexo|pdf|file|arquivo|attachment|recibo|guia|certidao|certidoes|url|download|documento/i;
  const sensitive = /chave|key|p12|keystore|certificat|assinatura|email|telefone|celular|conta|agencia|banco|cnpj|cpf|login|usuario|oauth|auth|access/i;
  for (const [field, value] of Object.entries(record)) {
    const normalized = field.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (!/^[a-z][a-z0-9_]{0,79}$/i.test(normalized) || /\d{5}/.test(normalized) ||
        !candidate.test(normalized) || forbiddenField.test(normalized) || sensitive.test(normalized)) continue;
    const type = value == null ? 'nulo' : Array.isArray(value) ? 'lista' :
      ({string:'texto', object:'objeto', boolean:'booleano', number:'número'})[typeof value];
    if (!type) continue;
    const populated = type === 'nulo' ? false : type === 'texto' ? Boolean(value.trim()) :
      type === 'lista' ? value.length > 0 : type === 'objeto' ? Object.keys(value).length > 0 : true;
    result.push({field, type, populated});
    if (result.length === 40) break;
  }
  return result;
}

function dispositionName(header) {
  const encoded = /(?:^|;)\s*filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)?.[1]?.trim();
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch { return null; }
  }
  const match = /(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(header);
  return (match?.[1] || match?.[2] || '').trim() || null;
}

function documentMime(ext, bytes) {
  if (ext === 'xml') {
    const start = bytes.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    return /^<(?:\?xml\s|[a-zA-Z_][\w.:-]*(?:\s|\/?>))/.test(start) && !/<(?:!doctype\s+html|html|svg|script)\b/i.test(start)
      && !bytes.includes(0) ? 'application/xml' : null;
  }
  if (textFormats.has(ext)) {
    // Fiscal exports may use Latin-1. Inspect the original bytes and preserve
    // their encoding instead of rewriting a declaration or receipt as UTF-8.
    const content = bytes.toString('latin1');
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(content) ||
        /<(?:!doctype\s+html|html|script|svg)\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(content)) return null;
    return ext === 'csv' ? 'text/csv' : 'text/plain';
  }
  return attachmentMime('file.' + ext, bytes);
}

export function gobVerifiedFile(ref, headers, bytes) {
  const supplied = dispositionName(headers.get('content-disposition') || '');
  if (!bytes.length || !validName(ref.name) || (supplied && !validName(supplied))) throw unsupported();
  const mime = (headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (/html|javascript|pkcs12|pkcs-12|pem|x-msdownload|json|svg/.test(mime)) throw unsupported();
  const ext = extension(supplied || '') || extension(ref.name);
  if (ext && !formats.includes(ext)) throw unsupported();
  const declaredText = mime === 'text/plain' ? 'txt' : mime === 'text/csv' ? 'csv' : null;
  const candidates = ext ? [ext] : declaredText ? [declaredText] : formats.filter(key => !textFormats.has(key));
  for (const candidate of candidates) {
    const mimeType = documentMime(candidate, bytes);
    if (!mimeType) continue;
    const name = supplied || ref.name;
    return { data: bytes, name: extension(name) ? name : name.slice(0, 190) + '.' + candidate, mimeType };
  }
  throw unsupported();
}
