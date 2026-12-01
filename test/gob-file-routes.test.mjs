import test from 'node:test';
import assert from 'node:assert/strict';
import { createGobRouter } from '../src/integrations/gob-routes.mjs';

const document = '11222333000181';
const company = { id: 'c694f747-2c95-403c-8c38-109a12d23886', document, cnpj: document, active: true };
const viewer = { _id: 'viewer', active: true, role: 'member', companyCnpjs: [document], moduleGrants: { fiscal: 'view' } };
const parent = '/fiscal/gob/companies/' + company.id + '/cnd-federal/records/registro/attachments';

function app({ type = 'application/pdf', checked = false, snapshot = true } = {}) {
  const ref = { id: 'arq1', name: type === 'application/pdf' ? 'Certidão.pdf' : 'guia.xml' };
  let cache = null, reads = 0, downloads = 0, persisted = 0;
  let record = { checked, accountId: 'GOB-office', generation: 'g', attachments: checked ? [ref] : [] };
  const store = {
    recordAttachments: async () => snapshot ? record : null,
    liveFileRefs: async () => cache ? { accountId: 'GOB-office', attachments: [ref] } : null,
    rememberAttachmentRefs: async (_c,_p,_r,_old,found) => { record = { ...record, checked: true, attachments: found.attachments }; },
    readAttachedFile: async () => cache,
    saveAttachedFile: async (owner, scope, id, file, actor, binding) => {
      assert.deepEqual(binding, { entity: 'CndFederal', recordId: 'registro', obligation: null });
      assert.equal(actor, 'viewer'); assert.equal(owner.document, document); assert.equal(scope, 'GOB-office'); assert.equal(id, ref.id);
      cache = file; persisted++;
    },
  };
  const service = {
    readRecordAttachments: async (owner, panel, id) => {
      reads++; assert.equal(owner.id, company.id); assert.equal(panel.entity, 'CndFederal'); assert.equal(id, 'registro');
      return { accountId: 'GOB-office', attachments: [ref] };
    },
    downloadAttachment: async actual => {
      assert.equal(actual, ref); downloads++;
      return { data: Buffer.from(type === 'application/pdf' ? '%PDF-demo' : '<doc/>'), mimeType: type, name: ref.name };
    },
  };
  const router = createGobRouter({ clients: { get: async () => company }, service, collection: { store } });
  return {
    async call(url = parent, user = viewer, method = 'GET') {
      const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(data) { this.data = data; } };
      await router({ req: { url, method }, res, route: url.split('?')[0], user, send(_r,status,data) { Object.assign(res, {status,data}); } });
      return res;
    },
    service, get stats() { return { reads, downloads, persisted }; }, get ref() { return ref; },
  };
}

test('carrega referências omitidas em snapshots anteriores e anexa o arquivo autorizado uma única vez', async () => {
  const api = app();
  assert.deepEqual((await api.call()).data, { attachments: [api.ref] });
  const inline = await api.call(parent + '/arq1?view=1');
  assert.match(inline.headers['content-disposition'], /^inline;/);
  assert.equal(inline.headers['content-type'], 'application/pdf');
  assert.equal(inline.headers['x-content-type-options'], 'nosniff');
  assert.match(inline.headers['content-security-policy'], /sandbox/);
  assert.equal(inline.data.toString(), '%PDF-demo');
  assert.deepEqual(api.stats, { reads: 2, downloads: 1, persisted: 1 });
  api.service.readRecordAttachments = () => assert.fail('Cópia já vinculada ao snapshot e à empresa');
  const saved = await api.call(parent + '/arq1');
  assert.match(saved.headers['content-disposition'], /^attachment;/);
  assert.equal(saved.data.toString(), '%PDF-demo');
  assert.deepEqual((await api.call()).data.attachments, [api.ref]);
});

test('valida módulo fiscal, empresa, pai, formato de rota e campos restritos antes de ler bytes', async () => {
  const api = app({ checked: true });
  await assert.rejects(api.call(parent + '/outra-empresa'), { status: 404 });
  await assert.rejects(api.call(parent + '/arq1', { ...viewer, companyCnpjs: [] }), { status: 404 });
  await assert.rejects(api.call(parent + '/arq1', { ...viewer, moduleGrants: {} }), { status: 403 });
  await assert.rejects(api.call(parent.replace('/cnd-federal/', '/certificados/') + '/arq1'), { status: 404 });
  await assert.rejects(api.call(parent + '/arq1?view=1&view=1'), { status: 400 });
  await assert.rejects(api.call(parent + '/arq1?url=https://example.invalid'), { status: 400 });
  await assert.rejects(api.call(parent + '/arq1', viewer, 'POST'), { status: 405 });
  assert.deepEqual(api.stats, { reads: 0, downloads: 0, persisted: 0 });
});

test('valida o vínculo ao vivo antes do download mesmo com referência no snapshot', async () => {
  const api = app({ checked: true });
  api.service.readRecordAttachments = async () => ({ accountId: 'GOB-office', attachments: [] });
  await assert.rejects(api.call(parent + '/arq1'), { status: 404 });
  assert.equal(api.stats.downloads, 0);
  const changed = app();
  changed.service.readRecordAttachments = async () => ({ accountId: 'outra', attachments: [changed.ref] });
  await assert.rejects(changed.call(parent + '/arq1'), { status: 409 });
  assert.equal(changed.stats.downloads, 0);
});

test('XML fiscal é entregue como download mesmo quando o navegador pede visualização', async () => {
  const api = app({ type: 'application/xml' });
  const result = await api.call(parent + '/arq1?view=1');
  assert.equal(result.status, 200);
  assert.equal(result.headers['content-type'], 'application/octet-stream');
  assert.match(result.headers['content-disposition'], /^attachment;/);
});

test('documento consultado ao vivo fica ligado ao registro e reabre sem conexão ou snapshot', async () => {
  const api = app({ snapshot: false });
  const first = await api.call(parent + '/arq1');
  api.service.readRecordAttachments = async () => { throw Object.assign(new Error(), { code: 'GOB_UNAVAILABLE' }); };
  const second = await api.call(parent + '/arq1');
  assert.deepEqual(second.data, first.data);
  assert.deepEqual((await api.call()).data, { attachments: [api.ref], partial: true });
  await assert.rejects(api.call(parent + '/desconhecido'), { code: 'GOB_UNAVAILABLE' });
  assert.deepEqual(api.stats, { reads: 1, downloads: 1, persisted: 1 });
});

test('examinar verifica o registro na origem e retorna o diagnóstico permitido sem valores fiscais', async () => {
  const api = app({ checked: true });
  const fields = [{ field: 'documentoEmitido', type: 'objeto', populated: true }];
  api.service.readRecordAttachments = async () => ({ accountId: 'GOB-office', attachments: [], attachmentFields: fields });
  assert.deepEqual((await api.call(parent + '?examinar=1')).data, { attachments: [], attachmentFields: fields });
  await assert.rejects(api.call(parent + '/arq1?examinar=1'), { status: 400 });
  await assert.rejects(api.call(parent + '?view=1'), { status: 400 });
});

test('conferência global respeita a permissão fiscal e informa cobertura e progresso da empresa', async () => {
  const calls = [];
  const event = { reason:'documents', status:'paused', updatedAt:'2026-12-01T14:00:00Z',
    progress:{sectionIndex:0,recordsCollected:4,detailChecks:4,attachments:2,scanSections:{CndFederal:{status:'reading',records:4,detailChecks:4,attachments:2}}} };
  const plan = [{ entity:'Account', label:'Conta' }, { entity:'CndFederal', label:'CND Federal' }];
  const collection = {configured:true,service:{plan},documentPlan:[plan[1]],store:{status:async () => event},
    async controlScan(owner,action,actor){calls.push([owner.id,action,actor]);} };
  const router = createGobRouter({clients:{get:async () => company}, service:{configured:true},collection});
  const route = '/fiscal/gob/companies/'+company.id+'/documentos-gob/conferencia';
  const run = (user, method, action, url=route) => router({user,route,req:{method,url},res:{},
    readBody:async () => ({action}),send(_res,code,data){return {code,data};}});
  const member = await run(viewer,'GET');
  assert.equal(member.data.canScan,false);
  assert.equal(member.data.status,'paused');
  assert.equal(member.data.activePanel.entity,'CndFederal');
  assert.equal(member.data.sections[0].status,'excluded');
  assert.equal(member.data.progress.attachments,2);
  await assert.rejects(run(viewer,'POST','resume'),{status:403});
  await assert.rejects(run({...viewer,companyCnpjs:[]},'GET'),{status:404});
  const admin = {...viewer,role:'admin'};
  await assert.rejects(run(admin,'POST','apagar'),{status:400});
  await assert.rejects(run(admin,'GET',null,route+'?cliente=outra'),{status:400});
  assert.equal((await run(admin,'POST','resume')).code,202);
  assert.deepEqual(calls,[[company.id,'resume',viewer._id]]);
});
