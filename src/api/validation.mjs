import { createHash } from 'node:crypto';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const CNPJ = /^\d{14}$/;
const NSU = /^(0|[1-9]\d{0,14})$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SOURCES = new Set(['NFE', 'NFSE', 'NFCE', 'CTE']);
export const CONSULTATION_CATEGORIES = Object.freeze({ CND: 'cnds', TRIB: 'tributarias', TRAB: 'trabalhistas', CONT: 'contabeis' });
const AGENT_SOURCES = new Set([...SOURCES, ...Object.keys(CONSULTATION_CATEGORIES)]);
const STATUSES = new Set(['active', 'cancelled', 'substituted', 'unknown']);
const EVENTS = new Set(['issued', 'cancelled', 'substituted', 'other']);

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function required(value, condition, field) {
  if (!condition) throw new ApiError(400, 'INVALID_INPUT', `Campo inválido: ${field}`);
  return value;
}

export function validateBatch(body, { centralAdn = false } = {}) {
  required(body, body && typeof body === 'object' && !Array.isArray(body), 'body');
  const batchId = required(body.batchId, typeof body.batchId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(body.batchId), 'batchId');
  const companyCnpj = required(body.companyCnpj, CNPJ.test(body.companyCnpj), 'companyCnpj');
  const source = required(body.source, SOURCES.has(body.source), 'source');
  const firstNsu = required(body.firstNsu, NSU.test(body.firstNsu), 'firstNsu');
  const lastNsu = required(body.lastNsu, NSU.test(body.lastNsu) && BigInt(body.lastNsu) >= BigInt(firstNsu), 'lastNsu');
  required(body.documents, Array.isArray(body.documents) && body.documents.length > 0 && body.documents.length <= (centralAdn ? 50 : 20), 'documents');
  required(body.documents, BigInt(lastNsu) - BigInt(firstNsu) + 1n === BigInt(body.documents.length), 'documents (intervalo NSU incompleto)');

  const documents = body.documents.map((entry, index) => {
    required(entry, entry && typeof entry === 'object' && !Array.isArray(entry), `documents[${index}]`);
    const allowed = new Set(['nsu', 'documentKey', 'number', 'issuedAt', 'competence', 'providerCnpj', 'recipientCnpj', 'amountCents', 'status', 'municipalityCode', 'eventType']);
    if (source === 'NFSE') allowed.add('intermediaryCnpj');
    const review = centralAdn && source === 'NFSE' && entry.eventType === 'unverified';
    if (review) {
      allowed.add('reviewReason');
      allowed.add('reviewHash');
    }
    required(entry, Object.keys(entry).every(key => allowed.has(key)), `documents[${index}] (somente metadados; XML não é aceito)`);
    const nsu = required(entry.nsu, NSU.test(entry.nsu) && BigInt(entry.nsu) >= BigInt(firstNsu) && BigInt(entry.nsu) <= BigInt(lastNsu), `documents[${index}].nsu`);
    const documentKey = required(entry.documentKey, typeof entry.documentKey === 'string' && (source === 'NFSE' ? /^\d{50}$/ : /^\d{44}$/).test(entry.documentKey), `documents[${index}].documentKey`);
    if (source === 'CTE') required(documentKey, documentKey.slice(20, 22) === '57', 'CT-e modelo 57');
    if (source === 'NFCE') required(documentKey, documentKey.slice(20, 22) === '65', 'NFC-e modelo 65');
    const eventType = required(entry.eventType, (review || EVENTS.has(entry.eventType)), `documents[${index}].eventType`);
    // Distribution can deliver a cancellation event before the full invoice.
    // Keep its NSU and key, but never invent the invoice's number or amount.
    if (eventType !== 'issued') {
      const eventFields = ['nsu', 'documentKey', 'eventType', 'status'];
      if (review) {
        eventFields.push('reviewReason', 'reviewHash');
        required(entry.reviewReason, typeof entry.reviewReason === 'string' && entry.reviewReason.length > 0 && entry.reviewReason.length <= 220, 'motivo de conferência ADN');
        required(entry.reviewHash, typeof entry.reviewHash === 'string' && SHA256.test(entry.reviewHash), 'hash do evento ADN');
      }
      required(entry, Object.keys(entry).every(key => eventFields.includes(key)), `documents[${index}] (evento sem dados da nota)`);
      const status = eventType === 'cancelled' ? 'cancelled' : eventType === 'substituted' ? 'substituted' : 'unknown';
      required(entry, entry.status === undefined || entry.status === status, `documents[${index}].status`);
      const normalized = { nsu, documentKey, number: null, issuedAt: null, competence: null, providerCnpj: null, recipientCnpj: null, amountCents: null, status, municipalityCode: null, eventType,
        ...(review ? { reviewReason: entry.reviewReason, reviewHash: entry.reviewHash } : {}) };
      return { ...normalized, metadataSha256: sha256(JSON.stringify(normalized)) };
    }
    const number = required(entry.number, typeof entry.number === 'string' && /^\d{1,30}$/.test(entry.number), `documents[${index}].number`);
    const issuedAt = required(entry.issuedAt, typeof entry.issuedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(entry.issuedAt) && !Number.isNaN(Date.parse(entry.issuedAt)), `documents[${index}].issuedAt`);
    const competence = required(entry.competence, typeof entry.competence === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(entry.competence), `documents[${index}].competence`);
    const party = (value, name) => required(value, value === null || (typeof value === 'string' && /^(\d{11}|\d{14})$/.test(value)), `documents[${index}].${name}`);
    const providerCnpj = party(entry.providerCnpj, 'providerCnpj');
    const recipientCnpj = party(entry.recipientCnpj, 'recipientCnpj');
    const intermediaryCnpj = party(entry.intermediaryCnpj ?? null, 'intermediaryCnpj');
    required(entry, [providerCnpj, recipientCnpj, intermediaryCnpj].includes(companyCnpj), `documents[${index}] (empresa fora da nota)`);
    const amountCents = required(entry.amountCents, Number.isSafeInteger(entry.amountCents) && entry.amountCents >= 0, `documents[${index}].amountCents`);
    const status = required(entry.status, STATUSES.has(entry.status), `documents[${index}].status`);
    const municipalityCode = required(entry.municipalityCode, entry.municipalityCode === null || (typeof entry.municipalityCode === 'string' && /^\d{7}$/.test(entry.municipalityCode)), `documents[${index}].municipalityCode`);
    const normalized = { nsu, documentKey, number, issuedAt, competence, providerCnpj, recipientCnpj, amountCents, status, municipalityCode, eventType,
      ...(intermediaryCnpj ? { intermediaryCnpj } : {}) };
    return { ...normalized, metadataSha256: sha256(JSON.stringify(normalized)) };
  });
  const nsus = new Set(documents.map(item => item.nsu));
  required(nsus, nsus.size === documents.length, 'documents (NSU duplicado)');
  for (let nsu = BigInt(firstNsu); nsu <= BigInt(lastNsu); nsu++) {
    required(nsus, nsus.has(nsu.toString()), 'documents (lacuna de NSU)');
  }
  return { batchId, companyCnpj, source, firstNsu, lastNsu, documents };
}

export function validateHeartbeat(body) {
  required(body, body && typeof body === 'object' && !Array.isArray(body), 'body');
  const hostname = required(body.hostname, typeof body.hostname === 'string' && body.hostname.length >= 1 && body.hostname.length <= 100, 'hostname');
  const version = required(body.version, typeof body.version === 'string' && body.version.length >= 1 && body.version.length <= 30, 'version');
  const queuedBatches = required(body.queuedBatches, Number.isSafeInteger(body.queuedBatches) && body.queuedBatches >= 0 && body.queuedBatches <= 1_000_000, 'queuedBatches');
  if (body.processUptimeSeconds === undefined) return { hostname, version, queuedBatches };
  const processUptimeSeconds = required(body.processUptimeSeconds,
    Number.isSafeInteger(body.processUptimeSeconds) && body.processUptimeSeconds >= 0, 'processUptimeSeconds');
  return { hostname, version, queuedBatches, processUptimeSeconds };
}

export function validateConfig(agents, jobs) {
  if (!Array.isArray(agents) || !agents.length || !Array.isArray(jobs)) throw new Error('AGENT_TOKENS_JSON e COLLECTOR_JOBS_JSON inválidos');
  const ids = new Set();
  const hashes = new Set();
  for (const agent of agents) {
    if (!agent || !/^[a-zA-Z0-9_-]{2,64}$/.test(agent.id) || !SHA256.test(agent.tokenSha256) || !Array.isArray(agent.companies) || !agent.companies.every(x => CNPJ.test(x)) || !Array.isArray(agent.sources) || !agent.sources.every(x => AGENT_SOURCES.has(x)) || ids.has(agent.id) || hashes.has(agent.tokenSha256)) throw new Error('Configuração de agente inválida ou token duplicado');
    ids.add(agent.id);
    hashes.add(agent.tokenSha256);
  }
  for (const job of jobs) {
    if (!job || !/^[a-zA-Z0-9_-]{2,64}$/.test(job.id) || !CNPJ.test(job.companyCnpj) || !AGENT_SOURCES.has(job.source) || !NSU.test(job.startNsu) || typeof job.enabled !== 'boolean') throw new Error('Configuração de tarefa inválida');
  }
  const pairs = jobs.map(job => `${job.companyCnpj}:${job.source}`);
  if (new Set(pairs).size !== pairs.length) throw new Error('Tarefas duplicadas para CNPJ/fonte');
}

export function validateConsultationSnapshot(input) {
  const check = (condition, label) => required(null, condition, label);
  const text = (value, max, label) => {
    check(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max, label);
    return value.trim();
  };
  check(input && typeof input === 'object' && !Array.isArray(input), 'consulta');
  check(typeof input.companyCnpj === 'string' && CNPJ.test(input.companyCnpj), 'CNPJ');
  check(Object.values(CONSULTATION_CATEGORIES).includes(input.category), 'categoria');
  const source = text(input.source, 160, 'fonte');
  const stamp = input.collectedAt;
  const time = typeof stamp === 'string' ? Date.parse(stamp) : NaN;
  check(typeof stamp === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(stamp)
    && Number.isFinite(time) && new Date(time).toISOString() === (stamp.length === 20 ? stamp.slice(0, -1) + '.000Z' : stamp)
    && stamp >= '1000' && time <= Date.now() + 300_000, 'data da consulta UTC');
  check(input.complete === true, 'consulta completa');
  check(Array.isArray(input.items) && input.items.length <= 500, 'registros');
  const ids = new Set();
  const items = input.items.map(record => {
    check(record && typeof record === 'object', 'registro');
    const id = text(record.id, 128, 'identificação do registro');
    check(!ids.has(id), 'identificação duplicada');
    ids.add(id);
    let due = null;
    if (record.due != null) {
      check(typeof record.due === 'string', 'validade ou prazo');
      const date = new Date(record.due + 'T00:00:00Z');
      check(/^\d{4}-\d{2}-\d{2}$/.test(record.due) && Number.isFinite(+date)
        && date.toISOString().startsWith(record.due + 'T'), 'validade ou prazo');
      due = record.due;
    }
    return { id, title: text(record.title, 200, 'título'), statusLabel: text(record.statusLabel, 100, 'situação da fonte'),
      issuer: record.issuer == null ? null : text(record.issuer, 160, 'emissor'),
      note: record.note == null ? null : text(record.note, 1500, 'observação'), due };
  }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return { companyCnpj: input.companyCnpj, category: input.category, source, collectedAt: new Date(time).toISOString(), complete: true, items };
}
