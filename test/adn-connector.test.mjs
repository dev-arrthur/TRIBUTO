import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { metadataFromAdnItem, interpretAdnResponse, batchFromAdn, AdnFormatError, queryAdnDfe } from '../src/agent/adn-connector.mjs';
import { validateBatch } from '../src/api/validation.mjs';
import { batchDigest } from '../src/api/mysql-store.mjs';

const companyCnpj = '11222333000181';
const key = '12345678901234567890123456789012345678901234567890';
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse">
  <infNFSe Id="NFS${key}">
    <nNFSe>000123</nNFSe><cLocEmi>3106200</cLocEmi>
    <emit><CNPJ>${companyCnpj}</CNPJ></emit>
    <valores><vLiq>125.30</vLiq></valores>
    <DPS><infDPS><dhEmi>2026-11-23T23:00:00-03:00</dhEmi><dCompet>2026-11-01</dCompet>
      <toma><CNPJ>11444777000161</CNPJ></toma></infDPS></DPS>
  </infNFSe>
</NFSe>`;
const item = { NSU: '12', TipoDocumento: 'NFSE', ChaveAcesso: key, ArquivoXml: gzipSync(xml).toString('base64') };

test('extrai somente metadados de uma NFS-e nacional e preserva competência local', () => {
  const doc = metadataFromAdnItem(item, companyCnpj);
  assert.deepEqual(doc, {
    nsu: '12', documentKey: key, number: '000123', issuedAt: '2026-11-24T02:00:00.000Z', competence: '2026-11',
    providerCnpj: companyCnpj, recipientCnpj: '11444777000161', amountCents: 12530,
    status: 'active', municipalityCode: '3106200', eventType: 'issued',
  });
  assert.equal(JSON.stringify(doc).includes('<NFSe'), false);
  const processed = xml.replace('<nNFSe>', '<dhProc>2026-12-02T12:30:00-03:00</dhProc><nNFSe>');
  const later = metadataFromAdnItem({ ...item, ArquivoXml: gzipSync(processed).toString('base64') }, companyCnpj);
  assert.equal(later.issuedAt, '2026-12-02T15:30:00.000Z');
  assert.equal(later.competence, '2026-11');
});

test('lote grande consulta exatamente o próximo NSU uma vez, com mTLS e sem recorrer a outro host', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'tributo-adn-pfx-'));
  const pfxPath = path.join(temp, 'sintetico');
  const params = { environment: 'restricted', pfxPath, passphrase: 'teste', companyCnpj, nsu: '11' };
  function transport(responses, calls) {
    return (url, options, onResponse) => {
      calls.push(url.pathname + url.search);
      assert.equal(url.origin, 'https://adn.producaorestrita.nfse.gov.br');
      assert.equal(options.method, 'GET');
      assert.equal(options.rejectUnauthorized, true);
      assert.ok(options.pfx.length);
      const request = new EventEmitter();
      request.end = () => {
        const [code, body] = responses.shift();
        const response = Readable.from([Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))]);
        Object.assign(response, { statusCode: code, headers: {} });
        onResponse(response);
      };
      return request;
    };
  }
  const big = Buffer.alloc(1_000_001, 'x');
  try {
    await writeFile(pfxPath, 'não é um certificado');
    const calls = [];
    const ok = await queryAdnDfe(params, transport([[200, big], [200, { TipoConsulta: 'CnpjBase', DFe: item }]], calls));
    assert.equal(ok.documents[0].nsu, '12');
    assert.deepEqual(calls, ['/contribuintes/DFe/11?cnpjConsulta=' + companyCnpj + '&lote=true',
      '/contribuintes/DFe/12?cnpjConsulta=' + companyCnpj + '&lote=false']);
    for (const [second, error] of [[big, /acima do limite/], [{ TipoConsulta: 'CnpjBase', DFe: { ...item, NSU: '13' } }, /NSU individual/]]) {
      const attempts = [];
      await assert.rejects(queryAdnDfe(params, transport([[200, big], [200, second]], attempts)), error);
      assert.equal(attempts.length, 2);
    }
    const attempts = [];
    await assert.rejects(queryAdnDfe(params, transport([[400, { Erros: [{ Codigo: 'E2245' }] }]], attempts)), /E2245/);
    assert.equal(attempts.length, 1);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('não confirma NSU se a resposta puder ocultar evento, XML não confiável ou chave trocada', () => {
  assert.throws(() => metadataFromAdnItem({ ...item, TipoDocumento: 'EVENTO' }, companyCnpj), /não referencia/);
  assert.throws(() => metadataFromAdnItem({ ...item, ChaveAcesso: '9'.repeat(50) }, companyCnpj), /não confere/);
  const injected = `<!DOCTYPE NFSe [<!ENTITY xxe SYSTEM "file:///c:/private">]>${xml}`;
  assert.throws(() => metadataFromAdnItem({ ...item, ArquivoXml: gzipSync(injected).toString('base64') }, companyCnpj), /entidades externas/);
  assert.throws(() => metadataFromAdnItem(item, '00000000000000'), /não referencia/);
});

test('intermediação preserva os papéis e o isolamento entre CNPJs da mesma raiz', () => {
  const intermediary = '11222333000262';
  const original = xml.replace('</infDPS>', '<interm><CNPJ>' + intermediary + '</CNPJ></interm></infDPS>');
  const invoice = { ...item, ArquivoXml: gzipSync(original).toString('base64') };
  const response = interpretAdnResponse(200, { TipoConsulta: 'CnpjBase', LoteDFe: [invoice] }, intermediary);
  const valid = validateBatch(batchFromAdn(intermediary, '12', response));
  assert.equal(valid.documents[0].intermediaryCnpj, intermediary);
  assert.equal(valid.documents[0].providerCnpj, companyCnpj);
  assert.notEqual(batchDigest(valid), batchDigest({ ...valid, documents: [{ ...valid.documents[0], intermediaryCnpj: null }] }));
  assert.throws(() => validateBatch({ ...valid, companyCnpj: '11222333000343', documents: response.documents }), /empresa fora/);
});

test('concilia apenas eventos registrados com chave e tipo confirmados, sem criar uma emissão', () => {
  const eventItem = (code, idCode = code, keyInRequest = key) => {
    const event = '<evento><infEvento Id="EVT' + key + idCode + '001"><nSeqEvento>1</nSeqEvento>' +
      '<pedRegEvento><infPedReg><chNFSe>' + keyInRequest + '</chNFSe><e' + code + '><xDesc>Teste</xDesc></e' + code +
      '></infPedReg></pedRegEvento></infEvento></evento>';
    return { ...item, TipoDocumento: 'EVENTO', ArquivoXml: gzipSync(event).toString('base64') };
  };
  for (const [code, type] of [['101101', 'cancelled'], ['105104', 'cancelled'], ['305101', 'cancelled'],
    ['105102', 'substituted'], ['101103', 'other'], ['105105', 'other'], ['203206', 'other']]) {
    const response = interpretAdnResponse(200, { TipoConsulta: 'Procuracao', LoteDFe: [eventItem(code)] }, companyCnpj);
    const batch = batchFromAdn(companyCnpj, '12', response);
    const [event] = validateBatch(batch).documents;
    assert.equal(event.eventType, type);
    assert.equal(event.issuedAt, null);
    assert.equal(event.amountCents, null);
    assert.equal(event.status, type === 'other' ? 'unknown' : type);
    assert.throws(() => batchFromAdn('11222333000262', '12', response), /fora do CNPJ/);
  }
  assert.throws(() => metadataFromAdnItem(eventItem('999999'), companyCnpj), /sem mapeamento/);
  assert.throws(() => metadataFromAdnItem(eventItem('101101', '105105'), companyCnpj), /não confere/);
  assert.throws(() => metadataFromAdnItem(eventItem('101101', '101101', '9'.repeat(50)), companyCnpj), /não referencia/);
});

test('distingue fim temporário do cursor de falha de procuração e formato desconhecido', () => {
  assert.deepEqual(interpretAdnResponse(404, { Erros: [{ Codigo: 'E2220' }] }, companyCnpj), { kind: 'no_document' });
  assert.deepEqual(interpretAdnResponse(404, { StatusProcessamento: 'NENHUM_DOCUMENTO_LOCALIZADO', LoteDFe: [] }, companyCnpj), { kind: 'no_document' });
  assert.throws(() => interpretAdnResponse(404, { StatusProcessamento: 'NenhumDocumentoLocalizado', Erros: [{ Codigo: 'E2245' }] }, companyCnpj), /E2245/);
  assert.throws(() => interpretAdnResponse(400, { Erros: [{ Codigo: 'E2245' }] }, companyCnpj), /E2245/);
  assert.throws(() => interpretAdnResponse(200, { TipoConsulta: 'Procuracao', SomethingElse: [] }, companyCnpj), AdnFormatError);
  assert.equal(interpretAdnResponse(200, { TipoConsulta: 'Procuracao', LoteDFe: [item] }, companyCnpj).documents[0].documentKey, key);
});

test('cria lote repetível sem XML e só a partir do cursor esperado', () => {
  const result = interpretAdnResponse(200, { TipoConsulta: 'Procuracao', LoteDFe: [item] }, companyCnpj);
  const batch = batchFromAdn(companyCnpj, '12', result);
  assert.equal(batch.batchId, `adn-${companyCnpj}-12-12`);
  assert.equal(JSON.stringify(batch).includes('ArquivoXml'), false);
  assert.throws(() => batchFromAdn(companyCnpj, '13', result), /NSU esperado/);
});
