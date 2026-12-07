const departments={sucesso:'Sucesso do Cliente',fiscal:'Fiscal',contabil:'Contábil',dp:'Departamento Pessoal'};
const purposes={abertura:'Abertura',continuidade:'Continuidade',regularizacao:'Regularização'};
const statusText={pendente:'Aguardando envio',enviado:'Arquivo recebido','em-analise':'Em análise',concluido:'Concluído'};
const labelClass={concluido:'is-complete',enviado:'is-processing','em-analise':'is-processing'};
function el(tag,text='',cls=''){const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;}
function icon(name){const e=el('i','','bi bi-'+name);e.setAttribute('aria-hidden','true');return e;}
function readBase64(file){return new Promise((resolve,reject)=>{const reader=new FileReader();
  reader.onerror=()=>reject(Error('Não foi possível ler o arquivo.'));
  reader.onload=()=>resolve(String(reader.result).split(',')[1]||'');
  reader.readAsDataURL(file);});}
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
        if(!file||!file.size||file.size>2*1024*1024){feedback.textContent='Escolha um arquivo com até 2 MB.';return;}
        submit.disabled=true;feedback.textContent='Enviando documento…';
        try{
          const base64=await readBase64(file);
          await request('document-requests/'+encodeURIComponent(item.id)+'/respond',{file:{name:file.name,base64}});
          feedback.textContent='Documento recebido. Atualizando situação…';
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
