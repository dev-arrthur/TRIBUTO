import { clientResourceUrl } from './client-session-context.js';
// Maximum Informa · stories publicados pelo Marketing. Todas as interações
// trabalham com DOM seguro (textContent/createElement), nunca HTML injetável.
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const format = new Intl.DateTimeFormat('pt-BR',{
  day:'2-digit',month:'short',year:'numeric',timeZone:'America/Sao_Paulo',
});
const $=id=>document.getElementById(id);
const colorThemes=new Set(['wine','ocean','gold','violet']);
const STORY_LIFETIME_MS=48*60*60*1000;
function safeUrl(value){
  if(typeof value!=='string'||!value||value.length>1000)return null;
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
    return u.href;
  }catch{return null;}
}
export function normalizeClientStories(items,now=Date.now()){
  if(!Array.isArray(items))return [];
  const seen=new Set();
  const result=[];
  for(const item of items){
    if(!UUID.test(item?.id||'')||typeof item?.title!=='string'||!item.title.trim()
      ||seen.has(item.id))continue;
    const published=Date.parse(item.publishedAt||'');
    if(!Number.isFinite(published))continue;
    const start=item.startAt ? Date.parse(item.startAt) : published;
    const available=Math.max(published,start);
    const end=item.endAt ? Date.parse(item.endAt) : Infinity;
    const serverExpiry=item.expiresAt ? Date.parse(item.expiresAt) : Infinity;
    const expires=Math.min(available+STORY_LIFETIME_MS,end,serverExpiry);
    if((item.status && item.status!=='published') || !(available<=now && expires>now))continue;
    const theme=colorThemes.has(item.theme)?item.theme:'wine';
    const buttons=(Array.isArray(item.buttons)?item.buttons:[]).slice(0,3)
      .map(action=>({
        label:String(action?.label||'').slice(0,28),url:safeUrl(action?.url),
        style:action?.style==='secondary'?'secondary':'primary',
      })).filter(action=>action.label&&action.url);
    const imageUrl=item.hasImage
      ? '/v1/client/stories/'+encodeURIComponent(item.id)+'/image' : null;
    seen.add(item.id);
    result.push({
      id:item.id,title:item.title.slice(0,120),
      description:String(item.description||'').slice(0,350),
      source:String(item.source||'Maximum Informa').slice(0,60),
      category:String(item.category||'Notícias').slice(0,40),
      articleUrl:safeUrl(item.articleUrl),buttons,theme,imageUrl,
      publishedAt:available,expiresAt:expires,
    });
    if(result.length>=30)break;
  }
  return result;
}
export function storySwipeDirection(start,end,threshold=65){
  if(!start||!end||![start.x,start.y,end.x,end.y].every(Number.isFinite))return 0;
  const dx=end.x-start.x,dy=end.y-start.y;
  if(Math.abs(dx)<threshold||Math.abs(dx)<Math.abs(dy)*1.35)return 0;
  return dx<0?1:-1;
}
export function storyStep(index,count,direction){
  if(!Number.isSafeInteger(index)||!Number.isSafeInteger(count)||count<=0)return 0;
  return Math.max(0,Math.min(count-1,index+(direction<0?-1:1)));
}
function node(tag,className='',text=''){
  const el=document.createElement(tag);
  if(className)el.className=className;
  el.textContent=text;return el;
}
function icon(name){
  const el=node('i','bi bi-'+name);el.setAttribute('aria-hidden','true');return el;
}
export function createClientStories({request,now=Date.now}){
  const track=$('clientStoriesTrack'), dialog=$('clientStoryDialog'), canvas=$('clientStoryCanvas');
  const like=$('clientStoryLike'),progress=$('clientStoryProgress');
  let stories=[],liked=new Set(),index=0,identity='',readOnly=false,adminCompanyId=null,clientCompanyId=null,version=0;
  let likeBusy=false,sourceButton=null,pointerStart=null;
  let expiryTimer=null;
  function imageSrc(story) {
    return clientResourceUrl(story.imageUrl,{assistMode:readOnly,adminCompanyId,clientCompanyId});
  }
  function updateTrackControls(){
    $('clientStoriesBack').disabled=track.scrollLeft<=5;
    $('clientStoriesForward').disabled=track.scrollLeft+track.clientWidth>=track.scrollWidth-6;
  }
  track.addEventListener('scroll',updateTrackControls,{passive:true});
  $('clientStoriesBack').addEventListener('click',()=>track.scrollBy({left:-Math.max(200,track.clientWidth*.65),behavior:'smooth'}));
  $('clientStoriesForward').addEventListener('click',()=>track.scrollBy({left:Math.max(200,track.clientWidth*.65),behavior:'smooth'}));
  window.addEventListener('resize',updateTrackControls,{passive:true});
  function updateLikesView(){
    const article=stories[index];
    if(!article)return;
    const yes=liked.has(article.id);
    like.classList.toggle('is-liked',yes);
    like.setAttribute('aria-pressed',String(yes));
    like.setAttribute('aria-label',yes?'Descurtir story':'Curtir story');
    like.querySelector('span').textContent=yes?'Curtido':'Curtir';
    like.disabled=readOnly||likeBusy;
    like.title=readOnly?'O acesso assistido é somente leitura':'';
    for(const tile of track.querySelectorAll('.client-story-tile')){
      tile.classList.toggle('is-liked',liked.has(tile.dataset.storyId));
    }
  }
  function clearViewer(){
    const cover=$('clientStoryImage');
    cover.hidden=true;cover.removeAttribute('src');
    const article=$('clientStoryOpenArticle');
    article.hidden=true;article.removeAttribute('href');
    $('clientStoryActions').replaceChildren();
    progress.replaceChildren();
    for(const id of ['clientStorySource','clientStoryCategory','clientStoryTitle',
      'clientStoryDescription','clientStoryDate','clientStoryPosition','clientStoryFeedback']){
      $(id).textContent='';
    }
    like.disabled=true;
  }
  function scheduleExpiration(){
    if(expiryTimer!==null)window.clearTimeout(expiryTimer);
    expiryTimer=null;
    if(!stories.length)return;
    const next=Math.min(...stories.map(story=>story.expiresAt));
    expiryTimer=window.setTimeout(pruneExpired,Math.max(1,next-now()));
  }
  function renderTrack(){
    const scroll=track.scrollLeft;
    const focusedId=document.activeElement?.dataset?.storyId;
    const sourceId=sourceButton?.dataset.storyId;
    track.replaceChildren();
    $('clientStoriesCount').textContent=stories.length
      ?stories.length+(stories.length===1?' story':' stories'):'Sem stories publicados';
    if(!stories.length)$('atualizacoes').hidden=true;
    for(const story of stories){
      const button=node('button','client-story-tile');
      button.classList.toggle('is-liked',liked.has(story.id));
      button.type='button';
      button.dataset.storyId=story.id;
      button.setAttribute('aria-label','Abrir story: '+story.title);
      button.title=story.title;
      const cover=node('span','client-story-cover theme-'+story.theme);
      if(story.imageUrl){
        const img=node('img','client-story-thumb');
        img.src=imageSrc(story);img.alt='';img.loading='lazy';
        cover.append(img);
      }else{
        const seal=node('span','client-story-seal');
        seal.append(icon('megaphone'));cover.append(seal);
      }
      button.append(cover,node('span','client-story-tile-caption',story.title));
      button.addEventListener('click',()=>open(story.id,button));
      track.append(button);
      if(sourceId===story.id)sourceButton=button;
      if(focusedId===story.id)button.focus({preventScroll:true});
    }
    track.scrollLeft=scroll;
    requestAnimationFrame(updateTrackControls);
  }
  function pruneExpired(){
    const currentId=stories[index]?.id;
    const at=now();
    const remaining=stories.filter(story=>story.expiresAt>at);
    if(remaining.length!==stories.length){
      stories=remaining;
      const selected=stories.findIndex(story=>story.id===currentId);
      index=selected>=0 ? selected : Math.max(0,Math.min(index,stories.length-1));
      const ids=new Set(stories.map(story=>story.id));
      liked=new Set([...liked].filter(id=>ids.has(id)));
      renderTrack();
      if(selected<0){clearViewer();close();}
      else if(dialog.open)show(index);
    }
    scheduleExpiration();
  }
  // Abas suspensas podem atrasar timers. Revalidar antes de interagir e ao voltar
  // garante que conteúdo vencido não permaneça no visualizador da sessão.
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState!=='hidden')pruneExpired();
  });
  window.addEventListener('focus',pruneExpired);
  window.addEventListener('pageshow',pruneExpired);
  function show(next){
    if(!stories.length)return;
    index=Math.max(0,Math.min(stories.length-1,next));
    const story=stories[index];
    canvas.dataset.theme=story.theme;
    $('clientStorySource').textContent=story.source;
    $('clientStoryCategory').textContent=story.category.toLocaleUpperCase('pt-BR');
    $('clientStoryTitle').textContent=story.title;
    $('clientStoryDescription').textContent=story.description;
    $('clientStoryDescription').hidden=!story.description;
    $('clientStoryDate').textContent=format.format(story.publishedAt);
    $('clientStoryPosition').textContent=(index+1)+' / '+stories.length;
    const cover=$('clientStoryImage');
    cover.hidden=!story.imageUrl;
    if(story.imageUrl)cover.src=imageSrc(story);
    else cover.removeAttribute('src');
    const article=$('clientStoryOpenArticle');
    article.hidden=!story.articleUrl;
    if(story.articleUrl)article.href=story.articleUrl;
    else article.removeAttribute('href');
    const buttons=$('clientStoryActions');
    buttons.replaceChildren();
    for(const action of story.buttons){
      const a=node('a','client-story-cta '+action.style,action.label);
      a.href=action.url;
      a.target='_blank';
      a.rel='noopener noreferrer';
      buttons.append(a);
    }
    buttons.hidden=!story.buttons.length;
    $('clientStoryPrevious').disabled=index===0;
    $('clientStoryNext').disabled=index===stories.length-1;
    $('clientStoryFeedback').textContent='';
    progress.replaceChildren(...stories.map((_,i)=>node('span','client-story-progress-segment'+(i<index?' done':i===index?' active':''))));
    updateLikesView();
  }
  function open(id,button){
    pruneExpired();
    const at=stories.findIndex(story=>story.id===id);
    if(at<0)return;
    sourceButton=button?.isConnected ? button
      : [...track.querySelectorAll('.client-story-tile')].find(tile=>tile.dataset.storyId===id)||null;
    show(at);
    if(!dialog.open)dialog.showModal();
    $('clientStoryClose').focus({preventScroll:true});
  }
  function close(){if(dialog.open)dialog.close();}
  function step(dir){
    const selectedId=stories[index]?.id;
    pruneExpired();
    if(dialog.open && stories[index]?.id===selectedId)show(storyStep(index,stories.length,dir));
  }
  $('clientStoryClose').addEventListener('click',close);
  $('clientStoryPrevious').addEventListener('click',()=>step(-1));
  $('clientStoryNext').addEventListener('click',()=>step(1));
  dialog.addEventListener('close',()=>{
    if(sourceButton?.isConnected)sourceButton.focus({preventScroll:true});
    sourceButton=null;
  });
  dialog.addEventListener('keydown',event=>{
    if(event.key === 'ArrowRight'){event.preventDefault();step(1);}
    if(event.key === 'ArrowLeft'){event.preventDefault();step(-1);}
  });
  canvas.addEventListener('pointerdown',event=>{
    pointerStart=event.target.closest('button,a')?null:{x:event.clientX,y:event.clientY};
  });
  canvas.addEventListener('pointerup',event=>{
    const movement=storySwipeDirection(pointerStart,{x:event.clientX,y:event.clientY});
    pointerStart=null;
    if(movement)step(movement);
  });
  canvas.addEventListener('pointercancel',()=>{pointerStart=null;});
  like.addEventListener('click',async()=>{
    const selectedId=stories[index]?.id;
    pruneExpired();
    const story=stories[index];
    if(!story||story.id!==selectedId||readOnly||likeBusy)return;
    const generation=version;
    const next=!liked.has(story.id);
    likeBusy=true;like.disabled=true;$('clientStoryFeedback').textContent='';
    try{
      const response=await request('stories/likes',{storyId:selectedId,liked:next});
      if(generation!==version || !stories.some(item=>item.id===selectedId))return;
      if(response.liked)liked.add(selectedId);else liked.delete(selectedId);
    }catch(error){
      if(generation===version && stories[index]?.id===selectedId){
        $('clientStoryFeedback').textContent=error.message||'Não foi possível salvar a curtida.';
      }
    }finally{if(generation===version){likeBusy=false;pruneExpired();updateLikesView();}}
  });

  async function setStories(items,{clientId,assisted=false,adminCompanyId:company=null,clientCompanyId:clientCompany=null}={}){
    const generation=++version;
    if(clientId!==identity)liked=new Set();
    identity=clientId||'';
    readOnly=assisted;adminCompanyId=company;clientCompanyId=clientCompany;
    close();
    clearViewer();
    likeBusy=false;index=0;
    stories=normalizeClientStories(items,now());
    $('atualizacoes').hidden=!stories.length;
    renderTrack();
    track.scrollLeft=0;
    scheduleExpiration();
    if(!stories.length)return;
    try{
      const response=await request('stories/likes');
      if(generation!==version)return;
      pruneExpired();
      const ids=new Set(stories.map(story=>story.id));
      liked=new Set((Array.isArray(response.likes)?response.likes:[]).filter(id=>ids.has(id)));
      updateLikesView();
    }catch{
      if(generation!==version)return;
      liked=new Set();
    }
  }
  return {setStories,close};
}
