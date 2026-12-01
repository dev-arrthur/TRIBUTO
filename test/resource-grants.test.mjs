import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { canPerformDossier, resourcePermissionsFor } from '../src/platform/policy.mjs';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';
import { createDossierRouter } from '../src/dossiers/routes.mjs';

const member = { _id: randomUUID(), name: 'Colaborador', active: true, role: 'member', moduleGrants: {} };
const pj = { id: randomUUID(), document: '11222333000181', cnpj: '11222333000181', active: true };
const outsider = { id: randomUUID(), document: '00000000000191', cnpj: '00000000000191', active: true };
const pf = { id: randomUUID(), document: '53033330059', cnpj: null, active: true };
const userWith = (resource, grants, other) => ({ ...member, resourceGrants: { [resource]: grants }, ...other });
const call = (router, route, user, method = 'GET', body = {}) => router.handleHttp({
  req: { method, url: route }, res: {}, route: route.split('?')[0], user, logger: console,
  readBody: async () => body, send: (_, status, data) => ({ status, data }),
  requireAdmin: user => { if (user.role !== 'admin') throw Object.assign(Error('Permissão administrativa'), { status: 403 }); },
});

test('permissões explícitas preservam padrões das contas e o controle próprio de honorários', () => {
  assert.equal(resourcePermissionsFor(member).clients.read, false);
  assert.deepEqual(resourcePermissionsFor({ ...member, moduleGrants: { 'sucesso-do-cliente': 'edit' } }).dossiers,
    { read: true, create: true, edit: true, delete: true });
  const independent = userWith('dossiers', { read: true, create: false, edit: true, delete: true });
  assert.equal(canPerformDossier(independent, 'dossierEdit'), true);
  assert.equal(canPerformDossier(independent, 'dossierDelete'), true);
  for (const action of ['dossierFeesRead', 'dossierFees', 'dossierCreate', 'dossierLink']) {
    assert.equal(canPerformDossier(independent, action), false);
  }
  assert.equal(canPerformDossier({ ...independent, role:'admin' }, 'dossierFeesRead'), false);
  const blocked = userWith('dossiers', { read:false }, { role: 'admin', moduleGrants: { diretoria: 'manage' } });
  for (const action of ['dossierRead','dossierCreate','dossierEdit','dossierDelete','dossierFeesRead','dossierFees','dossierLink']) {
    assert.equal(canPerformDossier(blocked, action), false);
  }
  assert.equal(resourcePermissionsFor({ ...independent, active: false }).dossiers.read, false);
});

test('editar um dossiê e arquivar/restaurar exigem direitos independentes', async () => {
  const route = '/dossiers/' + randomUUID();
  const archived = [];
  const store = {
    read: async (_, id, options) => ({ id, includeFees: options.includeFees }),
    setArchived: async (_, id, rev, value) => archived.push([id, rev, value]),
  };
  const router = createDossierRouter(store);
  const archive = userWith('dossiers', { read: true, delete: true });
  assert.equal((await call(router, route, archive)).data.dossier.includeFees, false);
  assert.equal((await call(router, route + '/archive', archive, 'POST', { revision: 2 })).status, 200);
  assert.equal((await call(router, route + '/restore', archive, 'POST', { revision: 3 })).status, 200);
  assert.deepEqual(archived.map(row => row[2]), [true, false]);
  await assert.rejects(call(router, route, archive, 'PUT'), { status: 403 });
  await assert.rejects(call(router, route + '/archive', userWith('dossiers', { read:true, edit:true }), 'POST'), { status: 403 });
  await assert.rejects(call(router, '/dossiers', archive, 'POST'), { status: 403 });
});

test('diretório delegado limita registros por carteira ou responsabilidade e preserva a visibilidade restrita', async () => {
  const viewer = userWith('clients', { read:true, delete:true }, { companyCnpjs: [pj.cnpj] });
  const records = [pj, pf, outsider];
  const clientBy = id => records.find(c => c.id === id);
  const clients = {
    list: async () => records, get: async id => clientBy(id),
    platformStore: { rows: async () => [{ client_id: pf.id, id:member._id, name:member.name, module_grants:'{}' }] },
    pool: { execute: async (_, [id]) => [id === pf.id ? [{ user_id:member._id }] : []] },
    setActive: async (id, active, who, revoke, guard) => {
      assert.equal(who, member._id);
      const connection = { execute: async sql => sql.includes('company_cnpjs')
        ? [[{ active:1, company_cnpjs:JSON.stringify(viewer.companyCnpjs) }]] : [[]] };
      await guard(connection, clientBy(id));
      return { id, active };
    },
  };
  const router = createClientAdminRouter({ clients, certificates: { status: async () => null } });
  assert.deepEqual((await call(router, '/clients', viewer)).data.clients.map(c => c.id), [pj.id, pf.id]);
  assert.equal((await call(router, '/clients/' + pf.id, viewer)).status, 200);
  const priv = { ...viewer, hiddenCompanyIds: [pf.id], hiddenCompanyDocuments: [pf.document] };
  await assert.rejects(call(router, '/clients/' + pf.id, priv), { status:404 });
  await assert.rejects(call(router, '/clients/' + outsider.id, viewer), { status:404 });
  assert.deepEqual((await call(router, '/clients/' + pj.id, viewer, 'DELETE')).data.client, {id: pj.id, active:false});
  await assert.rejects(call(router, '/clients/' + pj.id, viewer, 'PATCH', { nickname:'a' }), { status:403 });
  await assert.rejects(call(router, '/clients/' + outsider.id + '/deactivate', viewer, 'POST'), { status:404 });
});

test('delegar cadastro e edição de clientes não habilita horários de coleta, certificados ou módulos do portal', async () => {
  const editor = userWith('clients', { read:true, create:true, edit:true }, {companyCnpjs:[pj.cnpj]});
  const router = createClientAdminRouter({ clients: { get: async () => pj } });
  for (const field of ['certificate','modules','notesProvider','gobSchedule','invoiceSchedule','consumerSchedule','serviceInvoiceSchedule']) {
    const payload = { [field]: null };
    await assert.rejects(call(router, '/clients', editor, 'POST', payload), { status:403 });
    await assert.rejects(call(router, '/clients/' + pj.id, editor, 'PATCH', payload), { status:403 });
  }
});
