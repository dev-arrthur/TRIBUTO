import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { ApiError, sha256 } from '../src/api/validation.mjs';
import { ClientDocumentRequestStore, validateDocumentRequest } from '../src/clients/document-requests-store.mjs';
import { createClientPortalRouter } from '../src/clients/access-routes.mjs';

const clientId=randomUUID();
const requestId=randomUUID();
const csrf='c'.repeat(64);
const token='a'.repeat(64);
const file={name:'folha.pdf',base64:Buffer.from('%PDF-1.7 TEST').toString('base64')};

test('pedidos aceitam apenas setor, finalidade e prazo válidos', () => {
  const base={department:'dp',purpose:'continuidade',title:'Folha de pagamento'};
  assert.deepEqual(validateDocumentRequest(base),{...base,description:null,dueDate:null});
  assert.deepEqual(validateDocumentRequest({...base,department:'fiscal',purpose:'abertura',dueDate:'2026-12-21'}),
    {...base,department:'fiscal',purpose:'abertura',description:null,dueDate:'2026-12-21'});
  assert.throws(()=>validateDocumentRequest({...base,department:'geral'}),{code:'CLIENT_DOCUMENT_REQUEST_INVALID'});
  assert.throws(()=>validateDocumentRequest({...base,purpose:'intercambio'}),{code:'CLIENT_DOCUMENT_REQUEST_INVALID'});
  assert.throws(()=>validateDocumentRequest({...base,dueDate:'2026-02-31'}),{code:'CLIENT_DOCUMENT_REQUEST_INVALID'});
});

test('criação, resposta e conclusão preservam auditoria e escopo da empresa', async () => {
  const executed=[];const audits=[];let record={id:requestId,status:'pendente'};
  const conn={
    async query(sql){ executed.push({sql,params:[]}); },
    async execute(sql,params=[]){
    executed.push({sql,params});
    if(sql.startsWith('SELECT id,status FROM platform_client_document_requests'))return [[record]];
    if(sql.startsWith('SELECT id, status FROM platform_client_document_requests'))return [[record]];
    if(sql.startsWith('SELECT response_filename'))return [[{name:'folha.pdf',size:9,data:Buffer.from('PDF teste')}]];
    if(sql.startsWith('UPDATE platform_client_document_requests SET status='))record={...record,status:params[0]};
    return [[]];
  }};
  const store=new ClientDocumentRequestStore({pool:conn,transaction:fn=>fn(conn),insertAudit:async(_db,event,actor,client,data)=>{
    audits.push({event,actor,client,data});
  }});
  await store.initialize();
  assert.ok(executed.some(x=>x.sql.includes('CREATE TABLE IF NOT EXISTS platform_client_document_requests')));
  let checked=0;
  const verifyScope=async connection=>{assert.equal(connection,conn);checked++;};
  const req=await store.create(clientId,{department:'dp',purpose:'continuidade',title:'Folha'},'user-id',verifyScope);
  assert.equal(req.status,'pendente');assert.equal(checked,1);
  const reply=await store.respond(clientId,requestId,file);
  assert.equal(reply.status,'aguardando-aprovacao');
  assert.equal(reply.responseFilename,'folha.pdf');
  assert.equal(record.status,'aguardando-aprovacao');
  assert.equal((await store.getFile(clientId,requestId)).name,'folha.pdf');
  const done=await store.updateStatus(clientId,requestId,'concluido','user-id',verifyScope);
  assert.equal(done.status,'concluido');assert.equal(checked,2);
  await assert.rejects(store.respond(clientId,requestId,file),{code:'DOCUMENT_REQUEST_NOT_ACCEPTING_FILES',status:409});
  assert.deepEqual(audits.map(x=>x.event),[
    'client.document-request.create','client.document-request.respond','client.document-request.status']);
  assert.ok(audits.every(a=>a.client===clientId));
});

test('API do cliente exige sessão, módulo Documentos, CSRF e bloqueia acesso a pedidos de outra empresa', async t => {
  const c={id:clientId,document:'11222333000181',active:true,modules:['documentos'],name:'Empresa teste'};
  let purpose='active';const calls=[];let allowed=true;
  const requests={
    async list(id,page){calls.push(['list',id,page]);return{items:[],page,hasMore:false};},
    async respond(id,requestId,file){calls.push(['respond',id,requestId,file.name]);return{id:requestId,status:'aguardando-aprovacao'};},
    async getFile(id,requestId){calls.push(['file',id,requestId]);return{name:'folha.pdf',data:Buffer.from('PDF'),size:3};},
  };
  const router=createClientPortalRouter({
    accessStore:{
      async getSession(id){return id===sha256(token)?{purpose,clientId,csrfToken:csrf}:null;},
      async getAccount(){return{status:purpose==='active'?'active':'activation_pending'};},
    },
    clientStore:{async get(key){return key===clientId?c:null;},async isRestricted(){return false;}},
    workspaceStore:{},documentRequests:requests,secureCookies:false,
  });
  const server=http.createServer(async (req,res)=>{
    try{await router(req,res,new URL(req.url,'http://localhost').pathname);}
    catch(error){res.writeHead(error instanceof ApiError?error.status:500,{'content-type':'application/json'});res.end(JSON.stringify({error:error.code,message:error.message}));}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port+'/v1/client/document-requests';
  const cookie={cookie:'maximumClient='+token};
  const get=(route,headers=cookie)=>fetch(base+route,{headers});
  const post=(route,headers)=>fetch(base+route,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({file})});
  assert.equal((await get('',{})).status,401);
  assert.equal((await get('',cookie)).status,200);
  assert.equal((await get('?page=2',cookie)).status,200);
  assert.deepEqual(calls.slice(0,2),[['list',clientId,1],['list',clientId,2]]);
  const noCsrf=await post('/'+requestId+'/respond',cookie);
  assert.equal(noCsrf.status,403);
  const accepted=await post('/'+requestId+'/respond',{...cookie,'x-csrf-token':csrf});
  assert.equal(accepted.status,200);
  assert.equal((await accepted.json()).status,'aguardando-aprovacao');
  assert.equal((await get('/'+requestId+'/arquivo',cookie)).status,200);
  c.modules=[];
  assert.equal((await get('',cookie)).status,403);
  c.modules=['documentos'];purpose='activation';
  assert.equal((await get('',cookie)).status,403);
});
