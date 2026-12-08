import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDocumentRequests } from '../web/client-document-requests.js';

class Node {
  constructor(tag){
    this.tag=tag;this.className='';this.children=[];this.handlers=new Map();this.attributes=new Map();
    this._text='';this.open=false;this.disabled=false;this.files=[];this.value='';
    this.classList={add:()=>{},remove:()=>{}};
  }
  set textContent(value){this._text=String(value);this.children=[];}
  get textContent(){return this._text+this.children.map(x=>x?.textContent||'').join('');}
  append(...children){this.children.push(...children);}
  prepend(...children){this.children.unshift(...children);}
  replaceChildren(...children){this._text='';this.children=children;}
  setAttribute(name,val){this.attributes.set(name,String(val));}
  addEventListener(event,cb){this.handlers.set(event,cb);}
  showModal(){this.open=true;}
  close(){this.open=false;this.handlers.get('close')?.();}
}
function find(root,predicate){
  if(predicate(root))return root;
  for(const item of root.children||[]){const result=find(item,predicate);if(result)return result;}
  return null;
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(){globalThis.document={createElement:tag=>new Node(tag)};}
function example(status='pendente') {
  return {id:'ccfb075e-25de-4f42-a3f9-9d3f3e7393af',department:'sucesso',
    purpose:'continuidade',title:'Contrato social atualizado',description:'Assinado e completo',
    dueDate:'2026-12-20',status,
    ...(status==='correcao-solicitada'?{correctionNote:'Arquivo ilegível. Enviar novamente.'}:{})};
}
test('título e botão abrem solicitação no app com seletor de arquivo',async()=>{
  setup();
  const item=example();
  const calls=[];
  const request=async path=>{calls.push(path);return {item,versions:[]};};
  const view=renderDocumentRequests({items:[item]},{request});
  const open=find(view,node=>node.tag==='button'&&node.textContent.includes('Abrir e enviar documento'));
  assert.ok(open,'O cliente deve ter um botão explícito para abrir.');
  open.handlers.get('click')();
  await tick();
  const dialog=find(view,node=>node.tag==='dialog');
  assert.ok(dialog.open);
  assert.match(dialog.textContent,/Contrato social atualizado/);
  assert.match(dialog.textContent,/Selecionar arquivo/);
  assert.ok(find(dialog,node=>node.tag==='input'&&node.type==='file'));
  assert.ok(calls.some(url=>url.endsWith(item.id)));
});
test('envio altera situação para aguardando aprovação e não expõe reenvio prematuro',async()=>{
  setup();
  const item=example(),posts=[];
  const request=async(path,body)=>{
    if(body){posts.push({path,body});return {status:'aguardando-aprovacao'};}
    return {item,versions:[]};
  };
  let updated=0;
  const wrap=renderDocumentRequests({items:[item]},{request,onUpdated:async()=>{updated++;}});
  find(wrap,node=>node.tag==='button'&&node.textContent.includes('Abrir e enviar')).handlers.get('click')();
  await tick();
  const modal=find(wrap,node=>node.tag==='dialog');
  const form=find(modal,node=>node.tag==='form');
  const input=find(form,node=>node.tag==='input'&&node.type==='file');
  const file=new Blob([Buffer.from('%PDF-1.7 arquivo válido')],{type:'application/pdf'});
  Object.defineProperty(file,'name',{value:'contrato.pdf'});
  input.files=[file];
  await form.handlers.get('submit')({preventDefault(){}});
  assert.equal(posts.length,1);
  assert.match(posts[0].path,/\/respond$/);
  assert.equal(posts[0].body.file.name,'contrato.pdf');
  assert.equal(updated,1);
  const awaiting=renderDocumentRequests({items:[example('aguardando-aprovacao')]},{
    expanded:true,request});
  assert.match(awaiting.textContent,/Aguardando aprovação/);
  assert.equal(find(awaiting,node=>node.tag==='input'&&node.type==='file'),null);
});
test('correção solicitada expõe justificativa e botão para nova versão',()=>{
  setup();
  const elem=renderDocumentRequests({items:[example('correcao-solicitada')]},{
    expanded:true,request:async()=>({})});
  assert.match(elem.textContent,/Arquivo ilegível/);
  assert.match(elem.textContent,/Enviar versão corrigida/);
  assert.ok(find(elem,node=>node.tag==='input'&&node.type==='file'));
});
