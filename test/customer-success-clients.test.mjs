import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { handleSuccessDocumentRequests } from '../src/clients/success-document-requests.mjs';
import { canPerform } from '../src/platform/policy.mjs';

const clientId=randomUUID(), documentId=randomUUID();
const company={id:clientId,name:'Empresa de teste',code:'100',document:'11222333000181',
  active:true,modules:['documentos']};
const calls=[];
const clients={
  async get(id){return id===clientId?company:null;},
};
const documentRequests={
  async list(id,page,department){calls.push(['list',id,page,department]);return {items:[],page,hasMore:false};},
  async create(id,input,actor,verifyScope){
    calls.push(['create',id,input,actor]);
    return {id:documentId,department:input.department,title:input.title,status:'pendente'};
  },
  async updateStatus(id,requestId,status,actor,verifyScope,department){
    calls.push(['update',id,requestId,status,department]);return {id:requestId,status};
  },
  async getFile(id,requestId,department){
    calls.push(['getFile',id,requestId,department]);return {name:'resposta.pdf',size:4,data:Buffer.from('file')};
  },
};
const admin={role:'admin',active:true,_id:randomUUID()};
function invoke(method,route,body,user=admin) {
  return handleSuccessDocumentRequests({
    req:{method,url:'/v1/platform'+route},res:{},
    route:route.split('?')[0],user,send:(_res,status,body)=>({status,body}),
    readBody:async()=>body
  },clients,documentRequests);
}
test('permissões independentes de consulta e de envio no Sucesso do Cliente',()=>{
  const viewer={role:'member',active:true,moduleGrants:{'sucesso-do-cliente':{level:'view'}}};
  assert.equal(canPerform(viewer,'sucesso-do-cliente','clientDocumentRead'),true);
  assert.equal(canPerform(viewer,'sucesso-do-cliente','clientDocumentCreate'),false);
  assert.equal(canPerform(viewer,'sucesso-do-cliente','clientDocumentManage'),false);
  const editor={...viewer,moduleGrants:{'sucesso-do-cliente':{level:'edit'}}};
  assert.equal(canPerform(editor,'sucesso-do-cliente','clientDocumentCreate'),true);
});
test('listas retornam somente documentação do setor Sucesso do Cliente',async()=>{
  calls.length=0;
  const response=await invoke('GET','/clients/success/document-requests/'+clientId+'?page=2');
  assert.equal(response.status,200);
  assert.deepEqual(calls,[['list',clientId,2,'sucesso']]);
});
test('criação vincula automaticamente o setor e não aceita troca pelo formulário',async()=>{
  calls.length=0;
  const response=await invoke('POST','/clients/success/document-requests/'+clientId,
    {title:'Contrato social',department:'fiscal',purpose:'continuidade'});
  assert.equal(response.status,201);
  assert.equal(response.body.request.department,'sucesso');
  assert.equal(calls[0][2].department,'sucesso');
});
test('atualização exige escopo setorial e proíbe documento de outros setores',async()=>{
  calls.length=0;
  const response=await invoke('PATCH','/clients/success/document-requests/'+clientId+'/'+documentId,
    {status:'em-analise'});
  assert.equal(response.status,200);
  assert.deepEqual(calls,[['update',clientId,documentId,'em-analise','sucesso']]);
});
test('somente empresas ativas com Documentos habilitado recebem solicitação',async()=>{
  company.modules=[];
  await assert.rejects(invoke('POST','/clients/success/document-requests/'+clientId,
    {title:'Contrato social',purpose:'abertura'}),{status:409,code:'CLIENT_MODULE_DISABLED'});
  company.modules=['documentos'];
});

test('o cadastro de cada empresa confirma o módulo real do APP, sem pressupor que está desativado',async()=>{
  const yes=await invoke('GET','/clients/success/document-requests/'+clientId+'/profile');
  assert.equal(yes.status,200);
  assert.equal(yes.body.client.documentsEnabled,true);
  company.modules=[];
  const no=await invoke('GET','/clients/success/document-requests/'+clientId+'/profile');
  assert.equal(no.body.client.documentsEnabled,false);
  company.modules=['documentos'];
});
test('a API permite consultar resumo consolidado sem expor outros setores',async()=>{
  calls.length=0;
  documentRequests.summary=async(id,department)=>{
    calls.push(['summary',id,department]);
    return{total:4,pending:2,received:1,reviewing:0,completed:1,overdue:1};
  };
  const response=await invoke('GET','/clients/success/document-requests/'+clientId+'/summary');
  assert.equal(response.status,200);
  assert.equal(response.body.total,4);
  assert.deepEqual(calls,[['summary',clientId,'sucesso']]);
});
test('filtro inválido é rejeitado no servidor; não permite descobrir documentos de outro setor',async()=>{
  await assert.rejects(invoke('GET','/clients/success/document-requests/'+clientId+'?status=externo'),
    {status:400,code:'DOCUMENT_REQUEST_STATUS'});
});
test('sem permissão de leitura não acessa perfil ou métricas',async()=>{
  const forbidden={role:'member',active:true,_id:randomUUID(),moduleGrants:{}};
  await assert.rejects(invoke('GET','/clients/success/document-requests/'+clientId+'/profile',null,forbidden),
    {status:403,code:'FORBIDDEN'});
});
