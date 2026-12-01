import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { ApiError, CONSULTATION_CATEGORIES, sha256, validateBatch, validateHeartbeat, validateConfig, validateConsultationSnapshot } from './validation.mjs';
import { createCertificateDecoys } from './certificate-decoys.mjs';
import { serveStatic } from './static.mjs';
import { isZenProfile } from '../integrations/agent-profiles.mjs';
import { scheduleAgentJob } from '../clients/agent-schedule.mjs';

const MAX_BODY_BYTES = 1_000_000;

function send(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(payload));
}

async function readJson(req) {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(req.headers['content-type'] || '')) throw new ApiError(415, 'CONTENT_TYPE', 'Use application/json');
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) throw new ApiError(413, 'BODY_TOO_LARGE', 'Lote acima de 1 MB');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApiError(400, 'INVALID_JSON', 'JSON inválido'); }
}

async function resolveAgent(req, agents, agentRegistry, agentPackages) {
  const match = /^Bearer ([A-Za-z0-9._~-]{32,256})$/.exec(req.headers.authorization || '');
  if (!match) throw new ApiError(401, 'UNAUTHORIZED', 'Credencial do agente ausente');
  const hash = sha256(match[1]);
  if (agentRegistry) {
    const agent = await agentRegistry.findAgentByTokenHash(hash) || await agentPackages?.findByInstallationHash(hash);
    if (!agent || !agent.active) throw new ApiError(401, 'UNAUTHORIZED', 'Credencial do agente inválida');
    return { ...agent, id: agent.id ?? agent._id };
  }
  const actual = Buffer.from(hash, 'hex');
  let found;
  for (const agent of agents) {
    const expected = Buffer.from(agent.tokenSha256, 'hex');
    if (timingSafeEqual(actual, expected)) found = agent;
  }
  if (!found) throw new ApiError(401, 'UNAUTHORIZED', 'Credencial do agente inválida');
  return found;
}

function permitted(agent, companyCnpj, source) {
  if (!agent.companies.includes(companyCnpj) || !agent.sources.includes(source)) throw new ApiError(403, 'FORBIDDEN_SCOPE', 'CNPJ ou fonte fora do escopo do agente');
}

export function createApiServer({ store, agentMonitor, agentPackages, agents, jobs = [], agentRegistry, platformRouter, whatsapp, publicCrm, clientPortal, publicDossier, bioStore, clientSchedules, centralAdnCompanies, consultationStore, questorAgent, logger = console }) {
  if (agentRegistry) {
    if (agents) throw new Error('Escolha agentRegistry ou agents estáticos');
  } else validateConfig(agents, jobs);
  const certificateDecoys = createCertificateDecoys(logger);
  return http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (certificateDecoys(req, res, pathname, send)) return;
      if (req.method === 'GET' && pathname === '/healthz') return send(res, 200, { ok: true, service: 'tributo-api' });
      if (whatsapp && await whatsapp.handleWebhook(req, res, pathname)) return;
      const bio = /^\/v1\/bio\/([a-f0-9-]{36})$/i.exec(pathname);
      if (bioStore && bio && req.method === 'GET') {
        const data = await bioStore.publicBio(bio[1]);
        return send(res,data ? 200 : 404,data || {message:'Perfil indisponível.'});
      }
      if (publicCrm && await publicCrm(req, res, pathname)) return;
      if (clientPortal && await clientPortal(req, res, pathname)) return;
      if (publicDossier && await publicDossier(req, res, pathname)) return;
      if (platformRouter && pathname.startsWith('/v1/platform/')) {
        await platformRouter(req, res, pathname);
        return;
      }
      if (await serveStatic(req, res, pathname)) return;
      if (!pathname.startsWith('/v1/agent/')) return send(res, 404, { error: 'NOT_FOUND', message: 'Rota inexistente' });
      if (agentPackages && req.method === 'POST' && pathname === '/v1/agent/activate') {
        return send(res, 200, await agentPackages.activate(await readJson(req)));
      }
      const agent = await resolveAgent(req, agents, agentRegistry, agentPackages);
      if (req.method === 'POST' && pathname === '/v1/agent/heartbeat') {
        const heartbeat = validateHeartbeat(await readJson(req));
        if (agentMonitor) await agentMonitor.heartbeat(agent.id, heartbeat);
        else if (agentRegistry?.recordAgentHealth) await agentRegistry.recordAgentHealth(agent.id, heartbeat);
        else await store.recordHeartbeat(agent.id, heartbeat);
        return send(res, 200, { ok: true, active: true, serverTime: new Date().toISOString() });
      }
      if (agentMonitor && req.method === 'POST' && pathname === '/v1/agent/monitor/events') {
        const accepted = await agentMonitor.recordEvents(agent, await readJson(req));
        return send(res, 200, { ok: true, accepted });
      }
      if (agentRegistry && req.method === 'GET' && pathname === '/v1/agent/zen/jobs') {
        if (!isZenProfile(agent.installationProfile)) throw new ApiError(403, 'AGENT_PROFILE', 'Esta instalação não possui perfil ZEN.');
        const jobs = await agentRegistry.listZenJobs(agent);
        return send(res, 200, { jobs, pollEverySeconds: 3600 });
      }
      if (isZenProfile(agent.installationProfile)) {
        // Older packages probe this route on reinstallation to check their Central credential.
        if (pathname === '/v1/agent/jobs' && req.method === 'GET') return send(res, 200, { jobs: [] });
        if (agent.installationProfile !== 'zen_legacy' || !questorAgent || !pathname.startsWith('/v1/agent/questor/')) {
          throw new ApiError(403, 'QUESTOR_PROFILE', 'Esta operação não pertence ao perfil da instalação ZEN.');
        }
      }
      if (questorAgent && pathname.startsWith('/v1/agent/questor/')) {
        const questorJobs = agentRegistry ? (agent.assignments || []).map(item => ({ ...item, enabled: item.enabled !== false }))
          : jobs.filter(job => agent.companies.includes(job.companyCnpj) && agent.sources.includes(job.source));
        if (await questorAgent({ req, res, route: pathname, agent, assignedJobs: questorJobs, send, readJson })) return;
        return send(res, 404, { error: 'NOT_FOUND', message: 'Rota Questor inexistente' });
      }
      const assignedJobs = agentRegistry ? (await agentRegistry.listAgentJobs(agent.id)).filter(job => job.source !== 'ZEN_EMPRESA') : jobs;

      if (req.method === 'GET' && pathname === '/v1/agent/jobs') {
        const allowed = assignedJobs.filter(job => job.enabled && (!agents || (agent.companies.includes(job.companyCnpj) && agent.sources.includes(job.source))));
        const result = agentRegistry ? allowed : await Promise.all(allowed.map(async job => ({ ...job, lastCommittedNsu: await store.getCheckpoint(job.companyCnpj, job.source) ?? job.startNsu })));
        if (!result.length) return send(res, 200, { jobs: result });
        const cnpjs = [...new Set(result.map(job => job.companyCnpj))];
        const nfseCnpjs = [...new Set(result.filter(job => job.source === 'NFSE').map(job => job.companyCnpj))];
        const [schedules, central] = await Promise.all([
          clientSchedules?.(cnpjs), centralAdnCompanies?.(nfseCnpjs),
        ]);
        const now = new Date();
        return send(res, 200, { jobs: result.map(job => {
          if (schedules?.get(job.companyCnpj)?.notesProvider === 'questor') return { ...job, notesProvider: 'questor', inCollectionWindow: false, questorManaged: true };
          if (job.source === 'NFSE' && central?.has(job.companyCnpj)) return { ...job, inCollectionWindow: false, centralAdnManaged: true };
          return scheduleAgentJob(job, schedules?.get(job.companyCnpj), now);
        }) });
      }
      if (consultationStore && req.method === 'POST' && pathname === '/v1/agent/consultations') {
        const snapshot = validateConsultationSnapshot(await readJson(req));
        const source = Object.keys(CONSULTATION_CATEGORIES).find(key => CONSULTATION_CATEGORIES[key] === snapshot.category);
        if (!agentRegistry) permitted(agent, snapshot.companyCnpj, source);
        if (!assignedJobs.some(job => job.enabled && job.companyCnpj === snapshot.companyCnpj && job.source === source)) {
          throw new ApiError(403, 'FORBIDDEN_SCOPE', 'Consulta fora dos vínculos deste agente.');
        }
        const receipt = await consultationStore.commitConsultation(agent.id, snapshot, { requireRegisteredAgent: Boolean(agentRegistry) });
        return send(res, 200, { ok: true, ...receipt });
      }
      if (req.method === 'POST' && pathname === '/v1/agent/batches') {
        const batch = validateBatch(await readJson(req));
        if (!agentRegistry) permitted(agent, batch.companyCnpj, batch.source);
        const job = assignedJobs.find(item => item.enabled && item.companyCnpj === batch.companyCnpj && item.source === batch.source);
        if (!job) throw new ApiError(403, 'JOB_DISABLED', 'Coleta deste CNPJ/fonte não está habilitada');
        const { existed } = await store.commitBatch(agent.id, batch, job.startNsu, { requireRegisteredAgent: Boolean(agentRegistry) });
        return send(res, existed ? 200 : 201, { ok: true, batchId: batch.batchId, committedThroughNsu: batch.lastNsu });
      }
      return send(res, 404, { error: 'NOT_FOUND', message: 'Rota inexistente' });
    } catch (error) {
      if (error instanceof ApiError) return send(res, error.status, { error: error.code, message: error.message });
      logger.error('API failure', { code: /^[A-Z][A-Z0-9_]{0,63}$/.test(error?.code || '') ? error.code : 'UNEXPECTED' });
      return send(res, 500, { error: 'INTERNAL_ERROR', message: 'Falha interna' });
    }
  });
}
