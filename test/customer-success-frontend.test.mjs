import test from 'node:test';
import assert from 'node:assert/strict';
import { mountSuccessClients } from '../web/customer-success-clients.js';

class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.handlers = new Map();
    this.attributes = new Map();
    this.className = '';
    this._text = '';
    this.value = '';
    this.disabled = false;
    this.options = [];
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map(x=>x?.textContent ?? '').join(''); }
  get lastChild() { return this.children.at(-1) || null; }
  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren(...nodes) { this._text = ''; this.children = nodes; }
  setAttribute(key,value) { this.attributes.set(key,String(value)); }
  addEventListener(name,handler) { this.handlers.set(name,handler); }
  add(item) { this.options.push(item); if(this.options.length===1) this.value=item.value; }
  querySelector(query) {
    const match=node=>query.startsWith('.') && node.className.split(/\s+/).includes(query.slice(1));
    const visit=node=>{
      for(const child of node.children) {
        if(match(child))return child;
        const nested=visit(child);
        if(nested)return nested;
      }
      return null;
    };
    return visit(this);
  }
  contains(target) {
    return this === target || this.children.some(child=>child.contains?.(target));
  }
}
function fakeEnvironment() {
  globalThis.document = { createElement:tag => new FakeElement(tag) };
  globalThis.Option = class {
    constructor(text,value) { this.text=text;this.value=value; }
  };
}
function tick() { return new Promise(resolve=>setImmediate(resolve)); }

test('a aba Clientes abre o cadastro, consulta a disponibilidade real e mostra o histórico', async()=>{
  fakeEnvironment();
  const companyId='f361c3f1-1c54-4986-a19f-47fbbfc2efb9';
  const calls=[];
  const request=async(path)=>{
    calls.push(path);
    if(path==='/clients/success/document-requests')
      return {clients:[{id:companyId,code:'123',name:'Empresa de Teste',document:'11222333000181',active:true}]};
    if(path.endsWith('/profile'))
      return {client:{id:companyId,code:'123',name:'Empresa de Teste',active:true,documentsEnabled:true}};
    if(path.endsWith('/summary'))
      return {total:2,pending:1,received:1,reviewing:0,completed:0,overdue:0};
    if(path.includes('?page='))
      return {items:[{id:companyId,title:'Contrato social',purpose:'abertura',status:'pendente'}],hasMore:false};
    throw Error('Rota inesperada: '+path);
  };
  const root=new FakeElement('main');
  const dispose=mountSuccessClients(root,{request,canCreate:true,canReview:true});
  for(let i=0;i<4;i++)await tick();
  assert.match(root.textContent,/Central de Clientes/);
  assert.match(root.textContent,/Empresa de Teste/);
  assert.match(root.textContent,/Contrato social/);
  assert.match(root.textContent,/Nova solicitação/);
  assert.ok(calls.some(x=>x.endsWith('/profile')));
  assert.ok(calls.some(x=>x.endsWith('/summary')));
  dispose();
  assert.equal(root.children.length,0);
});
test('um erro de rede troca o carregamento por mensagem e botão para repetir', async()=>{
  fakeEnvironment();
  const root=new FakeElement('main');
  const dispose=mountSuccessClients(root,{request:async()=>{throw Error('Sem conexão');}});
  for(let i=0;i<3;i++)await tick();
  assert.match(root.textContent,/Sem conexão/);
  assert.match(root.textContent,/Tentar novamente/);
  dispose();
});
test('ao sair da aba, requisições pendentes são canceladas', async()=>{
  fakeEnvironment();
  const root=new FakeElement('main');
  let stopped=false;
  const request=(_path,{signal})=>new Promise((_resolve,reject)=>{
    signal.addEventListener('abort',()=>{
      stopped=true;reject(Error('Abortado'));
    },{once:true});
  });
  const dispose=mountSuccessClients(root,{request});
  dispose();
  await tick();
  assert.equal(stopped,true);
  assert.equal(root.children.length,0);
});
