import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { authorizedClientCompanies, clientCompanyDestination, mountClientBranches, mountClientCompanyPhoto } from '../web/client-company-menu.js';
import { clientResourceUrl, clientSessionHeaders } from '../web/client-session-context.js';

const principalId = '11111111-1111-4111-8111-111111111111';
const branchId = '22222222-2222-4222-8222-222222222222';
const otherId = '33333333-3333-4333-8333-333333333333';
const deferred = () => { let resolve, reject; const promise = new Promise((yes,no) => { resolve=yes; reject=no; }); return {promise,resolve,reject}; };
const tick = () => new Promise(resolve => setImmediate(resolve));

class Element {
  constructor(tag, documentRef) {
    this.tag=tag; this.ownerDocument=documentRef; this.children=[]; this.handlers=new Map(); this.attributes={};
    this.dataset={}; this.hidden=false; this.disabled=false; this.open=false; this.files=[]; this.value=''; this._text=''; this.clicks=0;
  }
  set textContent(value) { this._text=String(value); this.children=[]; }
  get textContent() { return this._text+this.children.map(child => child.textContent).join(''); }
  append(...children) { for(const child of children){ child.parent=this; this.children.push(child); } }
  replaceChildren(...children) { this._text=''; this.children=[]; this.append(...children); }
  setAttribute(key,value) { this.attributes[key]=String(value); }
  removeAttribute(key) { delete this.attributes[key]; if(key==='src') delete this.src; }
  addEventListener(type,listener) { this.handlers.set(type,listener); }
  removeEventListener(type,listener) { if(this.handlers.get(type)===listener) this.handlers.delete(type); }
  fire(type,fields={}) { return this.handlers.get(type)?.({currentTarget:this,preventDefault(){this.defaultPrevented=true;},...fields}); }
  click() { this.clicks++; return this.fire('click'); }
  focus() { this.ownerDocument.activeElement=this; }
  querySelectorAll(tag) { return this.children.flatMap(child => [...(child.tag===tag ? [child] : []),...child.querySelectorAll(tag)]); }
  showModal() { this.open=true; }
  close() { this.open=false; return this.fire('close'); }
}
function documentFor(ids) {
  const elements=new Map();
  const doc={activeElement:null,getElementById:id=>elements.get(id),createElement:tag=>new Element(tag,doc)};
  for(const [id,tag='div'] of ids) elements.set(id,new Element(tag,doc));
  return doc;
}
function photoHarness(options={}) {
  const ids=['clientUploadPhoto','clientPhotoFile','clientRemovePhoto','clientProfilePhoto','clientCompanyPhoto','clientProfileInitials','clientCompanyInitials','clientPhotoStatus','clientPhotoActions','clientProfileMenu'];
  const doc=documentFor(ids.map(id=>[id]));
  let session={client:{id:principalId,name:'Maximum Contabilidade'}},active=true;
  const calls=[],downloads=[],revoked=[],created=[],busy=[];
  const photo=mountClientCompanyPhoto({documentRef:doc,getSession:()=>session,isActive:()=>active,
    request:async(...args)=>{calls.push(args);return options.request?.(...args)??{};},
    getHeaders:()=>clientSessionHeaders({clientCompanyId:session.client.id}),
    resourceUrl:path=>clientResourceUrl(path,{clientCompanyId:session.client.id}),
    fetchImpl:async(...args)=>{downloads.push(args);return options.fetchImpl?.(...args)??{ok:true,headers:{get:()=> 'image/png'},blob:async()=>new Blob(['photo'],{type:'image/png'})};},
    readFile:options.readFile??(async()=> 'aW1hZ2U='),
    objectUrls:{createObjectURL:blob=>{created.push(blob);return 'blob:photo-'+created.length;},revokeObjectURL:url=>revoked.push(url)},
    onBusyChange:value=>busy.push(value),
  });
  return {doc,photo,calls,downloads,created,revoked,busy,$:id=>doc.getElementById(id),setSession:value=>{session=value;},deactivate:()=>{active=false;}};
}
const optionsList = (currentId=principalId) => ({principal:{id:principalId,name:'Matriz',document:'001'},currentCompanyId:currentId,companies:[
  {id:principalId,name:'Matriz',relationship:'principal',current:currentId===principalId},
  {id:branchId,name:'Filial São Paulo',document:'002',code:'20',relationship:'branch',current:currentId===branchId},
  {id:otherId,name:'Filial Recife',document:'003',code:'30',relationship:'branch',current:currentId===otherId},
]});
function branchSession(id=principalId,extra={}) { return {client:{id},csrfToken:'original-csrf',companyContext:{principalId,currentId:id,canSwitch:true},...extra}; }
function branchHarness(request,session=branchSession()) {
  const ids=['clientBranchesDialog','clientBranchesList','clientBranchesSearch','clientBranchesClose','clientBranchesRetry','clientBranchesStatus','clientBranchesSearchField','clientBranchesDescription','clientProfileTrigger'];
  const doc=documentFor(ids.map(id=>[id]));
  const navigations=[],errors=[];let active=true;
  const menu=mountClientBranches({documentRef:doc,request,getSession:()=>session,isActive:()=>active,
    navigate:destination=>navigations.push(destination),onError:error=>errors.push(error)});
  return {doc,menu,navigations,errors,$:id=>doc.getElementById(id),buttons:()=>doc.getElementById('clientBranchesList').querySelectorAll('button'),deactivate:()=>{active=false;}};
}

test('contexto normal é explícito por requisição e recurso, sem substituir administração ou acesso assistido',()=>{
  assert.deepEqual(clientSessionHeaders({clientCompanyId:branchId}),{'x-client-company':branchId});
  assert.deepEqual(clientSessionHeaders({clientCompanyId:'invalido'}),{'x-client-company':''});
  assert.deepEqual(clientSessionHeaders({assistMode:true,clientCompanyId:branchId}),{'x-client-assist':'1'});
  assert.deepEqual(clientSessionHeaders({adminMode:true,adminCompanyId:principalId,clientCompanyId:branchId}),{'x-client-admin':'1','x-client-admin-company':principalId});
  const normal=clientResourceUrl('/v1/client/avatar?empresa=outra&assist=1&admin=1',{clientCompanyId:branchId});
  assert.equal(normal,'/v1/client/avatar?empresa='+branchId);
  assert.equal(clientResourceUrl('/v1/client/avatar',{assistMode:true,clientCompanyId:branchId}),'/v1/client/avatar?assist=1');
  assert.equal(clientResourceUrl('/v1/client/avatar',{adminCompanyId:principalId,clientCompanyId:branchId}),'/v1/client/avatar?admin=1&empresa='+principalId);
  assert.throws(()=>clientResourceUrl('/v1/client/avatar',{clientCompanyId:''}),/empresa válida/);
});

test('foto no card abre o seletor, serializa o upload e atualiza as duas imagens com contexto da empresa',async()=>{
  const pending=deferred(); const h=photoHarness({request:()=>pending.promise});
  await h.$('clientUploadPhoto').click(); assert.equal(h.$('clientPhotoFile').clicks,1);
  h.$('clientPhotoFile').files=[{type:'image/png',size:42}];
  const saving=h.$('clientPhotoFile').fire('change'); await tick();
  assert.equal(h.photo.isBusy(),true); assert.equal(h.$('clientUploadPhoto').disabled,true);
  assert.equal(h.$('clientUploadPhoto').attributes['aria-busy'],'true');
  await h.$('clientPhotoFile').fire('change'); await h.$('clientUploadPhoto').click();
  assert.equal(h.calls.length,1); assert.equal(h.$('clientPhotoFile').clicks,1);
  assert.deepEqual(h.calls[0],['avatar',{mimeType:'image/png',base64:'aW1hZ2U='}]);
  pending.resolve({ok:true}); await saving;
  assert.equal(h.downloads[0][0],'/v1/client/avatar?empresa='+principalId);
  assert.deepEqual(h.downloads[0][1].headers,{'x-client-company':principalId});
  assert.equal(h.$('clientCompanyPhoto').src,'blob:photo-1');
  assert.equal(h.$('clientProfilePhoto').src,'blob:photo-1');
  assert.equal(h.$('clientRemovePhoto').hidden,false);
  assert.equal(h.photo.isBusy(),false); assert.equal(h.doc.activeElement,h.$('clientUploadPhoto'));
  assert.deepEqual(h.busy,[false,true,false]); h.photo.dispose();
});

test('foto assistida é somente leitura e arquivos inválidos não iniciam upload',async()=>{
  const h=photoHarness(); h.setSession({client:{id:principalId,name:'Matriz'},assisted:true});h.photo.sync();
  assert.equal(h.$('clientUploadPhoto').disabled,true);assert.equal(h.$('clientPhotoActions').hidden,true);
  await h.$('clientUploadPhoto').click();
  h.$('clientPhotoFile').files=[{type:'image/png',size:30}];await h.$('clientPhotoFile').fire('change');
  assert.equal(h.$('clientPhotoFile').clicks,0); assert.equal(h.calls.length,0);
  h.setSession({client:{id:principalId,name:'Matriz'}});h.photo.sync();
  for(const file of [{type:'image/svg+xml',size:12},{type:'image/png',size:0},{type:'image/png',size:512*1024+1}]) {
    h.$('clientPhotoFile').files=[file];await h.$('clientPhotoFile').fire('change');
  }
  assert.equal(h.calls.length,0);assert.match(h.$('clientPhotoStatus').textContent,/512 KB/);h.photo.dispose();
});

test('resposta antiga da foto e leitura atrasada do arquivo não atravessam a troca de empresa',async()=>{
  const pending=deferred(),reading=deferred();const h=photoHarness({fetchImpl:()=>pending.promise,readFile:()=>reading.promise});
  const loading=h.photo.load();h.setSession({client:{id:branchId,name:'Filial'}});h.photo.reset();
  pending.resolve({ok:true,headers:{get:()=> 'image/png'},blob:async()=>new Blob(['old'])});await loading;
  assert.equal(h.created.length,0);assert.equal(h.$('clientCompanyPhoto').hidden,true);
  h.$('clientPhotoFile').files=[{type:'image/png',size:30}];const upload=h.$('clientPhotoFile').fire('change');
  h.setSession({client:{id:principalId,name:'Matriz'}});reading.resolve('base64');await upload;
  assert.equal(h.calls.length,0);h.photo.dispose();
});

test('remover a foto exige imagem presente e limpa imagem, URL temporária e estado nos dois locais',async()=>{
  const pending=deferred();const h=photoHarness({request:()=>pending.promise});
  await h.$('clientRemovePhoto').click();assert.equal(h.calls.length,0);
  await h.photo.load();const removal=h.$('clientRemovePhoto').click();await h.$('clientRemovePhoto').click();
  assert.deepEqual(h.calls,[['avatar',undefined,'DELETE']]);pending.resolve({ok:true});await removal;
  assert.deepEqual(h.revoked,['blob:photo-1']);assert.equal(h.$('clientProfilePhoto').hidden,true);
  assert.equal(h.$('clientCompanyPhoto').hidden,true);assert.equal(h.$('clientCompanyInitials').hidden,false);
  assert.equal(h.$('clientRemovePhoto').hidden,true);assert.match(h.$('clientPhotoStatus').textContent,/Foto removida/);
  h.photo.reset();assert.equal(h.$('clientPhotoStatus').hidden,true);h.photo.dispose();
});

test('lista de filiais exige identidade atual e principal, sem inferir autorização pelo documento',()=>{
  const data=optionsList();const authorized=authorizedClientCompanies(data,principalId);
  assert.equal(authorized.companies.length,3);assert.equal(authorized.companies[0].current,true);
  assert.equal(authorized.companies[1].current,false);
  for(const invalid of [
    {...data,currentCompanyId:branchId},
    {...data,companies:data.companies.slice(1)},
    {...data,companies:[...data.companies,data.companies[1]]},
    {...data,companies:[...data.companies,{id:'invalid',document:'001',relationship:'branch'}]},
    {...data,companies:[...data.companies.slice(0,2),{...data.companies[2],relationship:'related-cnpj'}]},
  ]) assert.throws(()=>authorizedClientCompanies(invalid,principalId));
});

test('destino da troca exige a empresa, sessão e modo corretos e não aceita URL administrativa arbitrária',()=>{
  const normal=branchSession(branchId);
  assert.equal(clientCompanyDestination(normal,branchId,{principalId}),'/cliente?empresa='+branchId+'#inicio');
  assert.equal(clientCompanyDestination(branchSession(),principalId,{principalId}),'/cliente#inicio');
  const admin={...normal,administrative:true,portalUrl:'/cliente?admin=1&empresa='+branchId};
  assert.equal(clientCompanyDestination(admin,branchId,{administrative:true}),admin.portalUrl);
  for(const reply of [{...normal,client:{id:otherId}},{...normal,csrfToken:''},{...normal,assisted:true},{...normal,mustChangePassword:true},
    {...normal,administrative:true},{...normal,companyContext:{principalId:otherId}}]) {
    assert.throws(()=>clientCompanyDestination(reply,branchId,{principalId}));
  }
  for(const portalUrl of ['https://example.test/cliente','/cliente?admin=1&empresa='+otherId,'/cliente?admin=1&empresa='+branchId+'&x=1']) {
    assert.throws(()=>clientCompanyDestination({...admin,portalUrl},branchId,{administrative:true}));
  }
});

test('troca de filial mantém somente um POST em andamento e impede fechar antes da confirmação',async()=>{
  const pending=deferred(),calls=[];const h=branchHarness(async(path,body)=>{
    calls.push({path,body});return path==='companies'?optionsList():pending.promise;
  });
  await h.menu.open();assert.equal(h.buttons()[0].attributes['aria-current'],'true');assert.equal(h.buttons()[0].disabled,true);
  const switching=h.buttons()[1].click();await h.buttons()[2].click();
  assert.equal(h.menu.isBusy(),true);assert.equal(calls.filter(call=>call.path==='companies/context').length,1);
  assert.deepEqual(calls[1],{path:'companies/context',body:{companyId:branchId}});
  await h.$('clientBranchesClose').click();assert.equal(h.$('clientBranchesDialog').open,true);
  let prevented=false;h.$('clientBranchesDialog').fire('cancel',{preventDefault(){prevented=true;}});assert.equal(prevented,true);
  pending.resolve(branchSession(branchId));await switching;
  assert.deepEqual(h.navigations,['/cliente?empresa='+branchId+'#inicio']);
  assert.equal(h.menu.isBusy(),true); // navigation owns the next session; do not enable a second switch before unload
  h.menu.reset();assert.equal(h.$('clientBranchesDialog').open,false);
});

test('erro ao trocar filial permite tentar outra, enquanto sessão assistida nunca troca',async()=>{
  let fail=true;const h=branchHarness(async path=>{
    if(path==='companies')return optionsList();if(fail)throw new Error('Vínculo removido');return branchSession(otherId);
  });
  await h.menu.open();await h.buttons()[1].click();assert.equal(h.menu.isBusy(),false);
  assert.equal(h.buttons()[2].disabled,false);assert.match(h.$('clientBranchesStatus').textContent,/Vínculo removido/);
  fail=false;await h.buttons()[2].click();assert.deepEqual(h.navigations,['/cliente?empresa='+otherId+'#inicio']);
  const calls=[];const assisted=branchHarness(async path=>{calls.push(path);return optionsList();},branchSession(principalId,{assisted:true}));
  await assisted.menu.open();await assisted.buttons()[1].click();
  assert.deepEqual(calls,['companies']);assert.equal(assisted.buttons().every(button=>button.disabled),true);
});

test('uma filial autorizada depois do login já pode ser aberta pela lista atualizada e admin usa o destino explícito',async()=>{
  const calls=[];const h=branchHarness(async(path,body)=>{
    calls.push({path,body});return path==='companies'?optionsList():{...branchSession(branchId),administrative:true,portalUrl:'/cliente?admin=1&empresa='+branchId};
  },branchSession(principalId,{administrative:true,companyContext:{principalId,currentId:principalId,canSwitch:false}}));
  await h.menu.open();assert.equal(h.buttons()[1].disabled,false);await h.buttons()[1].click();
  assert.deepEqual(h.navigations,['/cliente?admin=1&empresa='+branchId]);assert.equal(calls.length,2);
});

test('lista recebida após fechar o diálogo é descartada e busca filtra somente empresas autorizadas',async()=>{
  const pending=deferred();let delay=true;const h=branchHarness(async()=>delay?pending.promise:optionsList());
  const opening=h.menu.open();await h.$('clientBranchesClose').click();pending.resolve(optionsList());await opening;
  assert.equal(h.buttons().length,0);assert.equal(h.navigations.length,0);
  delay=false;await h.menu.open();h.$('clientBranchesSearch').value='sao paulo';await h.$('clientBranchesSearch').fire('input');
  assert.equal(h.buttons().length,1);assert.match(h.buttons()[0].textContent,/Filial São Paulo/);
});

test('menu integra foto ao card, mantém Aparência e usa diálogo fechado por padrão para Ver Filial',async()=>{
  const html=await readFile(new URL('../web/client-portal.html',import.meta.url),'utf8');
  const css=await readFile(new URL('../web/client-theme.css',import.meta.url),'utf8');
  assert.match(html,/<section class="client-company-card"[\s\S]*?<button id="clientUploadPhoto"[^>]*aria-label="Alterar foto da empresa"[\s\S]*?<\/section>/);
  assert.doesNotMatch(html,/>Alterar foto<|Cor de destaque|data-client-accent-choice/);
  assert.match(html,/id="clientViewBranches"[^>]*aria-controls="clientBranchesDialog"[\s\S]*?>Ver Filial</);
  assert.match(html,/>\s*Sair da Conta\s*</);
  assert.match(html,/<dialog id="clientBranchesDialog"[^>]*>/);
  assert.doesNotMatch(html,/<dialog id="clientBranchesDialog"[^>]*\sopen(?:\s|=|>)/);
  assert.match(css,/\.client-company-photo:disabled:not\(\[aria-busy="true"\]\) \.client-company-photo-edit\s*\{\s*display:\s*none/);
  const dialogRules=[...css.matchAll(/\.client-branches-dialog\s*\{([^}]+)\}/g)];
  assert.equal(dialogRules.every(([,rule])=>!/\bdisplay\s*:/.test(rule)),true);
});
