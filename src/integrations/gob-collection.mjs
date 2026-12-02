import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { normalizeGobSchedule } from '../clients/profile-fields.mjs';
import { saoPauloDate } from '../platform/employment.mjs';
import { createGobService } from './gob-service.mjs';
import { GobCollectionStore } from './gob-store.mjs';
import { readGobFileIndex } from './gob-file-index.mjs';
import { gobCatalog } from './gob-catalog.mjs';
import { gobAllowsAttachments } from './gob-attachments.mjs';
import { readGobScanPage } from './gob-scan-page.mjs';

const HOUR = 3_600_000;
const earlyDocumentAreas = ['CndFederal', 'CndEstadual', 'CndTrabalhista', 'CrfFgts', 'CDctfwebGuia'];
const localParts = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
function localInstant(day, time) {
  const desired = Date.parse(day + 'T' + time + ':00Z');
  let value = desired;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(localParts.formatToParts(new Date(value)).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    const represented = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
    const difference = desired - represented;
    value += difference;
    if (!difference) break;
  }
  return new Date(value);
}
export function nextGobRun(schedule, now = new Date()) {
  const config = normalizeGobSchedule(schedule);
  if (!config.enabled) return null;
  const interval = { hourly: HOUR, '6h': 6 * HOUR, '12h': 12 * HOUR }[config.frequency];
  if (interval) return new Date(now.getTime() + interval);
  const day = saoPauloDate(now);
  let next = localInstant(day, config.time);
  if (next <= now) next = localInstant(new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10), config.time);
  return next;
}
const failureCode = error => /^GOB_[A-Z_]{1,64}$/.test(error?.code || '') ? error.code : 'GOB_COLLECTION_FAILED';
const blockedSource = code => ['GOB_AUTH_FAILED', 'GOB_ACCESS_DENIED', 'GOB_RATE_LIMITED', 'GOB_BUSY', 'GOB_NOT_CONFIGURED'].includes(code);
const eligible = client => client && client.active !== false && /^\d{11}(?:\d{3})?$/.test(client.document || client.cnpj || '');
const companySummary = client => ({ id: client.id, name: client.name, document: client.document || client.cnpj || '' });
const phases = new Set(['schedule', 'claim', 'company', 'account', 'read', 'stage', 'publish', 'checkpoint', 'finish', 'section-failure', 'queue']);
function queueFailure(error, phase) {
  const code = typeof error?.code === 'string' && (/^(?:ER|GOB)_[A-Z_0-9]{1,70}$/.test(error.code)
    || ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'PROTOCOL_CONNECTION_LOST'].includes(error.code))
    ? error.code : 'GOB_COLLECTION_FAILED';
  return Object.assign(new Error('Falha ao acessar a fila de coleta GOB.'), { code, collectionPhase: phases.has(phase) ? phase : 'queue' });
}

function queueReserved(status) {
  return ['queued', 'running', 'waiting'].includes(status.status) ||
    (status.reason === 'documents' && ['paused', 'failed'].includes(status.status));
}

function validateCompany(configured, client) {
  if (!configured) throw new ApiError(503, 'GOB_NOT_CONFIGURED', 'A integração GOB não está configurada no servidor.');
  if (!eligible(client)) throw new ApiError(409, 'GOB_COLLECTION_DOCUMENT', 'A coleta exige uma empresa ativa com CPF ou CNPJ numérico.');
}

function scanPageProgress(progress, entity, page) {
  const previous = progress.scanSections?.[entity] || {};
  const detailChecks = page.detailChecks || 0, unverifiedRecords = page.unverifiedRecords || 0;
  const attachments = page.records.reduce((total, item) => total + item.attachments.length, 0);
  const section = { status: 'reading', records: (previous.records || 0) + page.records.length,
    detailChecks: (previous.detailChecks || 0) + detailChecks, attachments: (previous.attachments || 0) + attachments,
    unverifiedRecords: (previous.unverifiedRecords || 0) + unverifiedRecords, errorCode: previous.errorCode || page.firstErrorCode || null };
  return { ...progress, detailChecks: (progress.detailChecks || 0) + detailChecks,
    attachments: (progress.attachments || 0) + attachments, unverifiedRecords: (progress.unverifiedRecords || 0) + unverifiedRecords,
    scanSections: { ...progress.scanSections, [entity]: section } };
}

function advanceSection(progress, entity, scan, errorCode) {
  const { generation, expectedTotal, ...next } = progress;
  if (scan) {
    const section = progress.scanSections?.[entity] || { records: 0, detailChecks: 0, attachments: 0, unverifiedRecords: 0 };
    const status = errorCode ? 'failed' : section.unverifiedRecords ? 'partial' : 'completed';
    next.scanSections = { ...progress.scanSections, [entity]: { ...section, status, errorCode: errorCode || section.errorCode || null } };
    if (status === 'partial') next.failures++;
  }
  return { ...next, sectionIndex: next.sectionIndex + 1, offset: 0, failures: next.failures + Number(Boolean(errorCode)) };
}

export class GobCollectionService {
  constructor({ platformStore, clients, service = createGobService(), store, clock = () => new Date() } = {}) {
    this.clients = clients;
    this.service = service;
    this.store = store || new GobCollectionStore({ platformStore, clients, clock });
    this.clock = clock;
    this.stopped = false;
    this.controller = null;
    this.scanningClientId = null;
    this.accounts = new Map();
  }
  get configured() { return this.service.configured; }
  get documentPlan() {
    const steps = this.service.plan.filter(step => gobAllowsAttachments(step.entity));
    const byEntity = new Map(steps.map(step => [step.entity, step]));
    return [...earlyDocumentAreas.map(entity => byEntity.get(entity)).filter(Boolean),
      ...steps.filter(step => !earlyDocumentAreas.includes(step.entity))];
  }
  async controlScan(client, action, actorId) {
    validateCompany(this.configured, client);
    if (!['start','pause','resume'].includes(action)) throw new ApiError(400, 'GOB_SCAN_ACTION', 'Escolha uma ação válida para a varredura.');
    const reading = action === 'pause' && this.scanningClientId === client.id ? this.controller : null;
    const result = await this.store.controlScan(client, action, actorId);
    reading?.abort();
    return result;
  }
  initialize() { return this.store.initialize(); }
  async status(client) {
    const status = await this.store.status(client);
    const schedule = normalizeGobSchedule(client.gobSchedule);
    const reference = new Date(status.lastAttemptAt || status.lastCompletedAt || status.lastSuccessAt || NaN);
    const next = schedule.enabled && ['idle', 'completed', 'partial'].includes(status.status) && Number.isFinite(reference.getTime())
      ? nextGobRun(schedule, reference)?.toISOString() : status.nextRunAt;
    const sections = new Map((status.sections || []).map(section => [section.entity || section.panelId, section]));
    return { ...status, configured: this.configured, company: companySummary(client),
      status: this.configured ? status.status : 'not_configured', schedule,
      nextRunAt: schedule.enabled ? next : null,
      lastCompletedAt: status.lastCompletedAt || status.lastSuccessAt || null,
      lastError: status.errorCode || null,
      link: { document: client.document || client.cnpj || '', accountId: status.link?.accountId || status.accountId || null,
        verified: Boolean((status.link?.accountId || status.accountId) && status.link?.verified !== false) },
      progress: { ...status.progress, sectionsTotal: status.reason === 'documents' ? this.documentPlan.length : this.service.plan.length },
      sections: this.service.plan.map(({ entity, label }) => {
        const section = sections.get(entity) || {};
        return { ...section, entity, label, complete: Boolean(section.complete),
          status: section.errorCode ? (section.complete ? 'stale' : 'failed') : section.complete ? 'completed' : 'pending',
          collectedAt: section.collectedAt || section.lastSuccessAt || null, lastError: section.errorCode || null };
      }) };
  }
  listFiles(client, options) {
    return readGobFileIndex(this.store.platform, client, options);
  }
  async read(client, panel, options) {
    const snapshot = await this.store.read(client, panel, options);
    if (!snapshot) return null;
    const status = await this.status(client);
    return { ...snapshot, configured: this.configured, source: 'GOB', panel: { id: panel.id, label: panel.label },
      company: companySummary(client), cached: true, collectedAt: snapshot.queriedAt,
      stale: snapshot.stale || Boolean(status.lastError && Date.parse(status.lastAttemptAt) > Date.parse(snapshot.queriedAt)),
      message: snapshot.total ? 'Dados coletados no GOB e vinculados a esta empresa.' : 'Nenhum registro foi retornado pelo GOB para esta consulta. Isso não confirma regularidade fiscal.',
      ...(panel.account ? { catalog: gobCatalog.filter(item => !item.account).map(({ id, label, supported }) => ({ id, label, supported })) } : {}),
      collection: { status: status.status, lastAttemptAt: status.lastAttemptAt || null,
        lastCompletedAt: status.lastCompletedAt, lastError: status.lastError || status.errorCode || null } };
  }
  async request(client, { reason = 'manual', actorId, requireSchedule = false } = {}) {
    validateCompany(this.configured, client);
    const config = normalizeGobSchedule(client.gobSchedule);
    if (reason === 'open' && (!config.enabled || !config.onOpen)) return { queued: false };
    const status = await this.store.status(client);
    if (queueReserved(status)) return { queued: false };
    const lastAttempt = Date.parse(status.lastAttemptAt || '');
    const elapsed = this.clock().getTime() - lastAttempt;
    if (reason === 'open' && Number.isFinite(lastAttempt) && elapsed < HOUR) return { queued: false };
    if (reason === 'manual' && Number.isFinite(lastAttempt) && elapsed < 60_000) throw new ApiError(429, 'GOB_COLLECTION_COOLDOWN', 'Aguarde um minuto entre solicitações de coleta.');
    return this.store.enqueue(client, { reason, actorId, force: true, requireSchedule });
  }
  async schedule() {
    if (!this.configured || this.stopped) return;
    const now = this.clock();
    for (const client of await this.store.listCandidates()) {
      if (!eligible(client) || !normalizeGobSchedule(client.gobSchedule).enabled) continue;
      const status = await this.store.status(client);
      if (queueReserved(status)) continue;
      if (status.status === 'failed' && (Number(status.failures || 0) < 6 || Date.parse(status.nextRunAt) > now.getTime())) continue;
      const reference = new Date(status.lastAttemptAt || status.lastCompletedAt || status.lastSuccessAt || NaN);
      const expected = Number.isFinite(reference.getTime()) ? nextGobRun(client.gobSchedule, reference) : null;
      const recover = status.status === 'failed' && Number(status.failures || 0) >= 6 && Date.parse(status.nextRunAt) <= now.getTime();
      if (!status.lastAttemptAt || !expected || expected <= now || recover) {
        await this.store.enqueue(client, { reason: 'schedule', force: true });
      }
    }
  }
  async account(client, signal, refresh) {
    const document = client.document || client.cnpj;
    const cached = this.accounts.get(client.id);
    if (!refresh && cached?.document === document && cached.expires > this.clock().getTime()) return cached.account;
    const found = await this.service.lookupAccount(document, signal);
    if (!found.account) throw new ApiError(409, found.status === 'ambiguous' ? 'GOB_ACCOUNT_AMBIGUOUS' : 'GOB_ACCOUNT_UNMATCHED',
      'Não foi possível confirmar um cadastro único do GOB para este documento.');
    this.accounts.set(client.id, { account: found.account, document, expires: this.clock().getTime() + 5 * 60_000 });
    return found.account;
  }
  async processOne() {
    if (!this.configured || this.stopped) return false;
    let job;
    try { job = await this.store.claim(); } catch (error) { throw queueFailure(error, 'claim'); }
    if (!job) return false;
    const controller = this.controller = new AbortController();
    let progress = { sectionIndex: 0, offset: 0, failures: 0, ...(job.progress || {}) };
    const scan = job.reason === 'documents';
    this.scanningClientId = scan ? job.clientId : null;
    const plan = scan ? this.documentPlan : this.service.plan;
    let step = plan[progress.sectionIndex];
    let phase = 'company';
    try {
      const client = await this.clients.get(job.clientId);
      if (!eligible(client) || (client.document || client.cnpj) !== job.document) {
        phase = 'finish';
        await this.store.finish(job, { state: 'failed', delayMs: 24 * HOUR, errorCode: 'GOB_COMPANY_CHANGED' });
        return true;
      }
      let account;
      if (step || scan) {
        phase = 'account';
        // A long scan or a paused scan can cross an account reassignment. Confirm even before finalizing.
        account = await this.account(client, controller.signal, scan);
        if (scan && progress.accountId !== account.id) {
          progress = { sectionIndex: 0, offset: 0, failures: 0, accountId: account.id, recordsCollected: 0,
            detailChecks: 0, attachments: 0, unverifiedRecords: 0, scanSections: {} };
          if (!await this.store.heartbeat(job, progress)) return true;
          step = plan[0];
        } else if (progress.accountId && progress.accountId !== account.id) {
          progress = { ...progress, offset: 0, expectedTotal: null, generation: null };
        }
      }
      if (!step) {
        phase = 'finish';
        const next = nextGobRun(client.gobSchedule, this.clock());
        await this.store.finish(job, { state: progress.failures ? 'partial' : 'completed',
          delayMs: next ? Math.max(60_000, next - this.clock()) : 24 * HOUR });
        return true;
      }
      progress = { ...progress, accountId: account.id, generation: progress.generation || randomUUID() };
      job.progress = progress;
      phase = 'read';
      const options = { offset: progress.offset, signal: controller.signal };
      const page = scan ? await readGobScanPage(this.service, client, step, account, options)
        : await this.service.readEntity(client, step.entity, account, { ...options, limit: 100 });
      if (this.stopped || controller.signal.aborted) {
        await this.store.heartbeat(job, progress, 1000);
        return true;
      }
      if (!Number.isSafeInteger(page.total) || page.total < 0 || !Array.isArray(page.records) ||
        (progress.offset && page.total !== progress.expectedTotal) ||
        (!page.records.length && progress.offset < page.total) || progress.offset + page.records.length > page.total) {
        throw new ApiError(502, 'GOB_INCOMPLETE_PAGE', 'A fonte mudou durante a coleta ou retornou uma página incompleta.');
      }
      phase = 'stage';
      if (!await this.store.stagePage(job, step.entity, { ...page, offset: progress.offset, generation: progress.generation }, account)) return true;
      if (scan) progress = scanPageProgress(progress, step.entity, page);
      progress = { ...progress, offset: progress.offset + page.records.length, expectedTotal: page.total,
        recordsCollected: Number(progress.recordsCollected || 0) + page.records.length };
      if (progress.offset >= page.total) {
        phase = 'publish';
        const published = await this.store.completeSection(job, step.entity, { generation: progress.generation, total: page.total,
          queriedAt: page.queriedAt, accountId: account.id });
        if (!published) throw new ApiError(502, 'GOB_INCOMPLETE_PAGE', 'Não foi possível confirmar todos os registros da consulta.');
        progress = advanceSection(progress, step.entity, scan);
      }
      phase = 'checkpoint';
      await this.store.heartbeat(job, progress, 500);
    } catch (error) {
      if (this.stopped || controller.signal.aborted || error?.code === 'GOB_ABORTED') {
        await this.store.heartbeat(job, progress, 1000);
        return true;
      }
      // An internal/database failure must retain the exact cursor. In
      // particular, a failed terminal UPDATE must never advance past the plan.
      if ((!step && phase !== 'account') || !(error instanceof ApiError)) {
        try { await this.store.heartbeat(job, progress, 15_000); } catch {}
        throw queueFailure(error, phase);
      }
      const code = failureCode(error);
      // During the provider client's global 403 cooldown no request reached the source.
      if (scan && code === 'GOB_ACCESS_DENIED' && Number.isFinite(error.retryAfterMs) && error.retryAfterMs > 0) {
        await this.store.heartbeat(job, progress, error.retryAfterMs + 1000);
        return true;
      }
      const deniedSection = scan && phase === 'read' && code === 'GOB_ACCESS_DENIED';
      if ((blockedSource(code) && !deniedSection) || ['GOB_ACCOUNT_UNMATCHED', 'GOB_ACCOUNT_AMBIGUOUS'].includes(code) ||
          (scan && (phase === 'account' || ['GOB_TIMEOUT', 'GOB_UNAVAILABLE'].includes(code)))) {
        try {
          if (scan && !await this.store.heartbeat(job, progress)) return true;
          await this.store.finish(job, { state: 'failed', delayMs: Math.min(24, 2 ** Math.min(Number(job.failures || 0), 5)) * HOUR, errorCode: code });
        } catch (failure) { throw queueFailure(failure, 'finish'); }
      } else {
        try { if (step) await this.store.failSection(job, step.entity, code); }
        catch (failure) { throw queueFailure(failure, 'section-failure'); }
        progress = advanceSection(progress, step.entity, scan, code);
        await this.store.heartbeat(job, progress, deniedSection ? 61_000 : 500);
      }
    } finally {
      if (this.controller === controller) {
        this.controller = null;
        this.scanningClientId = null;
      }
    }
    return true;
  }
  stop() { this.stopped = true; this.controller?.abort(); }
}

export function startGobCollection(collection, logger = console) {
  let stopped = false, timer, inFlight, lastSchedule = 0;
  async function tick() {
    let delay = 15_000;
    let phase = 'schedule';
    try {
      if (Date.now() - lastSchedule >= 60_000) { await collection.schedule(); lastSchedule = Date.now(); }
      phase = 'queue';
      if (!stopped && await collection.processOne()) delay = 600;
    } catch (error) {
      const failure = queueFailure(error, error?.collectionPhase || phase);
      logger.error('Falha ao acessar a fila de coleta GOB.', { code: failure.code, phase: failure.collectionPhase });
    }
    if (!stopped) timer = setTimeout(start, delay).unref();
  }
  function start() { inFlight = tick(); }
  start();
  return async () => { stopped = true; clearTimeout(timer); collection.stop(); await inFlight; };
}
