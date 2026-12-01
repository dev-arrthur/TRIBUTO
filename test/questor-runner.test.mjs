import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collectQuestorJobs, countQuestorQueue, discoverQuestor, readQuestorConfiguration } from '../src/agent/questor-runner.mjs';

const configuration = { version: 1, provider: 'desktop', pollEveryMs: 3_600_000, desktop: {} };
const companyA = '11222333000181', companyB = '12345678000190';
const job = companyCnpj => ({ companyCnpj, source: 'NFE', provider: 'desktop', cursor: null, enabled: true, inCollectionWindow: true });
const key = company => '312612' + company + '55' + '0010000000011000000001';
function document(companyCnpj = companyA) {
  return { integrationRecordId: 'invoice-' + companyCnpj, documentKey: key(companyCnpj), number: '1',
    issuedAt: '2026-12-01T10:00:00-03:00', competence: '2026-12', providerCnpj: companyCnpj, recipientCnpj: null,
    amountCents: 1200, status: 'active', municipalityCode: null, eventType: 'issued' };
}
const resultPage = company => ({ documents: [document(company)], cursorAfter: 'opaque-complete-' + company,
  complete: true, observedAt: '2026-12-01T13:00:00Z' });
async function temporary(callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tributo-questor-runner-'));
  try { return await callback(directory); } finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('Questor preserva página e cursor após ACK inválido e reenvia o mesmo lote antes de avançar', async () => temporary(async stateDirectory => {
  const remote = job(companyA), received = [], logs = [];
  let now = new Date('2026-12-01T13:00:00Z'), reads = 0, badAck = true;
  const request = async (endpoint, method, batch) => {
    if (endpoint === '/v1/agent/questor/jobs?provider=desktop') return { jobs: [{ ...remote }] };
    assert.equal(endpoint, '/v1/agent/questor/batches'); assert.equal(method, 'POST');
    received.push(batch); remote.cursor = batch.cursorAfter;
    return { ok: true, batchId: badAck ? 'wrong_batch' : batch.batchId, cursor: batch.cursorAfter };
  };
  const adapter = { async readPage() { reads++; return resultPage(companyA); } };
  const first = await collectQuestorJobs({ configuration, stateDirectory, request, adapter, clock: () => now, log: (...args) => logs.push(args) });
  assert.equal(first.failures, 1); assert.equal(await countQuestorQueue(stateDirectory), 1);
  let local = JSON.parse(await fs.readFile(path.join(stateDirectory, 'questor-checkpoints.json'), 'utf8'));
  assert.equal(local['desktop:' + companyA + ':NFE'].cursor, undefined);
  assert.equal(local['desktop:' + companyA + ':NFE'].lastCompletedAt, undefined);
  badAck = false; now = new Date(now.getTime() + 61_000);
  const second = await collectQuestorJobs({ configuration, stateDirectory, request, adapter, clock: () => now });
  assert.equal(second.failures, 0); assert.equal(await countQuestorQueue(stateDirectory), 0);
  assert.deepEqual(received[1], received[0]); assert.equal(reads, 1);
  local = JSON.parse(await fs.readFile(path.join(stateDirectory, 'questor-checkpoints.json'), 'utf8'));
  assert.equal(local['desktop:' + companyA + ':NFE'].cursor, remote.cursor);
  assert.equal(local['desktop:' + companyA + ':NFE'].lastCompletedAt, now.toISOString());
  assert.equal('nsu' in received[0].documents[0], false);
  assert.match(JSON.stringify(logs), /QUESTOR_ACK_INVALID/);
}));

test('falha de um CNPJ mantém sua página e permite a entrega de outra empresa sem expor erro bruto', async () => temporary(async stateDirectory => {
  const remotes = [job(companyA), job(companyB)], delivered = [], logs = [];
  const request = async (endpoint, _method, batch) => {
    if (endpoint.includes('/jobs')) return { jobs: remotes.map(item => ({ ...item })) };
    if (batch.companyCnpj === companyA) throw new Error('TokenApi=NAO_MOSTRAR_ESTE_SEGREDO');
    delivered.push(batch.companyCnpj); remotes.find(item => item.companyCnpj === batch.companyCnpj).cursor = batch.cursorAfter;
    return { ok: true, batchId: batch.batchId, cursor: batch.cursorAfter };
  };
  const result = await collectQuestorJobs({ configuration, stateDirectory, request,
    adapter: { async readPage(item) { return resultPage(item.companyCnpj); } }, log: (...args) => logs.push(args) });
  assert.deepEqual(delivered, [companyB]); assert.equal(result.failures, 1);
  assert.equal(await countQuestorQueue(stateDirectory), 1);
  assert.doesNotMatch(JSON.stringify(logs), /NAO_MOSTRAR|TokenApi/);
}));

test('consulta desativada ou fora da janela não chama o Questor; revogação entre páginas interrompe a leitura', async () => temporary(async stateDirectory => {
  let reads = 0, revoked = false;
  const active = job(companyA);
  const request = async (endpoint, _method, batch) => {
    if (endpoint.includes('/jobs')) return { jobs: revoked ? [] : [active, { ...job(companyB), enabled: false }, { ...job('98765432000100'), inCollectionWindow: false }] };
    active.cursor = batch.cursorAfter; revoked = true;
    return { ok: true, batchId: batch.batchId, cursor: batch.cursorAfter };
  };
  const result = await collectQuestorJobs({ configuration, stateDirectory, request,
    adapter: { async readPage(item) { reads++; assert.equal(item.companyCnpj, companyA);
      return { ...resultPage(companyA), cursorAfter: 'opaque-page-1', complete: false }; } } });
  assert.equal(reads, 1); assert.equal(result.delivered, 1); assert.equal(result.failures, 0);
  assert.equal(await countQuestorQueue(stateDirectory), 0);
}));

test('a autorização entre páginas consulta somente o CNPJ e modelo em processamento', async () => temporary(async stateDirectory => {
  const remote = job(companyA), endpoints = [];
  let reads = 0;
  const request = async (endpoint, _method, batch) => {
    endpoints.push(endpoint);
    if (endpoint.includes('/jobs')) return { jobs: [{ ...remote }] };
    remote.cursor = batch.cursorAfter;
    return { ok: true, batchId: batch.batchId, cursor: batch.cursorAfter };
  };
  const result = await collectQuestorJobs({ configuration, stateDirectory, request, adapter: { async readPage() {
    reads++;
    return { ...resultPage(companyA), cursorAfter: 'opaque-page-' + reads, complete: reads === 2 };
  } } });
  assert.equal(result.delivered, 2); assert.equal(reads, 2);
  assert.deepEqual(endpoints.filter(endpoint => endpoint.includes('/jobs')), [
    '/v1/agent/questor/jobs?provider=desktop', '/v1/agent/questor/jobs?provider=desktop',
    '/v1/agent/questor/jobs?provider=desktop&companyCnpj=' + companyA + '&source=NFE',
  ]);
}));

test('fila inválida fica em quarentena e uma autorização removida preserva o lote sem enviá-lo', async () => temporary(async stateDirectory => {
  const directory = path.join(stateDirectory, 'questor-queue'); await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'questor-invalid_batch.json'), '{incomplete');
  const batch = { batchId: 'authorized_before', companyCnpj: companyA, source: 'NFE', provider: 'desktop', cursorBefore: null,
    cursorAfter: 'opaque-page', observedAt: '2026-12-01T13:00:00Z', complete: true, documents: [document()] };
  await fs.writeFile(path.join(directory, 'questor-authorized_before.json'), JSON.stringify(batch));
  let posted = 0;
  const request = async endpoint => { if (endpoint.includes('/jobs')) return { jobs: [] }; posted++; throw new Error(); };
  const result = await collectQuestorJobs({ configuration, stateDirectory, request,
    adapter: { async readPage() { assert.fail('Sem autorização não se consulta a origem.'); } } });
  assert.equal(posted, 0); assert.equal(result.quarantinedCount, 1); assert.equal(await countQuestorQueue(stateDirectory), 1);
  assert.equal((await fs.readdir(path.join(stateDirectory, 'questor-quarantine'))).length, 1);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory, 'questor-authorized_before.json'), 'utf8')), batch);
}));

test('configuração Questor aceita UTF-8 Windows e mantém credenciais fora do JSON', async () => temporary(async directory => {
  const file = path.join(directory, 'questor.json');
  await fs.writeFile(file, '\ufeff' + JSON.stringify({ ...configuration, desktop: { baseUrl: 'http://127.0.0.1:8080', tokenEnv: 'QUESTOR_DESKTOP_TOKEN', queries: [] } }));
  assert.equal((await readQuestorConfiguration(file)).desktop.tokenEnv, 'QUESTOR_DESKTOP_TOKEN');
  await assert.rejects(readQuestorConfiguration('relative.json'), { code: 'QUESTOR_CONFIG_INVALID' });
  await fs.writeFile(file, JSON.stringify({ ...configuration, desktop: { token: 'sensitive' } }));
  await assert.rejects(readQuestorConfiguration(file), { code: 'QUESTOR_CONFIG_INVALID' });
  await fs.writeFile(file, JSON.stringify({ version: 1, provider: 'zen' }));
  await assert.rejects(readQuestorConfiguration(file), { code: 'QUESTOR_ZEN_UNAVAILABLE' });
  assert.equal(await readQuestorConfiguration(''), null);
  const inspected = await discoverQuestor(configuration, { adapter: { async discover() { return { actions: [] }; } } });
  assert.deepEqual(inspected, { actions: [] });
}));

test('diagnóstico de descoberta funciona sem token do painel e publica só nomes e parâmetros', async () => temporary(async directory => {
  const secret = 'questor_local_test_secret';
  const action = 'TnConsultaDeTeste';
  let reads = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    assert.equal(req.method, 'GET'); assert.equal(url.searchParams.get('TokenApi'), secret);
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString('utf8')), { Filter: {} });
    res.setHeader('content-type', 'application/json'); reads++;
    if (url.pathname === '/TnWebDMMenus/Pegar') return res.end(JSON.stringify(url.searchParams.get('_ATipo') === '2' ? [{ Name: action, Caption: 'Consulta de teste' }] : []));
    assert.equal(url.pathname, '/TnWebDMDadosObjetos/Pegar');
    res.end(JSON.stringify([{ Name: 'CNPJ', Required: true, DefaultValue: secret, aaData: ['dados não públicos'] }]));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const file = path.join(directory, 'questor.json');
    await fs.writeFile(file, JSON.stringify({ ...configuration, desktop: {
      baseUrl: 'http://127.0.0.1:' + server.address().port, tokenEnv: 'QUESTOR_DESKTOP_TOKEN', queries: [],
    } }));
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [fileURLToPath(new URL('../src/agent/agent.mjs', import.meta.url)), '--questor-discover', action], {
        env: { ...process.env, AGENT_TOKEN: '', API_BASE_URL: '', AGENT_QUESTOR_CONFIG: file, QUESTOR_DESKTOP_TOKEN: secret },
      });
      let stdout = '', stderr = '';
      child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
      child.once('error', reject); child.once('close', code => resolve({ code, stdout, stderr }));
    });
    assert.equal(result.code, 0, result.stderr || result.stdout);
    const inspected = JSON.parse(result.stdout);
    assert.deepEqual(inspected.actions, [{ name: action, label: 'Consulta de teste', type: 2 }]);
    assert.deepEqual(inspected.queries, [{ action, parameters: [{ name: 'CNPJ', required: true }] }]);
    assert.equal(reads, 3); assert.doesNotMatch(result.stdout + result.stderr, new RegExp(secret + '|dados não públicos'));
  } finally { await new Promise(resolve => server.close(resolve)); }
}));

test('dois processos compartilham uma trava local; encerrar o processo libera a retomada sem arquivo órfão', async () => temporary(async stateDirectory => {
  const script = path.join(stateDirectory, 'holder.mjs');
  const moduleUrl = new URL('../src/agent/questor-runner.mjs', import.meta.url).href;
  await fs.writeFile(script, `import { collectQuestorJobs } from ${JSON.stringify(moduleUrl)};
const keepAlive = setInterval(() => {}, 1000);
await collectQuestorJobs({configuration:${JSON.stringify(configuration)},stateDirectory:${JSON.stringify(stateDirectory)},
request:async()=>({jobs:[${JSON.stringify(job(companyA))}]}),
adapter:{async readPage(){process.stdout.write('locked\\n'); return new Promise(()=>{});}}});
clearInterval(keepAlive);
`);
  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', stderr = '';
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const closed = new Promise(resolve => child.once('close', resolve));
  try {
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('O processo não reservou o estado: ' + stderr)), 10_000);
      child.once('error', error => { clearTimeout(deadline); reject(error); });
      child.stdout.on('data', chunk => { output += chunk; if (output.includes('locked\n')) { clearTimeout(deadline); resolve(); } });
      child.once('exit', code => { if (!output.includes('locked\n')) { clearTimeout(deadline); reject(new Error('O processo encerrou antes da trava: ' + code + ' ' + stderr)); } });
    });
    const busy = await collectQuestorJobs({ configuration, stateDirectory,
      request: async () => { assert.fail('Uma segunda execução não consulta nem publica o mesmo cursor.'); } });
    assert.equal(busy.busy, true);
    child.kill('SIGKILL'); await closed;
    const remote = job(companyA);
    const resumed = await collectQuestorJobs({ configuration, stateDirectory,
      request: async (endpoint, _method, batch) => {
        if (endpoint.includes('/jobs')) return { jobs: [{ ...remote }] };
        remote.cursor = batch.cursorAfter; return { ok: true, batchId: batch.batchId, cursor: batch.cursorAfter };
      }, adapter: { async readPage() { return resultPage(companyA); } } });
    assert.equal(resumed.delivered, 1); assert.equal(resumed.failures, 0);
    assert.equal((await fs.readdir(stateDirectory)).some(name => name.endsWith('.lock')), false);
  } finally { child.kill('SIGKILL'); await closed; }
}));
