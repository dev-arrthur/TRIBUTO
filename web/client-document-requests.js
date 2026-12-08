import { prepareClientDocument, CLIENT_DOCUMENT_MAX_BYTES } from './client-document-compression.js';
const departments={sucesso:'Sucesso do Cliente',fiscal:'Fiscal',contabil:'Contábil',dp:'Departamento Pessoal'};
const purposes={abertura:'Abertura',continuidade:'Continuidade',regularizacao:'Regularização'};
const statusText={pendente:'Aguardando envio',enviado:'Arquivo enviado',recebido:'Recebido pela Maximum','em-analise':'Em análise',concluido:'Concluído'};
const labelClass={concluido:'is-complete',enviado:'is-processing','em-analise':'is-processing'};
function el(tag,text='',cls=''){const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;}
function icon(name){const e=el('i','','bi bi-'+name);e.setAttribute('aria-hidden','true');return e;}
export function renderDocumentRequests(data,{request,assistMode=false,onUpdated}={}){
  const wrap=el('section','','client-requests-section');
  wrap.append(el('h2','Documentos solicitados pela Maximum','client-requests-heading'),
    el('p','Acompanhe pedidos de Sucesso do Cliente, Fiscal, Contábil e Departamento Pessoal para abertura, regularização ou continuidade dos seus serviços.','client-requests-intro'));
  const list=el('div','','client-document-requests');
  const records=Array.isArray(data?.items)?data.items:[];
  if(!records.length)list.append(el('p','Nenhum pedido de documentos foi registrado pela Maximum até o momento.','client-feed-message'));
  for(const item of records){
    const card=el('article','','client-request-card');
    const meta=el('div','','client-request-meta');
    const sector=el('span',departments[item.department]||'Maximum','client-request-sector');sector.prepend(icon('buildings'));
    meta.append(sector,el('span',purposes[item.purpose]||'Continuidade','client-request-purpose'));
    card.append(meta,el('h3',item.title));
    if(item.description)card.append(el('p',item.description));
    const details=el('div','','client-request-card-details');
    const state=el('span',statusText[item.status]||item.status||'Pendente','client-request-status '+(labelClass[item.status]||''));
    details.append(state);
    if(item.dueDate)details.append(el('span','Prazo: '+item.dueDate.split('-').reverse().join('/')));
    if(item.responseFilename){
      const link=el('a','Baixar arquivo enviado: '+item.responseFilename,'client-file-download');
      link.href='/v1/client/document-requests/'+encodeURIComponent(item.id)+'/arquivo'+(assistMode?'?assist=1':'');
      details.append(link);
    }
    card.append(details);
    if(item.status!=='concluido'&&!assistMode){
      const form=el('form','','client-request-upload');
      const input=el('input');input.type='file';input.required=true;
      input.accept='.pdf,.docx,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp';
      input.setAttribute('aria-label','Documento para '+(item.title||'esta solicitação'));
      const submit=el('button',item.responseFilename?'Enviar nova versão':'Enviar documento');submit.type='submit';
      const feedback=el('p','','client-request-upload-status');feedback.setAttribute('role','status');
      form.append(input,submit,feedback);
      form.addEventListener('submit',async event=>{
        event.preventDefault();
        const file=input.files?.[0];
        if(!file||!file.size||file.size>CLIENT_DOCUMENT_MAX_BYTES){feedback.textContent='Escolha um arquivo com até 12 MB.';return;}
        submit.disabled=true;feedback.textContent='Enviando documento…';
        try{
          const prepared=await prepareClientDocument(file,{onProgress:text=>feedback.textContent=text});
          feedback.textContent='Enviando documento…';
          await request('document-requests/'+encodeURIComponent(item.id)+'/respond',{file:prepared.file});
          feedback.textContent=prepared.notice+' Documento enviado com sucesso. Atualizando…';
          if(typeof onUpdated==='function')await onUpdated();
        }catch(error){feedback.textContent=error.message||'Falha ao enviar documento.';}
        finally{submit.disabled=false;}
      });
      card.append(form);
    }
    list.append(card);
  }
  wrap.append(list);
  return wrap;
}


// O alerta utiliza somente pedidos publicados e visíveis na sessão autenticada.
export function mountClientDocumentAlerts({banner,dialog,body,title,subtitle,description,
  openButton,closeButton,request,onUploaded}={}) {
  let company=null,assisted=false,pending=[],inactive=false;
  const sessionSeen=new Map();
  const key=()=> 'maximum:client:requests:notice:v1:'+company;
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
    remember(item.id);
    title.textContent=item.title||'Documento solicitado';
    subtitle.textContent=(departments[item.department]||'Maximum Contábil')
      +(item.dueDate?' · Prazo '+item.dueDate.split('-').reverse().join('/'):'');
    body.replaceChildren(renderDocumentRequests({items:[item]},{
      request,assistMode:assisted,onUpdated:async()=>{
        pending=pending.filter(row=>row.id!==item.id);
        render();close();await onUploaded?.();
      }
    }));
    dialog.hidden=false;
    if(typeof dialog.showModal==='function'&&!dialog.open)dialog.showModal();
  }
  function render(){
    if(inactive)return;
    banner.hidden=pending.length===0;
    if(!pending.length)return;
    banner.querySelector('#clientDocumentAlertTitle').textContent=pending.length===1
      ? pending[0].title : pending.length+' documentos aguardando envio';
    description.textContent='A Maximum solicitou documentação para sua empresa. Abra o aviso para encaminhar os arquivos.';
    openButton.textContent=assisted?'Ver solicitação':'Enviar documentação';
  }
  openButton.addEventListener('click',()=>void openRequest(pending[0]));
  closeButton.addEventListener('click',close);
  dialog.addEventListener('cancel',()=>{dialog.hidden=true;});
  return {
    update(data,id,options={}){
      if(inactive)return;
      const changed=company!==id;
      company=id;assisted=Boolean(options.assistMode);
      pending=Array.isArray(data?.items)?data.items.filter(item=>
        item?.status==='pendente'&&typeof item.id==='string'):[];
      if(changed&&dialog.open)close();
      render();
      const acknowledged=new Set(seen());
      const fresh=pending.find(item=>!acknowledged.has(item.id));
      if(fresh&&!assisted)void openRequest(fresh);
    },
    hide(){pending=[];company=null;banner.hidden=true;close();},
    dispose(){this.hide();inactive=true;}
  };
}
