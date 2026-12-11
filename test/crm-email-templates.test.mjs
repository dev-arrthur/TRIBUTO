import assert from 'node:assert/strict';
import test from 'node:test';
import { pageKind, landingFields } from '../src/marketing/crm-growth-fields.mjs';
import { pageBlocks, crmPageRecord } from '../src/marketing/crm-pages.mjs';
import { BUILTIN_TEMPLATES } from '../web/crm-page-builder.js';

test('HTML de campanha é separado de páginas públicas de inscrição e descadastro', () => {
  assert.equal(pageKind('email'), 'email');
  assert.equal(landingFields({ title: 'Maximum Informa', slug: 'maximum-informa-22', kind: 'email' }).kind, 'email');
  assert.equal(crmPageRecord({
    id:'00000000-0000-4000-8000-000000000000',
    title:'Maximum Informa',slug:'maximum-informa-22', description:'',button_text:'Quero receber novidades',
    tags_json:'[]', draft_json:'[]',published_json:null,status:'draft',page_kind:'email',
    created_at:new Date('2026-12-11T10:00:00.000Z'),updated_at:new Date('2026-12-11T10:00:00.000Z'),
    lead_count:0,pending_count:0,
  }).path, null, 'Modelos de e-mail não devem ter URL pública.');
  assert.throws(() => pageBlocks([{ id:'a',type:'form',title:'Inscrição',text:'Cadastrar' }],{ kind:'email' }),{ status:400 });
  assert.throws(() => pageBlocks([{ id:'a',type:'unsubscribe',title:'Sair',text:'Descadastrar' }],{ kind:'email' }),{ status:400 });
  assert.equal(pageBlocks([{id:'survey',type:'rating',title:'Avalie de 0 a 5'}],{kind:'email'}).length,1);
});

test('galeria apresenta tipos de template e não contém formulário embutido em modelos de e-mail', () => {
  const ids=new Set(BUILTIN_TEMPLATES.map(item => item.id));
  for(const id of ['maximum-informa','maximum-alerta','maximum-inscricao','maximum-descadastro',
    'maximum-avaliacao','maximum-boas-vindas','maximum-comunicado','maximum-convite','maximum-novidade']){
    assert.ok(ids.has(id),id);
  }
  assert.equal(BUILTIN_TEMPLATES.find(item=>item.id==='maximum-inscricao').kind,'landing');
  assert.equal(BUILTIN_TEMPLATES.find(item=>item.id==='maximum-descadastro').kind,'unsubscribe');
  for(const template of BUILTIN_TEMPLATES){
    assert.ok(pageBlocks(template.blocks.map((block,index)=>({id:'bloco-'+index,...block})),{kind:template.kind}).length>0,template.id);
    if(template.kind==='email'){
      assert.equal(template.blocks.some(block => ['form','unsubscribe'].includes(block.type)),false,
        'HTML de e-mail não deve conter formulário');
    }
  }
});
