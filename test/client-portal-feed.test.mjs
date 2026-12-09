import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildClientFeed, activeDocumentRequests, openGuides } from '../web/client-feed.js';
import { billingStatus } from '../web/client-billing.js';
import { validateBillingDetails } from '../src/clients/workspace-store.mjs';
import { parseClientNewsRss, ClientNewsFeed } from '../src/clients/news-feed.mjs';

test('feed reúne atualizações de financeiro, documentos, guias, solicitações e notícias sem registros fictícios', () => {
  const inputs = {
    financeiro: {items:[{id:'f1',title:'Honorários',status:'aberto',dueDate:'2026-12-05',createdAt:'2026-12-06T12:00:00Z'}]},
    guias: {items:[{id:'g1',title:'DAS',status:'aberto',dueDate:'2026-12-10',createdAt:'2026-12-07T11:00:00Z'}]},
    documentos: {items:[{id:'d1',title:'Contrato',origin:'maximum',createdAt:'2026-12-05T12:00:00Z'},
      {id:'d2',title:'Enviado pelo cliente',origin:'cliente',createdAt:'2026-12-06T12:00:00Z'}]},
    requests: {items:[{id:'r1',title:'Folha',department:'dp',purpose:'continuidade',status:'pendente',createdAt:'2026-12-07T14:00:00Z'}]},
    news: [{url:'https://www.gov.br/receitafederal/pt-br/assuntos/noticias/nota',title:'Nova regra',category:'Tributário',
      source:'Receita Federal',publishedAt:'2026-12-07T13:00:00Z'}],
  };
  const feed=buildClientFeed(inputs, Date.parse('2026-12-07T15:00:00Z'));
  assert.deepEqual(feed.map(i=>i.category),['solicitacoes','noticias','guias','financeiro','documentos']);
  assert.equal(feed.find(i=>i.id==='financeiro:f1').status,'vencido');
  assert.equal(feed.find(i=>i.id==='solicitacoes:r1').isAttention,true);
  assert.equal(feed.filter(i=>i.category==='documentos').length,1);
  assert.ok(feed.some(i=>i.external&&i.href.startsWith('https://www.gov.br/')));
  assert.deepEqual(buildClientFeed({},Date.now()),[]);
  assert.equal(buildClientFeed({news:[{url:'javascript:alert(1)',title:'Golpe',publishedAt:new Date().toISOString()}]}).length,0);
  assert.equal(activeDocumentRequests({items:inputs.requests.items}).length,1);
  assert.equal(openGuides(inputs.guias).length,1);
});

test('status do boleto é calculado corretamente para aberto, vencido, pago e cancelado', () => {
  assert.deepEqual(billingStatus({status:'aberto',dueDate:'2026-12-03'},'2026-12-07'),{value:'vencido',label:'Vencido'});
  assert.deepEqual(billingStatus({status:'pago',dueDate:'2026-12-03'},'2026-12-07'),{value:'pago',label:'Pago'});
  assert.deepEqual(billingStatus({status:'cancelado'},'2026-12-07'),{value:'cancelado',label:'Cancelado'});
  assert.deepEqual(billingStatus({status:'aberto',dueDate:'2026-12-15'},'2026-12-07'),{value:'aberto',label:'Em aberto'});
  assert.equal(billingStatus({status:'aberto',dueDate:null},'2026-12-07').value,'aberto');
});

test('linha digitável de cobrança aceita 47 ou 48 dígitos, e links devem ser HTTPS', () => {
  assert.deepEqual(validateBillingDetails({paymentUrl:'https://banco.example/pagar',digitableLine:'1'.repeat(47)}),
    {paymentUrl:'https://banco.example/pagar',digitableLine:'1'.repeat(47)});
  assert.deepEqual(validateBillingDetails({}),{paymentUrl:null,digitableLine:null});
  for(const paymentUrl of ['http://banco.example/pagar','javascript:alert(1)','https://user:pwd@bank.example/','https://']) {
    assert.throws(()=>validateBillingDetails({paymentUrl}),{code:'CLIENT_WORKSPACE_INPUT'});
  }
  assert.throws(()=>validateBillingDetails({digitableLine:'abc'}),{code:'CLIENT_WORKSPACE_INPUT'});
  assert.throws(()=>validateBillingDetails({digitableLine:'1'.repeat(44)}),{code:'CLIENT_WORKSPACE_INPUT'});
});

test('RSS oficial exibe apenas manchetes recentes com URL HTTPS da origem verificada', () => {
  const source={host:'agenciabrasil.ebc.com.br',name:'Agência Brasil · Economia',category:'Economia'};
  const xml='<rss><channel>'
    + '<item><title>Economia &amp; empresas</title><link>https://agenciabrasil.ebc.com.br/economia/noticia/2026-12/tema</link>'
    + '<pubDate>Mon, 07 Dec 2026 15:00:00 GMT</pubDate><description>Regras &amp; atualizações.</description></item>'
    + '<item><title>Site não autorizado</title><link>https://golpe.example/aviso</link>'
    + '<pubDate>Mon, 07 Dec 2026 15:00:00 GMT</pubDate></item>'
    + '</channel></rss>';
  const articles=parseClientNewsRss(xml,source,Date.parse('2026-12-07T18:00:00Z'));
  assert.equal(articles.length,1);
  assert.equal(articles[0].title,'Economia & empresas');
  assert.equal(articles[0].description,'Regras & atualizações.');
  assert.equal(parseClientNewsRss(xml,source,Date.parse('2027-01-20T18:00:00Z')).length,0);
});

test('feed público usa cache e não gera notícias quando a fonte falha', async () => {
  let calls=0;
  const now=Date.parse('2026-12-07T18:00:00Z');
  const xml='<rss><channel><item><title>Economia hoje</title>'
    + '<link>https://agenciabrasil.ebc.com.br/economia/noticia/2026-12/t</link>'
    + '<pubDate>Mon, 07 Dec 2026 15:00:00 GMT</pubDate></item></channel></rss>';
  const feed=new ClientNewsFeed(async url=>{
    calls++;
    if(url.includes('gov.br'))throw Error('Rede indisponível');
    return {ok:true,headers:{get:()=>null},text:async()=>xml};
  },()=>now);
  const first=await feed.list();
  assert.equal(first.length,1);
  assert.equal((await feed.list()).length,1);
  assert.equal(calls,2);
  const empty=new ClientNewsFeed(async()=>{throw Error('Offline');},()=>now);
  assert.deepEqual(await empty.list(),[]);
});

test('portal prioriza pendências e mantém stories de 48h na visão geral sem métricas artificiais', async () => {
  const html=await readFile(new URL('../web/client-portal.html',import.meta.url),'utf8');
  const js=await readFile(new URL('../web/client-portal.js',import.meta.url),'utf8');
  const css=await readFile(new URL('../web/client-portal.css',import.meta.url),'utf8');
  assert.match(html,/class="client-stories-strip client-home-stories"/);
  assert.match(html,/id="clientStoriesTrack"/);
  assert.match(html,/id="clientStoryDialog"/);
  assert.match(html,/id="clientStoryLike"/);
  assert.ok(html.indexOf('id="clientWorkspace"') < html.indexOf('id="clientHomeFollow"'));
  assert.ok(html.indexOf('id="clientHomeFollow"') < html.indexOf('id="atualizacoes"'));
  assert.match(html,/Últimas 48h/);
  assert.doesNotMatch(html,/id="clientFeedList"|id="clientFeedNews"|class="client-feed-tabs"/);
  assert.match(html,/id="clientFeedRequests"/);
  assert.match(html,/id="clientDeadlineAlert"/);
  assert.doesNotMatch(html,/client-home-metrics|clientStatBills|clientStatOpen/);
  assert.match(html,/id="clientFeedGuides"/);
  assert.match(html,/Boletos a pagar/);
  assert.match(js,/hydrateClientFeed/);
  assert.match(js,/renderClientBilling/);
  assert.match(js,/renderDocumentRequests/);
  assert.match(css,/client-home-panels/);
  assert.match(css,/client-billing-grid/);
  assert.match(css,/client-document-requests/);
  assert.match(css,/client-story-dialog/);
});
