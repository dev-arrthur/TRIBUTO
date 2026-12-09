import { clientResourceUrl } from './client-session-context.js';
import { prepareClientDocument, CLIENT_DOCUMENT_MAX_BYTES } from './client-document-compression.js';
const departments={sucesso:'Sucesso do Cliente',fiscal:'Fiscal',contabil:'Contábil',dp:'Departamento Pessoal'};
const purposes={abertura:'Abertura',continuidade:'Continuidade',regularizacao:'Regularização'};
const statusText={
  pendente:'Aguardando envio',
  enviado:'Enviado — aguardando conferência',
  'aguardando-aprovacao':'Aguardando aprovação',
  recebido:'Recebido pela Maximum',
  'em-analise':'Em análise',
  'correcao-solicitada':'Correção solicitada',
  concluido:'Aprovado e concluído'
};
const labelClass={
  concluido:'is-complete',
  enviado:'is-processing',
  'aguardando-aprovacao':'is-processing',
  recebido:'is-processing',
  'em-analise':'is-processing',
  'correcao-solicitada':'is-correction'
};
function el(tag,text='',cls=''){const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;}
function icon(name){const e=el('i','','bi bi-'+name);e.setAttribute('aria-hidden','true');return e;}
function humanSize(bytes){return bytes >= 1024*1024 ?
  (bytes/(1024*1024)).toFixed(2).replace('.',',')+' MB' :
  Math.max(1,Math.round(bytes/1024))+' KB';}
function clientRequestFileUrl(requestId,assistMode=false,versionId=null,adminCompanyId=null,clientCompanyId=null){
  const base='/v1/client/document-requests/'+encodeURIComponent(requestId);
  return clientResourceUrl(base+(versionId?'/versions/'+encodeURIComponent(versionId)+'/arquivo':'/arquivo'),{assistMode,adminCompanyId,clientCompanyId});
}
const canUpload=status=>['pendente','correcao-solicitada'].includes(status);
export function clientDocumentRequestBucket(status) {
  if (canUpload(status)) return 'action';
  if (status==='concluido') return 'complete';
  return 'review';
}
export function clientDocumentRequestCounts(items=[]) {
  const result={all:0,action:0,review:0,complete:0};
  for(const item of Array.isArray(items)?items:[]) {
    result.all++;
    result[clientDocumentRequestBucket(item?.status)]++;
  }
  return result;
}
export function renderDocumentRequests(data,{
  request,assistMode=false,adminCompanyId=null,clientCompanyId=null,renderAdminActions,onUpdated,expanded=false
}={}){
  const wrap=el('section','','client-requests-section');
  if(!expanded)wrap.append(
    el('h2','Documentos solicitados pela Maximum','client-requests-heading'),
    el('p','Selecione uma solicitação para consultar os detalhes e encaminhar a documentação.','client-requests-intro')
  );
  const list=el('div','','client-document-requests');
  const records=Array.isArray(data?.items)?[...data.items]:[];
  let activeFilter='all';
  let page=Number.isSafeInteger(data?.page)&&data.page>0?data.page:1;
  let hasMore=Boolean(data?.hasMore);
  const choices=[
    ['all','Todas'],['action','Para enviar'],['review','Em conferência'],['complete','Concluídas']
  ];
  const detailDialog=!expanded?el('dialog','','client-request-detail-dialog'):null;
  let openVersion=0;
  const closeDetail=()=>{
    ++openVersion;
    if(detailDialog?.open && typeof detailDialog.close==='function')detailDialog.close();
  };
  if(detailDialog){
    detailDialog.setAttribute('aria-label','Detalhes da solicitação');
    detailDialog.addEventListener('click',event=>{
      if(event.target===detailDialog)closeDetail();
    });
    detailDialog.addEventListener('close',()=>{openVersion++;});
  }
  function renderHistory(detail) {
    const records=Array.isArray(detail?.versions)?detail.versions:[];
    const section=el('section','','client-request-versions');
    section.append(el('h4','Histórico de arquivos enviados'));
    if(!records.length){
      section.append(el('p','Os arquivos anteriores aparecerão aqui quando houver novos envios.'));
      return section;
    }
    const ul=el('ul');
    for(const file of records){
      const li=el('li');
      const text=el('span','Versão '+file.version+' · '+file.name
        +(file.size?' · '+humanSize(file.size):''));
      const anchor=el('a','Baixar','client-file-download');
      anchor.href=clientRequestFileUrl(detail.item.id,assistMode,file.id,adminCompanyId,clientCompanyId);
      li.append(text,anchor);ul.append(li);
    }
    section.append(ul);
    return section;
  }
  function makeCard(item,full=false,detail=null){
    const card=el('article','','client-request-card'+(full?' is-detail':''));
    const meta=el('div','','client-request-meta');
    const sector=el('span',departments[item.department]||'Maximum','client-request-sector');
    sector.prepend(icon('buildings'));
    meta.append(sector,el('span',purposes[item.purpose]||'Continuidade','client-request-purpose'));
    card.append(meta);
    if(!full){
      const title=el('button',item.title||'Documento solicitado','client-request-title-action');
      title.type='button';title.prepend(icon('file-earmark-text'));
      title.addEventListener('click',()=>void openDetail(item));
      card.append(title);
    }else{
      card.append(el('h3',item.title||'Documento solicitado'));
    }
    if(item.description)card.append(el('p',item.description));
    if(item.status==='correcao-solicitada'){
      const reason=el('div','','client-request-correction');
      reason.append(icon('exclamation-circle-fill'),
        el('span',(item.correctionNote||'A Maximum solicitou uma nova versão deste documento.')));
      card.append(reason);
    }
    const details=el('div','','client-request-card-details');
    details.append(el('span',statusText[item.status]||item.status||'Aguardando envio',
      'client-request-status '+(labelClass[item.status]||'')));
    if(item.dueDate)details.append(el('span','Prazo: '+item.dueDate.split('-').reverse().join('/')));
    if(item.responseFilename){
      const file=el('a','Baixar arquivo enviado','client-file-download');
      file.href=clientRequestFileUrl(item.id,assistMode,null,adminCompanyId,clientCompanyId);
      details.append(file);
    }
    card.append(details);
    if(!full){
      const actions=el('div','','client-request-card-actions');
      const open=el('button',canUpload(item.status)
        ? item.status==='correcao-solicitada'?'Abrir e corrigir documento':'Abrir e enviar documento'
        : 'Abrir solicitação','client-request-open');
      open.type='button';open.prepend(icon('box-arrow-up-right'));
      open.addEventListener('click',()=>void openDetail(item));
      actions.append(open);card.append(actions);
    }else{
      if(canUpload(item.status) && !assistMode){
        const form=el('form','','client-request-upload');
        const input=el('input');
        input.type='file';input.required=true;
        input.accept='.pdf,.docx,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp';
        input.setAttribute('aria-label','Selecionar arquivo para '+(item.title||'esta solicitação'));
        const picker=el('label','','client-request-file-picker');
        picker.append(icon('cloud-arrow-up'),el('strong','Selecionar arquivo'),el('small','PDF, Word, Excel, CSV, TXT ou imagem • até 12 MB'));
        picker.append(input);
        const selected=el('p','Nenhum arquivo selecionado.','client-request-file-selected');
        const setFile=(file)=>{
          selected.textContent=file
            ? 'Selecionado: '+file.name+' ('+humanSize(file.size)+')'
            : 'Nenhum arquivo selecionado.';
        };
        input.addEventListener('change',()=>setFile(input.files?.[0]));
        picker.addEventListener('dragover',e=>{e.preventDefault();picker.classList.add('is-drag-over');});
        picker.addEventListener('dragleave',()=>picker.classList.remove('is-drag-over'));
        picker.addEventListener('drop',e=>{
          e.preventDefault();picker.classList.remove('is-drag-over');
          if(e.dataTransfer?.files?.length){
            try{input.files=e.dataTransfer.files;}catch{ /* seleção por clique disponível */ }
            setFile(input.files?.[0]);
          }
        });
        const submit=el('button',item.status==='correcao-solicitada'
          ? 'Enviar versão corrigida':'Encaminhar para aprovação');
        submit.type='submit';submit.prepend(icon('send'));
        const feedback=el('p','','client-request-upload-status');
        feedback.setAttribute('role','status');
        form.append(picker,selected,submit,feedback);
        form.addEventListener('submit',async event=>{
          event.preventDefault();if(submit.disabled)return;
          const file=input.files?.[0];
          if(!file||!file.size||file.size>CLIENT_DOCUMENT_MAX_BYTES){
            feedback.textContent='Escolha um arquivo com até 12 MB.';return;
          }
          submit.disabled=true;
          feedback.textContent='Preparando o arquivo…';
          try{
            const prepared=await prepareClientDocument(file,{onProgress:text=>feedback.textContent=text});
            feedback.textContent='Enviando documento com segurança…';
            const saved=await request('document-requests/'+encodeURIComponent(item.id)+'/respond',{file:prepared.file});
            if(saved.status!=='aguardando-aprovacao')throw Error('A resposta não confirmou o recebimento. Consulte o andamento antes de tentar novamente.');
            feedback.textContent='Documento enviado! Situação: Aguardando aprovação da Maximum.';
            form.replaceChildren(el('p','Documento enviado com sucesso. Agora está aguardando aprovação.','client-request-success'));
            await onUpdated?.();
          }catch(error){feedback.textContent=error.message||'Não foi possível enviar o arquivo. Tente novamente.';}
          finally{submit.disabled=false;}
        });
        card.append(form);
      }else if(item.status==='aguardando-aprovacao'||item.status==='enviado'){
        card.append(el('p','Arquivo enviado! A Maximum está conferindo a documentação. Aguarde a aprovação ou um pedido de correção.','client-request-step-message'));
      }else if(item.status==='concluido'){
        card.append(el('p','Documento aprovado e solicitação concluída.','client-request-step-message'));
      }else if(!assistMode){
        card.append(el('p','Este documento está sendo analisado. Caso seja necessário corrigir algo, a Maximum solicitará uma nova versão.','client-request-step-message'));
      }
      if(assistMode){
        const assist=el('div','','client-request-assisted-note');
        assist.append(icon('shield-check'),el('span','Visão assistida: você pode abrir, conferir e baixar os arquivos, mas não enviar em nome do cliente. O envio é feito pelo login próprio da empresa.'));
        const link=el('a','Abrir login normal do cliente','client-request-open');
        link.href='/cliente?entrar=1';
        assist.append(link);
        card.append(assist);
      }
      if(detail?.versions)card.append(renderHistory(detail));
      const adminActions=renderAdminActions?.(item);
      if(adminActions)card.append(adminActions);
    }
    return card;
  }
  async function openDetail(item){
    if(expanded||!detailDialog)return;
    const serial=++openVersion;
    detailDialog.replaceChildren();
    const heading=el('header','','client-request-detail-header');
    heading.append(el('h2',item.title||'Documentação solicitada'));
    const close=el('button','Fechar','client-request-close');close.type='button';
    close.addEventListener('click',closeDetail);
    heading.append(close);
    const slot=el('div','','client-request-detail-content');
    slot.append(el('p','Carregando detalhes da solicitação…','client-feed-message'));
    detailDialog.append(heading,slot);
    if(typeof detailDialog.showModal==='function'&&!detailDialog.open)detailDialog.showModal();
    try{
      const detail=await request('document-requests/'+encodeURIComponent(item.id));
      if(serial!==openVersion || !detailDialog.open)return;
      if(!detail?.item)throw Error('A solicitação não pôde ser localizada.');
      slot.replaceChildren(makeCard(detail.item,true,detail));
    }catch(error){
      if(serial!==openVersion || !detailDialog.open)return;
      const message=el('p',error.message||'Não foi possível carregar a solicitação.','client-feed-message');
      const retry=el('button','Tentar novamente','client-request-open');retry.type='button';
      retry.addEventListener('click',()=>void openDetail(item));
      slot.replaceChildren(message,retry);
    }
  }
  const toolbar=expanded?null:el('div','','client-request-filters');
  const pager=expanded?null:el('div','','client-request-pagination');
  const info=expanded?null:el('p','','client-request-results');
  const filters=new Map();
  if(toolbar){
    toolbar.setAttribute('role','group');
    toolbar.setAttribute('aria-label','Filtrar solicitações pela situação');
    for(const [key,label] of choices){
      const btn=el('button','','client-request-filter');
      btn.type='button';
      btn.addEventListener('click',()=>{
        activeFilter=key;
        paint();
      });
      filters.set(key,{button:btn,label});
      toolbar.append(btn);
    }
    wrap.append(toolbar,info);
  }
  function paint(){
    const counts=clientDocumentRequestCounts(records);
    const selected=activeFilter==='all'?records:records.filter(item=>clientDocumentRequestBucket(item.status)===activeFilter);
    list.replaceChildren();
    if(!selected.length)list.append(el('p',records.length
      ? 'Nenhuma solicitação encontrada nesta situação.'
      : 'Nenhuma solicitação de documentação encontrada.','client-feed-message'));
    else for(const item of selected)list.append(makeCard(item,expanded,expanded?data:null));
    if(toolbar){
      for(const [key,{button,label}] of filters){
        button.setAttribute('aria-pressed',String(key===activeFilter));
        button.textContent=label+' · '+counts[key];
      }
      info.textContent=selected.length+' solicitação(ões) exibida(s) nesta lista'
        +(hasMore?' · há páginas adicionais':'');
    }
    renderPager();
  }
  function renderPager(){
    if(!pager)return;
    pager.replaceChildren();
    if(!hasMore)return;
    const more=el('button','Carregar mais solicitações','client-request-load-more');
    more.type='button';
    const status=el('span','','client-request-load-status');
    status.setAttribute('role','status');
    more.addEventListener('click',async()=>{
      if(more.disabled||typeof request!=='function')return;
      more.disabled=true;status.textContent='Consultando os próximos pedidos…';
      try{
        const next=await request('document-requests?page='+(page+1));
        if(!Array.isArray(next?.items))throw Error('Resposta de solicitações indisponível.');
        const existing=new Set(records.map(item=>item.id));
        for(const item of next.items){
          if(!existing.has(item.id)){records.push(item);existing.add(item.id);}
        }
        page++;
        hasMore=Boolean(next.hasMore);
        paint();
      }catch(error){
        status.textContent=error.message||'Falha ao carregar. Tente novamente.';
        more.disabled=false;
      }
    });
    pager.append(more,status);
  }
  paint();
  wrap.append(list);
  if(pager)wrap.append(pager);
  if(detailDialog)wrap.append(detailDialog);
  return wrap;
}

// O alerta utiliza somente pedidos publicados e visíveis na sessão autenticada.
export function mountClientDocumentAlerts({banner,dialog,body,title,subtitle,description,
  openButton,closeButton,request,renderAdminActions,onUploaded}={}) {
  let company=null,assisted=false,adminCompanyId=null,clientCompanyId=null,pending=[],inactive=false;
  const sessionSeen=new Map();
  const key=()=> 'maximum:client:requests:notice:v1:'+(adminCompanyId?'admin:':'')+company;
  function seen(){
    let stored=[];
    try {const records=JSON.parse(localStorage.getItem(key())||'[]');
      stored=Array.isArray(records)?records.filter(id=>typeof id==='string').slice(-100):[];}
    catch{/* Armazenamento pode estar desabilitado. */}
    return [...new Set([...stored,...(sessionSeen.get(company)||[])])].slice(-100);
  }
  function remember(id){
    if(!company||assisted)return;
    const ids=[...new Set([...seen(),id])].slice(-100);
    sessionSeen.set(company,ids);
    try{localStorage.setItem(key(),JSON.stringify(ids));}
    catch{/* A sessão local ainda evita avisos repetidos. */}
  }
  function close(){
    if(typeof dialog.close==='function'&&dialog.open)dialog.close();
    else dialog.hidden=true;
  }
  async function openRequest(item){
    if(!item||inactive)return;
    remember(item.id+':'+item.status+':'+(item.updatedAt||item.createdAt||''));
    const expectedCompany=company;
    title.textContent=item.title||'Documento solicitado';
    subtitle.textContent='Consultando os detalhes do documento…';
    body.replaceChildren(el('p','Abrindo solicitação…','client-feed-message'));
    dialog.hidden=false;
    if(typeof dialog.showModal==='function'&&!dialog.open)dialog.showModal();
    let info=null,loadError='';
    try{info=await request('document-requests/'+encodeURIComponent(item.id));}
    catch(error){loadError=error.message||'Não foi possível atualizar os detalhes.';}
    if(inactive || company!==expectedCompany || !dialog.open)return;
    if(info?.item)item=info.item;
    title.textContent=item.title||'Documento solicitado';
    subtitle.textContent=(departments[item.department]||'Maximum Contábil')
      +(item.dueDate?' · Prazo '+item.dueDate.split('-').reverse().join('/'):'');
    const detailView=renderDocumentRequests({items:[item],versions:info?.versions || []},{
      request,assistMode:assisted,adminCompanyId,clientCompanyId,renderAdminActions,expanded:true,onUpdated:async()=>{
        pending=pending.filter(row=>row.id!==item.id);
        render();close();await onUploaded?.();
      }
    });
    if(loadError){
      const warning=el('p','A consulta dos detalhes falhou: '+loadError
        +'. Confira os dados antes de encaminhar um documento.','client-feed-message');
      const retry=el('button','Consultar novamente','client-request-open');
      retry.type='button';
      retry.addEventListener('click',()=>void openRequest(item));
      body.replaceChildren(warning,retry,detailView);
    }else body.replaceChildren(detailView);
  }
  function render(){
    if(inactive)return;
    banner.hidden=pending.length===0;
    if(!pending.length)return;
    banner.querySelector('#clientDocumentAlertTitle').textContent=pending.length===1
      ? (pending[0].status==='correcao-solicitada'?'Correção: ':'')+pending[0].title : pending.length+' documentos aguardando envio';
    description.textContent=pending.some(item=>item.status==='correcao-solicitada')
      ? 'Uma solicitação precisa de correção. Abra o pedido para conferir o motivo e reenviar.'
      : 'A Maximum solicitou documentação para sua empresa. Abra o aviso para encaminhar os arquivos.';
    openButton.textContent=assisted?'Ver solicitação':'Enviar documentação';
  }
  openButton.addEventListener('click',()=>void openRequest(pending[0]));
  closeButton.addEventListener('click',close);
  dialog.addEventListener('cancel',()=>{dialog.hidden=true;});
  return {
    open:(item,clientId,options={})=>{
      if(clientId&&company!==clientId)company=clientId;
      assisted=Boolean(options.assistMode);adminCompanyId=options.adminCompanyId??null;clientCompanyId=options.clientCompanyId??null;
      void openRequest(item);
    },
    update(data,id,options={}){
      if(inactive)return;
      const changed=company!==id;
      company=id;assisted=Boolean(options.assistMode);adminCompanyId=options.adminCompanyId??null;clientCompanyId=options.clientCompanyId??null;
      pending=Array.isArray(data?.items)?data.items.filter(item=>
        ['pendente','correcao-solicitada'].includes(item?.status)&&typeof item.id==='string'):[];
      if(changed&&dialog.open)close();
      render();
      const acknowledged=new Set(seen());
      const fresh=pending.find(item=>!acknowledged.has(item.id+':'+item.status+':'+(item.updatedAt||item.createdAt||'')));
      
      if(fresh&&!assisted&&!dialog.open)void openRequest(fresh);
    },
    hide(){pending=[];company=null;banner.hidden=true;close();},
    dispose(){this.hide();inactive=true;}
  };
}
