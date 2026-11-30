import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { collectCertificatePage } from '../src/agent/certificate-page.mjs';
import { interpretAdnResponse } from '../src/agent/adn-connector.mjs';
import { validateBatch } from '../src/api/validation.mjs';
import { batchDigest } from '../src/api/mysql-store.mjs';

const companyCnpj = '11222333000181';
const documentKey = '1'.repeat(50);
const clientId = '410a4ae3-f9a0-45ca-9710-a35dace14229';

function registeredEvent(nsu, sequence, referencedKey = documentKey) {
  const xml = '<evento><infEvento Id="EVT' + documentKey + '101101001"><nSeqEvento>' + sequence +
    '</nSeqEvento><pedRegEvento><infPedReg><chNFSe>' + referencedKey + '</chNFSe><e101101>Teste</e101101>' +
    '</infPedReg></pedRegEvento></infEvento></evento>';
  return { NSU: String(nsu), TipoDocumento: 'EVENTO', ChaveAcesso: documentKey, ArquivoXml: gzipSync(xml).toString('base64') };
}

function runner() {
  let lastNsu = null;
  const writes = [], queries = [];
  const certificates = { withCredentials: async (id, fn) => {
    assert.equal(id, clientId);
    const pfxBuffer = Buffer.from('certificado sintético');
    try { return await fn({ pfxBuffer, passphrase: 'sintética' }); }
    finally { pfxBuffer.fill(0); }
  }};
  const store = {
    getCheckpoint: async (cnpj, source) => { assert.equal(cnpj, companyCnpj); assert.equal(source, 'ADN'); return lastNsu; },
    commitBatch: async (agentId, batch, initial, options) => {
      assert.equal(initial, '0'); assert.equal(options.adnClientId, clientId);
      assert.equal(agentId, 'tributo-servidor');
      writes.push(batch);
      lastNsu = batch.lastNsu;
      return { existed: false };
    },
    confirmAdnEmpty: async (cnpj, id, nsu) => {
      assert.equal(cnpj, companyCnpj); assert.equal(id, clientId); assert.equal(nsu, lastNsu ?? '0');
      lastNsu = nsu;
    },
  };
  const run = items => collectCertificatePage({ clientId, companyCnpj, store, certificates, query: async options => {
    assert.equal(options.environment, 'production');
    assert.equal(options.companyCnpj, companyCnpj);
    assert.ok(options.pfxBuffer.length);
    assert.equal(options.pfxPath, undefined);
    queries.push(options.nsu);
    return interpretAdnResponse(items.length ? 200 : 404, items.length ? { TipoConsulta: 'CnpjBase', LoteDFe: items }
      : { Erros: [{ Codigo: 'E2220' }] }, companyCnpj, options);
  } });
  return { writes, queries, run };
}

test('recebe 50 NSUs em uma transação e continua do último confirmado até o fim informado pelo ADN', async () => {
  const { run, writes, queries } = runner();
  assert.deepEqual(await run(Array.from({ length: 50 }, (_, index) => registeredEvent(index + 1, index === 7 ? '2' : '1'))),
    { done: false, count: 50, lastNsu: '50' });
  assert.deepEqual(await run([]), { done: true, count: 0, lastNsu: '50' });
  assert.deepEqual(queries, ['0', '50']);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].documents[6].eventType, 'cancelled');
  const review = writes[0].documents[7];
  assert.equal(review.eventType, 'unverified');
  assert.equal(review.status, 'unknown');
  assert.match(review.reviewReason, /sequência/);
  assert.match(review.reviewHash, /^[0-9a-f]{64}$/);
  const changed = [...writes[0].documents];
  changed[7] = { ...review, reviewHash: '0'.repeat(64) };
  assert.notEqual(batchDigest(writes[0]), batchDigest({ ...writes[0], documents: changed }));
  assert.doesNotMatch(JSON.stringify(writes), /sintétic|ArquivoXml|<evento/);
});

test('chave inconsistente ou lacuna preserva todo o lote e o cursor; repetição recupera a sequência', async () => {
  const { run, writes, queries } = runner();
  await assert.rejects(run([registeredEvent(1, '1'), registeredEvent(2, '2', '2'.repeat(50))]), /não referencia/);
  await assert.rejects(run([registeredEvent(12, '1')]), /NSU esperado/);
  assert.equal(writes.length, 0);
  await run([registeredEvent(1, '2')]);
  assert.deepEqual(queries, ['0', '0', '0']);
  const review = writes[0].documents[0];
  const batch = { ...writes[0], documents: [{ nsu: '1', documentKey, eventType: 'unverified', status: 'unknown',
    reviewReason: review.reviewReason, reviewHash: review.reviewHash }] };
  assert.throws(() => validateBatch(batch), /inválido/);
  assert.equal(validateBatch(batch, { centralAdn: true }).documents[0].eventType, 'unverified');
});
