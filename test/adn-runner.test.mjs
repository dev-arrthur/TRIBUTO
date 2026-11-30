import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { checkAdnAccess, collectAdnJobs, readAdnConfiguration } from '../src/agent/adn-runner.mjs';
import { interpretAdnResponse } from '../src/agent/adn-connector.mjs';

const companies = ['11222333000181', '11444777000161', '12345678000195', '98765432000198'];
const key = '0'.repeat(50);
const hour = 3_600_000;
const credentials = { pfxPath: 'cert.pfx', passphraseEnv: 'ADN_A1_TEST' };
const job = companyCnpj => ({ companyCnpj, source: 'NFSE', enabled: true, inCollectionWindow: true, startNsu: '0', lastCommittedNsu: '11' });
function note(company, nsu) {
  const xml = `<NFSe><infNFSe Id="NFS${key}"><nNFSe>1234</nNFSe><dhProc>2026-11-01T10:00:00Z</dhProc>
    <emit><CNPJ>${company}</CNPJ></emit><valores><vLiq>2.30</vLiq></valores></infNFSe></NFSe>`;
  return { NSU: String(nsu), TipoDocumento: 'NFSE', ChaveAcesso: key, ArquivoXml: gzipSync(xml).toString('base64') };
}
const response = items => ({ TipoConsulta: 'CnpjBase', LoteDFe: items });

async function fixture(run) {
  const dir = await mkdtemp(path.join(tmpdir(), 'tributo-adn-test-'));
  try {
    const file = path.join(dir, 'config.json'), stateFile = path.join(dir, 'state.json');
    await writeFile(file, '\uFEFF' + JSON.stringify({ environment: 'production', companies: Object.fromEntries(companies.map(id => [id, credentials])) }));
    const config = await readAdnConfiguration(file);
    assert.equal(config.get(companies[0]).pfxPath, path.join(dir, 'cert.pfx'));
    const persisted = async () => JSON.parse(await readFile(stateFile, 'utf8'));
    let clock = Date.UTC(2026, 0, 1);
    const actions = [], logs = [], requests = [];
    const options = { companies: config, jobs: companies.map(job), skipPairs: new Set(), stateFile, atomicWrite: writeFile,
      readJson: async () => { try { return await persisted(); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } },
      enqueueBatch: async b => actions.push(['queue', b.batchId]), deliver: async b => actions.push(['ack', b.batchId]),
      now: () => clock, env: { ADN_A1_TEST: 'local-only' }, log: (...args) => logs.push(args),
      query: async q => { requests.push(q.companyCnpj); return { kind: 'no_document' }; } };
    await run({ options, requests, actions, logs, persisted, clock, advance: ms => { clock += ms; }, file });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('ADN confirma o cursor remoto na janela do CNPJ e enfileira todos os metadados antes do envio', () => fixture(async ({ options, actions, persisted }) => {
  const [id, outside, disabled, pending] = companies;
  options.jobs = [job(id), { ...job(outside), inCollectionWindow: false }, { ...job(disabled), enabled: false }, job(pending),
    { ...job(id), source: 'NFE' }, { ...job(id), companyCnpj: '00111222000198' }];
  options.skipPairs.add('NFSE:' + pending);
  options.query = async q => {
    assert.equal(q.nsu, '11'); assert.equal(q.companyCnpj, id); assert.equal(q.environment, 'production');
    assert.ok((await persisted())[id].retryAt >= options.now() + hour);
    return interpretAdnResponse(200, response(Array.from({ length: 41 }, (_, i) => note(id, 12 + i))), id);
  };
  assert.equal(await collectAdnJobs(options), 0);
  const batches = [`adn-${id}-12-31`, `adn-${id}-32-51`, `adn-${id}-52-52`];
  assert.deepEqual(actions, [...batches.map(b => ['queue', b]), ...batches.map(b => ['ack', b])]);
  assert.equal(JSON.stringify(await persisted()).includes('local-only'), false);
}));

test('ADN preserva evento desconhecido, espera após retorno vazio e atende outros CNPJs entre reinícios', () => fixture(async ({ options, actions, logs, persisted, advance, requests }) => {
  const [unknown, empty, ok, next] = companies;
  options.query = async q => {
    requests.push(q.companyCnpj);
    if (q.companyCnpj === unknown) return interpretAdnResponse(200, response([{ ...note(unknown, 12), TipoDocumento: 'DESCONHECIDO' }]), unknown);
    if (q.companyCnpj === empty) return interpretAdnResponse(404, { Erros: [{ Codigo: 'E2220' }] }, empty);
    return interpretAdnResponse(200, response([note(q.companyCnpj, 12)]), q.companyCnpj);
  };
  assert.equal(await collectAdnJobs(options), 1);
  assert.deepEqual(requests, [unknown, empty, ok]);
  assert.deepEqual(actions, [['queue', `adn-${ok}-12-12`], ['ack', `adn-${ok}-12-12`]]);
  assert.equal((await persisted())[empty].retryAt, options.now() + hour);
  assert.deepEqual(logs[0][2], { companyCnpj: unknown, reason: 'Tipo de DF-e sem mapeamento' });
  assert.equal(await collectAdnJobs({ ...options }), 0);
  assert.equal(requests.at(-1), next);
  advance(hour - 1);
  options.jobs = [job(unknown), job(empty)];
  assert.equal(await collectAdnJobs({ ...options }), 0);
  assert.equal(requests.length, 4);
  advance(1);
  assert.equal(await collectAdnJobs({ ...options }), 1);
  assert.equal((await persisted())[unknown].retryAt, options.now() + 2 * hour);
}));

test('ADN trata configuração local inválida e mantém lote na fila quando falta ACK', () => fixture(async ({ options, actions, file }) => {
  const [id, next] = companies;
  options.jobs = [job(id), job(next)];
  options.companies.set(id, null);
  options.query = async q => interpretAdnResponse(200, response([note(next, BigInt(q.nsu) + 1n)]), next);
  options.deliver = async () => { throw new Error('ACK ausente'); };
  assert.equal(await collectAdnJobs(options), 2);
  assert.deepEqual(actions, [['queue', `adn-${next}-12-12`]]);
  await writeFile(file, JSON.stringify({ environment: 'restricted', companies: {} }));
  await assert.rejects(readAdnConfiguration(file));
  assert.equal((await readAdnConfiguration()).size, 0);
}));

test('diagnóstico usa apenas homologação e exibe somente número de registros e modo de autorização', () => fixture(async ({ file, options, persisted }) => {
  const env = { ...options.env, AGENT_ADN_CONFIG: file };
  const cnpj = companies[0];
  const report = await checkAdnAccess(cnpj, env, async q => {
    assert.equal(q.environment, 'restricted');
    assert.equal(q.companyCnpj, cnpj);
    assert.equal(q.nsu, '0');
    return interpretAdnResponse(200, response([note(cnpj, '1')]), cnpj);
  });
  assert.equal(report, 'Homologação respondeu com 1 registro(s). Autorização: CnpjBase.');
  await assert.rejects(persisted, { code: 'ENOENT' });
  await assert.rejects(checkAdnAccess(cnpj, env, () => { throw new Error('segredo de teste'); }), /Consulta de homologação pendente/);
}));
