import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {
  CLIENT_THEME_STORAGE_KEY, CLIENT_THEME_OPTIONS, normalizeClientTheme, resolveClientTheme,
  CLIENT_ACCENT_STORAGE_KEY, CLIENT_ACCENT_OPTIONS, normalizeClientAccent,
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
function fakeControls({persistedTheme='auto',persistedAccent='wine'}={}) {
  const buttons=CLIENT_THEME_OPTIONS.map(choice=>makeButton('clientThemeChoice',choice));
  const accents=CLIENT_ACCENT_OPTIONS.map(choice=>makeButton('clientAccentChoice',choice));
  const status={textContent:''},accentStatus={textContent:''};
  const meta={content:'',setAttribute(name,value){if(name==='content')this.content=value;}};
  const doc={
    documentElement:{dataset:{clientThemePreference:persistedTheme,clientTheme:'light',clientAccent:persistedAccent}},
    querySelectorAll(selector){
      if(selector==='[data-client-theme-choice]')return buttons;
      if(selector==='[data-client-accent-choice]')return accents;
      if(selector==='[data-client-theme-status]')return [status];
      if(selector==='[data-client-accent-status]')return [accentStatus];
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
  return{buttons,accents,status,accentStatus,meta,doc,media,storage,win};
}

test('tema e cor têm opções limitadas e valores padrão seguros',()=>{
  assert.deepEqual(CLIENT_THEME_OPTIONS,['light','dark','auto']);
  assert.deepEqual(CLIENT_ACCENT_OPTIONS,['wine','plum','ocean']);
  assert.equal(normalizeClientTheme('invalid'),'auto');
  assert.equal(normalizeClientAccent('javascript:alert(1)'),'wine');
  assert.equal(normalizeClientAccent('ocean'),'ocean');
  assert.equal(resolveClientTheme('auto',true),'dark');
  assert.equal(resolveClientTheme('auto',false),'light');
  assert.equal(resolveClientTheme('light',true),'light');
  assert.equal(resolveClientTheme('dark',false),'dark');
});

test('Meu perfil salva aparência e cor e sincroniza as preferências entre abas',()=>{
  const f=fakeControls();
  const mounted=mountClientAppearance({documentRef:f.doc,windowRef:f.win,storage:f.storage});
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  assert.equal(mounted.getAccent(),'wine');
  assert.deepEqual(f.buttons.map(b=>b.attributes['aria-pressed']),['false','false','true']);
  assert.deepEqual(f.accents.map(b=>b.attributes['aria-pressed']),['true','false','false']);
  f.media.change(true);
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  assert.match(f.status.textContent,/automática: escuro/);
  assert.equal(f.meta.content,'#16151f');
  f.buttons[0].click();
  assert.equal(f.storage.getItem(CLIENT_THEME_STORAGE_KEY),'light');
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  f.media.change(false);
  f.media.change(true);
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  f.buttons[1].click();
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  f.accents[2].click();
  assert.equal(f.storage.getItem(CLIENT_ACCENT_STORAGE_KEY),'ocean');
  assert.equal(f.doc.documentElement.dataset.clientAccent,'ocean');
  assert.equal(f.accents[2].attributes['aria-pressed'],'true');
  assert.match(f.accentStatus.textContent,/Azul petróleo/);
  f.win.listeners.storage({key:CLIENT_ACCENT_STORAGE_KEY,newValue:'plum'});
  assert.equal(f.doc.documentElement.dataset.clientAccent,'plum');
  f.win.listeners.storage({key:CLIENT_THEME_STORAGE_KEY,newValue:'auto'});
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  f.media.change(false);
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  mounted.dispose();
  assert.equal(f.win.listeners.storage,undefined);
  assert.equal(f.media.listeners.change,undefined);
  assert.equal(f.accents[2].listeners.click,undefined);
});

test('aparência e cor funcionam mesmo se o navegador bloquear armazenamento local',()=>{
  const f=fakeControls();
  const win={
    get localStorage(){throw Error('StorageBlocked');},
    matchMedia:query=>f.win.matchMedia(query),
    addEventListener:()=>{},removeEventListener:()=>{},
  };
  const mounted=mountClientAppearance({documentRef:f.doc,windowRef:win});
  assert.doesNotThrow(()=>{f.buttons[1].click();f.accents[1].click();});
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  assert.equal(f.doc.documentElement.dataset.clientAccent,'plum');
  mounted.dispose();
});

test('tema e cor são aplicados antes de carregar os estilos',async()=>{
  const source=await readFile(new URL('../web/client-theme-init.js',import.meta.url),'utf8');
  function boot(theme,accent,systemDark){
    const meta={value:'',setAttribute(name,value){if(name==='content')this.value=value;}};
    const doc={documentElement:{dataset:{}},querySelector:()=>meta};
    const win={
      localStorage:{getItem:key=>key===CLIENT_THEME_STORAGE_KEY?theme:accent},
      matchMedia:()=>({matches:systemDark}),
    };
    runInNewContext(source,{document:doc,window:win});
    return{root:doc.documentElement.dataset,meta:meta.value};
  }
  assert.deepEqual(boot('dark','plum',false),{
    root:{clientThemePreference:'dark',clientTheme:'dark',clientAccent:'plum'},meta:'#16151f',
  });
  assert.deepEqual(boot('light','ocean',true),{
    root:{clientThemePreference:'light',clientTheme:'light',clientAccent:'ocean'},meta:'#fffaf9',
  });
  assert.deepEqual(boot('auto','wine',true),{
    root:{clientThemePreference:'auto',clientTheme:'dark',clientAccent:'wine'},meta:'#16151f',
  });
  assert.deepEqual(boot('invalid','unsafe',false),{
    root:{clientThemePreference:'auto',clientTheme:'light',clientAccent:'wine'},meta:'#fffaf9',
  });
  assert.doesNotMatch(source,/document\.write|innerHTML|eval\(/);
});

test('a escolha de tema e cor fica somente no menu Meu perfil',async()=>{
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
  assert.equal((html.match(/data-client-accent-choice="/g)||[]).length,3);
  assert.match(html,/class="client-theme-setting client-theme-setting-profile"/);
  assert.doesNotMatch(html,/client-theme-setting-login|client-theme-setting-sidebar/);
  assert.match(html,/class="client-accent-options" role="group" aria-label="Cor de destaque do portal"/);
  for(const cls of ['.auth-screen','.client-shell','.client-stories-strip','.client-home-panel',
    '.client-bill-card','.client-request-card','.client-profile-menu','.client-top-popover',
    '.client-notify-item','.client-more-dialog','.client-bottom-nav','.client-deadline-alert']){
    assert.ok(css.includes('html[data-client-theme="dark"] '+cls),cls);
  }
  for(const accent of ['wine','plum','ocean']){
    assert.ok(nav.includes('data-client-accent="'+accent+'"'),accent);
  }
  assert.match(nav,/@media\(prefers-reduced-motion:reduce\)/);
  assert.match(nav,/@media\(forced-colors:active\)/);
  assert.match(server,/script-src-attr 'none'/);
  for(const path of ['client-theme.js','client-theme-init.js','client-theme.css',
    'client-navbar.js','client-navbar.css']){
    assert.ok(server.includes("'/" + path + "'"),path);
  }
});
