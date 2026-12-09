import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CLIENT_SIDEBAR_STORAGE_KEY, normalizeSidebarMode, mountClientSidebar } from '../web/client-navbar.js';

function fakeNav(initial = 'expanded', { blocked = false } = {}) {
  const children={};
  const toggle={
    attributes:{},listeners:{},title:'',
    setAttribute(name,value){this.attributes[name]=String(value);},
    addEventListener(name,fn){this.listeners[name]=fn;},
    removeEventListener(name){delete this.listeners[name];},
    querySelector(){return children.icon;},
    click(){this.listeners.click?.();},
  };
  children.icon={className:'bi bi-chevron-left'};
  const shell={dataset:{}};
  const documentRef={getElementById:id=>id==='clientAccount'?shell:id==='clientSidebarToggle'?toggle:null};
  const data=new Map([[CLIENT_SIDEBAR_STORAGE_KEY,initial]]);
  const storage={getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value)};
  const windowRef={
    get localStorage(){if(blocked)throw Error('Blocked');return storage;},
    listeners:{},
    addEventListener(name,fn){this.listeners[name]=fn;},
    removeEventListener(name){delete this.listeners[name];},
  };
  return {toggle,icon:children.icon,shell,documentRef,storage,windowRef};
}

test('a barra lateral inicia expandida e permite recolher e expandir com aria-expanded',()=>{
  assert.equal(normalizeSidebarMode('invalid'),'expanded');
  assert.equal(normalizeSidebarMode('collapsed'),'collapsed');
  const f=fakeNav();
  const nav=mountClientSidebar({documentRef:f.documentRef,windowRef:f.windowRef,storage:f.storage});
  assert.equal(nav.isCollapsed(),false);
  assert.equal(f.shell.dataset.sidebarCollapsed,'false');
  assert.equal(f.toggle.attributes['aria-expanded'],'true');
  assert.equal(f.toggle.attributes['aria-label'],'Recolher navegação');
  f.toggle.click();
  assert.equal(f.shell.dataset.sidebarCollapsed,'true');
  assert.equal(f.toggle.attributes['aria-expanded'],'false');
  assert.equal(f.toggle.attributes['aria-label'],'Expandir navegação');
  assert.equal(f.icon.className,'bi bi-chevron-right');
  assert.equal(f.storage.getItem(CLIENT_SIDEBAR_STORAGE_KEY),'collapsed');
  f.toggle.click();
  assert.equal(f.shell.dataset.sidebarCollapsed,'false');
  assert.equal(f.icon.className,'bi bi-chevron-left');
  nav.dispose();
  assert.equal(f.windowRef.listeners.storage,undefined);
  assert.equal(f.toggle.listeners.click,undefined);
});

test('o estado de recolhimento persiste entre visitas e sincroniza abas',()=>{
  const f=fakeNav('collapsed');
  const nav=mountClientSidebar({documentRef:f.documentRef,windowRef:f.windowRef,storage:f.storage});
  assert.equal(nav.isCollapsed(),true);
  f.windowRef.listeners.storage({key:CLIENT_SIDEBAR_STORAGE_KEY,newValue:'expanded'});
  assert.equal(nav.isCollapsed(),false);
  f.windowRef.listeners.storage({key:'outro',newValue:'collapsed'});
  assert.equal(nav.isCollapsed(),false);
  nav.dispose();
});

test('o menu lateral permanece funcional com armazenamento indisponível e sem sidebar',()=>{
  const f=fakeNav('collapsed',{blocked:true});
  const nav=mountClientSidebar({documentRef:f.documentRef,windowRef:f.windowRef});
  assert.doesNotThrow(()=>f.toggle.click());
  assert.equal(nav.isCollapsed(),true);
  nav.dispose();
  assert.equal(mountClientSidebar({
    documentRef:{getElementById:()=>null},
    windowRef:{},
  }).isCollapsed(),false);
});

test('navegação mantém acessibilidade, perfil e recolhimento em todo desktop',async()=>{
  const html=await readFile(new URL('../web/client-portal.html',import.meta.url),'utf8');
  const css=await readFile(new URL('../web/client-navbar.css',import.meta.url),'utf8');
  const portal=await readFile(new URL('../web/client-portal.js',import.meta.url),'utf8');
  assert.match(html,/id="clientSidebarNav" class="client-sidebar-nav"/);
  assert.match(html,/id="clientSidebarToggle" class="client-sidebar-collapse"[^>]*type="button"/);
  assert.match(html,/aria-controls="clientSidebarNav" aria-expanded="true"/);
  assert.match(html,/id="clientSidebarProfile"[\s\S]*?aria-controls="clientProfileMenu" aria-expanded="false"/);
  assert.match(html,/class="client-sidebar-logo-monogram"/);
  assert.match(html,/id="clientBottomNav" class="client-bottom-nav"/);
  assert.match(portal,/mountClientSidebar\(\)/);
  assert.match(portal,/link\.setAttribute\('aria-label', label\)/);
  assert.match(portal,/\$\('clientSidebarProfile'\)\.addEventListener\('click'/);
  assert.match(portal,/\$\('clientSidebarProfile'\)\.classList\.toggle\('active', open\)/);
  assert.match(css,/@media \(min-width:901px\)/);
  assert.match(css,/\.client-shell\[data-sidebar-collapsed="true"\] \{grid-template-columns:80px minmax\(0,1fr\);\}/);
  assert.match(css,/\.client-shell\[data-sidebar-collapsed="true"\] \.client-side-link>span \{display:none;\}/);
  assert.match(css,/@media \(max-width:900px\)/);
  assert.match(css,/\.client-bottom-nav \.client-dock-indicator,\.client-bottom-nav \.client-dock-ripple \{display:none;\}/);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css,/@media\(forced-colors:active\)/);
});
