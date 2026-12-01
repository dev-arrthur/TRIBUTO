import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';
import { createClientAccessAdminRouter } from '../src/clients/access-routes.mjs';
import { ClientAccessStore } from '../src/clients/access-store.mjs';
import { ClientWorkspaceStore } from '../src/clients/workspace-store.mjs';
import { ClientMySqlStore } from '../src/clients/mysql-store.mjs';

const item = randomUUID();
const company = { id:randomUUID(), name:'Empresa piloto', cnpj:'11222333000181', document:'11222333000181', active:true, modules:['guias'] };
const personal = { id:randomUUID(), name:'Cadastro PF', document:'52998224725', active:true, modules:['guias'] };
const caepf = { id:randomUUID(), name:'Cadastro CAEPF', document:'123.456.789/001-00', active:true, modules:[] };
const staff = { _id:randomUUID(), active:true, role:'member', moduleGrants:{tecnologia:'manage'}, companyCnpjs:[company.cnpj] };

function fixture({ assigned = [], loseScope = false } = {}) {
  const records = [company, personal, caepf];
  const writes = [];
  const pool = { async execute(sql, params = []) {
    if (sql.includes('SELECT user_id FROM platform_client_responsibles')) {
      return [assigned.includes(params[0]) && params[1] === staff._id ? [{ user_id:staff._id }] : []];
    }
    if (sql.includes('SELECT active,company_cnpjs,company_access_mode')) return [[{ active:1,
      company_cnpjs:JSON.stringify(loseScope ? [] : staff.companyCnpjs), company_access_mode:'selected' }]];
    if (sql.includes('SELECT 1 AS denied') || sql.includes('SELECT client_id FROM platform_client_accounts')) return [[]];
    if (sql.startsWith('SELECT id FROM platform_client_workspace_items')) return [params[0] === item ? [{id:item}] : []];
    if (/^\s*(INSERT|UPDATE|DELETE)/.test(sql)) writes.push(sql);
    return [[]];
  } };
  const platform = { pool, rows:async () => assigned.map(client_id => ({ id:staff._id, name:'Equipe', client_id })), transaction:callback=>callback(pool),
    insertAudit:async()=>{} };
  const clients = new ClientMySqlStore(platform);
  clients.get = async key => records.find(client => client.id === key || client.document === key);
  clients.find = async (_connection, key) => clients.get(key);
  clients.list = async () => records;
  const workspaceStore = new ClientWorkspaceStore(platform);
  const accessStore = new ClientAccessStore(platform);
  const router = createClientAdminRouter({ clients, workspaceStore, accessAdmin:createClientAccessAdminRouter({ clientStore:clients, accessStore }) });
  const visit = (route,method='GET',data={},user=staff)=>router.handleHttp({
    req:{url:'/v1/platform'+route,method},res:{},route,user,send:(_res,status,body)=>({status,body}),
    readBody:async()=>data, requireAdmin:()=>assert.fail('O gestor delegado não depende do papel de administrador.'), logger:console,
  });
  return { visit, writes };
}

test('Tecnologia gerencia o APP Cliente conforme a carteira e a responsabilidade, sem exigir acesso ao diretório', async () => {
  const {visit,writes} = fixture({ assigned:[personal.id] });
  assert.deepEqual((await visit('/clients/app')).body.clients.map(c=>c.id),[company.id,personal.id]);
  assert.equal((await visit('/clients/'+personal.id+'/access')).status,200);
  assert.equal((await visit('/clients/app/'+personal.id)).status,200);
  await assert.rejects(visit('/clients/'+company.id), { status:403, code:'FORBIDDEN' });
  for (const grant of ['view','edit',{level:'manage',blockedActions:['clientAppManage']}]) {
    await assert.rejects(visit('/clients/app','GET',{}, {...staff,moduleGrants:{tecnologia:grant}}),{status:403});
  }
  for (const [path,method,data] of [
    ['/clients/app/'+caepf.id,'GET'], ['/clients/app/'+caepf.id+'/modules','PUT',{modules:[]}],
    ['/clients/app/'+caepf.id+'/guias','GET'], ['/clients/app/'+caepf.id+'/guias/'+item+'/file','HEAD'],
    ['/clients/'+caepf.id+'/access','GET'], ['/clients/'+caepf.id+'/access/reset','POST'], ['/clients/'+caepf.id+'/access','DELETE'],
  ]) await assert.rejects(visit(path,method,data),{status:404});
  assert.equal(writes.length,0);
  await assert.rejects(visit('/clients/app/'+company.id+'/modules','PUT',{}),{status:400});
  assert.equal((await visit('/clients/app/'+company.id+'/modules','PUT',{modules:['guias']})).status,200);
  assert.equal((await visit('/clients/app/'+company.id+'/guias','POST',{title:'Guia'})).status,201);
  assert.deepEqual((await visit('/clients/app/'+company.id+'/guias/'+item,'PATCH',{status:'pago'})).body,{id:item,status:'pago'});
  await assert.rejects(visit('/clients/app/'+company.id+'/financeiro','POST',{title:'Outro'}),{status:409});
  await assert.rejects(visit('/clients/app/'+randomUUID()+'/documentos'),{status:404});
  const full={...staff,companyCnpjs:[],companyAccessMode:'all',visibleCompanyCnpjs:[company.cnpj],hiddenCompanyIds:[personal.id]};
  assert.deepEqual((await visit('/clients/app','GET',{},full)).body.clients.map(c=>c.id),[company.id,caepf.id]);
});

test('a revogação da carteira antes do commit bloqueia módulos, publicações, situações e credenciais', async () => {
  const {visit,writes} = fixture({loseScope:true});
  for (const [path,method,data] of [
    ['/clients/app/'+company.id+'/modules','PUT',{modules:[]}],
    ['/clients/app/'+company.id+'/guias','POST',{title:'Guia'}],
    ['/clients/app/'+company.id+'/guias/'+item,'PATCH',{status:'pago'}],
    ['/clients/'+company.id+'/access/reset','POST'], ['/clients/'+company.id+'/access','DELETE'],
  ]) await assert.rejects(visit(path,method,data),{status:404,code:'CLIENT_NOT_FOUND'});
  assert.deepEqual(writes,[]);
});
