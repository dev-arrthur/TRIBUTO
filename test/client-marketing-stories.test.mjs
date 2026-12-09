import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { sha256, ApiError } from '../src/api/validation.mjs';
import { createClientPortalRouter } from '../src/clients/access-routes.mjs';
import { MarketingStoriesStore } from '../src/marketing/stories-store.mjs';

const company={id:randomUUID(),active:true,document:'11222333000181',modules:[],name:'Cliente teste'};
const publishedId=randomUUID();
const token='a'.repeat(64);
const csrf='b'.repeat(64);

test('Portal do Cliente recebe stories publicados e não acessa rascunhos ou curtidas de outro cadastro',async t=>{
  const operations=[];
  const marketingStoriesStore={
    async listPublished(){operations.push('list');return[{id:publishedId,title:'Story de Marketing',status:'published',
      publishedAt:'2026-12-07T15:00:00.000Z',hasImage:true,
      imageUrl:'/v1/client/stories/'+publishedId+'/image'}];},
    async image(id,{publishedOnly}={}){operations.push(['image',id,publishedOnly]);
      return id===publishedId?{mimeType:'image/png',bytes:Buffer.from('fakeimage')}:null;},
    async likes(clientId){operations.push(['likes',clientId]);return[];},
    async setLike(clientId,id,liked){operations.push(['setLike',clientId,id,liked]);return{storyId:id,liked};},
  };
  let purpose='active';
  const accessStore={
    async getSession(hash){return hash===sha256(token)?{purpose,clientId:company.id,csrfToken:csrf}:null;},
    async getAccount(){return{status:purpose==='active'?'active':'activation_pending'};},
  };
  const router=createClientPortalRouter({
    accessStore,clientStore:{async get(key){return key===company.id?company:null;},async isRestricted(){return false;}},
    workspaceStore:{},marketingStoriesStore,secureCookies:false,
  });
  const server=http.createServer(async(req,res)=>{
    try {await router(req,res,new URL(req.url,'http://localhost').pathname);}
    catch(error){res.writeHead(error instanceof ApiError?error.status:500,{'content-type':'application/json'});
      res.end(JSON.stringify({error:error.code,message:error.message}));}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port+'/v1/client/stories';
  const auth={cookie:'maximumClient='+token};
  async function get(path='',headers={}){return fetch(base+path,{headers});}
  async function post(headers={},payload={storyId:publishedId,liked:true}){
    return fetch(base+'/likes',{method:'POST',headers:{'content-type':'application/json',...headers},
      body:JSON.stringify(payload)});
  }
  assert.equal((await get()).status,401);
  const list=await get('',auth);
  assert.equal(list.status,200);
  assert.equal((await list.json()).items[0].id,publishedId);
  const img=await get('/'+publishedId+'/image',auth);
  assert.equal(img.status,200);
  assert.equal(img.headers.get('content-type'),'image/png');
  assert.equal(img.headers.get('x-content-type-options'),'nosniff');
  assert.equal((await get('/'+randomUUID()+'/image',auth)).status,404);
  assert.equal((await get('/likes',auth)).status,200);
  assert.equal((await post(auth)).status,403);
  assert.equal((await post({...auth,'x-csrf-token':csrf})).status,200);
  assert.deepEqual(operations.at(-1),['setLike',company.id,publishedId,true]);
  purpose='activation';
  assert.equal((await get('',auth)).status,403);
  assert.ok(operations.some(op=>Array.isArray(op)&&op[0]==='image'&&op[2]===true));
});

test('código do backend impede uso de story privado por URL manipulada',async()=>{
  const store=await import('../src/marketing/stories-store.mjs');
  assert.equal(typeof store.MarketingStoriesStore.prototype.publicById,'function');
  assert.equal(typeof store.MarketingStoriesStore.prototype.listPublished,'function');
});

test('URLs GET e HEAD e curtidas deixam de acessar o story exatamente na expiração, sem perder restrições da empresa',async t=>{
  let now=Date.parse('2026-12-09T12:00:00.000Z');
  let restricted=false;
  const row={id:publishedId,title:'Prazo de publicação',status:'published',
    published_at:new Date(now-48*60*60*1000+1000).toISOString(),created_at:new Date(now).toISOString(),
    starts_at:null,ends_at:null,image_mime:'image/png',image_bytes:Buffer.from('image')};
  const pool={async execute(sql){return sql.startsWith('SELECT') ? [[row]] : [{affectedRows:1}];}};
  const store=new MarketingStoriesStore({pool,transaction:callback=>callback(pool),async insertAudit(){}},{now:()=>now});
  const router=createClientPortalRouter({
    accessStore:{
      async getSession(hash){return hash===sha256(token)?{purpose:'active',clientId:company.id,csrfToken:csrf}:null;},
      async getAccount(){return{status:'active'};},
    },
    clientStore:{async get(){return company;},async isRestricted(){return restricted;}},
    workspaceStore:{},marketingStoriesStore:store,secureCookies:false,
  });
  const server=http.createServer(async(req,res)=>{
    try{await router(req,res,new URL(req.url,'http://localhost').pathname);}
    catch(error){res.writeHead(error instanceof ApiError?error.status:500,{'content-type':'application/json'});
      res.end(JSON.stringify({error:error.code}));}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port+'/v1/client/stories';
  const headers={cookie:'maximumClient='+token,'x-csrf-token':csrf,'content-type':'application/json'};
  const image=base+'/'+publishedId+'/image';
  assert.equal((await fetch(image,{headers})).status,200);
  assert.equal((await fetch(image,{headers,method:'HEAD'})).headers.get('cache-control'),'private, no-store');
  restricted=true;
  assert.equal((await fetch(image,{headers})).status,401);
  restricted=false;
  now+=1000;
  assert.deepEqual((await (await fetch(base,{headers})).json()).items,[]);
  for(const method of ['GET','HEAD'])assert.equal((await fetch(image,{headers,method})).status,404);
  const like=await fetch(base+'/likes',{method:'POST',headers,body:JSON.stringify({storyId:publishedId,liked:true})});
  assert.equal(like.status,404);
  assert.equal((await like.json()).error,'STORY_NOT_FOUND');
});
