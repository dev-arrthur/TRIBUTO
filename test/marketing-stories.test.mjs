import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { validateMarketingStory, validateStoryImage, validateStoryLink,
  MarketingStoriesStore } from '../src/marketing/stories-store.mjs';
import { createMarketingStoriesRouter } from '../src/marketing/stories-routes.mjs';

const uuid=randomUUID();
const clean={
  title:'Alterações tributárias',description:'Veja as novidades',category:'Tributário',
  source:'Maximum Informa',theme:'wine',articleUrl:'https://www.gov.br/receitafederal/noticias/2026',
  status:'published',priority:12,buttons:[
    {label:'Ler notícia',url:'https://www.gov.br/receitafederal/noticias/2026',style:'primary'},
    {label:'Conhecer mais',url:'https://maximumcontabil.com.br/servicos',style:'secondary'},
  ],
};
test('Marketing pode criar stories com até três links HTTPS e agendamento UTC',()=>{
  const result=validateMarketingStory({...clean,startAt:'2026-12-08T14:00:00.000Z',
    endAt:'2026-12-15T14:00:00.000Z'});
  assert.equal(result.title,clean.title);
  assert.equal(result.buttons.length,2);
  assert.equal(result.startAt,'2026-12-08 14:00:00.000');
  assert.equal(result.endAt,'2026-12-15 14:00:00.000');
  assert.equal(result.priority,12);
  assert.equal(result.status,'published');
  assert.equal(validateMarketingStory({title:'Aviso rápido',status:'draft'}).buttons.length,0);
});
test('Editor rejeita JS, HTML, IP interno, link malicioso e excesso de botões',()=>{
  for(const input of [
    {...clean,title:'<script>alert(1)</script>'},
    {...clean,description:'<img src=x onerror=alert(1)>'},
    {...clean,articleUrl:'javascript:alert(1)'},
    {...clean,articleUrl:'http://site.example/noticia'},
    {...clean,articleUrl:'https://127.0.0.1/painel'},
    {...clean,articleUrl:'https://user:pwd@site.example/noticia'},
    {...clean,buttons:[{label:'Ação',url:'javascript:alert(1)'}]},
    {...clean,buttons:Array.from({length:4},(_,i)=>({label:'Botão '+i,url:'https://site.example/'+i}))},
    {...clean,buttons:[{label:'<svg>',url:'https://site.example'}]},
    {...clean,priority:101},
    {...clean,startAt:'2026-12-15T15:00:00.000Z',endAt:'2026-12-09T15:00:00.000Z'},
  ])assert.throws(()=>validateMarketingStory(input),{code:'STORY_INVALID'});
  assert.equal(validateStoryLink(''), '');
  assert.equal(validateStoryLink('https://www.gov.br/receita#trecho'),'https://www.gov.br/receita#trecho');
});
test('Imagens de stories têm limites 9:16, bytes válidos e tipos seguros',()=>{
  const png=Buffer.alloc(44);
  Buffer.from([137,80,78,71,13,10,26,10]).copy(png);
  png.write('IHDR',12,'ascii');
  png.writeUInt32BE(1080,16);png.writeUInt32BE(1920,20);
  const result=validateStoryImage({mimeType:'image/png',base64:png.toString('base64')});
  assert.equal(result.width,1080);
  assert.equal(result.height,1920);
  assert.throws(()=>validateStoryImage({mimeType:'image/svg+xml',base64:png.toString('base64')}),
    {code:'STORY_IMAGE_INVALID'});
  assert.throws(()=>validateStoryImage({mimeType:'image/png',base64:'<script>'}),
    {code:'STORY_IMAGE_INVALID'});
  const horizontal=Buffer.from(png);horizontal.writeUInt32BE(1920,16);horizontal.writeUInt32BE(1080,20);
  assert.throws(()=>validateStoryImage({mimeType:'image/png',base64:horizontal.toString('base64')}),
    {code:'STORY_IMAGE_DIMENSIONS'});
});
test('Estado de publicação e imagem permanecem sob controle transacional e auditoria',async()=>{
  const sql=[],audits=[];
  const connection={
    async query(q){sql.push(q);},
    async execute(q,args){sql.push(q);return [[]];},
  };
  const store=new MarketingStoriesStore({
    pool:connection,
    transaction:async callback=>callback(connection),
    insertAudit:async(_conn,action,actor)=>audits.push({action,actor}),
  });
  await store.initialize();
  assert.ok(sql.some(q=>q.includes('platform_marketing_stories (')));
  assert.ok(sql.some(q=>q.includes('platform_marketing_story_likes (')));
  const result=await store.save(null,{title:'Aviso da Maximum'},uuid);
  assert.match(result.id,/^[0-9a-f-]{36}$/);
  assert.ok(sql.some(q=>q.includes('INSERT INTO platform_marketing_stories')));
  assert.deepEqual(audits.map(a=>a.action),['marketing.story.create']);
});
test('Rotas do Marketing exigem permissões de leitura e edição',async()=>{
  let created=0;
  const store={
    async listStaff(){return [{id:uuid,title:'Story publicado'}];},
    async image(){return {mimeType:'image/png',bytes:Buffer.from('imagem')};},
    async save(){created++;return{id:uuid};},
    async updateStatus(){return{id:uuid,status:'published'};},
  };
  const router=createMarketingStoriesRouter(store);
  const requests=[];
  const res={headers:null,body:null,writeHead(status,headers){this.status=status;this.headers=headers;},
    end(value){this.body=value;}};
  const send=(_res,status,data)=>{requests.push({status,data});return true;};
  const view={_id:uuid,active:true,role:'employee',moduleGrants:{marketing:'view'}};
  const edit={...view,moduleGrants:{marketing:'edit'}};
  await router.handleHttp({req:{method:'GET'},res,route:'/marketing/stories',user:view,send});
  assert.equal(requests[0].data.items.length,1);
  await assert.rejects(router.handleHttp({req:{method:'POST'},res,route:'/marketing/stories',
    user:view,send,readBody:async()=>({title:'Teste'})}),{code:'STORY_FORBIDDEN'});
  await router.handleHttp({req:{method:'POST'},res,route:'/marketing/stories',
    user:edit,send,readBody:async()=>({title:'Teste'})});
  assert.equal(created,1);
  await router.handleHttp({req:{method:'HEAD'},res,route:'/marketing/stories/'+uuid+'/image',
    user:view,send});
  assert.equal(res.status,200);
  assert.equal(res.headers['x-content-type-options'],'nosniff');
  assert.equal(res.headers['content-security-policy'],"default-src 'none'; sandbox");
  assert.equal(res.body,undefined);
  await assert.rejects(router.handleHttp({req:{method:'GET'},res,route:'/marketing/stories',
    user:{_id:uuid,active:true,role:'employee',moduleGrants:{}},send}),{code:'STORY_FORBIDDEN'});
});
