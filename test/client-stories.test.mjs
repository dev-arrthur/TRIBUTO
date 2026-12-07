import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeClientStories, storySwipeDirection, storyStep } from '../web/client-stories.js';

test('stories usam apenas notícias oficiais reais, sem duplicar URLs ou criar conteúdo fictício', () => {
  const news = normalizeClientStories([
    {url:'https://www.gov.br/receitafederal/pt-br/noticias/primeira',title:'Primeira notícia',source:'Receita Federal',publishedAt:'2026-12-06T12:00:00Z'},
    {url:'https://agenciabrasil.ebc.com.br/economia/noticia/2026-12/segunda',title:'Segunda notícia',publishedAt:'2026-12-07T12:00:00Z'},
    {url:'https://www.gov.br/receitafederal/pt-br/noticias/primeira#ancora',title:'Duplicada',publishedAt:'2026-12-08T12:00:00Z'},
    {url:'javascript:alert(1)',title:'Insegura',publishedAt:'2026-12-07T12:00:00Z'},
    {url:'https://outro.exemplo/nota',title:'Fonte externa',publishedAt:'2026-12-07T12:00:00Z'},
    {url:'https://www.gov.br/receitafederal/pt-br/noticias/sem-data',title:'Sem data'},
  ]);
  assert.equal(news.length,2);
  assert.equal(news[0].title,'Segunda notícia');
  assert.equal(news[1].title,'Primeira notícia');
  assert.deepEqual(normalizeClientStories(undefined),[]);
});

test('arrastar horizontalmente avança e volta, mas movimento vertical não muda story', () => {
  assert.equal(storySwipeDirection({x:240,y:30},{x:100,y:36}),1);
  assert.equal(storySwipeDirection({x:100,y:30},{x:245,y:24}),-1);
  assert.equal(storySwipeDirection({x:210,y:20},{x:200,y:140}),0);
  assert.equal(storySwipeDirection({x:210,y:20},{x:171,y:22}),0);
  assert.equal(storySwipeDirection(null,{x:171,y:22}),0);
  assert.equal(storyStep(0,4,-1),0);
  assert.equal(storyStep(3,4,1),3);
  assert.equal(storyStep(1,4,1),2);
  assert.equal(storyStep(2,4,-1),1);
});

test('viewer tem gestos, teclado, curtida, progresso e leitura externa com acessibilidade', async () => {
  const html=await readFile(new URL('../web/client-portal.html',import.meta.url),'utf8');
  const css=await readFile(new URL('../web/client-portal.css',import.meta.url),'utf8');
  const js=await readFile(new URL('../web/client-stories.js',import.meta.url),'utf8');
  const host=await readFile(new URL('../web/client-portal.js',import.meta.url),'utf8');
  assert.ok(html.indexOf('id="atualizacoes"')<html.indexOf('id="clientWorkspace"'));
  for (const id of ['clientStoriesTrack','clientStoryDialog','clientStoryCanvas',
    'clientStoryPrevious','clientStoryNext','clientStoryClose','clientStoryLike','clientStoryProgress',
    'clientStoryOpenArticle','clientStorySource']) {
    assert.ok(html.includes('id="'+id+'"'),id);
  }
  assert.match(html,/id="clientStoryLike"[^>]*aria-pressed="false"/);
  assert.match(js,/canvas\.addEventListener\('pointerdown'/);
  assert.match(js,/canvas\.addEventListener\('pointerup'/);
  assert.match(js,/dialog\.addEventListener\('keydown'/);
  assert.match(js,/event\.key === 'ArrowRight'/);
  assert.match(js,/event\.key === 'ArrowLeft'/);
  assert.match(js,/dialog\.showModal\(\)/);
  assert.match(js,/await request\('news\/likes', \{ url: selectedUrl, liked: next \}\)/);
  assert.doesNotMatch(js,/setTimeout|setInterval/);
  assert.match(css,/scroll-snap-type:x proximity/);
  assert.match(css,/touch-action:pan-y/);
  assert.match(css,/@media \(prefers-reduced-motion: reduce\)/);
  assert.match(host,/closeClientStories\(\)/);
});
