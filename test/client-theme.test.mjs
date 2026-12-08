import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {
  CLIENT_THEME_STORAGE_KEY, CLIENT_THEME_OPTIONS, normalizeClientTheme, resolveClientTheme,
  mountClientAppearance,
} from '../web/client-theme.js';

function fakeControls() {
  const buttons = CLIENT_THEME_OPTIONS.map(choice => ({
    dataset:{clientThemeChoice:choice}, attributes:{},listeners:{},
    setAttribute(name,value){this.attributes[name]=value;},
    addEventListener(name,fn){this.listeners[name]=fn;},
    removeEventListener(name){delete this.listeners[name];},
    click(){this.listeners.click?.({currentTarget:this});},
  }));
  const status = {textContent:''};
  const meta = {content:'',setAttribute(name,value){if(name==='content')this.content=value;}};
  const doc = {
    documentElement:{dataset:{clientThemePreference:'auto',clientTheme:'light'}},
    querySelectorAll(selector) {
      if(selector==='[data-client-theme-choice]')return buttons;
      if(selector==='[data-client-theme-status]')return [status];
      return [];
    },
    querySelector(selector) {
      return selector==='meta[name="theme-color"]' ? meta : null;
    },
  };
  const media={matches:false,listeners:{},
    addEventListener(name,fn){this.listeners[name]=fn;},
    removeEventListener(name){delete this.listeners[name];},
    change(dark){this.matches=dark;this.listeners.change?.();},
  };
  const storage={state:new Map(), getItem(key){return this.state.get(key)||null;},
    setItem(key,value){this.state.set(key,value);}
  };
  const win={media,listeners:{},localStorage:storage,
    matchMedia(query){assert.equal(query,'(prefers-color-scheme: dark)');return media;},
    addEventListener(name,fn){this.listeners[name]=fn;},
    removeEventListener(name){delete this.listeners[name];},
  };
  return {buttons,status,meta,doc,media,storage,win};
}

test('tema permite claro, escuro e automático com fallback seguro',()=>{
  assert.deepEqual(CLIENT_THEME_OPTIONS,['light','dark','auto']);
  assert.equal(normalizeClientTheme('invalid'),'auto');
  assert.equal(normalizeClientTheme('dark'),'dark');
  assert.equal(resolveClientTheme('auto',true),'dark');
  assert.equal(resolveClientTheme('auto',false),'light');
  assert.equal(resolveClientTheme('light',true),'light');
  assert.equal(resolveClientTheme('dark',false),'dark');
});

test('seletor sincroniza os três pontos do portal, salva preferência e respeita o sistema',()=>{
  const f=fakeControls();
  const mounted=mountClientAppearance({documentRef:f.doc,windowRef:f.win,storage:f.storage});
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  assert.deepEqual(f.buttons.map(b=>b.attributes['aria-pressed']),['false','false','true']);
  f.media.change(true);
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  assert.match(f.status.textContent,/automática: escuro/);
  assert.equal(f.meta.content,'#16151f');
  f.buttons[0].click();
  assert.equal(f.storage.getItem(CLIENT_THEME_STORAGE_KEY),'light');
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  assert.equal(f.meta.content,'#fffaf9');
  f.media.change(false);
  f.media.change(true);
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light',
    'o modo claro escolhido manualmente não é alterado pelo tema do dispositivo');
  f.buttons[1].click();
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  assert.deepEqual(f.buttons.map(b=>b.attributes['aria-pressed']),['false','true','false']);
  f.win.listeners.storage({key:CLIENT_THEME_STORAGE_KEY,newValue:'auto'});
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  f.media.change(false);
  assert.equal(f.doc.documentElement.dataset.clientTheme,'light');
  mounted.dispose();
  assert.equal(f.win.listeners.storage,undefined);
  assert.equal(f.media.listeners.change,undefined);
  assert.equal(f.buttons[2].listeners.click,undefined);
});

test('tema funciona se o armazenamento do navegador estiver bloqueado',()=>{
  const f=fakeControls();
  const blocked={
    get localStorage(){throw Error('StorageBlocked');},
    matchMedia:query=>f.win.matchMedia(query),
    addEventListener:()=>{},
    removeEventListener:()=>{},
  };
  const mount=mountClientAppearance({documentRef:f.doc,windowRef:blocked});
  assert.doesNotThrow(()=>f.buttons[1].click());
  assert.equal(f.doc.documentElement.dataset.clientTheme,'dark');
  mount.dispose();
});

test('tema correto é aplicado antes dos estilos com armazenamento e cores de sistema',async()=>{
  const source=await readFile(new URL('../web/client-theme-init.js',import.meta.url),'utf8');
  function boot(saved,systemDark){
    const meta={value:'',setAttribute(name,value){if(name==='content')this.value=value;}};
    const doc={documentElement:{dataset:{}},querySelector:()=>meta};
    const win={localStorage:{getItem:()=>saved},matchMedia:()=>({matches:systemDark})};
    runInNewContext(source,{document:doc,window:win});
    return{root:doc.documentElement.dataset,meta:meta.value};
  }
  assert.deepEqual(boot('dark',false),{root:{clientThemePreference:'dark',clientTheme:'dark'},meta:'#16151f'});
  assert.deepEqual(boot('light',true),{root:{clientThemePreference:'light',clientTheme:'light'},meta:'#fffaf9'});
  assert.deepEqual(boot('auto',true),{root:{clientThemePreference:'auto',clientTheme:'dark'},meta:'#16151f'});
  assert.deepEqual(boot('invalid',false),{root:{clientThemePreference:'auto',clientTheme:'light'},meta:'#fffaf9'});
  assert.match(source,/try \{/);
  assert.doesNotMatch(source,/document\.write|innerHTML|eval\(/);
});

test('interface oferece preferência em login, perfil e sidebar, sem scripts inline',async()=>{
  const html=await readFile(new URL('../web/client-portal.html',import.meta.url),'utf8');
  const css=await readFile(new URL('../web/client-theme.css',import.meta.url),'utf8');
  const staticServer=await readFile(new URL('../src/api/static.mjs',import.meta.url),'utf8');
  const indexBootstrap=html.indexOf('src="/client-theme-init.js"');
  const styles=html.indexOf('href="/client-portal.css"');
  assert.ok(indexBootstrap>0&&indexBootstrap<styles);
  assert.match(html,/src="\/client-theme\.js"/);
  assert.match(html,/href="\/client-theme\.css"/);
  assert.equal((html.match(/data-client-theme-choice="light"/g)||[]).length,3);
  assert.equal((html.match(/data-client-theme-choice="dark"/g)||[]).length,3);
  assert.equal((html.match(/data-client-theme-choice="auto"/g)||[]).length,3);
  assert.equal((html.match(/role="group" aria-label="Escolher tema do Portal do Cliente"/g)||[]).length,3);
  assert.match(html,/class="client-theme-setting client-theme-setting-login"/);
  assert.match(html,/class="client-theme-setting client-theme-setting-profile"/);
  assert.match(html,/class="client-theme-setting client-theme-setting-sidebar"/);
  assert.match(css,/html\[data-client-theme="dark"\] \.auth-screen/);
  assert.match(css,/html\[data-client-theme="dark"\] \.client-shell/);
  for(const cls of ['.client-stories-strip','.client-home-panel','.client-bill-card','.client-request-card',
    '.client-profile-menu','.client-top-popover','.client-notify-item','.client-more-dialog',
    '.client-bottom-nav','.client-deadline-alert']){
    assert.ok(css.includes('html[data-client-theme="dark"] '+cls),cls);
  }
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css,/@media\(forced-colors:active\)/);
  assert.match(staticServer,/script-src-attr 'none'/);
  assert.match(staticServer,/object-src 'none'/);
  for(const path of ['client-theme.js','client-theme-init.js','client-theme.css']){
    assert.ok(staticServer.includes("'/" + path + "'"),path);
  }
});
