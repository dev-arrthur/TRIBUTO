import { ApiError } from '../api/validation.mjs';
import { cleanGobAttachmentRefs, gobAllowsAttachments, gobSafeId } from './gob-attachments.mjs';
import { gobEntityNames } from './gob-catalog.mjs';

const pageSize = 4;
const localDetailErrors = new Set(['GOB_ATTACHMENT_NOT_FOUND', 'GOB_QUERY_UNAVAILABLE', 'GOB_INVALID_RESPONSE', 'GOB_RESPONSE_TOO_LARGE']);

// Four detail requests plus a list call fit within the collection lease at
// the provider client's default timeout. A failed page can replay its offset.
export async function readGobScanPage(service, client, step, account, {offset = 0, signal} = {}) {
  const document = client?.document || client?.cnpj || '';
  if (!gobEntityNames.has(step?.entity) || client?.active === false || !/^\d{11}(?:\d{3})?$/.test(document) ||
      account?.sicCode !== document || typeof account?.id !== 'string' || !gobSafeId.test(account.id)) {
    throw new ApiError(502, 'GOB_SCOPE_UNVERIFIED', 'Não foi possível confirmar a empresa para a busca de documentos.');
  }
  signal?.throwIfAborted();
  const page = await service.readEntity(client, step.entity, account, {offset, limit:pageSize, signal});
  signal?.throwIfAborted();
  if (!page.link?.verified || page.link.document !== document || page.link.accountId !== account.id) {
    throw new ApiError(502, 'GOB_SCOPE_UNVERIFIED', 'Esta página do GOB não tem vínculo confirmado com a empresa.');
  }
  if (!Array.isArray(page.records) || page.records.length > pageSize || page.records.some(record =>
      record?.entity !== step.entity || typeof record.id !== 'string' || !gobSafeId.test(record.id))) {
    throw new ApiError(502, 'GOB_INVALID_RESPONSE', 'O GOB não forneceu uma página de registros verificáveis.');
  }
  const result = {...page, records:[], detailChecks:0, unverifiedRecords:0};
  if (!gobAllowsAttachments(step.entity)) return {...result, records:page.records};
  for (const record of page.records) {
    signal?.throwIfAborted();
    result.detailChecks++;
    try {
      const detail = await service.readRecordForAccount(client, step.entity, record.id, account, {signal, obligation:record.obligation});
      signal?.throwIfAborted();
      const fields = new Map([...record.fields, ...detail.fields].map(field => [field.label, field]));
      result.records.push({...record, ...detail, fields:[...fields.values()], attachmentDetailsVerified:true,
        attachments:cleanGobAttachmentRefs([...detail.attachments, ...record.attachments])});
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof ApiError) || !localDetailErrors.has(error.code)) throw error;
      result.unverifiedRecords++;
      result.firstErrorCode ??= error.code;
      const incomplete = {...record, scanDetailIncomplete:true, attachmentsChecked:false};
      delete incomplete.attachmentVersion;
      delete incomplete.attachmentDetailsVerified;
      result.records.push(incomplete);
    }
  }
  return result;
}
