import { gobAllowsAttachments, gobAttachmentFields, gobAttachmentVersion, gobRecordAttachments, gobSafeId } from './gob-attachments.mjs';
import { ApiError } from '../api/validation.mjs';
import { createGobClient } from './gob-client.mjs';
import { gobCatalog, gobEntityNames, gobFieldLabels, gobPanel, gobSensitiveField } from './gob-catalog.mjs';

const collectionEntities = new Map();
for (const panel of gobCatalog) if (panel.supported && !collectionEntities.has(panel.entity)) collectionEntities.set(panel.entity, panel);
export const gobCollectionPlan = Object.freeze([...collectionEntities.values()].map(({ entity, label }) => Object.freeze({
  entity, label: entity === 'ObrigacoesAcessoriasReg' ? 'Obrigações acessórias' : label,
})));

export { gobSafeId };
const fail = (code, message) => { throw new ApiError(502, code, message); };
const missingAttachment = () => new ApiError(404, 'GOB_ATTACHMENT_NOT_FOUND', 'Documento indisponível para esta empresa.');
const primitive = value => {
  if (typeof value === 'string') return value.slice(0, 2000);
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value) && value.length <= 100 && value.every(item => ['string', 'number', 'boolean'].includes(typeof item))) {
    return value.map(item => typeof item === 'string' ? item.slice(0, 300) : item);
  }
};

export function gobRecord(record, entity) {
  if (typeof record.id !== 'string' || !gobSafeId.test(record.id)) fail('GOB_INVALID_RESPONSE', 'O GOB retornou um registro que não pôde ser conferido.');
  const fields = [];
  for (const [name, label] of Object.entries(gobFieldLabels)) {
    if (gobSensitiveField.test(name) || !Object.hasOwn(record, name)) continue;
    const value = primitive(record[name]);
    if (value !== undefined) fields.push({ label, value });
  }
  return { id: record.id, entity, fields, ...gobRecordAttachments(record, entity),
    ...(record.idObrigacao != null && /^\d{1,12}$/.test(String(record.idObrigacao)) ? { obligation: String(record.idObrigacao) } : {}) };
}

// One complete snapshot per entity. Declaration-specific menu pages are views
// of the same verified entity, rather than sixteen repeated upstream sweeps.
export function createGobService({ requester = createGobClient(), clock = () => new Date() } = {}) {
  async function lookupAccount(document, signal) {
    signal?.throwIfAborted();
    const result = await requester.query('Account', {
      maxSize: 2, offset: 0, select: ['id', 'name', 'sicCode', 'tipoDaEmpresa', 'createdAt', 'modifiedAt'],
      where: [{ type: 'equals', attribute: 'sicCode', value: document }],
    }, { signal });
    signal?.throwIfAborted();
    if (result.list.some(item => item.sicCode !== document || typeof item.id !== 'string' || !gobSafeId.test(item.id))) {
      fail('GOB_SCOPE_UNVERIFIED', 'O GOB retornou dados sem confirmação do vínculo com esta empresa.');
    }
    if (result.total === 0 && result.list.length === 0) return { status: 'unmatched' };
    if (result.total !== 1 || result.list.length !== 1) return { status: 'ambiguous' };
    return { account: result.list[0] };
  }

  async function readEntity(client, entity, account, { offset = 0, limit = 100, obligation, signal } = {}) {
    signal?.throwIfAborted();
    const document = client.document || client.cnpj;
    if (!account || account.sicCode !== document || typeof account.id !== 'string' || !gobSafeId.test(account.id)) {
      fail('GOB_SCOPE_UNVERIFIED', 'O vínculo do cadastro com esta empresa não pôde ser confirmado.');
    }
    if (entity === 'Account') return { records: offset ? [] : [gobRecord(account, 'Account')], total: 1,
      queriedAt: clock().toISOString(), link: { document, accountId: account.id, verified: true } };
    const where = [{ type: 'equals', attribute: 'accountId', value: account.id }];
    if (obligation !== undefined) where.push({ type: 'equals', attribute: 'idObrigacao', value: obligation });
    const result = await requester.query(entity, {
      maxSize: limit, offset, orderBy: 'modifiedAt', order: 'desc', where,
    }, { signal });
    signal?.throwIfAborted();
    if (result.list.some(item => item.accountId !== account.id ||
      (obligation !== undefined && String(item.idObrigacao) !== String(obligation)))) {
      fail('GOB_SCOPE_UNVERIFIED', 'O GOB retornou dados sem confirmação do vínculo com esta empresa.');
    }
    return { records: result.list.map(item => gobRecord(item, entity)), total: result.total,
      queriedAt: clock().toISOString(), link: { document, accountId: account.id, verified: true } };
  }

  async function readPanel(client, panel, { page = 1, limit = 25, signal } = {}) {
    if (typeof panel === 'string') panel = gobPanel(panel);
    const document = client.document || client.cnpj || '';
    const payload = { configured: Boolean(requester.configured), source: 'GOB', panel: { id: panel.id, label: panel.label },
      company: { id: client.id, name: client.name, document }, queriedAt: clock().toISOString(),
      records: [], total: 0, page, hasMore: false, available: false, cached: false, complete: false,
      link: { document, accountId: null, verified: false } };
    const unavailable = (status, message) => ({ ...payload, status, message });
    if (!panel.supported) return unavailable('unsupported', panel.reason);
    if (!requester.configured) return unavailable('not_configured', 'Configure a chave GOB no servidor para habilitar as consultas.');
    if (!/^\d{11}(?:\d{3})?$/.test(document)) return unavailable('unsupported', 'O GOB identifica clientes por CPF ou CNPJ numérico. Este documento ainda não possui vínculo compatível.');
    const found = await lookupAccount(document, signal);
    if (found.status === 'unmatched') return unavailable('unmatched', 'Não foi encontrado no GOB um cliente com o mesmo CPF ou CNPJ completo.');
    if (found.status === 'ambiguous') return unavailable('ambiguous', 'Há mais de um cadastro no GOB para este documento. Revise o cadastro antes de consultar.');
    const result = await readEntity(client, panel.entity, found.account, { offset: (page - 1) * limit, limit, obligation: panel.obligation, signal });
    if (!result.records.length && result.total > 0) return unavailable('unavailable', 'Esta página não retornou registros verificáveis. Volte à primeira página da consulta.');
    return { ...payload, ...result, status: 'success', available: true,
      hasMore: page * limit < result.total,
      ...(panel.account ? { catalog: gobCatalog.filter(item => !item.account).map(({ id, label, supported }) => ({ id, label, supported })) } : {}),
      message: result.total ? 'Dados consultados no GOB para esta empresa.' : 'Nenhum registro foi retornado pelo GOB para esta consulta. Isso não confirma regularidade fiscal.' };
  }
  async function fetchScopedRecord(client, entity, recordId, account, { signal, obligation } = {}) {
    const document = client?.document || client?.cnpj || '';
    if (!gobEntityNames.has(entity) || !gobAllowsAttachments(entity) || client?.active === false ||
        !/^\d{11}(?:\d{3})?$/.test(document) || typeof recordId !== 'string' || !gobSafeId.test(recordId)) throw missingAttachment();
    if (account?.sicCode !== document || typeof account?.id !== 'string' || !gobSafeId.test(account.id)) {
      fail('GOB_SCOPE_UNVERIFIED', 'O vínculo do cadastro com esta empresa não pôde ser confirmado.');
    }
    signal?.throwIfAborted();
    const record = await requester.record(entity, recordId, { signal });
    signal?.throwIfAborted();
    if (!record || (record.deleted != null && record.deleted !== false && record.deleted !== 0)) throw missingAttachment();
    if (record.id !== recordId || record.accountId !== account.id ||
        (obligation !== undefined && String(record.idObrigacao) !== String(obligation))) {
      fail('GOB_SCOPE_UNVERIFIED', 'O GOB retornou dados sem confirmação do vínculo com esta empresa.');
    }
    return record;
  }

  // Collection callers obtain this account via lookupAccount. Only the
  // sanitized document projection is returned to the collection worker.
  async function readRecordForAccount(client, entity, recordId, account, options) {
    const record = await fetchScopedRecord(client, entity, recordId, account, options);
    return { ...gobRecord(record, entity), attachmentsChecked: true, attachmentVersion: gobAttachmentVersion };
  }

  async function readRecordAttachments(client, panel, recordId, { signal } = {}) {
    if (typeof panel === 'string') panel = gobPanel(panel);
    const document = client?.document || client?.cnpj || '';
    if (!panel?.supported || !gobAllowsAttachments(panel.entity) || client?.active === false ||
        !/^\d{11}(?:\d{3})?$/.test(document) || typeof recordId !== 'string' || !gobSafeId.test(recordId)) throw missingAttachment();
    const { account } = await lookupAccount(document, signal);
    if (!account) throw missingAttachment();
    let record;
    try { record = await fetchScopedRecord(client, panel.entity, recordId, account, {signal, obligation:panel.obligation}); }
    catch (error) {
      if (error.code === 'GOB_SCOPE_UNVERIFIED') throw missingAttachment();
      throw error;
    }
    const verified = gobRecord(record, panel.entity);
    return { accountId: account.id, attachments: verified.attachments,
      ...(verified.attachments.length ? {} : { attachmentFields: gobAttachmentFields(record) }),
      ...(verified.obligation === undefined ? {} : { obligation: verified.obligation }) };
  }

  return Object.freeze({ configured: Boolean(requester.configured), lookupAccount, readEntity, readPanel, readRecordAttachments, readRecordForAccount,
    downloadAttachment: (ref, options) => requester.file(ref, options), plan: gobCollectionPlan });
}
