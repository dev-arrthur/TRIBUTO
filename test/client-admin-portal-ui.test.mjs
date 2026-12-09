import test from 'node:test';
import assert from 'node:assert/strict';
import { clientResourceUrl, clientSessionHeaders } from '../web/client-session-context.js';
import { adminAmountCents, createClientAdminTools } from '../web/client-admin-tools.js';

const company = '11111111-1111-4111-8111-111111111111';
const itemId = '22222222-2222-4222-8222-222222222222';

test('requisições administrativas mantêm a empresa e não caem na sessão comum quando a URL é inválida', () => {
  assert.deepEqual(clientSessionHeaders({adminMode:true,adminCompanyId:company}), {'x-client-admin':'1','x-client-admin-company':company});
  assert.deepEqual(clientSessionHeaders({adminMode:true,adminCompanyId:'invalido',assistMode:true}), {'x-client-admin':'1','x-client-admin-company':''});
  assert.deepEqual(clientSessionHeaders({assistMode:true}), {'x-client-assist':'1'});
  assert.deepEqual(clientSessionHeaders(), {});
});

test('downloads e imagens mantêm contexto administrativo explícito sem misturar suporte e cliente', () => {
  for (const path of [
    '/v1/client/modules/financeiro/' + itemId + '/arquivo',
    '/v1/client/document-requests/' + itemId + '/versions/' + company + '/arquivo',
    '/v1/client/stories/' + itemId + '/image',
  ]) {
    const url = new URL(clientResourceUrl(path,{adminCompanyId:company,assistMode:true}), 'https://example.test');
    assert.equal(url.pathname, path);
    assert.equal(url.searchParams.get('admin'),'1');
    assert.equal(url.searchParams.get('empresa'),company);
    assert.equal(url.searchParams.has('assist'),false);
  }
  assert.equal(clientResourceUrl('/v1/client/avatar?admin=1&empresa=outro',{assistMode:true}), '/v1/client/avatar?assist=1');
  assert.throws(() => clientResourceUrl('/v1/client/avatar',{adminCompanyId:'bad'}), /empresa válida/);
  assert.throws(() => clientResourceUrl('/v1/client/../../platform/users'), /inválido/);
  assert.throws(() => clientResourceUrl('https://example.test/v1/client/avatar'), /inválido/);
});

test('valores financeiros são convertidos para centavos sem truncar frações ou aceitar formatos ambíguos', () => {
  assert.equal(adminAmountCents('1250,50'),125050);
  assert.equal(adminAmountCents('19.9'),1990);
  assert.equal(adminAmountCents('0,01'),1);
  assert.equal(adminAmountCents(''),null);
  for (const invalid of ['1.250,50','12,345','-1','NaN','10000000000000000']) assert.throws(() => adminAmountCents(invalid));
});

class Element {
  constructor(tag) { this.tag=tag;this.children=[];this.handlers=new Map();this.attributes={};this._text='';this._value='';this.files=[];this.open=false;this.disabled=false; }
  set textContent(value){this._text=String(value);this.children=[];}
  get textContent(){return this._text+this.children.map(child=>child.textContent||'').join('');}
  set value(value){this._value=String(value??'');}
  get value(){return this.tag==='select' && !this.children.some(option=>option.value===this._value) ? '' : this._value;}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
  replaceChildren(...nodes){this._text='';this.children=[];this.append(...nodes);}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(child=>child!==this);}
  setAttribute(name,value){this.attributes[name]=String(value);}
  addEventListener(type,callback){this.handlers.set(type,callback);}
  querySelectorAll(tag){return this.children.flatMap(child=>[...(child.tag===tag?[child]:[]),...child.querySelectorAll(tag)]);}
  focus(){}
  showModal(){this.open=true;}
  close(){this.open=false;this.handlers.get('close')?.();}
}
function find(root,predicate) {
  if(predicate(root))return root;
  for(const child of root.children){const result=find(child,predicate);if(result)return result;}
  return null;
}
function field(root,label) {
  const wrapper=find(root,node=>node.tag==='label'&&node.children[0]?.textContent===label);
  assert.ok(wrapper,'Campo esperado: '+label);
  return wrapper.children.find(node=>['input','select','textarea'].includes(node.tag));
}
function dom(t) {
  const previous=globalThis.document;
  globalThis.document={body:new Element('body'),createElement:tag=>new Element(tag)};
  t.after(()=>{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;});
  return globalThis.document.body;
}
async function save(root) {
  const form=find(root,node=>node.tag==='form');
  assert.ok(form);
  await form.handlers.get('submit')({preventDefault(){}});
}

test('editar código preserva UF, contatos e outros campos existentes sem sobrescrever o cadastro inteiro',async t=>{
  const body=dom(t),calls=[];
  const profile={document:'12345678000190',nickname:'Empresa',code:'914',state:'PE',phones:[],contacts:[]};
  const tools=createClientAdminTools({isAdmin:()=>true,onSaved:async()=>{},request:async(path,options)=>{
    calls.push({path,options});return {profile};
  }});
  await tools.openProfile();
  assert.equal(field(body,'Estado').value,'PE');
  assert.ok(field(body,'Estado').children.some(option=>option.value==='PI'));
  assert.ok(field(body,'Estado').children.some(option=>option.value==='EX'));
  field(body,'Código da empresa').value='915';
  await save(body);
  assert.deepEqual(calls[1],{path:'profile',options:{method:'PATCH',body:{code:'915'}}});
});

test('cadastro legado sem UF e contatos pode mudar um campo sem enviar valores vazios obrigatórios',async t=>{
  const body=dom(t),calls=[];
  const tools=createClientAdminTools({isAdmin:()=>true,onSaved:async()=>{},request:async(path,options)=>{
    calls.push({path,options});return {profile:{document:'12345678000190',code:'12',state:null,contacts:[],phones:[]}};
  }});
  await tools.openProfile();field(body,'Código da empresa').value='13';await save(body);
  assert.deepEqual(calls[1].options.body,{code:'13'});
});

test('edição de cobrança conserva arquivo quando nenhuma substituição é escolhida e envia centavos corretos',async t=>{
  const body=dom(t),calls=[];
  const tools=createClientAdminTools({isAdmin:()=>true,onSaved:async()=>{},request:async(path,options)=>{calls.push({path,options});return {};}});
  const item={id:itemId,title:'Mensalidade',description:'Contrato',competence:'2026-12',dueDate:'2026-12-20',amountCents:125050,status:'aberto',filename:'boleto.pdf',paymentUrl:'https://example.test/pagar',digitableLine:''};
  const button=tools.workspaceActions({id:'financeiro'},item);await button.handlers.get('click')();
  field(body,'Título').value='Mensalidade atualizada';field(body,'Valor (R$)').value='1400,25';
  await save(body);
  assert.equal(calls[0].path,'workspace/financeiro/'+itemId);
  assert.equal(calls[0].options.method,'PATCH');
  assert.equal(calls[0].options.body.amountCents,140025);
  assert.equal(calls[0].options.body.title,'Mensalidade atualizada');
  assert.equal(calls[0].options.body.file,undefined);
  assert.equal(calls[0].options.body.clientId,undefined);
});

test('solicitação aguardando aprovação permite corrigir título sem reenviar status automático ou arquivos',async t=>{
  const body=dom(t),calls=[];
  const tools=createClientAdminTools({isAdmin:()=>true,onSaved:async()=>{},request:async(path,options)=>{calls.push({path,options});return {};}});
  const button=tools.requestActions({id:itemId,title:'Contrato',department:'sucesso',purpose:'continuidade',status:'aguardando-aprovacao',description:null,dueDate:null});
  await button.handlers.get('click')();field(body,'Título do documento').value='Contrato social';await save(body);
  assert.deepEqual(calls,[{path:'document-requests/'+itemId,options:{method:'PATCH',body:{title:'Contrato social'}}}]);
});

test('formulário aberto perde capacidade de envio quando a sessão deixa de ser administrativa',async t=>{
  const body=dom(t),calls=[];let active=true;
  const tools=createClientAdminTools({isAdmin:()=>active,onSaved:async()=>{},request:async(path,options)=>{calls.push({path,options});return {};}});
  tools.openModules();active=false;await save(body);
  assert.deepEqual(calls,[]);
  assert.equal(tools.workspaceActions({id:'guias'},{id:itemId}),null);
});

test('gestão de filiais respeita canManage mesmo quando a matriz não pode ser revelada',async t=>{
  const body=dom(t),calls=[];
  const tools=createClientAdminTools({isAdmin:()=>true,request:async path=>{
    calls.push(path);return {principal:{id:company,name:'Filial'},parent:null,isBranch:true,canManage:false,branches:[],limit:50};
  }});
  await tools.openBranches();
  assert.match(body.textContent,/matriz autorizada/);
  assert.equal(find(body,node=>node.tag==='input'),null);
  assert.deepEqual(calls,['branches']);
});

test('vínculo de filial exige revisão explícita antes do POST e fica serializado até terminar',async t=>{
  const body=dom(t),calls=[],notices=[];
  const branch={id:itemId,name:'Filial Sul',document:'12345678000270',code:'20',active:true};
  const state={principal:{id:company,name:'Matriz'},parent:null,canManage:true,branches:[],limit:50};
  let resolveMutation;
  const pending=new Promise(resolve=>{resolveMutation=resolve;});
  const tools=createClientAdminTools({isAdmin:()=>true,onSaved:async text=>notices.push(text),request:async(path,options)=>{
    calls.push({path,options});
    if(path.startsWith('branches/search'))return {clients:[branch],hasMore:false};
    if(options?.method==='POST')return pending;
    return state;
  }});
  await tools.openBranches();
  const search=field(body,'Buscar empresa para vincular');search.value='Sul';search.handlers.get('input')();
  await new Promise(resolve=>setTimeout(resolve,280));
  const choose=find(body,node=>node.tag==='button'&&node.textContent==='Selecionar');assert.ok(choose);
  choose.handlers.get('click')();
  assert.match(body.textContent,/O login de Matriz passará a acessar esta empresa/);
  assert.equal(calls.some(call=>call.options?.method==='POST'),false);
  const confirm=find(body,node=>node.tag==='button'&&node.textContent==='Vincular filial');
  const saving=confirm.handlers.get('click')();await confirm.handlers.get('click')();
  assert.equal(tools.isBusy(),true);assert.equal(calls.filter(call=>call.options?.method==='POST').length,1);
  assert.deepEqual(calls.at(-1),{path:'branches',options:{method:'POST',body:{branchId:itemId}}});
  const close=find(body,node=>node.tag==='button'&&node.textContent==='Fechar');assert.equal(close.disabled,true);
  resolveMutation({...state,branches:[branch]});await saving;
  assert.equal(tools.isBusy(),false);assert.equal(close.disabled,false);
  assert.equal(body.querySelectorAll('fieldset').every(holder=>!holder.disabled),true);
  assert.equal(notices.length,1);assert.match(body.textContent,/Filiais vinculadas \(1\/50\)/);
});

test('remover vínculo mostra a consequência, usa DELETE e revalida a sessão antes de confirmar',async t=>{
  const body=dom(t),calls=[];let active=true;
  const branch={id:itemId,name:'Filial Sul',active:true};
  const state={principal:{id:company,name:'Matriz'},parent:null,canManage:true,branches:[branch],limit:50};
  const tools=createClientAdminTools({isAdmin:()=>active,request:async(path,options)=>{
    calls.push({path,options});return options?.method==='DELETE'?{...state,branches:[]}:state;
  }});
  await tools.openBranches();
  const rowRemove=find(body,node=>node.attributes['aria-label']==='Remover vínculo com Filial Sul');
  rowRemove.handlers.get('click')();assert.match(body.textContent,/deixará de acessar esta filial/);
  const review=find(body,node=>node.className==='client-admin-branch-review');
  const confirm=find(review,node=>node.tag==='button'&&node.textContent==='Remover vínculo');
  active=false;await confirm.handlers.get('click')();assert.equal(calls.length,1);
  active=true;await confirm.handlers.get('click')();
  assert.deepEqual(calls.at(-1),{path:'branches/'+itemId,options:{method:'DELETE'}});
  assert.match(body.textContent,/Filiais vinculadas \(0\/50\)/);
});
