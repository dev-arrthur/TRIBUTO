import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClientStories, normalizeClientStories } from '../web/client-stories.js';

const NOW=Date.parse('2026-12-09T12:00:00.000Z');
const HOUR=60*60*1000;
const stamp=value=>new Date(value).toISOString();
function story(values={}) {
  return {id:randomUUID(),title:'Atualização',publishedAt:stamp(NOW-HOUR),hasImage:true,
    articleUrl:'https://maximumcontabil.com.br/noticia',
    buttons:[{label:'Ler mais',url:'https://maximumcontabil.com.br/noticia'}],...values};
}
function browser(t) {
  const listeners=()=>({events:new Map(),
    addEventListener(name,fn){const list=this.events.get(name)||[];list.push(fn);this.events.set(name,list);},
    emit(name,event={}){return Promise.all((this.events.get(name)||[]).map(fn=>fn(event)));},
  });
  const document={...listeners(),visibilityState:'visible',activeElement:null};
  class Element {
    constructor(tag='div') {
      Object.assign(this,listeners());
      this.tagName=tag;this.children=[];this.dataset={};this.attributes={};this.className='';
      this.textContent='';this.hidden=false;this.disabled=false;this.scrollLeft=0;this.clientWidth=240;
      this.classList={toggle:(name,enabled)=>{
        const names=new Set(this.className.split(/\s+/).filter(Boolean));
        if(enabled)names.add(name);else names.delete(name);
        this.className=[...names].join(' ');
      }};
    }
    get isConnected(){return Boolean(this.root || this.parent?.isConnected);}
    get scrollWidth(){return this.children.length*100;}
    append(...nodes){for(const child of nodes){child.parent=this;this.children.push(child);}}
    replaceChildren(...nodes){for(const child of this.children)child.parent=null;this.children=[];this.append(...nodes);}
    setAttribute(name,value){this.attributes[name]=String(value);}
    removeAttribute(name){delete this.attributes[name];delete this[name];}
    querySelectorAll(selector) {
      const matches=element=>selector.startsWith('.')
        ? element.className.split(/\s+/).includes(selector.slice(1)) : element.tagName===selector;
      return this.children.flatMap(child=>[...(matches(child)?[child]:[]),...child.querySelectorAll(selector)]);
    }
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
    focus(){document.activeElement=this;}
    scrollBy({left}){this.scrollLeft+=left;}
    showModal(){this.open=true;}
    close(){this.open=false;this.emit('close');}
    click(){return this.emit('click',{target:this,currentTarget:this});}
  }
  const ids=['clientStoriesTrack','clientStoryDialog','clientStoryCanvas','clientStoryLike','clientStoryProgress',
    'clientStoriesBack','clientStoriesForward','clientStoryImage','clientStoryOpenArticle','clientStoryActions',
    'clientStorySource','clientStoryCategory','clientStoryTitle','clientStoryDescription','clientStoryDate',
    'clientStoryPosition','clientStoryFeedback','clientStoriesCount','atualizacoes','clientStoryPrevious',
    'clientStoryNext','clientStoryClose'];
  const nodes=Object.fromEntries(ids.map(id=>{const node=new Element();node.root=true;return[id,node];}));
  nodes.clientStoryLike.append(new Element('span'));
  document.getElementById=id=>nodes[id]||null;
  document.createElement=tag=>new Element(tag);
  const timers=new Map();
  let time=NOW,serial=0;
  const window={...listeners(),
    setTimeout(callback,delay){const id=++serial;timers.set(id,{callback,at:time+delay});return id;},
    clearTimeout(id){timers.delete(id);},
  };
  const replacements={document,window,requestAnimationFrame:callback=>callback()};
  for(const [name,value] of Object.entries(replacements)) {
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,writable:true,configurable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];});
  }
  return {nodes,document,window,timers,now:()=>time,
    advance(ms,{runTimers=true}={}){
      time+=ms;
      if(!runTimers)return;
      let fired=0;
      while(true){
        const due=[...timers].find(([,timer])=>timer.at<=time);
        if(!due)return;
        assert.ok(++fired<20,'o timer de expiração não deve entrar em ciclo');
        timers.delete(due[0]);due[1].callback();
      }
    },
  };
}

test('cliente aplica 48h, agendamento e prazo menor inclusive com resposta antiga sem expiresAt',()=>{
  const valid=story();
  const scheduled=story({publishedAt:stamp(NOW-5*24*HOUR),startAt:stamp(NOW-HOUR)});
  const future=story({startAt:stamp(NOW+HOUR)});
  const expired=story({publishedAt:stamp(NOW-48*HOUR),endAt:stamp(NOW+48*HOUR)});
  const shorter=story({expiresAt:stamp(NOW+1000)});
  const ended=story({endAt:stamp(NOW)});
  const invalid=story({expiresAt:'invalid'});
  const items=normalizeClientStories([valid,scheduled,future,expired,shorter,ended,invalid],NOW);
  assert.deepEqual(items.map(item=>item.id),[valid.id,scheduled.id,shorter.id]);
  assert.equal(items[1].publishedAt,NOW-HOUR);
  assert.deepEqual(items.map(item=>item.expiresAt),[NOW+47*HOUR,NOW+47*HOUR,NOW+1000]);
  assert.deepEqual(normalizeClientStories([shorter],NOW+1000),[]);
});

test('timer remove o story ativo no limite, fecha o modal e limpa imagem e links sem avançar',async t=>{
  const f=browser(t);
  const first=story({title:'Primeiro',expiresAt:stamp(NOW+1000)});
  const second=story({title:'Segundo',expiresAt:stamp(NOW+2000)});
  const controller=createClientStories({now:f.now,request:async()=>({likes:[second.id]})});
  await controller.setStories([first,second],{clientId:randomUUID()});
  await f.nodes.clientStoriesTrack.children[0].click();
  assert.equal(f.nodes.clientStoryDialog.open,true);
  assert.equal(f.nodes.clientStoryTitle.textContent,'Primeiro');
  f.advance(999);
  assert.equal(f.nodes.clientStoryTitle.textContent,'Primeiro','não existe avanço automático');
  f.advance(1);
  assert.equal(f.nodes.clientStoryDialog.open,false);
  assert.equal(f.nodes.clientStoryTitle.textContent,'');
  assert.equal(f.nodes.clientStoryImage.src,undefined);
  assert.equal(f.nodes.clientStoryOpenArticle.href,undefined);
  assert.equal(f.nodes.clientStoryActions.children.length,0);
  assert.deepEqual(f.nodes.clientStoriesTrack.children.map(node=>node.dataset.storyId),[second.id]);
  assert.ok(f.nodes.clientStoriesTrack.children[0].className.includes('is-liked'));
  await f.nodes.clientStoriesTrack.children[0].click();
  assert.equal(f.nodes.clientStoryTitle.textContent,'Segundo');
  f.advance(1000);
  assert.equal(f.nodes.clientStoryDialog.open,false);
  assert.equal(f.nodes.clientStoriesTrack.children.length,0);
  assert.equal(f.nodes.atualizacoes.hidden,true);
  assert.equal(f.timers.size,0);
});

test('expiração de outro item mantém o story ativo e atualiza posição sem trocar a leitura',async t=>{
  const f=browser(t);
  const first=story({expiresAt:stamp(NOW+1000)});
  const second=story({title:'Em leitura',expiresAt:stamp(NOW+2000)});
  const controller=createClientStories({now:f.now,request:async()=>({likes:[second.id]})});
  await controller.setStories([first,second],{clientId:randomUUID()});
  await f.nodes.clientStoriesTrack.children[1].click();
  f.advance(1000);
  assert.equal(f.nodes.clientStoryDialog.open,true);
  assert.equal(f.nodes.clientStoryTitle.textContent,'Em leitura');
  assert.equal(f.nodes.clientStoryPosition.textContent,'1 / 1');
  assert.equal(f.nodes.clientStoryLike.attributes['aria-pressed'],'true');
});

test('clique atrasado em curtir não atinge outro story quando o selecionado acaba de expirar',async t=>{
  const f=browser(t),writes=[];
  const first=story({expiresAt:stamp(NOW+1000)});
  const second=story({expiresAt:stamp(NOW+5000)});
  const controller=createClientStories({now:f.now,request:async(_path,body)=>{
    if(body)writes.push(body);
    return body ? {liked:true} : {likes:[]};
  }});
  await controller.setStories([first,second],{clientId:randomUUID()});
  await f.nodes.clientStoriesTrack.children[0].click();
  f.advance(1000,{runTimers:false});
  await f.nodes.clientStoryLike.click();
  assert.equal(f.nodes.clientStoryDialog.open,false);
  assert.equal(f.nodes.clientStoryTitle.textContent,'');
  assert.equal(f.nodes.clientStoryImage.src,undefined);
  assert.deepEqual(writes,[]);
  await f.nodes.clientStoryNext.click();
  assert.equal(f.nodes.clientStoryTitle.textContent,'','navegação atrasada não carrega outro item escondido');
});

test('retorno de aba suspensa e clique com timer atrasado eliminam o conteúdo expirado',async t=>{
  const f=browser(t);
  const controller=createClientStories({now:f.now,request:async()=>({likes:[]})});
  await controller.setStories([story({expiresAt:stamp(NOW+1000)})],{clientId:randomUUID()});
  const staleButton=f.nodes.clientStoriesTrack.children[0];
  f.advance(1000,{runTimers:false});
  await staleButton.click();
  assert.notEqual(f.nodes.clientStoryDialog.open,true);
  assert.equal(f.nodes.clientStoriesTrack.children.length,0);
  await controller.setStories([story({expiresAt:stamp(NOW+2000)})],{clientId:randomUUID()});
  assert.equal(f.nodes.atualizacoes.hidden,false,'novas publicações reabrem a faixa');
  await f.nodes.clientStoriesTrack.children[0].click();
  f.advance(1000,{runTimers:false});
  await f.document.emit('visibilitychange');
  assert.equal(f.nodes.clientStoryDialog.open,false);
  assert.equal(f.nodes.clientStoryImage.src,undefined);
  assert.equal(f.nodes.clientStoriesTrack.children.length,0);
});

test('nova empresa limpa timer e ignora curtida pendente da sessão anterior, preservando imagem administrativa',async t=>{
  const f=browser(t);
  let finishLike;
  const first=story({expiresAt:stamp(NOW+1000)});
  const second=story({expiresAt:stamp(NOW+5000)});
  const company=randomUUID();
  const controller=createClientStories({now:f.now,request:async(_path,body)=>
    body ? new Promise(resolve=>{finishLike=resolve;}) : {likes:[]}});
  await controller.setStories([first],{clientId:randomUUID()});
  await f.nodes.clientStoriesTrack.children[0].click();
  const pending=f.nodes.clientStoryLike.click();
  assert.equal(f.nodes.clientStoryLike.disabled,true);
  await controller.setStories([second],{clientId:company,adminCompanyId:company});
  await f.nodes.clientStoriesTrack.children[0].click();
  assert.equal(f.nodes.clientStoryLike.disabled,false);
  assert.equal(f.nodes.clientStoryImage.src,'/v1/client/stories/'+second.id+'/image?admin=1&empresa='+company);
  finishLike({liked:true});await pending;
  assert.equal(f.nodes.clientStoryLike.attributes['aria-pressed'],'false');
  f.advance(1000);
  assert.equal(f.nodes.clientStoryDialog.open,true);
  assert.deepEqual(f.nodes.clientStoriesTrack.children.map(node=>node.dataset.storyId),[second.id]);
  assert.equal(f.timers.size,1);
});
