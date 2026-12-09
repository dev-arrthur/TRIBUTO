import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {
  CLIENT_THEME_STORAGE_KEY, CLIENT_THEME_OPTIONS, normalizeClientTheme, resolveClientTheme,
  mountClientAppearance,
} from '../web/client-theme.js';

function makeButton(prop, choice) {
  return {
    dataset:{[prop]:choice},attributes:{},listeners:{},
    setAttribute(name,value){this.attributes[name]=String(value);},
    addEventListener(name,fn){this.listeners[name]=fn;},
    removeEventListener(name){delete this.listeners[name];},
    click(){this.listeners.click?.({currentTarget:this});},
  };
}
function fakeControls({persistedTheme='auto'}={}) {
  const buttons=CLIENT_THEME_OPTIONS.map(choice=>makeButton('clientThemeChoice',choice));
  const status={textContent:''};
  const meta={content:'',setAttribute(name,value){if(name==='content')this.content=value;}};
  const doc={
    documentElement:{dataset:{clientThemePreference:persistedTheme,clientTheme:'light',clientAccent:'plum'}},
    querySelectorAll(selector){
      if(selector==='[data-client-theme-choice]')return buttons;
      if(selector==='[data-client-theme-status]')return [status];
      return[];
    },
    querySelector(selector){return selector==='meta[name="theme-color"]'?meta:null;},
  };
  const media={
    matches:false,listeners:{},
    addEventListener(name,fn){this.listeners[name]=fn;},
    removeEventListener(name){delete this.listeners[name];},
    change(value){this.matches=value;this.listeners.change?.();},
  };
  const storage={
    state:new Map(),getItem(key){return this.state.get(key)||null;},
    setItem(key,value){this.state.set(key,value);},
  };
  const win={
    listeners:{},localStorage:storage,
    matchMedia(query){assert.equal(query,'(prefers-color-scheme: dark)');return media;},
    addEventListener(name,fn){this.listeners[name]=fn;},
    removeEventListener(name){delete this.listeners[name];},
  };
  return{buttons,status,meta,doc,media,storage,win};
}

test('aparência permite somente claro, escuro e automático com padrão seguro',()=>{
  assert.deepEqual(CLIENT_THEME_OPTIONS,['light','dark','auto']);
  assert.equal(normalizeClientTheme('invalid'),'auto');
  assert.equal(resolveClientTheme('auto',true),'dark');
  assert.equal(resolveClientTheme('auto',false),'light');
  assert.equal(resolveClientTheme('light',true),'light');
  assert.equal(resolveClientTheme('dark',false),'dark');
});

test('Meu perfil salva apenas aparência e sincroniza o tema entre abas',()=>{
  const f=fakeControls();
  const mounted=mountClientAppearance({documentRef:f.doc,windowRef:f.win,storage:f.storage});
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  assert.equal(f.doc.documentElement.dataset.clientAccent,undefined);
  assert.deepEqual(f.buttons.map(b=>b.attributes['aria-pressed']),['false','false','true']);
  f.media.change(true);
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  assert.match(f.status.textContent,/automática: escuro/);
  assert.equal(f.meta.content,'#770004');
  f.buttons[0].click();
  assert.equal(f.storage.getItem(CLIENT_THEME_STORAGE_KEY),'light');
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  f.media.change(false);
  f.media.change(true);
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  f.buttons[1].click();
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  f.win.listeners.storage({key:'maximum:client:accent:v1',newValue:'ocean'});
  assert.equal(f.doc.documentElement.dataset.clientAccent,undefined);
  assert.equal(mounted.getPreference(),'dark');
  assert.deepEqual([...f.storage.state.keys()],[CLIENT_THEME_STORAGE_KEY]);
  f.win.listeners.storage({key:CLIENT_THEME_STORAGE_KEY,newValue:'auto'});
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  f.media.change(false);
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  mounted.dispose();
  assert.equal(f.win.listeners.storage,undefined);
  assert.equal(f.media.listeners.change,undefined);
  assert.equal(f.buttons[2].listeners.click,undefined);
});

test('a aparência funciona mesmo se o navegador bloquear armazenamento local',()=>{
  const f=fakeControls();
  const win={
    get localStorage(){throw Error('StorageBlocked');},
    matchMedia:query=>f.win.matchMedia(query),
    addEventListener:()=>{},removeEventListener:()=>{},
  };
  const mounted=mountClientAppearance({documentRef:f.doc,windowRef:win});
  assert.doesNotThrow(()=>f.buttons[1].click());
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  assert.equal(f.doc.documentElement.dataset.clientAccent,undefined);
  mounted.dispose();
});

test('o tema inicial ignora a cor antiga e remove a preferência descontinuada antes dos estilos',async()=>{
  const source=await readFile(new URL('../web/client-theme-init.js',import.meta.url),'utf8');
  function boot(theme,systemDark){
    const meta={value:'',setAttribute(name,value){if(name==='content')this.value=value;}};
    const doc={documentElement:{dataset:{clientAccent:'ocean'}},querySelector:()=>meta};
    const removed=[],read=[];
    const win={
      localStorage:{getItem(key){read.push(key);return theme;},removeItem:key=>removed.push(key)},
      matchMedia:()=>({matches:systemDark}),
    };
    runInNewContext(source,{document:doc,window:win});
    assert.deepEqual(read,[CLIENT_THEME_STORAGE_KEY]);
    assert.deepEqual(removed,['maximum:client:accent:v1']);
    return{root:doc.documentElement.dataset,meta:meta.value};
  }
  assert.deepEqual(boot('dark',false),{root:{clientThemePreference:'dark',clientTheme:'dark'},meta:'#770004'});
  assert.deepEqual(boot('light',true),{root:{clientThemePreference:'light',clientTheme:'light'},meta:'#770004'});
  assert.deepEqual(boot('auto',true),{root:{clientThemePreference:'auto',clientTheme:'dark'},meta:'#770004'});
  assert.deepEqual(boot('invalid',false),{root:{clientThemePreference:'auto',clientTheme:'light'},meta:'#770004'});
  assert.doesNotMatch(source,/document\.write|innerHTML|eval\(/);
});

test('Meu perfil tem somente os três temas e nenhuma opção de cor',async()=>{
  const html=await readFile(new URL('../web/client-portal.html',import.meta.url),'utf8');
  const css=await readFile(new URL('../web/client-theme.css',import.meta.url),'utf8');
  const nav=await readFile(new URL('../web/client-navbar.css',import.meta.url),'utf8');
  const server=await readFile(new URL('../src/api/static.mjs',import.meta.url),'utf8');
  assert.ok(html.indexOf('src="/client-theme-init.js"')<html.indexOf('href="/client-portal.css"'));
  assert.match(html,/src="\/client-theme\.js"/);
  assert.match(html,/href="\/client-theme\.css"/);
  assert.match(html,/href="\/client-navbar\.css"/);
  assert.equal((html.match(/data-client-theme-choice="light"/g)||[]).length,1);
  assert.equal((html.match(/data-client-theme-choice="dark"/g)||[]).length,1);
  assert.equal((html.match(/data-client-theme-choice="auto"/g)||[]).length,1);
  assert.equal((html.match(/role="group" aria-label="Escolher tema do Portal do Cliente"/g)||[]).length,1);
  assert.doesNotMatch(html,/data-client-accent|client-accent-option|Cor de destaque|Aparência e cor/);
  assert.match(html,/class="client-theme-setting client-theme-setting-profile"/);
  assert.doesNotMatch(html,/client-theme-setting-login|client-theme-setting-sidebar/);
  assert.doesNotMatch(nav,/data-client-accent|client-accent-option|client-profile-color-heading/);
  for(const cls of ['.auth-screen','.client-shell','.client-stories-strip','.client-home-panel',
    '.client-bill-card','.client-request-card','.client-profile-menu','.client-top-popover',
    '.client-notify-item','.client-more-dialog','.client-bottom-nav','.client-deadline-alert']){
    assert.ok(css.includes('html[data-client-theme="dark"] '+cls),cls);
  }
  assert.match(nav,/@media\(prefers-reduced-motion:reduce\)/);
  assert.match(nav,/@media\(forced-colors:active\)/);
  assert.match(server,/script-src-attr 'none'/);
  for(const path of ['client-theme.js','client-theme-init.js','client-theme.css',
    'client-navbar.js','client-navbar.css']){
    assert.ok(server.includes("'/" + path + "'"),path);
  }
});
