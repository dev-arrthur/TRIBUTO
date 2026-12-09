import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MarketingStoriesStore, STORY_LIFETIME_MS } from '../src/marketing/stories-store.mjs';

const NOW=Date.parse('2026-12-09T12:00:00.000Z');
const HOUR=60*60*1000;
const stamp=value=>new Date(value).toISOString();
function story(values={}) {
  return {id:randomUUID(),title:'Atualização',status:'published',buttons_json:'[]',
    created_at:stamp(NOW-7*24*HOUR),published_at:stamp(NOW-HOUR),starts_at:null,ends_at:null,
    image_mime:'image/png',image_bytes:Buffer.from('story-image'),...values};
}
function fixture(rows) {
  const clock={value:NOW};
  const queries=[],audits=[];
  const likes=new Set();
  let afterLikeWrite=()=>{};
  const pool={
    async execute(sql,args=[]) {
      queries.push({sql,args});
      // Return even expired rows: application checks must also protect a query
      // that finished after the database selected a still-live publication.
      if(sql.startsWith('SELECT')) {
        if(sql.includes('platform_marketing_story_likes')) {
          return [rows.filter(row=>likes.has(args[0]+':'+row.id)).map(row=>({...row,story_id:row.id}))];
        }
        return [sql.includes('WHERE id=?') ? rows.filter(row=>row.id===args[0]) : [...rows]];
      }
      if(sql.startsWith('INSERT IGNORE INTO platform_marketing_story_likes')) {
        likes.add(args[0]+':'+args[1]);afterLikeWrite();return [{affectedRows:1}];
      }
      if(sql.startsWith('DELETE FROM platform_marketing_story_likes')) {
        likes.delete(args[0]+':'+args[1]);afterLikeWrite();return [{affectedRows:1}];
      }
      return [{affectedRows:1}];
    },
  };
  const platform={pool,
    async transaction(callback) {
      const saved=new Set(likes);
      const auditCount=audits.length;
      try{return await callback(pool);}
      catch(error){likes.clear();for(const key of saved)likes.add(key);audits.length=auditCount;throw error;}
    },
    async insertAudit(connection,action,actor,target,details) {
      assert.equal(connection,pool);audits.push({action,actor,target,details});
    },
  };
  return {store:new MarketingStoriesStore(platform,{now:()=>clock.value}),clock,rows,queries,likes,audits,pool,
    afterLikeWrite(callback){afterLikeWrite=callback;}};
}

test('stories duram até 48h da publicação ou entrada agendada e respeitam encerramento antecipado',async()=>{
  assert.equal(STORY_LIFETIME_MS,48*HOUR);
  const immediate=story();
  const scheduled=story({published_at:stamp(NOW-5*24*HOUR),starts_at:stamp(NOW-2*HOUR)});
  const legacy=story({published_at:null,created_at:stamp(NOW-24*HOUR)});
  const future=story({starts_at:stamp(NOW+HOUR)});
  const ended=story({ends_at:stamp(NOW)});
  const expired=story({published_at:stamp(NOW-48*HOUR),ends_at:stamp(NOW+7*24*HOUR)});
  const draft=story({status:'draft'});
  const f=fixture([immediate,scheduled,legacy,future,ended,expired,draft]);
  const list=await f.store.listPublished();
  assert.deepEqual(list.map(item=>item.id),[immediate.id,scheduled.id,legacy.id]);
  assert.deepEqual(list.map(item=>item.expiresAt),[stamp(NOW+47*HOUR),stamp(NOW+46*HOUR),stamp(NOW+24*HOUR)]);
  assert.equal((await f.store.listStaff()).length,7,'histórico de Marketing conserva todas as situações');
  assert.ok(f.queries[0].sql.includes('INTERVAL 48 HOUR'),'a seleção SQL também aplica o limite');
  assert.ok(f.queries[0].sql.includes('GREATEST(COALESCE(published_at,created_at),COALESCE(starts_at,published_at,created_at))'));
  assert.ok(f.queries[0].sql.includes('ends_at>UTC_TIMESTAMP(3)'));
});

test('limite exato de 48h bloqueia ID, imagem e curtidas do cliente, mantendo imagem e registro no Marketing',async()=>{
  const row=story({published_at:stamp(NOW-48*HOUR+1)});
  const company=randomUUID();
  const f=fixture([row]);
  assert.ok(await f.store.publicById(row.id));
  assert.ok(await f.store.image(row.id,{publishedOnly:true}));
  await f.store.setLike(company,row.id,true);
  assert.deepEqual(await f.store.likes(company),[row.id]);
  f.clock.value++;
  assert.deepEqual(await f.store.listPublished(),[]);
  assert.equal(await f.store.publicById(row.id),null);
  assert.equal(await f.store.image(row.id,{publishedOnly:true}),null);
  assert.deepEqual(await f.store.likes(company),[]);
  for(const liked of [true,false]) {
    await assert.rejects(f.store.setLike(company,row.id,liked),{code:'STORY_NOT_FOUND'});
  }
  assert.equal(f.likes.has(company+':'+row.id),true,'curtida histórica não é apagada pela expiração');
  assert.equal((await f.store.get(row.id)).id,row.id);
  assert.equal((await f.store.image(row.id)).bytes.toString(),'story-image');
  for(const query of f.queries.filter(({args})=>args.includes('published'))) {
    assert.match(query.sql,/INTERVAL 48 HOUR/,'todas as leituras públicas incluem o limite no banco');
  }
});

test('um prazo menor bloqueia a imagem e um agendamento futuro não pode ser aberto diretamente',async()=>{
  for(const values of [{ends_at:stamp(NOW)},{starts_at:stamp(NOW+HOUR)}]) {
    const row=story(values),f=fixture([row]);
    assert.equal(await f.store.publicById(row.id),null);
    assert.equal(await f.store.image(row.id,{publishedOnly:true}),null);
    await assert.rejects(f.store.setLike(randomUUID(),row.id,true),{code:'STORY_NOT_FOUND'});
    assert.ok(await f.store.image(row.id),'o editor continua acessando sua arte');
  }
});

test('curtida administrativa revalida escopo dentro da transação e registra o ator real',async()=>{
  const row=story(),f=fixture([row]);
  const company=randomUUID(),actor=randomUUID();
  let verified=0;
  const admin={actorId:actor,async verifyScope(connection){assert.equal(connection,f.pool);verified++;}};
  await f.store.setLike(company,row.id,true,admin);
  assert.equal(verified,1);
  assert.deepEqual(f.audits,[{action:'client.admin.story.like',actor,target:company,
    details:{storyId:row.id,liked:true}}]);
  assert.ok(f.queries.some(({sql})=>sql.endsWith('LOCK IN SHARE MODE')));
  await assert.rejects(f.store.setLike(company,row.id,false,{actorId:actor,
    async verifyScope(){throw Object.assign(new Error('Empresa restrita'),{code:'CLIENT_RESTRICTED'});}}),
  {code:'CLIENT_RESTRICTED'});
  assert.equal(f.likes.has(company+':'+row.id),true);
  assert.equal(f.audits.length,1);
  assert.deepEqual(await f.store.likes(randomUUID()),[],'curtidas são limitadas à empresa da sessão');
});

test('curtida que atravessa a expiração é revertida, inclusive a auditoria administrativa',async()=>{
  const row=story({published_at:stamp(NOW-48*HOUR+1)}),f=fixture([row]);
  const company=randomUUID();
  f.afterLikeWrite(()=>{f.clock.value++;});
  await assert.rejects(f.store.setLike(company,row.id,true,{actorId:randomUUID(),async verifyScope(){}}),
    {code:'STORY_NOT_FOUND'});
  assert.equal(f.likes.size,0);
  assert.equal(f.audits.length,0);
});

test('editar e repetir status publicado preservam a data; republicação explícita inicia nova janela',async()=>{
  const row=story({published_at:stamp(NOW-6*24*HOUR)}),f=fixture([row]);
  const actor=randomUUID();
  await f.store.save(row.id,{title:'Título corrigido',status:'published'},actor);
  let update=f.queries.findLast(({sql})=>sql.startsWith('UPDATE'));
  assert.match(update.sql,/published_at=IF\(\?,UTC_TIMESTAMP\(3\),published_at\)/);
  assert.equal(update.args.at(-2),false);
  await f.store.updateStatus(row.id,'published',actor);
  update=f.queries.findLast(({sql})=>sql.startsWith('UPDATE'));
  assert.equal(update.args.at(-2),false);
  await f.store.updateStatus(row.id,'archived',actor);
  update=f.queries.findLast(({sql})=>sql.startsWith('UPDATE'));
  assert.equal(update.args.at(-2),false,'arquivar conserva a data histórica');
  row.status='archived';
  await f.store.updateStatus(row.id,'published',actor);
  update=f.queries.findLast(({sql})=>sql.startsWith('UPDATE'));
  assert.equal(update.args.at(-2),true);
  row.status='draft';
  await f.store.save(row.id,{title:'Publicação revisada',status:'published'},actor);
  update=f.queries.findLast(({sql})=>sql.startsWith('UPDATE'));
  assert.equal(update.args.at(-2),true);
});
