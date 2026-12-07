import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { ApiError, sha256 } from '../src/api/validation.mjs';
import { ClientNewsLikesStore, normalizeStoryUrl } from '../src/clients/news-likes-store.mjs';
import { createClientPortalRouter } from '../src/clients/access-routes.mjs';

const company = { id: randomUUID(), document:'11222333000181',active:true,modules:[],name:'Empresa piloto' };
const url='https://www.gov.br/receitafederal/pt-br/noticias/consulta';
const csrf='c'.repeat(64),token='a'.repeat(64);

test('curtidas não aceitam fontes externas, protocolo inseguro ou URLs com credenciais', () => {
  assert.equal(normalizeStoryUrl(url+'#sessao'),url);
  for(const invalid of [
    'javascript:alert(1)','http://www.gov.br/receitafederal/','https://malicioso.example/noticia',
    'https://www.gov.br.evil.example/noticia','https://user:pass@www.gov.br/receitafederal',
    'https://www.gov.br/','https://www.gov.br:4443/receitafederal/noticias','x'.repeat(701),
  ]) {
    assert.throws(() => normalizeStoryUrl(invalid),{code:'STORY_URL_INVALID'});
  }
});

test('loja de curtidas persiste por empresa e permite descurtir', async () => {
  const rows=new Map(), statements=[];
  const pool={
    async query(sql){statements.push(sql);},
    async execute(sql,args){
      statements.push(sql);
      if(sql.startsWith('SELECT')) return [[...rows].filter(([key])=>key.startsWith(args[0]+':'))
        .map(([,url])=>({article_url:url}))];
      if(sql.startsWith('INSERT')) rows.set(args[0]+':'+args[1],args[2]);
      if(sql.startsWith('DELETE')) rows.delete(args[0]+':'+args[1]);
      return [[]];
    },
  };
  const store=new ClientNewsLikesStore({pool});
  await store.initialize();
  assert.ok(statements.some(sql=>sql.includes('CREATE TABLE IF NOT EXISTS platform_client_news_likes')));
  await store.set(company.id,url,true);
  assert.deepEqual(await store.list(company.id),[url]);
  assert.deepEqual(await store.list(randomUUID()),[]);
  await store.set(company.id,url,false);
  assert.deepEqual(await store.list(company.id),[]);
  await assert.rejects(store.set(company.id,url,'yes'),{code:'STORY_LIKE_INVALID'});
});

test('curtidas da API exigem sessão do cliente e CSRF; assistido não pode escrever', async t => {
  const likes = new Map();
  const store={
    async list(id){return likes.get(id)||[];},
    async set(id,href,liked){
      const safe=normalizeStoryUrl(href);
      const set=new Set(likes.get(id)||[]);
      if(liked)set.add(safe);else set.delete(safe);
      likes.set(id,[...set]);return{url:safe,liked};
    },
  };
  const accessStore={
    async getSession(hash){return hash===sha256(token)?{purpose:'active',clientId:company.id,csrfToken:csrf}:null;},
    async getAccount(){return{status:'active'};},
  };
  const assistantToken='e'.repeat(64);
  const platformToken='f'.repeat(64);
  const actor={_id:randomUUID(),role:'admin',active:true,name:'Administrador'};
  const assistanceStore={
    pool:{execute:async()=>[[]]},
    async get(hash){return hash===sha256(assistantToken)
      ? {id:hash,clientId:company.id,actorId:actor._id,actor,csrfToken:csrf}:null;},
    platformStore:{
      async findSession(hash){return hash===sha256(platformToken)?{userId:actor._id}:null;},
      async scopeUser(user){return user;},
    },
  };
  const handler=createClientPortalRouter({
    accessStore,assistanceStore,
    clientStore:{async get(key){return key===company.id?company:null;},async isRestricted(){return false;}},
    workspaceStore:{},newsLikesStore:store,secureCookies:false,
  });
  const server=http.createServer(async(req,res)=>{
    try{await handler(req,res,new URL(req.url,'http://localhost').pathname);}
    catch(error){res.writeHead(error instanceof ApiError?error.status:500,{'content-type':'application/json'});
      res.end(JSON.stringify({error:error.code,message:error.message}));}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base='http://127.0.0.1:'+server.address().port+'/v1/client/news/likes';
  const get=async(headers={})=>fetch(base,{headers});
  const post=async(headers={},body={url,liked:true})=>fetch(base,{
    method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),
  });
  const auth={cookie:'maximumClient='+token};
  assert.equal((await get()).status,401);
  assert.equal((await get(auth)).status,200);
  assert.equal((await post(auth)).status,403);
  assert.equal((await post({...auth,'x-csrf-token':csrf})).status,200);
  assert.deepEqual((await (await get(auth)).json()).likes,[url]);
  assert.equal((await post({...auth,'x-csrf-token':csrf},{url:'https://golpe.example',liked:true})).status,400);
  assert.deepEqual((await (await get(auth)).json()).likes,[url]);
  assert.equal((await post({...auth,'x-csrf-token':csrf},{url,liked:false})).status,200);
  assert.deepEqual((await (await get(auth)).json()).likes,[]);
  const assisted={cookie:'maximumAssist='+assistantToken+'; tributo_session='+platformToken,
    'x-client-assist':'1'};
  assert.equal((await get(assisted)).status,200);
  const attempted=await post({...assisted,'x-csrf-token':csrf},{url,liked:true});
  assert.equal(attempted.status,403);
  assert.equal((await attempted.json()).error,'CLIENT_ASSIST_READ_ONLY');
  assert.deepEqual((await (await get(auth)).json()).likes,[]);
});
