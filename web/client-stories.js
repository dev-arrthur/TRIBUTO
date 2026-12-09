import { clientResourceUrl } from './client-session-context.js';
// Maximum Informa · stories publicados pelo Marketing. Todas as interações
// trabalham com DOM seguro (textContent/createElement), nunca HTML injetável.
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const format = new Intl.DateTimeFormat('pt-BR',{
  day:'2-digit',month:'short',year:'numeric',timeZone:'America/Sao_Paulo',
});
const $=id=>document.getElementById(id);
const colorThemes=new Set(['wine','ocean','gold','violet']);
function safeUrl(value){
  if(typeof value!=='string'||!value||value.length>1000)return null;
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
    return u.href;
  }catch{return null;}
}
export function normalizeClientStories(items){
  if(!Array.isArray(items))return [];
  const seen=new Set();
  const result=[];
  for(const item of items){
    if(!UUID.test(item?.id||'')||typeof item?.title!=='string'||!item.title.trim()
      ||seen.has(item.id))continue;
    const published=Date.parse(item.publishedAt||'');
    if(!Number.isFinite(published))continue;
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
      publishedAt:published,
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
export function createClientStories({request}){
  const track=$('clientStoriesTrack'), dialog=$('clientStoryDialog'), canvas=$('clientStoryCanvas');
  const like=$('clientStoryLike'),progress=$('clientStoryProgress');
  let stories=[],liked=new Set(),index=0,identity='',readOnly=false,adminCompanyId=null,version=0;
  let likeBusy=false,sourceButton=null,pointerStart=null;
  function imageSrc(story) {
    return clientResourceUrl(story.imageUrl,{assistMode:readOnly,adminCompanyId});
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
  function open(at,button){
    if(!stories.length)return;
    sourceButton=button||null;
    show(at);
    if(!dialog.open)dialog.showModal();
    $('clientStoryClose').focus({preventScroll:true});
  }
  function close(){if(dialog.open)dialog.close();}
  function step(dir){show(storyStep(index,stories.length,dir));}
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
    const story=stories[index];
    if(!story||readOnly||likeBusy)return;
    const next=!liked.has(story.id);
    const selectedId=story.id;
    likeBusy=true;like.disabled=true;$('clientStoryFeedback').textContent='';
    try{
      const response=await request('stories/likes',{storyId:selectedId,liked:next});
      if(response.liked)liked.add(selectedId);else liked.delete(selectedId);
    }catch(error){
      $('clientStoryFeedback').textContent=error.message||'Não foi possível salvar a curtida.';
    }finally{likeBusy=false;updateLikesView();}
  });

  async function setStories(items,{clientId,assisted=false,adminCompanyId:company=null}={}){
    const generation=++version;
    if(clientId!==identity)liked=new Set();
    identity=clientId||'';
    readOnly=assisted;adminCompanyId=company;
    close();
    stories=normalizeClientStories(items);
    track.replaceChildren();
    $('clientStoriesCount').textContent=stories.length
      ?stories.length+(stories.length===1?' story':' stories'):'Sem stories publicados';
    for(let i=0;i<stories.length;i++){
      const story=stories[i];
      const button=node('button','client-story-tile');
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
      button.addEventListener('click',()=>open(i,button));
      track.append(button);
    }
    track.scrollLeft=0;
    requestAnimationFrame(updateTrackControls);
    if(!stories.length)return;
    try{
      const response=await request('stories/likes');
      if(generation!==version)return;
      liked=new Set(Array.isArray(response.likes)?response.likes:[]);
      updateLikesView();
    }catch{
      if(generation!==version)return;
      liked=new Set();
    }
  }
  return {setStories,close};
}
