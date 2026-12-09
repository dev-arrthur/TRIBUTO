import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normalizeClientStories, storySwipeDirection, storyStep } from '../web/client-stories.js';

test('stories publicados pelo Marketing têm IDs válidos, arte e botões HTTPS, sem duplicações', () => {
  const a='11111111-2222-3333-4444-555555555555';
  const b='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const items=normalizeClientStories([
    {id:a,title:'Reforma Tributária',category:'Tributário',source:'Maximum Informa',theme:'wine',
      publishedAt:'2026-12-07T12:00:00Z',hasImage:true,
      buttons:[{label:'Saiba mais',url:'https://maximumcontabil.com.br/noticias',style:'primary'},
        {label:'Inseguro',url:'javascript:alert(1)'}],
      articleUrl:'https://www.gov.br/receitafederal/pt-br/noticias'},
    {id:b,title:'Orientações do escritório',theme:'ocean',publishedAt:'2026-12-06T12:00:00Z'},
    {id:a,title:'Repetição',publishedAt:'2026-12-07T12:00:00Z'},
    {id:'malicious',title:'Script',publishedAt:'2026-12-07T12:00:00Z'},
  ],Date.parse('2026-12-07T18:00:00Z'));
  assert.equal(items.length,2);
  assert.equal(items[0].id,a);
  assert.equal(items[0].imageUrl,'/v1/client/stories/'+a+'/image');
  assert.equal(items[0].buttons.length,1);
  assert.equal(items[0].buttons[0].label,'Saiba mais');
  assert.equal(items[1].imageUrl,null);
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
  assert.ok(html.indexOf('id="clientWorkspace"')<html.indexOf('id="atualizacoes"'));
  assert.ok(html.indexOf('id="clientHomeFollow"')<html.indexOf('id="atualizacoes"'));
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
  assert.match(js,/await request\('stories\/likes',\{storyId:selectedId,liked:next\}\)/);
  assert.doesNotMatch(js,/setInterval/);
  assert.match(css,/scroll-snap-type:x proximity/);
  assert.match(css,/touch-action:pan-y/);
  assert.match(css,/@media \(prefers-reduced-motion: reduce\)/);
  assert.match(host,/closeClientStories\(\)/);
});
