const BASE='/clients/success/document-requests';
const labels={pendente:'Aguardando envio',enviado:'Recebido','em-analise':'Em análise',concluido:'Concluído'};
const purposes={abertura:'Integração / abertura',continuidade:'Documentação recorrente',regularizacao:'Regularização'};
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function button(text,cb,cls='button button-quiet'){const e=node('button',text,cls);e.type='button';e.addEventListener('click',cb);return e;}
function field(text,input){const e=node('label',undefined,'cs-client-field');e.append(node('span',text),input);return e;}
function optionSelect(entries){const s=node('select');for(const [value,text] of Object.entries(entries))s.add(new Option(text,value));return s;}
function dateBR(v){return /^\d{4}-\d{2}-\d{2}$/.test(v||'')?v.split('-').reverse().join('/'):'';}
function clean(v){return String(v??'').toLocaleLowerCase('pt-BR').trim();}
function requestPath(id){return BASE+'/'+encodeURIComponent(id);}
export function mountSuccessClients(root,{request,canCreate=false,canReview=false}) {
  const wrap=node('section',undefined,'cs-clients');
  const head=node('header',undefined,'cs-clients-heading');
  const title=node('div');
  title.append(node('p','SUCESSO DO CLIENTE · CARTEIRA','cs-clients-eyebrow'),node('h1','Clientes'),node('p','Solicite documentos pelo aplicativo, acompanhe respostas e conclua pendências com histórico por empresa.'));
  head.append(title);
  const refresh=button('Atualizar carteira',()=>loadDirectory());head.append(refresh);wrap.append(head);
  const toolbar=node('div',undefined,'cs-clients-toolbar');
  const search=node('input');search.type='search';search.placeholder='Buscar nome, código ou CNPJ';search.setAttribute('aria-label','Buscar empresa');
  const status=optionSelect({todos:'Todas as empresas',habilitados:'APP Documentos ativo',indisponiveis:'APP indisponível'});
  toolbar.append(search,status);wrap.append(toolbar);
  const summary=node('div',undefined,'cs-client-metrics');wrap.append(summary);
  const layout=node('div',undefined,'cs-clients-layout');
  const directory=node('section',undefined,'cs-clients-directory');
  directory.append(node('h2','Empresas da carteira'));
  const directoryList=node('div',undefined,'cs-company-list');directory.append(directoryList);
  const detail=node('section',undefined,'cs-client-detail');
  detail.append(node('p','Selecione uma empresa para gerenciar a documentação.','cs-client-empty'));
  layout.append(directory,detail);wrap.append(layout);
  const message=node('p','Carregando carteira…','cs-client-message');message.setAttribute('role','status');wrap.insertBefore(message,layout);
  root.append(wrap);
  let companies=[],selectedId=null,selection=0,page=1,alive=true;
  let loadRecords=async()=>{};
  const selectionFor=id=>companies.find(c=>c.id===id);
  function metric(name,value){const card=node('div',undefined,'cs-client-metric');card.append(node('strong',String(value)),node('span',name));return card;}
  function drawDirectory(){
    if(!alive)return;
    const term=clean(search.value), filter=status.value;
    const records=companies.filter(c=>[c.name,c.code,c.document].some(v=>clean(v).includes(term)))
      .filter(c=>filter==='todos'||(filter==='habilitados'?c.active&&c.documentsEnabled:!c.active||!c.documentsEnabled));
    summary.replaceChildren(metric('Empresas acessíveis',companies.length),
      metric('Prontas para solicitações',companies.filter(c=>c.active&&c.documentsEnabled).length),
      metric('Precisam habilitar Documentos',companies.filter(c=>!c.active||!c.documentsEnabled).length));
    directoryList.replaceChildren();
    if(!records.length)directoryList.append(node('p','Nenhuma empresa encontrada com esses filtros.','cs-client-empty'));
    for(const c of records){
      const row=button('',()=>selectCompany(c.id),'cs-company-button'+(selectedId===c.id?' is-selected':''));
      const avatar=node('span',(c.name||'E').slice(0,1).toUpperCase(),'cs-company-avatar');
      const body=node('span',undefined,'cs-company-info');
      body.append(node('strong',c.name||'Empresa sem nome'),node('small',[c.code,c.document].filter(Boolean).join(' · ')));
      row.append(avatar,body,node('span',c.active&&c.documentsEnabled?'APP ativo':'Indisponível','cs-company-availability'));
      row.setAttribute('aria-pressed',String(selectedId===c.id));
      directoryList.append(row);
    }
  }
  async function loadDirectory(){
    const current=++selection;message.textContent='Atualizando empresas…';
    try {
      const response=await request(BASE);
      if(!alive||current!==selection)return;
      companies=Array.isArray(response.clients)?response.clients:[];
      drawDirectory();
      message.textContent=companies.length+' empresa(s) disponíveis conforme a carteira e suas permissões.';
      if(selectedId&&selectionFor(selectedId))await selectCompany(selectedId);
      else {selectedId=null;detail.replaceChildren(node('p','Selecione uma empresa para visualizar solicitações e documentos.','cs-client-empty'));}
    } catch(error){if(alive&&current===selection)message.textContent=error.message||'Não foi possível carregar a carteira.';}
  }
  async function selectCompany(id){
    const company=selectionFor(id);if(!company)return;
    selectedId=id;page=1;drawDirectory();await drawDetail(company);
  }
  function renderForm(company){
    const form=node('form',undefined,'cs-client-request-form');
    const h=node('div');h.append(node('h3','Solicitar documentação'),node('p','O pedido será exibido no aplicativo desta empresa.'));
    form.append(h);
    if(!company.active||!company.documentsEnabled){
      form.append(node('p','Esta empresa precisa estar ativa e com Documentos habilitado no APP Cliente para receber solicitações.','cs-client-warning'));
      return form;
    }
    if(!canCreate){form.append(node('p','Seu perfil possui acesso de consulta, mas não pode criar solicitações.','cs-client-warning'));return form;}
    const purpose=optionSelect(purposes);purpose.name='purpose';
    const title=node('input');title.name='title';title.required=true;title.maxLength=160;title.placeholder='Ex.: Contrato social atualizado';
    const description=node('textarea');description.name='description';description.maxLength=1500;description.rows=3;description.placeholder='Informe detalhes, período e formato esperado';
    const due=node('input');due.type='date';due.name='dueDate';
    const submit=node('button','Enviar solicitação','button button-primary');submit.type='submit';
    const feedback=node('p','');feedback.setAttribute('role','status');
    form.append(field('Finalidade',purpose),field('Documento solicitado',title),field('Orientações ao cliente',description),field('Prazo para envio',due),submit,feedback);
    form.addEventListener('submit',async ev=>{
      ev.preventDefault();if(submit.disabled)return;submit.disabled=true;feedback.textContent='Enviando solicitação…';
      try{
        const body={purpose:purpose.value,title:title.value.trim(),description:description.value.trim()};
        if(due.value)body.dueDate=due.value;
        await request(requestPath(company.id),{method:'POST',body});
        feedback.textContent='Solicitação registrada no aplicativo do cliente.';
        title.value='';description.value='';due.value='';
        await loadRecords(company.id);
      }catch(err){feedback.textContent=err.message||'Falha ao enviar solicitação.';}
      finally{submit.disabled=false;}
    });
    return form;
  }
  async function drawDetail(company){
    const version=++selection;
    detail.replaceChildren();
    const heading=node('div',undefined,'cs-client-detail-heading');
    const info=node('div');info.append(node('p',company.code?'CÓDIGO '+company.code:'EMPRESA','cs-clients-eyebrow'),node('h2',company.name||'Empresa'),node('p',company.document||'Documento não informado'));
    heading.append(info,node('span',company.active&&company.documentsEnabled?'Documentos habilitados':'Documentos indisponíveis','cs-client-pill'));
    detail.append(heading);
    detail.append(renderForm(company));
    const headingList=node('div',undefined,'cs-client-history-heading');
    headingList.append(node('h3','Solicitações e documentos'),button('Recarregar',()=>loadRecords(company.id)));
    detail.append(headingList);
    const recordStats=node('div',undefined,'cs-client-metrics');
    const list=node('div',undefined,'cs-client-history');detail.append(recordStats,list);
    const paging=node('div',undefined,'cs-client-pagination');detail.append(paging);
    async function loadRecordsForCurrent(){await loadRecords(company.id);}
    loadRecords=async function(clientId){
      if(!alive||clientId!==selectedId)return;
      const current=++selection;list.replaceChildren(node('p','Carregando histórico…'));
      try{
        const data=await request(requestPath(clientId)+'?page='+page);
        if(!alive||clientId!==selectedId||current!==selection)return;
        const records=Array.isArray(data.items)?data.items:[];
        recordStats.replaceChildren(metric('Solicitações nesta página',records.length),
          metric('Aguardando',records.filter(r=>r.status==='pendente').length),
          metric('Recebidas',records.filter(r=>r.status==='enviado').length),
          metric('Concluídas',records.filter(r=>r.status==='concluido').length));
        list.replaceChildren();
        if(!records.length)list.append(node('p','Nenhuma solicitação encontrada nesta página.','cs-client-empty'));
        for(const item of records){
          const card=node('article',undefined,'cs-client-request');
          const meta=node('div',undefined,'cs-client-request-top');
          meta.append(node('strong',item.title),node('span',labels[item.status]||item.status,'cs-client-pill'));
          card.append(meta,node('p',[purposes[item.purpose]||item.purpose,item.dueDate&&'Prazo '+dateBR(item.dueDate)].filter(Boolean).join(' · '),'cs-client-request-meta'));
          if(item.description)card.append(node('p',item.description));
          if(item.responseFilename){
            const a=node('a','Baixar arquivo: '+item.responseFilename,'button button-quiet cs-client-download');
            a.href='/v1/platform'+requestPath(clientId)+'/'+encodeURIComponent(item.id)+'/file';
            card.append(a);
          }
          if(canReview){
            const actions=node('div',undefined,'cs-client-review');
            const select=optionSelect(labels);select.value=item.status;select.setAttribute('aria-label','Situação de '+item.title);
            const note=node('span','');note.setAttribute('role','status');
            const save=button('Salvar situação',async()=>{
              save.disabled=true;note.textContent='Atualizando…';
              try{
                await request(requestPath(clientId)+'/'+encodeURIComponent(item.id),{method:'PATCH',body:{status:select.value}});
                note.textContent='Situação salva.';
                await loadRecords(clientId);
              }catch(error){note.textContent=error.message||'Falha ao atualizar.';}
              finally{save.disabled=false;}
            });
            actions.append(select,save,note);card.append(actions);
          }
          list.append(card);
        }
        paging.replaceChildren();
        if(page>1)paging.append(button('Página anterior',()=>{page--;loadRecords(clientId);}));
        paging.append(node('span','Página '+page));
        if(data.hasMore)paging.append(button('Próxima página',()=>{page++;loadRecords(clientId);}));
      }catch(error){if(alive&&clientId===selectedId&&current===selection)list.replaceChildren(node('p',error.message||'Erro ao consultar documentos.','cs-client-warning'));}
    }
    // Histórico da empresa selecionada, sem expor documentos de outras carteiras.
    await loadRecordsForCurrent();
  }
  search.addEventListener('input',drawDirectory);status.addEventListener('change',drawDirectory);
  void loadDirectory();
  return ()=>{alive=false;selection++;root.replaceChildren();};
}
