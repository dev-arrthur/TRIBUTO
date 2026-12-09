// Editor de stories Maximum: prévia 9:16, rascunho, publicação,
// artes enviadas pelo time e botões HTTPS. Sem HTML arbitrário.
const COLORS = [
  ['wine', 'Marsala Maximum'],
  ['ocean', 'Azul editorial'],
  ['gold', 'Dourado'],
  ['violet', 'Roxo'],
];
const DEPARTMENTS = ['Notícias', 'Legislação', 'Tributário', 'Trabalhista', 'Comunicados', 'Contabilidade'];
const $node = (tag, css, text) => {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (text !== undefined) el.textContent = text;
  return el;
};
const elIcon = (name) => {
  const el = $node('i', 'bi bi-' + name);
  el.setAttribute('aria-hidden', 'true');
  return el;
};
function label(text, control, help) {
  const el=$node('label','mstory-field');
  el.append($node('span','',text),control);
  if(help)el.append($node('small','mstory-field-help',help));
  return el;
}
function input(type,options={}){
  const control=$node('input');
  control.type=type;
  Object.assign(control,options);
  return control;
}
function button(text, callback, klass='mstory-button') {
  const el=$node('button',klass,text);
  el.type='button';
  el.addEventListener('click',callback);
  return el;
}
function select(options) {
  const el=$node('select');
  for (const [value,text] of options) el.add(new Option(text,value));
  return el;
}
function dateLocal(iso) { return iso ? iso.slice(0,16) : ''; }
function toUtc(value) {
  if (!value) return null;
  const ms=new Date(value).getTime();
  return Number.isFinite(ms)?new Date(ms).toISOString():null;
}
function validateHttps(value) {
  if (!value) return true;
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&url.hostname.includes('.');
  }catch{return false;}
}
async function imageData(file) {
  if (!file || !['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>2*1024*1024 || file.size===0)
    throw Error('Escolha uma arte PNG, JPG ou WebP de até 2 MB.');
  const preview=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result));
    reader.onerror=()=>reject(Error('Não foi possível ler a arte.'));
    reader.readAsDataURL(file);
  });
  const dimension=await new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve({width:image.naturalWidth,height:image.naturalHeight});
    image.onerror=()=>reject(Error('O arquivo não é uma imagem válida.'));
    image.src=preview;
  });
  const {width,height}=dimension;
  if(width<540||width>2160||height<960||height>3840||width/height<.48||width/height>.65){
    throw Error('Use uma arte vertical 9:16, preferencialmente 1080 × 1920 px.');
  }
  return {mimeType:file.type,base64:preview.split(',')[1],preview,width,height};
}

export function mountMarketingStories(root,{request,canEdit=false,onAuthError}={}) {
  let active=true;
  let items=[];
  let pending=false;
  let version=0;
  let editorVersion=0;
  const container=$node('section','mstory');
  const heading=$node('header','mstory-heading');
  const intro=$node('div');
  intro.append($node('span','mstory-eyebrow','MAXIMUM INFORMA'),
    $node('h2','', 'Stories do Portal do Cliente'),
    $node('p','', 'Crie artes verticais, adicione links e publique para os clientes por até 48 horas.'));
  const create=button('+ Novo story',()=>openEditor(null),'mstory-button primary');
  create.hidden=!canEdit;
  heading.append(intro,create);
  const status=$node('p','mstory-status');status.setAttribute('role','status');
  const listing=$node('div','mstory-listing');
  const editor=$node('div','mstory-editor');
  editor.hidden=true;
  container.append(heading,status,listing,editor);
  root.replaceChildren(container);
  function notify(text){status.textContent=text;}
  async function reload(){
    const current=++version;
    notify('Carregando publicações…');
    try{
      const result=await request('/marketing/stories');
      if(!active||current!==version)return;
      items=Array.isArray(result.items)?result.items:[];
      renderListing();
      notify(items.length?items.length+' publicações no Marketing.':'Nenhum story cadastrado. Comece pelo primeiro.');
    }catch(error){
      if(!active||current!==version)return;
      notify(error.message||'Não foi possível buscar os stories.');
      if(error.status===401)onAuthError?.(error);
    }
  }
  function renderListing(){
    listing.replaceChildren();
    for(const item of items){
      const card=$node('article','mstory-record');
      const thumb=$node('div','mstory-thumbnail theme-'+(item.theme||'wine'));
      if(item.imageUrl){
        const img=$node('img');img.src=item.imageUrl;img.alt='';
        img.loading='lazy';thumb.append(img);
      }else thumb.append(elIcon('megaphone'));
      const details=$node('div','mstory-record-copy');
      const phase={draft:'Rascunho',published:'Publicado',archived:'Arquivado'}[item.status]||item.status;
      details.append($node('strong','',item.title),$node('small','',item.category+' · '+phase));
      if(item.articleUrl)details.append($node('small','mstory-link-line','Notícia completa vinculada'));
      const actions=$node('div','mstory-record-actions');
      actions.append(button(canEdit?'Editar':'Visualizar',()=>openEditor(item)));
      if(canEdit&&item.status!=='published')actions.append(button('Publicar',()=>changeStatus(item,'published'),'mstory-button accent'));
      if(canEdit&&item.status==='published')actions.append(button('Despublicar',()=>changeStatus(item,'draft')));
      if(canEdit&&item.status!=='archived')actions.append(button('Arquivar',()=>changeStatus(item,'archived')));
      card.append(thumb,details,actions);listing.append(card);
    }
  }
  async function changeStatus(item,statusValue){
    if(pending)return;
    pending=true;notify('Atualizando publicação…');
    try{
      await request('/marketing/stories/'+encodeURIComponent(item.id)+'/status',
        {method:'PATCH',body:{status:statusValue}});
      await reload();
    }catch(error){notify(error.message||'Falha ao alterar a publicação.');}
    finally{pending=false;}
  }

  function openEditor(item){
    if(!active||pending)return;
    const currentEditor=++editorVersion;
    const isCurrentEditor=()=>active&&currentEditor===editorVersion;
    const originalImage=item?.imageUrl||null;
    const hadImage=Boolean(item?.hasImage||originalImage);
    let imageUploaded=null;
    let deletedImage=false;
    let imagePending=false;
    let imageVersion=0;
    editor.hidden=false;listing.hidden=true;create.hidden=true;
    editor.replaceChildren();
    const bar=$node('div','mstory-edit-top');
    const back=button('Voltar à lista',()=>{
      if(pending)return;
      editorVersion++;
      editor.hidden=true;listing.hidden=false;create.hidden=!canEdit;editor.replaceChildren();
    });
    bar.append(back,$node('strong','',item?.title?'Editar story':'Novo story'));
    editor.append(bar);
    const columns=$node('div','mstory-editor-columns');
    const form=$node('form','mstory-form');
    form.noValidate=false;
    const title=input('text',{required:true,maxLength:120,value:item?.title||''});
    const description=$node('textarea');description.maxLength=350;description.rows=3;description.value=item?.description||'';
    const category=select(DEPARTMENTS.map(d=>[d,d]));category.value=item?.category||'Notícias';
    if(!DEPARTMENTS.includes(item?.category)&&item?.category)category.add(new Option(item.category,item.category));
    category.value=item?.category||'Notícias';
    const source=input('text',{maxLength:60,value:item?.source||'Maximum Informa'});
    const articleUrl=input('url',{placeholder:'https://...',maxLength:1000,value:item?.articleUrl||''});
    const theme=select(COLORS);theme.value=item?.theme||'wine';
    const phase=select([['draft','Rascunho'],['published','Publicado'],['archived','Arquivado']]);
    phase.value=item?.status||'draft';
    const priority=input('number',{min:0,max:99,step:1,value:item?.priority??0});
    const startAt=input('datetime-local',{value:dateLocal(item?.startAt)});
    const endAt=input('datetime-local',{value:dateLocal(item?.endAt)});
    const file=input('file',{accept:'image/jpeg,image/png,image/webp'});
    const imageFeedback=$node('small','mstory-field-help','1080 × 1920 px · proporção 9:16 · JPG, PNG ou WebP · máx. 2 MB');
    imageFeedback.setAttribute('role','status');
    const erase=button('Remover imagem',()=>{
      if(!canEdit||pending||!isCurrentEditor())return;
      imageVersion++;
      imagePending=false;imageUploaded=null;deletedImage=hadImage;
      file.value='';
      imageFeedback.textContent='Imagem removida. O story usará o modelo de fundo ao salvar.';
      renderImage();
      file.focus();
    },'mstory-button mstory-remove-image');
    erase.prepend(elIcon('trash'));
    const formActions=$node('div','mstory-action-editor');
    const addAction=button('+ Adicionar botão',addButton);
    const buttons=$node('div','mstory-actions-editor');
    const msg=$node('p','mstory-form-feedback');msg.setAttribute('role','status');
    const save=$node('button','mstory-button primary','Salvar story');save.type='submit';
    if(!canEdit) {save.hidden=true;file.disabled=true;}
    form.append(
      label('Título do story',title),
      label('Resumo (curto)',description),
      label('Categoria',category),
      label('Assinatura',source),
      label('Link da notícia completa',articleUrl,'Opcional · abre a notícia original em outra aba'),
      label('Modelo de fundo',theme),
      label('Imagem vertical',file),
      imageFeedback,erase,
      $node('h3','','Botões clicáveis'),
      $node('p','mstory-form-hint','Até 3 botões com texto e link HTTPS. Exemplos: Saiba mais, Ver novidade, Acessar serviço.'),
      buttons,addAction,
      $node('h3','','Publicação'),
      label('Situação',phase),
      label('Prioridade (0 a 99)',priority),
      label('Publicar a partir de',startAt,'Opcional · as 48 horas começam quando o story entra no ar.'),
      label('Encerrar em',endAt,'Opcional · encerra antes, com limite de 48 horas após entrar no ar.'),
      formActions,msg,save);
    columns.append(form);
    const previewBlock=$node('aside','mstory-preview-panel');
    previewBlock.append($node('h3','','Prévia em tempo real'),
      $node('p','mstory-form-hint','Formato vertical 9:16 · área útil central para texto e botões'));
    const preview=$node('div','mstory-preview theme-'+theme.value);
    const visual=$node('img','mstory-preview-image');
    visual.alt='Arte vertical do story';
    const overlay=$node('div','mstory-preview-overlay');
    const categoryPreview=$node('small','mstory-preview-category');
    const titlePreview=$node('strong','mstory-preview-title');
    const descPreview=$node('p','mstory-preview-description');
    const previewButtons=$node('div','mstory-preview-buttons');
    overlay.append(categoryPreview,titlePreview,descPreview,previewButtons);
    preview.append(visual,overlay);
    previewBlock.append(preview,$node('p','mstory-dimension','1080 × 1920 px  •  9:16'));
    columns.append(previewBlock);
    editor.append(columns);

    let actionRows=[];
    function renderImage(){
      const src=imageUploaded?.preview||(!deletedImage?originalImage:null);
      visual.hidden=!src;
      if(src)visual.src=src;
      else visual.removeAttribute('src');
      erase.hidden=!canEdit||!(src||imagePending||(!deletedImage&&hadImage));
      erase.disabled=pending;
      file.disabled=!canEdit||pending;
      save.disabled=pending||imagePending;
      back.disabled=pending;
    }
    function renderPreview(){
      preview.className='mstory-preview theme-'+theme.value;
      categoryPreview.textContent=category.value.toUpperCase();
      titlePreview.textContent=title.value||'Seu título aqui';
      descPreview.textContent=description.value;
      descPreview.hidden=!description.value;
      previewButtons.replaceChildren();
      for(const line of actionRows){
        const labelText=line.label.value.trim();
        if(!labelText)continue;
        previewButtons.append($node('span','mstory-preview-cta '+line.style.value,labelText));
      }
    }
    function addButton(buttonData){
      if(actionRows.length>=3)return;
      const row=$node('div','mstory-action-row');
      const text=input('text',{maxLength:28,required:true,placeholder:'Ex.: Saiba mais',value:buttonData?.label||''});
      const link=input('url',{required:true,maxLength:1000,placeholder:'https://...',value:buttonData?.url||''});
      const style=select([['primary','Destaque'],['secondary','Discreto']]);
      style.value=buttonData?.style||'primary';
      const remove=button('Remover',()=>{
        actionRows=actionRows.filter(entry=>entry.row!==row);row.remove();
        addAction.disabled=actionRows.length>=3;renderPreview();
      });
      row.append(label('Texto',text),label('Link',link),label('Estilo',style),remove);
      buttons.append(row);
      const data={row,label:text,url:link,style};
      actionRows.push(data);addAction.disabled=actionRows.length>=3;
      for(const element of [text,link,style])element.addEventListener('input',renderPreview);
      renderPreview();
    }
    for(const action of item?.buttons||[])addButton(action);
    if(!actionRows.length)renderPreview();
    for(const field of [title,description,category,theme])field.addEventListener('input',renderPreview);
    file.addEventListener('change',async()=>{
      if(!canEdit||pending||!isCurrentEditor())return;
      const chosen=file.files?.[0];
      if(!chosen)return;
      const selection=++imageVersion;
      imagePending=true;
      imageFeedback.textContent='Preparando arte…';
      renderImage();
      try{
        const checked=await imageData(chosen);
        if(!isCurrentEditor()||selection!==imageVersion)return;
        imageUploaded=checked;deletedImage=false;
        imageFeedback.textContent=checked.width+' × '+checked.height+' px · pronto para publicar.';
      }catch(error){
        if(!isCurrentEditor()||selection!==imageVersion)return;
        file.value='';
        imageFeedback.textContent=error.message;
      }finally{
        if(isCurrentEditor()&&selection===imageVersion){imagePending=false;renderImage();}
      }
    });
    form.addEventListener('submit',async ev=>{
      ev.preventDefault();
      if(!canEdit||pending||imagePending||!isCurrentEditor())return;
      msg.textContent='';
      const actions=actionRows.map(row=>({
        label:row.label.value.trim(),url:row.url.value.trim(),style:row.style.value,
      }));
      if(actions.some(entry=>!entry.label||!validateHttps(entry.url))||!validateHttps(articleUrl.value.trim())){
        msg.textContent='Informe links HTTPS válidos nos botões e na notícia.';return;
      }
      const started=toUtc(startAt.value),ended=toUtc(endAt.value);
      if(startAt.value&&!started||endAt.value&&!ended||started&&ended&&ended<=started){
        msg.textContent='Revise o período de publicação.';return;
      }
      const payload={
        title:title.value.trim(),description:description.value.trim(),category:category.value,
        source:source.value.trim(),articleUrl:articleUrl.value.trim(),theme:theme.value,
        status:phase.value,priority:Number(priority.value||0),startAt:started,endAt:ended,buttons:actions,
      };
      if(imageUploaded)payload.image={mimeType:imageUploaded.mimeType,base64:imageUploaded.base64};
      else if(deletedImage)payload.removeImage=true;
      pending=true;renderImage();msg.textContent='Salvando publicação…';
      try{
        await request('/marketing/stories'+(item?.id?'/'+encodeURIComponent(item.id):''),{
          method:item?.id?'PUT':'POST',body:payload,
        });
        if(!isCurrentEditor())return;
        editorVersion++;
        editor.hidden=true;listing.hidden=false;create.hidden=!canEdit;editor.replaceChildren();
        await reload();
      }catch(error){
        if(!isCurrentEditor())return;
        msg.textContent=error.message||'Não foi possível salvar o story.';
        if(error.status===401)onAuthError?.(error);
      }finally{pending=false;if(isCurrentEditor())renderImage();}
    });
    renderImage();
    renderPreview();
    title.focus();
  }
  void reload();
  return ()=>{active=false;version++;editorVersion++;root.replaceChildren();};
}
