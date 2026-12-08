import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ClientDocumentRequestStore } from '../src/clients/document-requests-store.mjs';

const filePayload = label=>({
  name:label+'.pdf',base64:Buffer.from('%PDF-1.7 '+label).toString('base64'),
});
function mockStore(){
  const clientId=randomUUID(),requestId=randomUUID();
  const record={id:requestId,status:'pendente',response_filename:null};
  const versions=[],audit=[],events=[];
  const connection={
    async query(){return [[]];},
    async execute(sql,args=[]){
      if(sql.startsWith('SELECT id,status FROM platform_client_document_requests'))return [[record]];
      if(sql.startsWith('SELECT id, status FROM platform_client_document_requests'))return [[record]];
      if(sql.startsWith('SELECT COALESCE(MAX(version),0)'))return [[{latest:versions.length}]];
      if(sql.includes('INSERT INTO platform_client_document_request_files') && sql.includes(' SELECT '))return [{affectedRows:0}];
      if(sql.includes('INSERT INTO platform_client_document_request_files') && sql.includes('VALUES')){
        versions.push({id:args[0],clientId:args[1],requestId:args[2],version:args[3],name:args[4],
          size:args[5],data:args[6]});
        return [{affectedRows:1}];
      }
      if(sql.startsWith('UPDATE platform_client_document_requests SET status=?,response_filename=')){
        record.status=args[0];record.response_filename=args[1];return [{affectedRows:1}];
      }
      if(sql.startsWith('UPDATE platform_client_document_requests SET status=')){
        record.status=args[0];return [{affectedRows:1}];
      }
      if(sql.startsWith('INSERT INTO platform_client_document_request_events')){
        events.push({kind:args[4],status:args[6],note:args[7]});return [{affectedRows:1}];
      }
      if(sql.startsWith('SELECT id,version,filename AS name')){
        return [versions.slice().reverse().map(v=>({id:v.id,version:v.version,filename:v.name,
          name:v.name,size:v.size,created_at:new Date()}))];
      }
      if(sql.startsWith('SELECT v.filename AS name')){
        const v=versions.find(x=>x.id===args[0]&&x.requestId===args[1]&&x.clientId===args[2]);
        return [[v?{name:v.name,size:v.size,data:v.data}:null]];
      }
      if(sql.startsWith('SELECT response_filename AS name'))return [[null]];
      return [[]];
    }
  };
  const store=new ClientDocumentRequestStore({
    pool:connection,transaction:callback=>callback(connection),
    insertAudit:async(_connection,event,actor,client,data)=>audit.push({event,actor,client,data}),
  });
  return {store,clientId,requestId,record,versions,audit,events,
    scope:async()=>{}};
}
test('envio gera aguardando aprovação e impede sobrescrita antes da revisão',async()=>{
  const x=mockStore();await x.store.initialize();
  const a=await x.store.respond(x.clientId,x.requestId,filePayload('primeira'));
  assert.equal(a.status,'aguardando-aprovacao');
  assert.equal(a.version,1);
  assert.equal(x.record.status,'aguardando-aprovacao');
  assert.equal(x.versions.length,1);
  await assert.rejects(x.store.respond(x.clientId,x.requestId,filePayload('indevida')),
    {code:'DOCUMENT_REQUEST_NOT_ACCEPTING_FILES',status:409});
  assert.equal(x.versions.length,1);
});
test('correção exige explicação e novo envio preserva as duas versões',async()=>{
  const x=mockStore();await x.store.initialize();
  await x.store.respond(x.clientId,x.requestId,filePayload('primeira'));
  await assert.rejects(x.store.updateStatus(x.clientId,x.requestId,'correcao-solicitada',
    'staff',x.scope,'sucesso'),{code:'CLIENT_DOCUMENT_REQUEST_INVALID'});
  await x.store.updateStatus(x.clientId,x.requestId,'correcao-solicitada','staff',x.scope,
    'sucesso','O documento está cortado, enviar digitalização completa.');
  assert.equal(x.record.status,'correcao-solicitada');
  const b=await x.store.respond(x.clientId,x.requestId,filePayload('corrigida'));
  assert.equal(b.version,2);
  assert.equal(b.status,'aguardando-aprovacao');
  assert.equal(x.versions.length,2);
  assert.equal(x.versions[0].name,'primeira.pdf');
  assert.equal(x.versions[1].name,'corrigida.pdf');
  const older=await x.store.getFile(x.clientId,x.requestId,'sucesso',x.versions[0].id);
  assert.equal(older.name,'primeira.pdf');
  const list=await x.store.versions(x.clientId,x.requestId);
  assert.deepEqual(list.map(row=>row.version),[2,1]);
  assert.ok(x.events.some(row=>row.status==='correcao-solicitada'
    && row.note.includes('digitalização completa')));
});
test('equipe pode aprovar após a correção e impedir novos envios',async()=>{
  const x=mockStore();await x.store.initialize();
  await x.store.respond(x.clientId,x.requestId,filePayload('contrato'));
  await x.store.updateStatus(x.clientId,x.requestId,'concluido','staff',x.scope,'sucesso','Documento aprovado.');
  assert.equal(x.record.status,'concluido');
  await assert.rejects(x.store.respond(x.clientId,x.requestId,filePayload('outro')),
    {code:'DOCUMENT_REQUEST_NOT_ACCEPTING_FILES',status:409});
});
