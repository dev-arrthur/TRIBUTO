import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { S3D_COLUMNS, parseS3dCsv } from '../src/clients/s3d-csv.mjs';
import { importS3d, mergeS3dRecord, s3dSource } from '../src/clients/s3d-import.mjs';
import { clientFields } from '../src/clients/profile-fields.mjs';
import { createClientAdminRouter } from '../src/clients/admin-routes.mjs';

const actor = {_id:randomUUID(),role:'admin',active:true,moduleGrants:{}};
const input = {'ID':'101','CNPJ':'11.222.333/0001-81','Razão social':'Empresa de Teste','Nome fantasia':'Teste',
  'Ativa?':'Ativa','Grupo de Empresas':'Grupo A e B','Empresa Isenta':'Não','Regime':'LUCRO PRESUMIDO',
  'Fone':'(11) 3333-4444', 'Comentários e anotações gerais':'Primeira linha;\n"segunda"','Honorários':'*****'};
function csv(rows, columns = S3D_COLUMNS) {
  const quote = v => '"' + String(v ?? '').replaceAll('"','""') + '"';
  return '\ufeff'+[columns,...rows.map(row=>columns.map(c=>row[c]))].map(row=>row.map(quote).join(';')).join('\r\n');
}
function dbFixture() {
  const records = new Map(), sources = new Map(), audits = [], writes = [];
  const db = { async execute(sql, args) {
    if (sql.startsWith('SELECT c.id,c.name')) return [[...records.values()].filter(r => r.cnpj && args.includes(r.doc)).map(r=>({...r}))];
    if (sql.startsWith('SELECT p.id,p.document_number')) return [[...records.values()].filter(r => !r.cnpj && args.includes(r.doc)).map(r=>({...r}))];
    if (sql.startsWith('SELECT document_number, ')) return [[...records.values()].flatMap(record => {
      const manual_code = JSON.parse(record.detail_json || '{}').code?.toUpperCase();
      return args.includes(manual_code) ? [{manual_code,document_number:record.doc}] : [];
    })];
    if (sql.startsWith('SELECT client_id,source_code')) return [[...sources.values()].filter(r => args.includes(r.client_id) || args.includes(r.source_code)).map(r=>({...r}))];
    if (sql.startsWith('SELECT 1 AS denied')) return [[]];
    if (sql.startsWith('SELECT fields_json,fee_value')) return [[sources.get(args[0])].filter(Boolean)];
    writes.push(sql);
    if (sql.startsWith('INSERT INTO platform_companies')) {
      const [id,doc,name,active,created_at]=args;
      records.set(doc,{id,doc,name,cnpj:doc,active,created_at});
    } else if (sql.startsWith('INSERT INTO platform_client_profiles')) {
      const [id,client_type,doc,cnpj,nickname,trade_name,legal_name,state_code,detail_json,active,created_at]=args;
      records.set(doc,{...records.get(doc),id,doc,profile_id:id,client_type,cnpj,nickname,trade_name,legal_name,state_code,detail_json,active,created_at});
    } else if (sql.startsWith('UPDATE platform_client_profiles')) {
      const [nickname,trade_name,legal_name,state_code,detail_json,,id]=args;
      Object.assign([...records.values()].find(r=>r.profile_id===id),{nickname,trade_name,legal_name,state_code,detail_json});
    } else if (sql.startsWith('INSERT INTO platform_client_s3d_source')) {
      const [client_id,source_code,fields_json,fee_value]=args;
      sources.set(client_id,{client_id,source_code,fields_json,fee_value});
    } else if (sql.startsWith('UPDATE platform_client_s3d_source')) {
      const [fields_json,fee_value,,id]=args; Object.assign(sources.get(id),{fields_json,fee_value});
    } else assert.fail('Escrita inesperada '+sql);
    return [{affectedRows:1}];
  }};
  return {clients:{pool:db,platformStore:{transaction:fn=>fn(db),insertAudit:async(...args)=>audits.push(args)},
    find:async (_db,id)=>[...records.values()].find(r=>r.id===id)},records,sources,writes,audits};
}

test('S3D lê UTF-8, campos citados e 51 colunas por nome; distingue CPF, CNPJ e CAEPF', () => {
  const records=parseS3dCsv(csv([input,{...input,ID:'102',CNPJ:'529.982.247-25',UF:'EX'},
    {...input,ID:'103',CNPJ:'112.223.330/001-93','Ativa?':'Inativa'}],[...S3D_COLUMNS].reverse()));
  assert.deepEqual(records.map(x=>x.data.type),['pj','pf','caepf']);
  assert.deepEqual(records.map(x=>x.data.document),['11222333000181','52998224725','112.223.330/001-93']);
  assert.equal(records[0].data.state,null);
  assert.equal(records[1].data.state,'EX');
  assert.equal(records[2].data.active,false);
  assert.deepEqual(records[0].data.extra.groupNames,['Grupo A e B']);
  assert.equal(records[0].data.fields['Comentários e anotações gerais'],input['Comentários e anotações gerais']);
  assert.equal(records[0].data.fees,null);
  assert.equal(records[0].data.extra.taxRegime,'lucro-presumido');
  assert.throws(()=>parseS3dCsv('ID;CNPJ\n1;123'),{code:'INVALID_S3D_CSV'});
  assert.equal(parseS3dCsv(csv([{...input,CNPJ:'00.000.000/0000-00'}]))[0].issue.code,'S3D_DOCUMENT');
  assert.ok(parseS3dCsv(csv([input,{...input,ID:'102'}])).every(item=>item.issue?.code==='S3D_DUPLICATE'));
});

test('Prévia não grava, lotes são retomáveis e reimportações não geram efeitos adicionais', async () => {
  const f=dbFixture(), file=csv([input,{...input,ID:'102',CNPJ:'529.982.247-25','Ativa?':'Inativa'}]);
  const read=(mode,offset=0,limit=25)=>importS3d(f.clients,actor,{csv:file,mode,offset,limit});
  const preview=await read('preview');
  assert.equal(preview.created,2); assert.equal(preview.groups,1); assert.equal(preview.columns,51);
  assert.equal(f.writes.length,0);
  const first=await read('apply',0,1);
  assert.equal(first.nextOffset,1); assert.equal(first.created,1);
  assert.equal((await read('apply',0,1)).unchanged,1);
  assert.equal((await read('apply',1,1)).created,1);
  const before=f.writes.length;
  const replay=await read('apply'); assert.equal(replay.unchanged,2); assert.equal(replay.skipped,0);
  assert.equal(f.writes.length,before); assert.equal(f.audits.length,2);
  assert.equal(f.records.get('52998224725').active,0);
  assert.equal(f.records.get('52998224725').cnpj,null);
  const hidden = {...actor,hiddenCompanyDocuments:['11222333000181']};
  const restricted=await importS3d(f.clients,hidden,{csv:file,mode:'apply'});
  assert.equal(restricted.skipped,1); assert.equal(restricted.issues[0].code,'S3D_UNAVAILABLE');
});

test('Campos manuais, estado de acesso e grupos existentes são preservados; honorários exigem concessão explícita', async () => {
  const data=parseS3dCsv(csv([{...input,'Honorários':'123,45'}]))[0].data;
  const current={id:randomUUID(), profile_id:'p', nickname:'Apelido manual', legal_name:'Nome registrado',
    state_code:'SP',active:0,detail_json:JSON.stringify({modules:['guias'],groupName:'Família X',phones:['1133335555'],notesProvider:'questor',code:'999'}),
    source:{fields_json:'{}',fee_value:'150,00'}};
  const merged=mergeS3dRecord(data,current,false);
  assert.deepEqual(merged.details.groupNames,['Família X','Grupo A e B']);
  assert.equal(merged.values.nickname,current.nickname); assert.equal(merged.details.code,'999');
  assert.deepEqual(merged.details.modules,['guias']); assert.equal(merged.details.notesProvider,'questor');
  assert.equal(merged.fee,'150,00'); assert.equal(merged.fields['Honorários'],undefined);
  assert.equal(mergeS3dRecord(data,current,true).fee,'123,45');
  const fixture=dbFixture(), user={...actor,moduleGrants:{diretoria:'edit'}};
  const file=csv([{...input,'Honorários':'123,45'}]);
  await importS3d(fixture.clients,user,{csv:file,mode:'apply'});
  const id=fixture.records.get(data.document).id;
  assert.equal((await s3dSource(fixture.clients,actor,id)).fields['Honorários'],undefined);
  assert.equal((await s3dSource(fixture.clients,user,id)).fields['Honorários'],'123,45');
  await importS3d(fixture.clients,user,{csv:csv([input]),mode:'apply'});
  assert.equal((await s3dSource(fixture.clients,user,id)).fields['Honorários'],'123,45');
  await assert.rejects(s3dSource(fixture.clients,{...actor,hiddenCompanyIds:[id]},id),{code:'CLIENT_NOT_FOUND'});
});

test('Grupos manuais têm primário compatível e cadastro incompleto mantém os dados ausentes', () => {
  assert.deepEqual(clientFields({groupNames:['Grupo B','Grupo A','grupo b']},{partial:true}),
    {groupName:'Grupo B',groupNames:['Grupo B','Grupo A']});
  const result=clientFields({type:'pj',document:'11222333000181',nickname:'Teste',state:null,contacts:[],groupName:'A'},
    {keepMissing:{state:true,contacts:true}});
  assert.deepEqual(result.contacts,[]); assert.equal(result.state,null); assert.deepEqual(result.groupNames,['A']);
});

test('Membro não consegue importar ou visualizar o espelho completo S3D', async () => {
  const admin=createClientAdminRouter({clients:{},certificates:{},accessAdmin:{},accessStore:{}});
  for (const [route,method] of [['/clients/imports/s3d','POST'],['/clients/'+randomUUID()+'/source/s3d','GET']]) {
    await assert.rejects(admin.handleHttp({route,req:{method},user:{...actor,role:'member'},requireAdmin:()=>assert.fail('acesso negado'),
      logger:{error(){}},readBody:()=>assert.fail('Corpo indevidamente lido')}),{code:'FORBIDDEN'});
  }
});

test('Edição do grupo verifica a versão após adquirir o bloqueio do cadastro', async () => {
  const {ClientMySqlStore}=await import('../src/clients/mysql-store.mjs');
  const client={id:randomUUID(),type:'pj',document:'11222333000181',groupNames:['Grupo A','Grupo novo']};
  const platform={transaction:fn=>fn({execute:async sql=>{
    assert.match(sql,/platform_client_restrictions/);
    return [[]];
  }})};
  const store=new ClientMySqlStore(platform);
  store.get=async()=>client;
  store.find=async (_db,_document,_byId,lock)=>{assert.equal(lock,true);return client;};
  await assert.rejects(store.update(client.id,{groupNames:['Grupo B']},actor._id,{expectedGroupNames:['Grupo A']}),
    {code:'STALE_CLIENT_GROUPS'});
});

test('Um código manual de outro documento impede a linha em conflito e as demais continuam', async () => {
  const f = dbFixture();
  const oldId = randomUUID();
  const oldDocument = '52998224725';
  const legacy = {id:oldId,profile_id:oldId,doc:oldDocument,detail_json:JSON.stringify({code:'101'}),active:1};
  f.records.set(oldDocument,legacy);
  const file = csv([input,{...input,ID:'103',CNPJ:'112.223.330/001-93'}]);
  const preview = await importS3d(f.clients,actor,{csv:file,mode:'preview'});
  assert.equal(preview.skipped,1);
  assert.equal(preview.created,1);
  const result = await importS3d(f.clients,actor,{csv:file,mode:'apply'});
  assert.deepEqual(result.issues,preview.issues);
  assert.equal(result.issues[0].code,'S3D_ID_CONFLICT');
  assert.equal(result.created,1);
  assert.deepEqual(f.records.get(oldDocument),legacy);
  assert.equal(f.records.has('11222333000181'),false);
  assert.equal(f.sources.size,1);
});
