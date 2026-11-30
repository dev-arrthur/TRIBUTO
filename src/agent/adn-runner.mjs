// The transport-only installation does not need the XML parser.
import path from 'node:path';
import { open } from 'node:fs/promises';

const CNPJ = /^\d{14}$/;
const NSU = /^(0|[1-9]\d{0,14})$/;
const HOUR = 3_600_000;
const MAX_QUERIES = 3;

export async function readAdnConfiguration(file) {
  if (!file) return new Map();
  if (!path.isAbsolute(file)) throw new Error('Use um caminho absoluto na configuração ADN.');
  const handle = await open(file, 'r');
  let config;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 1_000_000) throw new Error();
    config = JSON.parse((await handle.readFile('utf8')).replace(/^\uFEFF/, ''));
  } catch { throw new Error('Configuração local do ADN inválida.'); }
  finally { await handle.close(); }
  if (config?.environment !== 'production' || !config.companies || typeof config.companies !== 'object'
      || Array.isArray(config.companies) || Object.keys(config.companies).some(id => !CNPJ.test(id))) {
    throw new Error('Informe o ambiente de produção e os CNPJs no arquivo local do ADN.');
  }
  return new Map(Object.entries(config.companies).map(([id, entry]) => {
    const valid = entry && typeof entry.pfxPath === 'string' && entry.pfxPath.trim() &&
      typeof entry.passphraseEnv === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(entry.passphraseEnv) &&
      Object.keys(entry).every(key => ['pfxPath', 'passphraseEnv'].includes(key));
    return [id, valid ? { pfxPath: path.resolve(path.dirname(file), entry.pfxPath), passphraseEnv: entry.passphraseEnv } : null];
  }));
}

function retryRecord(value) {
  return value && ['lastAttempt', 'retryAt', 'failures'].every(key => Number.isSafeInteger(value[key]) && value[key] >= 0);
}

function failureReason(error) {
  if (error?.name === 'AdnFormatError') {
    const code = /\((E\d{3,5}|HTTP_\d{3})\)/.exec(error.message)?.[1];
    if (code) return 'Rejeição ADN ' + code;
    if (error.message.startsWith('Tipo de DF-e')) return 'Tipo de DF-e sem mapeamento';
    return 'Resposta ADN não reconhecida ou incompleta';
  }
  return error?.code && /^[A-Z0-9_]{1,60}$/.test(error.code) ? error.code : 'Verifique a configuração, a conexão ou a entrega local';
}

export async function checkAdnAccess(companyCnpj, env = process.env, query) {
  if (!CNPJ.test(companyCnpj)) throw new Error('Informe o CNPJ da empresa com 14 dígitos.');
  const entries = await readAdnConfiguration(env.AGENT_ADN_CONFIG);
  const entry = entries.get(companyCnpj);
  if (!entry || !env[entry.passphraseEnv]) throw new Error('Confira a configuração do CNPJ e a variável da senha A1 neste computador.');
  const { queryAdnDfe } = await import('./adn-connector.mjs');
  try {
    const result = await (query || queryAdnDfe)({ environment: 'restricted', pfxPath: entry.pfxPath,
      passphrase: env[entry.passphraseEnv], companyCnpj, nsu: '0' });
    if (result.kind === 'no_document') return 'Homologação respondeu sem documentos para o CNPJ.';
    return 'Homologação respondeu com ' + result.documents.length + ' registro(s). Autorização: ' + result.authorization + '.';
  } catch (error) { throw new Error('Consulta de homologação pendente. ' + failureReason(error)); }
}

export async function collectAdnJobs({ companies, jobs, skipPairs, stateFile, readJson, atomicWrite,
  enqueueBatch, deliver, log, now = Date.now, env = process.env, query }) {
  const eligible = jobs.filter(job => job?.source === 'NFSE' && job.enabled === true && companies.has(job.companyCnpj)
    && (job.inCollectionWindow === true || (job.inCollectionWindow === undefined && !job.schedule))
    && !skipPairs.has('NFSE:' + job.companyCnpj));
  if (!eligible.length) return 0;
  const { queryAdnDfe, batchFromAdn, MIN_NO_DOCUMENT_RETRY_MS } = await import('./adn-connector.mjs');
  const state = await readJson(stateFile, {});
  if (!state || typeof state !== 'object' || Array.isArray(state)
    || Object.entries(state).some(([key, entry]) => !CNPJ.test(key) || !retryRecord(entry))) {
    throw new Error('Histórico local de tentativas ADN inválido.');
  }
  const current = now();
  const candidates = [...new Map(eligible.map(job => [job.companyCnpj, job])).values()]
    .filter(job => (state[job.companyCnpj]?.retryAt ?? 0) <= current)
    .sort((a, b) => (state[a.companyCnpj]?.lastAttempt ?? 0) - (state[b.companyCnpj]?.lastAttempt ?? 0)
      || a.companyCnpj.localeCompare(b.companyCnpj)).slice(0, MAX_QUERIES);
  let failures = 0;
  for (const job of candidates) {
    const id = job.companyCnpj;
    const previousFailures = state[id]?.failures ?? 0;
    const attempt = now();
    // Reserve the cooling-off period before contacting ADN, including process restarts and lost responses.
    state[id] = { lastAttempt: attempt, retryAt: attempt + MIN_NO_DOCUMENT_RETRY_MS, failures: previousFailures };
    await atomicWrite(stateFile, JSON.stringify(state));
    try {
      const credentials = companies.get(id);
      const passphrase = credentials && env[credentials.passphraseEnv];
      if (!passphrase) throw Object.assign(new Error(), { code: 'ADN_A1_CONFIG' });
      if (typeof job.lastCommittedNsu !== 'string' || !NSU.test(job.lastCommittedNsu)
        || typeof job.startNsu !== 'string' || !NSU.test(job.startNsu) || BigInt(job.lastCommittedNsu) < BigInt(job.startNsu)) {
        throw Object.assign(new Error(), { code: 'ADN_REMOTE_CURSOR' });
      }
      const next = String(BigInt(job.lastCommittedNsu) + 1n);
      if (!NSU.test(next)) throw Object.assign(new Error(), { code: 'ADN_NSU_LIMIT' });
      const result = await (query || queryAdnDfe)({ environment: 'production', pfxPath: credentials.pfxPath, passphrase, companyCnpj: id, nsu: job.lastCommittedNsu });
      let interval = MIN_NO_DOCUMENT_RETRY_MS;
      if (result?.kind !== 'no_document') {
        if (result?.kind !== 'documents' || !Array.isArray(result.documents) || !result.documents.length || result.documents.length > 50) {
          throw Object.assign(new Error(), { code: 'ADN_UNEXPECTED_RESULT' });
        }
        const batches = [];
        for (let index = 0; index < result.documents.length; index += 20) {
          batches.push(batchFromAdn(id, String(BigInt(next) + BigInt(index)), { ...result, documents: result.documents.slice(index, index + 20) }));
        }
        for (const batch of batches) await enqueueBatch(batch);
        for (const batch of batches) await deliver(batch);
        interval = 60_000;
      }
      state[id] = { lastAttempt: attempt, retryAt: now() + interval, failures: 0 };
    } catch (error) {
      failures++;
      const count = Math.min(previousFailures + 1, 6);
      const delay = Math.max(Math.min(24, 2 ** (count - 1)) * HOUR, error.retryAfterMs || 0);
      state[id] = { lastAttempt: attempt, retryAt: now() + delay, failures: count };
      log('error', 'Coleta ADN pendente; cursor preservado no último ACK', { companyCnpj: id, reason: failureReason(error) });
    }
    await atomicWrite(stateFile, JSON.stringify(state));
  }
  return failures;
}
