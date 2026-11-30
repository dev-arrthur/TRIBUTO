import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApiServer } from '../src/api/http.mjs';
import { sha256, validateConsultationSnapshot } from '../src/api/validation.mjs';
import { collectConsultations } from '../src/agent/consultation-inbox.mjs';
import { ClientMySqlStore } from '../src/clients/mysql-store.mjs';

const snapshot = { companyCnpj: '11222333000181', category: 'cnds', collectedAt: '2025-01-01T12:00:00Z', complete: true,
  source: 'Exportação autorizada', items: [{ id: '1', title: 'Certidão municipal', statusLabel: 'Em análise', due: '2025-04-02' }] };
const job = { enabled: true, source: 'CND', companyCnpj: snapshot.companyCnpj };

test('consulta aceita apenas resultado completo datado e registros identificados', () => {
  const normalized = validateConsultationSnapshot(snapshot);
  assert.equal(normalized.items[0].statusLabel, 'Em análise');
  assert.equal(normalized.collectedAt, '2025-01-01T12:00:00.000Z');
  assert.deepEqual(validateConsultationSnapshot({ ...snapshot, items: [] }).items, []);
  for (const changes of [{ complete: false }, { items: [snapshot.items[0], snapshot.items[0]] }, { collectedAt: '2025-02-31T12:00:00Z' },
    { items: [{ ...snapshot.items[0], due: '2025-02-29' }] }]) {
    assert.throws(() => validateConsultationSnapshot({ ...snapshot, ...changes }), { code: 'INVALID_INPUT' });
  }
});

test('exportação da pasta passa pelo endpoint do agente com vínculo próprio, origem e confirmação', async () => {
  const token = 'x'.repeat(50), deliveries = [];
  const server = createApiServer({ store: {}, agentRegistry: {
    async findAgentByTokenHash(hash) { return hash === sha256(token) && { active: true, id: 'instalacao' }; },
    async listAgentJobs() { return [job]; }
  }, consultationStore: { async commitConsultation(agentId, data) {
    deliveries.push({ agentId, data });
    return { digest: sha256(JSON.stringify(data)), result: 'stored' };
  }}});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const directory = await mkdtemp(path.join(tmpdir(), 'maximum-consultas-'));
  const api = (data, credential = token) => fetch('http://127.0.0.1:' + server.address().port + '/v1/agent/consultations',
    { method: 'POST', headers: { authorization: 'Bearer ' + credential, 'content-type': 'application/json' }, body: JSON.stringify(data) });
  try {
    const filename = path.join(directory, snapshot.companyCnpj + '-cnds.json');
    const receipts = new Map(), failures = [];
    const poll = () => collectConsultations({ directory, jobs: [job, { ...job, source: 'NFE' }], receipts,
      post: async data => (await api(data)).json(), onFailure: (scope, reason) => failures.push(reason) });
    assert.equal(await poll(), 1);
    assert.equal(deliveries.length, 0);
    await writeFile(filename, JSON.stringify(snapshot));
    assert.equal(await poll(), 0);
    assert.equal(await poll(), 0);
    assert.deepEqual(deliveries, [{ agentId: 'instalacao', data: validateConsultationSnapshot(snapshot) }]);
    assert.equal((await api({ ...snapshot, category: 'trabalhistas' })).status, 403);
    assert.equal((await api({ ...snapshot, companyCnpj: '00000000000000' })).status, 403);
    assert.equal((await api(snapshot, 'y'.repeat(50))).status, 401);
    await writeFile(filename, JSON.stringify({ ...snapshot, category: 'tributarias' }));
    assert.equal(await poll(), 1);
    assert.equal(deliveries.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('gravação não duplica, não retrocede e diferencia fonte vazia de consulta ausente', async () => {
  let stored, writes = 0;
  const pool = { async execute(sql, params) {
    if (sql.includes('SELECT active')) return [[{ active: true }]];
    if (sql.includes('INSERT INTO')) {
      const [, , provider_name, observed_at, received_at, , digest, items_json] = params;
      stored = { provider_name, observed_at, received_at, digest, items_json };
      writes++;
      return [{}];
    }
    return [stored ? [stored] : []];
  }};
  const store = new ClientMySqlStore({ pool, transaction: fn => fn(pool) });
  const read = () => store.listCollectedConsultations(snapshot.companyCnpj, snapshot.category, 1);
  const save = changes => store.commitConsultation('agent', validateConsultationSnapshot({ ...snapshot, ...changes }));
  assert.equal((await read()).coverage, null);
  assert.equal((await save()).result, 'stored');
  assert.equal((await save()).result, 'unchanged');
  assert.equal((await save({ collectedAt: '2024-12-31T20:00:00Z', items: [] })).result, 'superseded');
  await assert.rejects(save({ items: [] }), { code: 'CONSULTATION_CONFLICT' });
  assert.equal(writes, 1);
  const report = await read();
  assert.equal(report.items[0].due, '2025-04-02');
  assert.equal(report.coverage.source, snapshot.source);
  assert.equal((await save({ collectedAt: '2025-01-02T12:00:00Z', items: [] })).result, 'stored');
  assert.deepEqual((await read()).items, []);
  assert.ok((await read()).coverage.available);
});
