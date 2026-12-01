import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { normalizeGobSchedule } from '../clients/profile-fields.mjs';
import { saoPauloDate } from '../platform/employment.mjs';
import { createGobService } from './gob-service.mjs';
import { GobCollectionStore } from './gob-store.mjs';
import { readGobFileIndex } from './gob-file-index.mjs';
import { gobCatalog } from './gob-catalog.mjs';

const HOUR = 3_600_000;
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

export class GobCollectionService {
  constructor({ platformStore, clients, service = createGobService(), store, clock = () => new Date() } = {}) {
    this.clients = clients;
    this.service = service;
    this.store = store || new GobCollectionStore({ platformStore, clients, clock });
    this.clock = clock;
    this.stopped = false;
    this.controller = null;
    this.accounts = new Map();
  }
  get configured() { return this.service.configured; }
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
      progress: { ...status.progress, sectionsTotal: this.service.plan.length },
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
  async request(client, { reason = 'manual', actorId } = {}) {
    if (!this.configured) throw new ApiError(503, 'GOB_NOT_CONFIGURED', 'A integração GOB não está configurada no servidor.');
    if (!eligible(client)) throw new ApiError(409, 'GOB_COLLECTION_DOCUMENT', 'A coleta exige uma empresa ativa com CPF ou CNPJ numérico.');
    const config = normalizeGobSchedule(client.gobSchedule);
    if (reason === 'open' && (!config.enabled || !config.onOpen)) return { queued: false };
    const status = await this.store.status(client);
    if (['queued', 'running', 'waiting'].includes(status.status)) return { queued: false };
    const lastAttempt = Date.parse(status.lastAttemptAt || '');
    const elapsed = this.clock().getTime() - lastAttempt;
    if (reason === 'open' && Number.isFinite(lastAttempt) && elapsed < HOUR) return { queued: false };
    if (reason === 'manual' && Number.isFinite(lastAttempt) && elapsed < 60_000) throw new ApiError(429, 'GOB_COLLECTION_COOLDOWN', 'Aguarde um minuto entre solicitações de coleta.');
    return this.store.enqueue(client, { reason, actorId, force: true });
  }
  async schedule() {
    if (!this.configured || this.stopped) return;
    const now = this.clock();
    for (const client of await this.store.listCandidates()) {
      if (!eligible(client) || !normalizeGobSchedule(client.gobSchedule).enabled) continue;
      const status = await this.store.status(client);
      if (['queued', 'running', 'waiting'].includes(status.status)) continue;
      if (status.status === 'failed' && (Number(status.failures || 0) < 6 || Date.parse(status.nextRunAt) > now.getTime())) continue;
      const reference = new Date(status.lastAttemptAt || status.lastCompletedAt || status.lastSuccessAt || NaN);
      const expected = Number.isFinite(reference.getTime()) ? nextGobRun(client.gobSchedule, reference) : null;
      const recover = status.status === 'failed' && Number(status.failures || 0) >= 6 && Date.parse(status.nextRunAt) <= now.getTime();
      if (!status.lastAttemptAt || !expected || expected <= now || recover) {
        await this.store.enqueue(client, { reason: 'schedule', force: true });
      }
    }
  }
  async account(client, signal) {
    const document = client.document || client.cnpj;
    const cached = this.accounts.get(client.id);
    if (cached?.document === document && cached.expires > this.clock().getTime()) return cached.account;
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
    const step = this.service.plan[progress.sectionIndex];
    let phase = 'company';
    try {
      const client = await this.clients.get(job.clientId);
      if (!eligible(client) || (client.document || client.cnpj) !== job.document) {
        phase = 'finish';
        await this.store.finish(job, { state: 'failed', delayMs: 24 * HOUR, errorCode: 'GOB_COMPANY_CHANGED' });
        return true;
      }
      if (!step) {
        phase = 'finish';
        const next = nextGobRun(client.gobSchedule, this.clock());
        await this.store.finish(job, { state: progress.failures ? 'partial' : 'completed',
          delayMs: next ? Math.max(60_000, next - this.clock()) : 24 * HOUR });
        return true;
      }
      phase = 'account';
      const account = await this.account(client, controller.signal);
      if (progress.accountId && progress.accountId !== account.id) {
        progress = { ...progress, offset: 0, expectedTotal: null, generation: null };
      }
      progress = { ...progress, accountId: account.id, generation: progress.generation || randomUUID() };
      job.progress = progress;
      phase = 'read';
      const page = await this.service.readEntity(client, step.entity, account, { offset: progress.offset, limit: 100, signal: controller.signal });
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
      progress = { ...progress, offset: progress.offset + page.records.length, expectedTotal: page.total,
        recordsCollected: Number(progress.recordsCollected || 0) + page.records.length };
      if (progress.offset >= page.total) {
        phase = 'publish';
        const published = await this.store.completeSection(job, step.entity, { generation: progress.generation, total: page.total,
          queriedAt: page.queriedAt, accountId: account.id });
        if (!published) throw new ApiError(502, 'GOB_INCOMPLETE_PAGE', 'Não foi possível confirmar todos os registros da consulta.');
        progress = { sectionIndex: progress.sectionIndex + 1, offset: 0, failures: progress.failures,
          recordsCollected: progress.recordsCollected, accountId: account.id };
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
      if (!step || !(error instanceof ApiError)) {
        try { await this.store.heartbeat(job, progress, 15_000); } catch {}
        throw queueFailure(error, phase);
      }
      const code = failureCode(error);
      if (blockedSource(code) || ['GOB_ACCOUNT_UNMATCHED', 'GOB_ACCOUNT_AMBIGUOUS'].includes(code)) {
        try { await this.store.finish(job, { state: 'failed', delayMs: Math.min(24, 2 ** Math.min(Number(job.failures || 0), 5)) * HOUR, errorCode: code }); }
        catch (failure) { throw queueFailure(failure, 'finish'); }
      } else {
        try { if (step) await this.store.failSection(job, step.entity, code); }
        catch (failure) { throw queueFailure(failure, 'section-failure'); }
        progress = { sectionIndex: progress.sectionIndex + 1, offset: 0, failures: Number(progress.failures || 0) + 1,
          recordsCollected: progress.recordsCollected, accountId: progress.accountId };
        await this.store.heartbeat(job, progress, 500);
      }
    } finally { if (this.controller === controller) this.controller = null; }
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
