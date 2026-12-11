import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { buildCrmEmailMarkup } from '../src/marketing/crm-email-template.mjs';
import { isMaximumInformaLayout } from '../src/marketing/crm-informa-template.mjs';
import { pageBlocks } from '../src/marketing/crm-pages.mjs';
import { createMarketingCrmRouter } from '../src/marketing/crm-routes.mjs';
import { BUILTIN_TEMPLATES } from '../web/crm-page-builder.js';

const id = '11111111-2222-4333-8444-555555555555';
const newsletter = BUILTIN_TEMPLATES.find(template => template.id === 'maximum-informa');
const stored = pageBlocks(newsletter.blocks.map((block,index) => ({
  id:'segment-'+index, ...block,
})),{kind:'email'});
const source = file => readFile(new URL(file, import.meta.url),'utf8');

test('Maximum Informa mantém o layout editorial de 700 px e os blocos editáveis da edição 22', () => {
  assert.ok(newsletter);
  assert.equal(newsletter.kind,'email');
  assert.ok(newsletter.blocks.length >= 24);
  assert.ok(isMaximumInformaLayout(stored));
  assert.equal(stored[0].variant,'maximum-informa-v22');
  const markup=buildCrmEmailMarkup({
    subject:'Maximum Informa #22 | Dezembro de 2026',
    content:'Notícias & orientações da Maximum.',
    blocks:stored,origin:'https://central.example.test',
    unsubscribe:'https://central.example.test/crm/descadastrar/abcdef',
  });
  for(const mark of ['max-width:700px','NEWSLETTER','EDIÇÃO #22','MAXIMUM INFORMA',
    'Conecta Max','Radar da Reforma Tributária','COMUNIDADE MAXIMUM','https://maximumcnpj.vercel.app/img/logo-maximum-white.png',
    'https://maximumcontabil.com.br/wp-content/uploads/2026/12/Imagem1.jpg','Cancelar inscrição']){
    assert.ok(markup.includes(mark),'Marca editorial ausente: '+mark);
  }
  assert.match(markup, /@media only screen and \(max-width:700px\)/);
  assert.match(markup, /<table role="presentation"/);
  assert.doesNotMatch(markup, /<script/i);
  assert.ok(markup.includes('Reforma Tributária'));
  const plain=buildCrmEmailMarkup({subject:'Sem preset',content:'Teste',blocks:[
    {id:'h',type:'heading',title:'Outro layout'},
  ]});
  assert.doesNotMatch(plain,/NEWSLETTER/);
});

test('conteúdo fornecido por usuários permanece escapado no HTML do Informa', () => {
  const markup=buildCrmEmailMarkup({subject:'Máximo <script>alert(1)</script>',content:'Olá <img src=x onerror=alert(1)>',
    blocks:[{id:'edition',type:'hero',variant:'maximum-informa-v22',title:'INFORMA',text:'Resumo'},
      {id:'danger',type:'heading',title:'<script>alert(2)</script>'},
      {id:'link',type:'button',title:'Abrir',url:'javascript:alert(3)'}],
  });
  assert.doesNotMatch(markup,/<script|<img src=x|href="javascript:/i);
  assert.match(markup,/&lt;script&gt;/);
  assert.match(markup,/&lt;img/);
});

test('prévia de campanha em edição consulta somente HTML publicado e não envia mensagens', async () => {
  const calls=[];
  const store={ pages:{
    publishedById:async page=>{calls.push(page);return {id:page,title:'Maximum Informa',
      kind:'email',slug:'informa-22',blocks:stored};},
  }};
  const route=createMarketingCrmRouter(store);
  const manager={_id:'member',active:true,role:'member',moduleGrants:{marketing:'edit'}};
  const viewer={...manager,moduleGrants:{marketing:'view'}};
  const payload={subject:'Maximum Informa #22',content:'Veja os destaques.',landingId:id};
  const ask=(user,body)=>route.handleHttp({
    req:{method:'POST'},res:{},route:'/marketing/crm/campaigns/preview',user,
    readBody:async()=>body,
    send:(_,status,data)=>({status,data}),
  });
  const preview=await ask(manager,payload);
  assert.equal(preview.status,200);
  assert.equal(preview.data.subject,payload.subject);
  assert.ok(preview.data.html.includes('max-width:700px'));
  assert.ok(!preview.data.html.includes('/inscricao/informa-22'),
    'Um modelo exclusivo para email não deve gerar uma página pública.');
  assert.deepEqual(calls,[id]);
  await assert.rejects(ask(viewer,payload),{status:403});
  await assert.rejects(ask(manager,{...payload,landingId:'../../etc/passwd'}),{status:400});
  await assert.rejects(ask(manager,{...payload,content:'x'.repeat(24001)}),{status:400});
  const plain=await ask(manager,{subject:'Comunicado',content:'Somente texto',landingId:''});
  assert.equal(plain.status,200);
  assert.equal(plain.data.template,null);
});

test('interface do CRM usa modal grande e prévia segura e não mostra Google Analytics', async () => {
  const [crm,central,sectors,css]=await Promise.all([
    source('../web/marketing-crm.js'),
    source('../web/marketing-crm-central.js'),
    source('../web/sectors.js'),
    source('../web/marketing-crm.css'),
  ]);
  assert.match(crm,/classList\.toggle\('mcrm-dialog-campaign',wide\)/);
  assert.match(crm,/mcrm-campaign-composer-preview/);
  assert.match(crm,/setAttribute\('sandbox',''\)/);
  assert.match(crm,/\/campaigns\/preview/);
  assert.match(crm,/clearTimeout\(timer\)/);
  assert.match(css,/grid-template-columns:\s*minmax\(315px/);
  assert.match(css,/@media \(max-width: 570px\)/);
  assert.doesNotMatch(sectors, /key: 'analytics', slug: 'analytics'/);
  assert.doesNotMatch(crm, /analytics: \{ label: 'Google Analytics'/);
  assert.doesNotMatch(central, /Google Analytics & Search Console|Conta Google conectada|Analytics & aquisição/);
  assert.match(central,/Métricas dos HTMLs enviados/);
  assert.match(central,/Respostas confirmadas/);
});
