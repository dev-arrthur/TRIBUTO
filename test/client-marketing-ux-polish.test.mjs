import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  clientAccessReadiness, clientAccessWhatsAppHref, clientPortalLoginUrl,
} from '../web/client-access-invite.js';
import {
  renderDocumentRequests, clientDocumentRequestBucket, clientDocumentRequestCounts,
} from '../web/client-document-requests.js';

test('checklist distingue cadastro, senha, documentos e contato opcional sem inventar acesso ativo', () => {
  const unavailable=clientAccessReadiness({
    active:false,modules:[],contacts:[],
  },{status:'unconfigured'});
  assert.deepEqual(unavailable.map(item=>item.ready),[false,false,false,false]);
  assert.equal(unavailable.filter(item=>!item.optional).length,3);
  assert.match(unavailable[1].detail,/Gere um código/);
  const awaiting=clientAccessReadiness({active:true,modules:['documentos']},{status:'activation_pending'});
  assert.equal(awaiting[0].ready,true);
  assert.equal(awaiting[1].ready,false);
  assert.equal(awaiting[2].ready,true);
  assert.match(awaiting[1].detail,/aguardando definição da senha/);
  const ready=clientAccessReadiness({
    active:true,modules:['documentos'],contacts:[{email:'cliente@example.com'}],
  },{status:'active'});
  assert.ok(ready.every(item=>item.ready));
});

test('convite via WhatsApp usa URL pública sem expor código, CNPJ ou senha', () => {
  const url=clientPortalLoginUrl('https://tributo.example.com');
  const link=clientAccessWhatsAppHref(url);
  const href=new URL(link);
  assert.equal(href.hostname,'wa.me');
  const message=href.searchParams.get('text');
  assert.match(message,/Portal do Cliente Maximum/);
  assert.match(message,/https:\/\/tributo.example.com\/cliente\?entrar=1/);
  assert.doesNotMatch(message,/c[oó]digo de ativa[cç][aã]o:\s*\S+/i);
  assert.doesNotMatch(message,/12345678000190/);
  assert.throws(()=>clientAccessWhatsAppHref('javascript:alert(1)'),/inválido/);
});

test('solicitações são classificadas sem confundir aguardando aprovação com pendência do cliente', () => {
  assert.equal(clientDocumentRequestBucket('pendente'),'action');
  assert.equal(clientDocumentRequestBucket('correcao-solicitada'),'action');
  assert.equal(clientDocumentRequestBucket('aguardando-aprovacao'),'review');
  assert.equal(clientDocumentRequestBucket('em-analise'),'review');
  assert.equal(clientDocumentRequestBucket('concluido'),'complete');
  assert.deepEqual(clientDocumentRequestCounts([
    {status:'pendente'},{status:'correcao-solicitada'},
    {status:'aguardando-aprovacao'},{status:'recebido'},{status:'concluido'},
  ]),{all:5,action:2,review:2,complete:1});
});

class FakeElement {
  constructor(tag) {
    this.tag=tag;this.children=[];this.handlers=new Map();this.attributes=new Map();
    this._text='';this.className='';this.open=false;this.disabled=false;this.value='';
  }
  set textContent(v){this._text=String(v);this.children=[];}
  get textContent(){return this._text+this.children.map(x=>x?.textContent??'').join('');}
  append(...values){this.children.push(...values);}
  prepend(...values){this.children.unshift(...values);}
  replaceChildren(...values){this._text='';this.children=values;}
  setAttribute(k,v){this.attributes.set(k,String(v));}
  addEventListener(type,callback){this.handlers.set(type,callback);}
}
function find(root,predicate) {
  if(predicate(root))return root;
  for(const child of root.children||[]){
    const result=find(child,predicate);
    if(result)return result;
  }
  return null;
}
function task(id,status,title){return{id,status,title,department:'sucesso',purpose:'abertura'};}

test('portal filtra solicitações e carrega páginas novas sem perder os filtros ou duplicar pedidos',async()=>{
  globalThis.document={createElement:tag=>new FakeElement(tag)};
  const a=task('one','pendente','Contrato social');
  const b=task('two','concluido','Documento aprovado');
  const c=task('three','correcao-solicitada','Ajustar comprovante');
  const d=task('four','pendente','Documento pendente adicional');
  const calls=[];
  const container=renderDocumentRequests({
    items:[a,b,c],page:1,hasMore:true,
  },{
    request:async path=>{
      calls.push(path);
      return {items:[d,a],page:2,hasMore:false};
    },
  });
  assert.match(container.textContent,/Para enviar · 2/);
  const action=find(container,node=>node.tag==='button'&&node.textContent==='Para enviar · 2');
  assert.ok(action);
  await action.handlers.get('click')();
  const list=find(container,node=>node.className==='client-document-requests');
  assert.match(list.textContent,/Contrato social/);
  assert.match(list.textContent,/Ajustar comprovante/);
  assert.doesNotMatch(list.textContent,/Documento aprovado/);
  const more=find(container,node=>node.tag==='button'&&node.textContent==='Carregar mais solicitações');
  assert.ok(more);
  await more.handlers.get('click')();
  assert.deepEqual(calls,['document-requests?page=2']);
  assert.match(container.textContent,/Para enviar · 3/);
  assert.match(list.textContent,/Documento pendente adicional/);
  assert.equal((list.textContent.match(/Contrato social/g)||[]).length,1);
  assert.equal(find(container,node=>node.tag==='button'&&node.textContent==='Carregar mais solicitações'),null);
});

test('Marketing informa visibilidade por coluna e vincula botões às tarefas, não ao título',async()=>{
  const source=await readFile(new URL('../web/marketing-tasks.js',import.meta.url),'utf8');
  assert.match(source,/content\.id='marketingColumnCards-'\+status/);
  assert.match(source,/toggle\.setAttribute\('aria-controls',content\.id\)/);
  assert.match(source,/const expanded = expandedColumns\.has\(status\)/);
  assert.match(source,/entries\.slice\(0, MARKETING_BOARD_PREVIEW_LIMIT\)/);
  assert.match(source,/Mostrando '\+shown\.length\+' de '/);
  assert.match(source,/focusColumnToggle\(status\)/);
  assert.match(source,/more && entries\.length > 0/);
});
