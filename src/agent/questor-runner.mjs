import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:net';
import { readProviderExport } from './provider-export.mjs';
import { validateQuestorBatch } from '../integrations/questor-validation.mjs';

const models = new Set(['NFE', 'NFCE', 'CTE', 'NFSE']);
const queueName = /^questor-[a-zA-Z0-9_-]{8,80}\.json$/;
const pairOf = item => `${item.provider}:${item.companyCnpj}:${item.source}`;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const errorCode = error => /^(?:QUESTOR|INVALID_QUESTOR)_[A-Z_0-9]{1,60}$/.test(error?.code || '') ? error.code : 'QUESTOR_SYNC_FAILED';
const failure = (code, message) => Object.assign(new Error(message), { code });

function hasInlineSecret(value) {
  if (!object(value)) return Array.isArray(value) && value.some(hasInlineSecret);
  return Object.entries(value).some(([key, item]) => /^(?:token|tokenApi|apiKey|password|senha|secret)$/i.test(key) || hasInlineSecret(item));
}

/** The configuration holds connection settings and environment variable names, never credentials. */
export async function readQuestorConfiguration(filename) {
  if (!filename) return null;
  if (!path.isAbsolute(filename)) throw failure('QUESTOR_CONFIG_INVALID', 'A configuração Questor precisa de um caminho absoluto.');
  let input;
  try { input = await readProviderExport(filename); }
  catch { throw failure('QUESTOR_CONFIG_INVALID', 'Não foi possível ler a configuração Questor.'); }
  if (!object(input) || input.version !== 1 || !['desktop', 'zen'].includes(input.provider) || hasInlineSecret(input) ||
    Object.keys(input).some(key => !['version', 'provider', 'pollEveryMs', 'desktop'].includes(key))) {
    throw failure('QUESTOR_CONFIG_INVALID', 'Revise o formato da configuração Questor; use somente nomes de variáveis para os segredos.');
  }
  if (input.provider === 'zen') throw failure('QUESTOR_ZEN_UNAVAILABLE', 'A leitura do ZEN ainda depende da confirmação do contrato de consulta deste ambiente.');
  if (!object(input.desktop)) throw failure('QUESTOR_CONFIG_INVALID', 'Informe a conexão nWeb do Questor Desktop.');
  const pollEveryMs = input.pollEveryMs ?? 3_600_000;
  if (!Number.isSafeInteger(pollEveryMs) || pollEveryMs < 60_000 || pollEveryMs > 86_400_000) {
    throw failure('QUESTOR_CONFIG_INVALID', 'O intervalo Questor deve estar entre um minuto e 24 horas.');
  }
  return { version: 1, provider: 'desktop', pollEveryMs, desktop: input.desktop };
}

async function desktopAdapter(configuration, env) {
  const { createQuestorDesktop } = await import('./questor-desktop.mjs');
  return createQuestorDesktop(configuration.desktop, { env });
}

export async function discoverQuestor(configuration, { env = process.env, adapter, actions = [] } = {}) {
  if (!configuration) throw failure('QUESTOR_CONFIG_INVALID', 'Defina AGENT_QUESTOR_CONFIG antes de conferir a conexão Questor.');
  const connection = adapter || await desktopAdapter(configuration, env);
  return connection.discover({ actions });
}

async function syncDirectory(directory) {
  try {
    const handle = await fs.open(directory, 'r');
    try { await handle.sync(); } finally { await handle.close(); }
  } catch (error) { if (process.platform !== 'win32') throw error; }
}

async function atomicWrite(filename, value, { exclusive = false } = {}) {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(value));
    await handle.sync();
    await handle.close(); handle = null;
    if (exclusive) await fs.link(temporary, filename);
    else await fs.rename(temporary, filename);
    await syncDirectory(path.dirname(filename));
  } finally {
    await handle?.close();
    await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function readState(filename) {
  try {
    const state = await readProviderExport(filename);
    if (!object(state)) throw new Error();
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw failure('QUESTOR_STATE_INVALID', 'O estado Questor não pôde ser conferido; os lotes foram preservados.');
  }
}

export async function countQuestorQueue(stateDirectory) {
  try { return (await fs.readdir(path.join(stateDirectory, 'questor-queue'))).filter(name => queueName.test(name)).length; }
  catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
}

function validJobs(input, provider) {
  if (!Array.isArray(input?.jobs)) throw failure('QUESTOR_JOBS_INVALID', 'A API não confirmou os vínculos Questor.');
  const seen = new Set();
  return input.jobs.filter(job => {
    if (!object(job) || job.provider !== provider || typeof job.companyCnpj !== 'string' || !/^\d{14}$/.test(job.companyCnpj) ||
      !models.has(job.source) || typeof job.enabled !== 'boolean' || typeof job.inCollectionWindow !== 'boolean' ||
      !(job.cursor === null || (typeof job.cursor === 'string' && job.cursor.length > 0 && job.cursor.length <= 4096))) {
      throw failure('QUESTOR_JOBS_INVALID', 'A API retornou um vínculo Questor inválido.');
    }
    const key = pairOf(job);
    if (seen.has(key)) throw failure('QUESTOR_JOBS_INVALID', 'A API retornou um vínculo Questor repetido.');
    seen.add(key);
    return job.enabled;
  });
}

async function acquireStateMutex(stateDirectory) {
  const identity = createHash('sha256').update(process.platform === 'win32' ? stateDirectory.toLowerCase() : stateDirectory).digest('hex');
  // A Windows named pipe is an OS-owned exclusive handle: it disappears when
  // its process exits. No stale lock file or inbound internet port is needed.
  // On other platforms the same mutex uses loopback only and accepts no data.
  const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\tributo-questor-' + identity
    : { host: '127.0.0.1', port: 35_000 + Number.parseInt(identity.slice(0, 8), 16) % 25_000 };
  return new Promise((resolve, reject) => {
    const server = createServer(socket => socket.destroy());
    server.once('error', error => {
      if (error.code === 'EADDRINUSE') resolve(null);
      else reject(failure('QUESTOR_STATE_LOCK', 'Não foi possível reservar o estado local Questor.'));
    });
    server.listen(endpoint, () => { server.unref(); resolve(server); });
  });
}

/** A second task/manual invocation cannot produce another batch for the same source cursor. */
export async function collectQuestorJobs(options) {
  if (!options.configuration) return { failures: 0, quarantinedCount: 0, added: 0, delivered: 0, queuedBatches: 0 };
  if (typeof options.stateDirectory !== 'string' || !path.isAbsolute(options.stateDirectory)) {
    throw failure('QUESTOR_CONFIG_INVALID', 'Informe um diretório absoluto para o estado Questor.');
  }
  await fs.mkdir(options.stateDirectory, { recursive: true, mode: 0o700 });
  const directory = await fs.realpath(options.stateDirectory);
  const mutex = await acquireStateMutex(directory);
  if (!mutex) {
    options.log?.('info', 'Outro processo já está sincronizando o Questor neste diretório.', {});
    return { failures: 0, quarantinedCount: 0, added: 0, delivered: 0, queuedBatches: await countQuestorQueue(directory), busy: true };
  }
  try { return await collectQuestorJobsLocked({ ...options, stateDirectory: directory }); }
  finally { await new Promise(resolve => mutex.close(resolve)); }
}

/** Separate opaque cursors and durable receipts keep Questor pagination outside the NSU streams. */
async function collectQuestorJobsLocked({ configuration, stateDirectory, request, adapter, env = process.env,
  clock = () => new Date(), log = () => {}, maxPagesPerJob = 4 }) {
  if (!configuration) return { failures: 0, quarantinedCount: 0, added: 0, delivered: 0, queuedBatches: 0 };
  if (!path.isAbsolute(stateDirectory) || !Number.isSafeInteger(maxPagesPerJob) || maxPagesPerJob < 1 || maxPagesPerJob > 20) {
    throw failure('QUESTOR_CONFIG_INVALID', 'Revise o diretório de estado e o limite de páginas Questor.');
  }
  const queueDirectory = path.join(stateDirectory, 'questor-queue');
  const quarantineDirectory = path.join(stateDirectory, 'questor-quarantine');
  const stateFile = path.join(stateDirectory, 'questor-checkpoints.json');
  await fs.mkdir(queueDirectory, { recursive: true, mode: 0o700 });
  const checkpoints = await readState(stateFile);
  const result = { failures: 0, quarantinedCount: 0, added: 0, delivered: 0, queuedBatches: 0 };
  try { result.quarantinedCount = (await fs.readdir(quarantineDirectory)).length; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const endpoint = '/v1/agent/questor/jobs?provider=' + configuration.provider;
  let jobs = validJobs(await request(endpoint), configuration.provider);
  let byPair = new Map(jobs.map(job => [pairOf(job), job]));
  const failed = new Set(), queued = new Map();

  async function failPair(key, error) {
    if (!failed.has(key)) result.failures++;
    failed.add(key);
    const previous = checkpoints[key] || {};
    const attempts = Math.min(8, Number(previous.failures || 0) + 1);
    checkpoints[key] = { ...previous, failures: attempts, retryAt: new Date(clock().getTime() + Math.min(3_600_000, 60_000 * 2 ** (attempts - 1))).toISOString() };
    await atomicWrite(stateFile, checkpoints);
    log('error', 'Consulta Questor não sincronizada; fila e histórico preservados.', { scope: key, code: errorCode(error) });
  }
  const cooling = key => Date.parse(checkpoints[key]?.retryAt || '') > clock().getTime();

  async function deliver(filename, batch) {
    const ack = await request('/v1/agent/questor/batches', 'POST', batch);
    if (!ack || ack.ok !== true || ack.batchId !== batch.batchId || ack.cursor !== batch.cursorAfter) {
      throw failure('QUESTOR_ACK_INVALID', 'A API não confirmou o mesmo lote e cursor Questor.');
    }
    const key = pairOf(batch), previous = checkpoints[key] || {};
    checkpoints[key] = { ...previous, cursor: ack.cursor, lastAcknowledgedAt: clock().toISOString(), failures: 0, retryAt: null,
      ...(batch.complete ? { lastCompletedAt: clock().toISOString() } : {}) };
    await atomicWrite(stateFile, checkpoints);
    await fs.unlink(path.join(queueDirectory, filename));
    await syncDirectory(queueDirectory);
    result.delivered++;
    log('info', 'Lote Questor confirmado.', { companyCnpj: batch.companyCnpj, source: batch.source, count: batch.documents.length });
  }

  for (const filename of (await fs.readdir(queueDirectory)).filter(name => queueName.test(name)).sort()) {
    let batch;
    try { batch = validateQuestorBatch(await readProviderExport(path.join(queueDirectory, filename))); }
    catch {
      await fs.mkdir(quarantineDirectory, { recursive: true, mode: 0o700 });
      await fs.rename(path.join(queueDirectory, filename), path.join(quarantineDirectory, filename + '.' + randomUUID() + '.bad'));
      await syncDirectory(queueDirectory); await syncDirectory(quarantineDirectory);
      result.quarantinedCount++;
      log('error', 'Lote Questor inválido preservado em quarentena.', {});
      continue;
    }
    const key = pairOf(batch);
    queued.set(key, batch);
    // Revocation/disabled scope retains local files without trying another company or provider.
    if (!byPair.has(key) || failed.has(key) || cooling(key)) continue;
    try { await deliver(filename, batch); queued.delete(key); }
    catch (error) { await failPair(key, error); }
  }
  // Always use server cursors after replay; the local receipt is not the authority.
  jobs = validJobs(await request(endpoint), configuration.provider);
  byPair = new Map(jobs.map(job => [pairOf(job), job]));
  let connection = adapter;
  for (const initial of jobs) {
    const key = pairOf(initial);
    if (!initial.inCollectionWindow || queued.has(key) || failed.has(key) || cooling(key)) continue;
    const lastCompleted = Date.parse(checkpoints[key]?.lastCompletedAt || '');
    if (Number.isFinite(lastCompleted) && clock().getTime() - lastCompleted < (configuration.pollEveryMs ?? 3_600_000)) continue;
    let job = initial;
    for (let page = 0; page < maxPagesPerJob; page++) {
      try {
        connection ||= await desktopAdapter(configuration, env);
        const next = await connection.readPage(job);
        const batch = validateQuestorBatch({ batchId: 'questor_' + randomUUID().replaceAll('-', ''),
          companyCnpj: job.companyCnpj, source: job.source, provider: configuration.provider, cursorBefore: job.cursor,
          cursorAfter: next.cursorAfter, observedAt: next.observedAt, complete: next.complete, documents: next.documents });
        if (batch.cursorAfter === batch.cursorBefore) throw failure('QUESTOR_CURSOR_UNCHANGED', 'A consulta não avançou o cursor Questor.');
        const filename = 'questor-' + batch.batchId + '.json';
        await atomicWrite(path.join(queueDirectory, filename), batch, { exclusive: true });
        queued.set(key, batch); result.added++;
        await deliver(filename, batch); queued.delete(key);
        if (batch.complete) break;
        // Refresh authorization and the opaque cursor before another upstream page.
        const scopedEndpoint = endpoint + '&companyCnpj=' + job.companyCnpj + '&source=' + job.source;
        const current = validJobs(await request(scopedEndpoint), configuration.provider).find(item => pairOf(item) === key);
        if (!current || !current.inCollectionWindow || current.cursor !== batch.cursorAfter) break;
        job = current;
      } catch (error) { await failPair(key, error); break; }
    }
  }
  result.queuedBatches = await countQuestorQueue(stateDirectory);
  return result;
}
