import { createHash } from 'node:crypto';
import { CTE_PARTIES } from '../api/cte-parties.mjs';
import { ApiError } from '../api/validation.mjs';

export const QUESTOR_PROVIDERS = new Set(['desktop', 'zen', 'zen_legacy']);
export const QUESTOR_MODELS = new Set(['NFE', 'NFCE', 'CTE', 'NFSE']);
const parties = /^(?:\d{11}|\d{14})$/;
const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const dateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const statuses = new Set(['active', 'cancelled', 'substituted', 'unknown']);
const events = new Set(['issued', 'cancelled', 'substituted', 'other']);
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const check = (condition, field) => { if (!condition) throw new ApiError(400, 'INVALID_QUESTOR_INPUT', 'Revise o campo da coleta Questor: ' + field + '.'); };
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 160 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
const validCursor = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(value);
const party = value => value === null || (typeof value === 'string' && parties.test(value));
const validDay = value => Number.isFinite(Date.parse(value.slice(0, 10) + 'T00:00:00Z')) && new Date(value.slice(0, 10) + 'T00:00:00Z').toISOString().slice(0, 10) === value.slice(0, 10);

export function validateQuestorDocument(input, { companyCnpj, source, provider }) {
  check(object(input) && /^\d{14}$/.test(companyCnpj) && QUESTOR_MODELS.has(source) && QUESTOR_PROVIDERS.has(provider), 'documento');
  const allowed = new Set(['integrationRecordId', 'providerDocumentId', 'documentKey', 'number', 'issuedAt', 'competence', 'providerCnpj', 'recipientCnpj', 'intermediaryCnpj', 'amountCents', 'status', 'municipalityCode', 'eventType']);
  if (provider === 'zen_legacy' && source === 'CTE' && input.eventType === 'issued') {
    for (const { field } of CTE_PARTIES) allowed.add(field);
  }
  check(Object.keys(input).every(key => allowed.has(key)), 'somente metadados');
  check(identifier(input.integrationRecordId), 'integrationRecordId');
  check(input.providerDocumentId === undefined || identifier(input.providerDocumentId), 'providerDocumentId');
  check(events.has(input.eventType) && statuses.has(input.status), 'evento e situação');
  const local = source === 'NFSE' && input.documentKey === null;
  if (local) {
    check(identifier(input.providerDocumentId), 'identificador municipal na origem');
    check(typeof input.providerCnpj === 'string' && /^\d{14}$/.test(input.providerCnpj), 'prestador da NFS-e municipal');
    check(typeof input.municipalityCode === 'string' && /^\d{7}$/.test(input.municipalityCode), 'município da NFS-e municipal');
  } else {
    check(typeof input.documentKey === 'string' && (source === 'NFSE' ? /^\d{50}$/ : /^\d{44}$/).test(input.documentKey), 'chave fiscal');
    if (source !== 'NFSE') check(input.documentKey.slice(20, 22) === { NFE: '55', NFCE: '65', CTE: '57' }[source], 'modelo da chave fiscal');
  }
  const identity = { integrationRecordId: input.integrationRecordId, documentKey: input.documentKey,
    ...(input.providerDocumentId === undefined ? {} : { providerDocumentId: input.providerDocumentId }) };
  if (input.eventType !== 'issued') {
    const fields = ['integrationRecordId', 'providerDocumentId', 'documentKey', 'eventType', 'status', ...(local ? ['providerCnpj', 'municipalityCode'] : [])];
    check(Object.keys(input).every(key => fields.includes(key)), 'evento sem dados da nota');
    check(input.status === ({ cancelled: 'cancelled', substituted: 'substituted', other: 'unknown' }[input.eventType]), 'situação do evento');
    return { ...identity, ...(local ? { providerCnpj: input.providerCnpj, municipalityCode: input.municipalityCode } : {}), eventType: input.eventType, status: input.status };
  }
  check(typeof input.number === 'string' && /^\d{1,30}$/.test(input.number), 'número');
  check(typeof input.issuedAt === 'string' && dateTime.test(input.issuedAt) && Number.isFinite(Date.parse(input.issuedAt)) && validDay(input.issuedAt), 'emissão');
  check(typeof input.competence === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(input.competence), 'competência');
  check(party(input.providerCnpj) && party(input.recipientCnpj) && party(input.intermediaryCnpj ?? null), 'participantes');
  if (source !== 'NFSE') check(typeof input.providerCnpj === 'string' && input.documentKey.slice(6, 20) === input.providerCnpj.padStart(14, '0'), 'emitente da chave fiscal');
  check(source === 'NFSE' || input.intermediaryCnpj === undefined, 'intermediário');
  const transportParties = {};
  if (source === 'CTE') for (const { field } of CTE_PARTIES) {
    if (input[field] === undefined) continue;
    check(typeof input[field] === 'string' && parties.test(input[field]), field);
    transportParties[field] = input[field];
  }
  check([input.providerCnpj, input.recipientCnpj, input.intermediaryCnpj, ...Object.values(transportParties)].includes(companyCnpj), 'CNPJ consultado fora da nota');
  check(Number.isSafeInteger(input.amountCents) && input.amountCents >= 0, 'valor');
  check(input.municipalityCode === null || (typeof input.municipalityCode === 'string' && /^\d{7}$/.test(input.municipalityCode)), 'município');
  return { ...identity, number: input.number, issuedAt: new Date(input.issuedAt).toISOString(), competence: input.competence,
    providerCnpj: input.providerCnpj, recipientCnpj: input.recipientCnpj, ...transportParties,
    ...(input.intermediaryCnpj ? { intermediaryCnpj: input.intermediaryCnpj } : {}), amountCents: input.amountCents,
    status: input.status, municipalityCode: input.municipalityCode, eventType: 'issued' };
}

export function validateQuestorBatch(input) {
  check(object(input), 'lote');
  const allowed = new Set(['batchId', 'companyCnpj', 'source', 'provider', 'cursorBefore', 'cursorAfter', 'observedAt', 'complete', 'documents']);
  check(Object.keys(input).every(key => allowed.has(key)), 'somente metadados do lote');
  check(typeof input.batchId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(input.batchId), 'batchId');
  check(typeof input.companyCnpj === 'string' && /^\d{14}$/.test(input.companyCnpj), 'CNPJ');
  check(QUESTOR_MODELS.has(input.source) && QUESTOR_PROVIDERS.has(input.provider), 'fonte');
  check(input.cursorBefore === null || validCursor(input.cursorBefore), 'cursor anterior');
  check(validCursor(input.cursorAfter), 'cursor seguinte');
  check(input.cursorAfter !== input.cursorBefore, 'avanço do cursor');
  check(typeof input.observedAt === 'string' && utc.test(input.observedAt) && Number.isFinite(Date.parse(input.observedAt)) && validDay(input.observedAt), 'data da consulta');
  check(typeof input.complete === 'boolean', 'fim da consulta');
  check(Array.isArray(input.documents) && input.documents.length <= 100, 'documentos');
  check(Buffer.byteLength(JSON.stringify(input)) <= 1_000_000, 'tamanho do lote');
  const documents = input.documents.map(document => validateQuestorDocument(document, input));
  check(new Set(documents.map(document => document.integrationRecordId)).size === documents.length, 'identificadores repetidos');
  return { batchId: input.batchId, companyCnpj: input.companyCnpj, source: input.source, provider: input.provider,
    cursorBefore: input.cursorBefore, cursorAfter: input.cursorAfter, observedAt: new Date(input.observedAt).toISOString(), complete: input.complete, documents };
}

export function questorDocumentKey(document, { companyCnpj, source, provider }) {
  if (document.documentKey) return document.documentKey;
  check(source === 'NFSE' && identifier(document.providerDocumentId) && /^\d{14}$/.test(document.providerCnpj || '') && /^\d{7}$/.test(document.municipalityCode || ''), 'identidade municipal');
  return 'QNFSE_' + hash([provider, companyCnpj, document.providerCnpj, document.municipalityCode, document.providerDocumentId]);
}

export const questorDigest = hash;

export function questorDocumentPresentation(record) {
  const key = record.documentKey ?? record.localReference ?? record.document_key;
  return typeof key === 'string' && /^QNFSE_[a-f\d]{64}$/.test(key)
    ? { ...record, documentKey: null, localReference: key, nationalKeyAvailable: false }
    : { ...record, documentKey: key, nationalKeyAvailable: true };
}
