/* Carteira de Clientes — Sucesso do Cliente. Nenhum dado sensível é persistido no navegador. */
const BASE = '/clients/success/document-requests';
const STATES = Object.freeze({
  pendente:'Aguardando envio',
  enviado:'Enviado pelo cliente',
  'aguardando-aprovacao':'Aguardando aprovação',
  'correcao-solicitada':'Correção solicitada',
  recebido:'Recebido pela equipe',
  'em-analise':'Em análise',
  concluido:'Concluído',
});
const PURPOSES = Object.freeze({
  abertura:'Integração / abertura',
  continuidade:'Documentação recorrente',
  regularizacao:'Regularização',
});
const MODELS = Object.freeze([
  'Contrato social atualizado',
  'Comprovante de endereço da empresa',
  'Documento de identificação do responsável',
  'Procuração atualizada',
]);
const LIMIT_MS = 15000;
const MORE_DIRECTORY = 70;

function el(tag, cls = '', text) {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (text !== undefined) item.textContent = text;
  return item;
}
function icon(name) {
  const item = el('i', 'bi bi-' + name);
  item.setAttribute('aria-hidden','true');
  return item;
}
function act(label, onClick, cls = 'button button-quiet') {
  const b = el('button',cls,label);
  b.type = 'button';
  if (onClick) b.addEventListener('click',onClick);
  return b;
}
function label(name, control) {
  const item=el('label','cs-v3-label');
  item.append(el('span','',name),control);
  return item;
}
function select(choices, value) {
  const item=el('select');
  for (const [key,name] of Object.entries(choices)) item.add(new Option(name,key));
  if (value !== undefined) item.value=value;
  return item;
}
function dateBR(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('/') : '';
}
function ptDateTime(value) {
  const date=new Date(value || '');
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(date) : '';
}
function localDay() {
  return new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/Sao_Paulo'}).format(new Date());
}
function normalized(value) {
  return String(value == null ? '' : value).toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
}
function message(target, content, type = '', retry) {
  const panel=el('div','cs-v3-feedback'+(type ? ' is-'+type : ''));
  panel.setAttribute('role',type==='error'?'alert':'status');
  panel.append(icon(type==='error'?'exclamation-triangle':type==='success'?'check-circle':'info-circle'),
    el('span','',content));
  if (retry) panel.append(act('Tentar novamente', retry));
  target.replaceChildren(panel);
}
function stat(name,value,subtitle,iconName) {
  const card=el('div','cs-v3-stat');
  card.append(icon(iconName),el('strong','',String(value)),el('span','',name));
  if(subtitle)card.append(el('small','',subtitle));
  return card;
}
function placeholder(target,lines=3) {
  const loading=el('div','cs-v3-skeletons');
  loading.setAttribute('aria-label','Carregando dados');
  for(let i=0;i<lines;i++)loading.append(el('div','cs-v3-skeleton'));
  target.replaceChildren(loading);
}
function companyPath(id) { return BASE+'/'+encodeURIComponent(id); }
function isOverdue(row) {
  return Boolean(row.dueDate && row.status!=='concluido' && row.dueDate<localDay());
}

export function mountSuccessClients(root,{request,canCreate=false,canReview=false}={}) {
  let alive=true;
  let companies=[],currentId=null,chosen=null,visibleLimit=MORE_DIRECTORY;
  let directoryVersion=0,companyVersion=0,historyVersion=0,summaryVersion=0;
  let currentPage=1,currentStatus='todos';
  const controllers=new Set();

  async function load(path,options={},timeoutMs=LIMIT_MS) {
    const controller=new AbortController();
    controllers.add(controller);
    let expired=false;
    const timeout=setTimeout(()=>{expired=true;controller.abort();},timeoutMs);
    try {
      return await request(path,{...options,signal:controller.signal});
    } catch(error) {
      if(expired)throw Error('A consulta excedeu o tempo de resposta. Tente novamente.');
      if(controller.signal.aborted)throw Error('Consulta interrompida.');
      throw error;
    } finally {
      clearTimeout(timeout);
      controllers.delete(controller);
    }
  }
  const shell=el('section','cs-v3');
  const hero=el('header','cs-v3-hero');
  const heroLeft=el('div','cs-v3-hero-text');
  const eyebrow=el('span','cs-v3-eyebrow','MAXIMUM · SUCESSO DO CLIENTE');
  const heading=el('h1','','Central de Clientes');
  const headingDesc=el('p','','Acompanhe sua carteira, solicite documentos no aplicativo e resolva pendências por empresa.');
  heroLeft.append(eyebrow,heading,headingDesc);
  const heroIcon=el('div','cs-v3-hero-icon');heroIcon.append(icon('people-fill'));
  const heroActions=el('div','cs-v3-hero-actions');
  const refresh=act('Atualizar carteira',()=>void refreshDirectory(),'button cs-v3-hero-btn');
  refresh.prepend(icon('arrow-clockwise'));
  heroActions.append(refresh);
  hero.append(heroLeft,heroIcon,heroActions);shell.append(hero);

  const metrics=el('div','cs-v3-kpis');
  shell.append(metrics);
  const notice=el('div','cs-v3-notice');notice.setAttribute('aria-live','polite');shell.append(notice);
  const layout=el('div','cs-v3-layout');
  const directory=el('aside','cs-v3-directory');
  const directoryHeading=el('div','cs-v3-aside-heading');
  directoryHeading.append(el('h2','','Sua carteira'),el('span','cs-v3-count','—'));
  const search=el('input');search.type='search';search.placeholder='Buscar empresa, código ou CNPJ…';
  search.setAttribute('aria-label','Buscar empresas');
  const filter=select({todos:'Todas as empresas',ativas:'Empresas ativas',inativas:'Empresas inativas'});
  filter.setAttribute('aria-label','Filtrar empresas');
  const companyList=el('div','cs-v3-company-list');
  const moreHolder=el('div','cs-v3-more');
  directory.append(directoryHeading,search,filter,companyList,moreHolder);
  const detail=el('section','cs-v3-detail');
  layout.append(directory,detail);shell.append(layout);
  root.replaceChildren(shell);
  const requestDialog=el('dialog','cs-v4-dialog');
  requestDialog.setAttribute('aria-label','Detalhes da solicitação de documentos');
  requestDialog.hidden=true;
  shell.append(requestDialog);
  let dialogVersion=0;
  function closeRequestDialog() {
    dialogVersion++;
    if(requestDialog.open && typeof requestDialog.close==='function')requestDialog.close();
    requestDialog.hidden=true;
  }
  requestDialog.addEventListener('close',()=>{requestDialog.hidden=true;dialogVersion++;});
  requestDialog.addEventListener('click',event=>{
    if(event.target===requestDialog)closeRequestDialog();
  });

  function drawKpis() {
    const active=companies.filter(c=>c.active).length;
    metrics.replaceChildren(
      stat('Empresas na carteira',companies.length,'Acesso autorizado','buildings'),
      stat('Empresas ativas',active,'Disponíveis para atendimento','check2-circle'),
      stat('Cadastros inativos',companies.length-active,'Exigem reativação','pause-circle'),
    );
    directoryHeading.querySelector('.cs-v3-count').textContent=String(companies.length);
  }
  function drawDirectory() {
    if(!alive)return;
    const term=normalized(search.value),filterValue=filter.value;
    const matches=companies.filter(c=>[c.name,c.code,c.document].some(v=>normalized(v).includes(term)))
      .filter(c=>filterValue==='todos'||(filterValue==='ativas'?c.active:!c.active));
    companyList.replaceChildren();
    if(!matches.length) {
      companyList.append(el('p','cs-v3-empty','Nenhuma empresa encontrada. Ajuste a busca ou os filtros.'));
    }
    for(const company of matches.slice(0,visibleLimit)) {
      const btn=act('',()=>void openCompany(company.id),'cs-v3-company'+(currentId===company.id?' is-active':''));
      btn.setAttribute('aria-pressed',String(currentId===company.id));
      const avatar=el('span','cs-v3-avatar',(company.name||'E').trim().charAt(0).toUpperCase());
      const info=el('span','cs-v3-company-copy');
      info.append(el('strong','',company.name||'Empresa sem nome'),
        el('small','',[company.code&&'Código '+company.code,company.document].filter(Boolean).join(' · ')));
      const pill=el('span','cs-v3-company-state'+(company.active?' is-enabled':''),
        company.active?'Ativa':'Inativa');
      btn.append(avatar,info,pill);companyList.append(btn);
    }
    moreHolder.replaceChildren();
    if(matches.length>visibleLimit) {
      const more=act('Mostrar mais '+Math.min(MORE_DIRECTORY,matches.length-visibleLimit)+' empresas',
        ()=>{visibleLimit+=MORE_DIRECTORY;drawDirectory();});
      moreHolder.append(more);
    }
  }

  function detailHeader(company) {
    const head=el('div','cs-v3-detail-header');
    const title=el('div');
    title.append(el('span','cs-v3-mini','FICHA DO CLIENTE'),
      el('h2','',company.name||'Empresa'),
      el('p','',[company.code&&'Código '+company.code,company.document].filter(Boolean).join(' · ')));
    const flag=el('span','cs-v3-badge'+(company.active?' is-live':''),company.active?'Empresa ativa':'Empresa inativa');
    head.append(title,flag);
    return head;
  }
  function renderForm(company,profile,container,version) {
    const form=el('form','cs-v3-form');
    const heading=el('div','cs-v3-form-title');
    heading.append(icon('file-earmark-arrow-up'),el('div','',''));
    heading.lastChild.append(el('h3','','Nova solicitação'),el('p','','O cliente visualizará o pedido na área de Documentos do aplicativo.'));
    form.append(heading);
    if(!canCreate) {
      message(container,'Seu perfil tem acesso de consulta, mas não de criação de solicitações.');return;
    }
    if(!profile?.active||!profile?.documentsEnabled) {
      message(container,profile?.active
        ? 'O módulo Documentos ainda não está habilitado no aplicativo desta empresa. Solicite a ativação ao administrador.'
        : 'É necessário ativar a empresa e habilitar Documentos no aplicativo antes de solicitar arquivos.','error');
      return;
    }
    const model=select({'':'Comece do zero',...Object.fromEntries(MODELS.map(x=>[x,x]))});
    model.setAttribute('aria-label','Modelo de documento');
    const purpose=select(PURPOSES,'continuidade');
    const titleInput=el('input');titleInput.type='text';titleInput.required=true;titleInput.maxLength=160;
    titleInput.placeholder='Ex.: Contrato social atualizado';
    const instructions=el('textarea');instructions.rows=3;instructions.maxLength=1500;
    instructions.placeholder='Descreva o documento, o período e as orientações necessárias.';
    const due=el('input');due.type='date';due.min=localDay();
    model.addEventListener('change',()=>{if(model.value){titleInput.value=model.value;titleInput.focus();}});
    const fields=el('div','cs-v3-fields');
    fields.append(label('Modelo rápido',model),label('Finalidade',purpose),
      label('Documento solicitado',titleInput),label('Orientações para envio',instructions),
      label('Prazo de entrega (opcional)',due));
    const footer=el('div','cs-v3-form-footer');
    const submit=el('button','Enviar para o aplicativo','button button-primary');submit.type='submit';
    submit.prepend(icon('send'));
    const hint=el('small','','O cliente pode enviar PDF, imagens ou planilhas de até 2 MB.');
    footer.append(hint,submit);form.append(fields,footer);
    const feedback=el('div');feedback.setAttribute('aria-live','polite');form.append(feedback);
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(submit.disabled||!alive||version!==companyVersion)return;
      const text=titleInput.value.trim();
      if(!text) {message(feedback,'Informe o nome do documento.','error');return;}
      submit.disabled=true;
      message(feedback,'Registrando a solicitação no aplicativo…');
      try {
        const body={title:text,purpose:purpose.value,description:instructions.value.trim()};
        if(due.value)body.dueDate=due.value;
        await load(companyPath(company.id),{method:'POST',body});
        if(!alive||version!==companyVersion)return;
        message(feedback,'Solicitação enviada com sucesso ao aplicativo.','success');
        titleInput.value='';instructions.value='';due.value='';model.value='';
        currentPage=1;
        void loadSummary(company,version);
        void loadHistory(company,version);
      } catch(error) {
        if(alive&&version===companyVersion)message(feedback,error.message||'Falha ao registrar o pedido.','error');
      } finally {submit.disabled=false;}
    });
    container.replaceChildren(form);
  }
  async function loadProfile(company,version,container) {
    placeholder(container,2);
    try {
      const response=await load(companyPath(company.id)+'/profile');
      if(!alive||version!==companyVersion)return;
      const profile=response?.client;
      if(!profile||profile.id!==company.id)throw Error('Os dados desta empresa não estão disponíveis.');
      chosen=profile;
      renderForm(company,profile,container,version);
    } catch(error) {
      if(!alive||version!==companyVersion)return;
      message(container,error.message||'Erro ao verificar o aplicativo da empresa.','error',
        ()=>void loadProfile(company,version,container));
    }
  }
  async function loadSummary(company,version) {
    const holder=detail.querySelector('.cs-v3-company-kpis');
    if(!holder)return;
    placeholder(holder,1);
    const seq=++summaryVersion;
    try {
      const values=await load(companyPath(company.id)+'/summary');
      if(!alive||version!==companyVersion||seq!==summaryVersion)return;
      holder.replaceChildren(
        stat('Total de pedidos',Number(values.total)||0,'Histórico registrado','files'),
        stat('Aguardando envio',Number(values.pending)||0,'Ação do cliente','hourglass-split'),
        stat('Aguardando aprovação',Number(values.received)||0,'Documentos enviados','inbox'),
        stat('Em análise',Number(values.reviewing)||0,'Equipe Maximum','search'),
        stat('Concluídos',Number(values.completed)||0,'Documentos finalizados','check-circle'),
        stat('Fora do prazo',Number(values.overdue)||0,'Ainda não concluídos','exclamation-circle'),
      );
    } catch(error) {
      if(alive&&version===companyVersion&&seq===summaryVersion)
        message(holder,error.message||'Falha ao consultar os indicadores.','error',
          ()=>void loadSummary(company,version));
    }
  }

  function documentPreview(company,item) {
    if(!item.responseFilename)return el('p','cs-v4-no-document',
      'Ainda não existe arquivo anexado a esta solicitação. Você pode registrar o recebimento por outro canal, com uma observação.');
    const result=el('section','cs-v4-file');
    const title=el('div','cs-v4-file-title');
    title.append(icon('file-earmark-check'),el('strong','',item.responseFilename));
    if(item.responseSize)title.append(el('small','',Math.round(item.responseSize/1024)+' KB'));
    const base='/v1/platform'+companyPath(company.id)+'/'+encodeURIComponent(item.id);
    const actions=el('div','cs-v4-file-actions');
    const download=el('a','button button-quiet','Baixar documento');
    download.href=base+'/file';
    download.prepend(icon('download'));
    actions.append(download);
    const extension=item.responseFilename.split('.').at(-1).toLowerCase();
    if(['png','jpg','jpeg','webp','pdf','txt','csv'].includes(extension)){
      const preview=el('div','cs-v4-preview');
      if(['pdf','txt','csv'].includes(extension)){
        const pdf=el('iframe');
        pdf.src=base+'/preview';pdf.title='Visualização do PDF enviado';
        pdf.loading='lazy';pdf.referrerPolicy='no-referrer';
        preview.append(pdf);
      }else{
        const img=el('img');img.src=base+'/preview';
        img.alt='Imagem enviada para '+item.title;img.loading='lazy';
        preview.append(img);
      }
      const open=el('a','button button-quiet','Abrir em nova guia');
      open.href=base+'/preview';open.target='_blank';open.rel='noopener noreferrer';
      actions.append(open);
      result.append(preview);
    }else{
      result.append(el('p','cs-v4-file-warning','Visualização interna disponível para PDF e imagens. Este formato está disponível para download.'));
    }
    result.prepend(title,actions);
    return result;
  }

  async function openRequest(company,item,version) {
    if(!alive||version!==companyVersion)return;
    const serial=++dialogVersion;
    requestDialog.hidden=false;
    const header=el('header','cs-v4-dialog-header');
    const subtitle=el('span','cs-v3-mini','SOLICITAÇÃO DE DOCUMENTAÇÃO');
    const top=el('div','cs-v4-dialog-title');
    top.append(el('h2','',item.title),el('p','',company.name));
    const close=act('Fechar',()=>closeRequestDialog(),'button button-quiet');
    close.setAttribute('aria-label','Fechar detalhes da solicitação');
    header.append(subtitle,top,close);
    const body=el('div','cs-v4-dialog-body');
    placeholder(body,3);
    requestDialog.replaceChildren(header,body);
    if(typeof requestDialog.showModal==='function' && !requestDialog.open) requestDialog.showModal();
    else requestDialog.hidden=false;
    try{
      const data=await load(companyPath(company.id)+'/'+encodeURIComponent(item.id));
      if(!alive||version!==companyVersion||serial!==dialogVersion)return;
      if(!data?.item)throw Error('Não foi possível abrir esta solicitação.');
      const record=data.item;
      body.replaceChildren();
      const metadata=el('div','cs-v4-metadata');
      for(const [title,text] of [
        ['Situação',STATES[record.status]||record.status],
        ['Finalidade',PURPOSES[record.purpose]||'Documentação'],
        ['Prazo',record.dueDate?dateBR(record.dueDate):'Sem prazo'],
        ['Solicitada em',ptDateTime(record.createdAt)||'—']
      ]){
        const row=el('div');
        row.append(el('small','',title),el('strong','',text));
        metadata.append(row);
      }
      body.append(metadata);
      if(record.description){
        const note=el('section','cs-v4-instructions');
        note.append(el('h3','','Orientações enviadas ao cliente'),el('p','',record.description));
        body.append(note);
      }
      body.append(documentPreview(company,record));
      if(Array.isArray(data.versions)&&data.versions.length) {
        const versions=el('section','cs-v4-versions');
        versions.append(el('h3','','Versões do documento'));
        const list=el('div','cs-v4-versions-list');
        for(const file of data.versions){
          const entry=el('div','cs-v4-version');
          entry.append(el('strong','','Versão '+file.version+' · '+file.name),
            el('small','',file.size?Math.ceil(file.size/1024)+' KB':''));
          const url='/v1/platform'+companyPath(company.id)+'/'+encodeURIComponent(item.id)
            +'/versions/'+encodeURIComponent(file.id);
          const download=el('a','Baixar','button button-quiet');
          download.href=url+'/file';
          entry.append(download);
          if(/\.(pdf|png|jpg|jpeg|webp|txt|csv)$/i.test(file.name)){
            const view=el('a','Visualizar','button button-quiet');
            view.href=url+'/preview';view.target='_blank';view.rel='noopener noreferrer';
            entry.append(view);
          }
          list.append(entry);
        }
        versions.append(list);body.append(versions);
      }
      if(record.status==='correcao-solicitada' && record.correctionNote){
        const feedback=el('section','cs-v4-instructions');
        feedback.append(el('h3','','Correção solicitada'),el('p','',record.correctionNote));
        body.append(feedback);
      }
      if(canReview){
        const control=el('form','cs-v4-status-form');
        control.append(el('h3','','Registrar atendimento e recebimento'));
        const state=select({
          pendente:'Aguardando envio',
          enviado:'Arquivo enviado pelo cliente (legado)',
          'aguardando-aprovacao':'Aguardando aprovação do time',
          'correcao-solicitada':'Correção solicitada · reenviar documento',
          recebido:'Recebido pela equipe (inclusive por outro canal)',
          'em-analise':'Em análise',
          concluido:'Concluído'
        },record.status);
        const notes=el('textarea');notes.rows=2;notes.maxLength=500;
        notes.placeholder='Ex.: documento legível e completo; ou explique exatamente o que precisa ser corrigido…';
        const notice=el('p','cs-v4-status-feedback');
        notice.setAttribute('role','status');
        const save=el('button','Salvar situação','button button-primary');
        save.type='submit';
        control.append(label('Situação do documento',state),
          label('Observação para o histórico (opcional)',notes),save,notice);
        const quick=el('div','cs-v4-quick-actions');
        const mark=act('Marcar como recebido',()=>{
          state.value='recebido';
          notes.focus();
          notice.textContent='Confirme o recebimento e registre a origem do documento, se necessário.';
        });
        mark.prepend(icon('check2-circle'));
        quick.append(mark);
        const approve=act('Aprovar documento',()=>{
          state.value='concluido';
          notes.required=false;
          notice.textContent='Confirme a aprovação e conclusão deste pedido.';
        });
        approve.prepend(icon('patch-check'));quick.append(approve);
        const correct=act('Pedir nova versão',()=>{
          state.value='correcao-solicitada';
          notes.required=true;notes.focus();
          notice.textContent='Explique exatamente o motivo do reenvio. O cliente verá a justificativa no aplicativo.';
        });
        correct.prepend(icon('arrow-repeat'));quick.append(correct);
        const repeat=act('Cobrar novamente',()=>{
          state.value='pendente';
          notes.required=false;
          if(!notes.value.trim())notes.value='A Maximum reforça a solicitação deste documento. Por favor, envie uma nova versão.';
          notice.textContent='Este pedido aparecerá novamente entre as pendências do aplicativo, com histórico preservado.';
        });
        repeat.prepend(icon('bell'));quick.append(repeat);
        state.addEventListener('change',()=>{notes.required=state.value==='correcao-solicitada';});
        control.insertBefore(quick,control.lastChild.previousSibling);
        control.addEventListener('submit',async event=>{
          event.preventDefault();
          if(save.disabled||serial!==dialogVersion)return;
          if(state.value==='correcao-solicitada'&&!notes.value.trim()){
            notes.required=true;notice.textContent='Informe ao cliente o motivo para reenviar o documento.';
            notes.focus();return;
          }
          save.disabled=true;notice.textContent='Salvando atendimento…';
          try{
            const body={status:state.value,note:notes.value.trim()};
            await load(companyPath(company.id)+'/'+encodeURIComponent(item.id),{method:'PATCH',body});
            if(!alive||version!==companyVersion||serial!==dialogVersion)return;
            closeRequestDialog();
            void loadSummary(company,version);
            void loadHistory(company,version);
          }catch(error){
            if(serial===dialogVersion)notice.textContent=error.message||'Não foi possível salvar a situação.';
          }finally{save.disabled=false;}
        });
        body.append(control);
      }
      const history=el('section','cs-v4-timeline');
      history.append(el('h3','','Histórico de movimentações'));
      const events=Array.isArray(data.history)?data.history:[];
      if(!events.length){
        history.append(el('p','cs-v4-no-document','Esta solicitação foi criada antes do registro detalhado de movimentações.'));
      }
      for(const event of events){
        const entry=el('div','cs-v4-event');
        entry.append(el('span','cs-v4-event-dot'));
        const content=el('div');
        content.append(el('strong','',
          ({criado:'Solicitação criada',arquivo:'Nova versão enviada pelo cliente',situacao:'Situação atualizada'}[event.kind]||'Atualização')+
          (event.status?' · '+(STATES[event.status]||event.status):'')));
        content.append(el('small','',ptDateTime(event.createdAt)+' · '+(event.actorType==='cliente'?'Cliente':'Equipe Maximum')));
        if(event.note)content.append(el('p','',event.note));
        entry.append(content);
        history.append(entry);
      }
      body.append(history);
    }catch(error){
      if(!alive||version!==companyVersion||serial!==dialogVersion)return;
      message(body,error.message||'Erro ao abrir a solicitação.','error',
        ()=>void openRequest(company,item,version));
    }
  }

  function createRequestCard(company,item,version) {
    const card=el('article','cs-v3-request');
    const top=el('div','cs-v3-request-top');
    const main=el('div');
    main.append(el('strong','',item.title||'Documento solicitado'),
      el('small','',[PURPOSES[item.purpose]||'Documentação',
        item.createdAt&&'Solicitado '+ptDateTime(item.createdAt)].filter(Boolean).join(' · ')));
    const status=el('span','cs-v3-state is-'+(item.status||'pendente'),STATES[item.status]||'Pendente');
    top.append(main,status);card.append(top);
    if(item.description)card.append(el('p','cs-v3-instructions',item.description));
    const meta=el('div','cs-v3-request-meta');
    if(item.dueDate) {
      const date=el('span',isOverdue(item)?'is-overdue':'',
        (isOverdue(item)?'Prazo vencido: ':'Prazo: ')+dateBR(item.dueDate));
      date.prepend(icon('calendar-event'));meta.append(date);
    }
    if(item.updatedAt)meta.append(el('span','','Atualizado '+ptDateTime(item.updatedAt)));
    card.append(meta);
    const controls=el('div','cs-v3-review');
    const open=act('Abrir solicitação',()=>void openRequest(company,item,version),'button button-primary');
    open.prepend(icon('box-arrow-up-right'));
    controls.append(open);
    if(item.responseFilename){
      const link=el('a','button button-quiet cs-v3-download','Baixar arquivo');
      link.href='/v1/platform'+companyPath(company.id)+'/'+encodeURIComponent(item.id)+'/file';
      link.prepend(icon('download'));controls.append(link);
    }
    if(canReview && ['pendente','enviado','aguardando-aprovacao','recebido','em-analise','correcao-solicitada'].includes(item.status)){
      const receipt=act('Registrar recebimento',()=>void openRequest(company,item,version));
      receipt.prepend(icon('check2-circle'));controls.append(receipt);
    }
    card.append(controls);
    return card;
  }
  async function loadHistory(company,version) {
    const list=detail.querySelector('.cs-v3-history-list');
    const pager=detail.querySelector('.cs-v3-history-pager');
    if(!list||!pager)return;
    const seq=++historyVersion;
    placeholder(list,3);pager.replaceChildren();
    const suffix='?page='+currentPage+(currentStatus==='todos'?'':'&status='+encodeURIComponent(currentStatus));
    try {
      const data=await load(companyPath(company.id)+suffix);
      if(!alive||version!==companyVersion||seq!==historyVersion)return;
      if(!Array.isArray(data.items))throw Error('Resposta inesperada do servidor ao consultar documentos.');
      list.replaceChildren();
      if(!data.items.length)message(list,'Não existem solicitações para esta situação.');
      for(const item of data.items)list.append(createRequestCard(company,item,version));
      if(currentPage>1) pager.append(act('Anterior',()=>{currentPage--;void loadHistory(company,version);}));
      pager.append(el('span','','Página '+currentPage));
      if(data.hasMore) pager.append(act('Próxima',()=>{currentPage++;void loadHistory(company,version);}));
    } catch(error) {
      if(alive&&version===companyVersion&&seq===historyVersion)
        message(list,error.message||'Falha ao consultar solicitações.','error',
          ()=>void loadHistory(company,version));
    }
  }
  async function openCompany(id) {
    const company=companies.find(c=>c.id===id);
    if(!company||!alive)return;
    closeRequestDialog();
    currentId=id;chosen=null;currentPage=1;currentStatus='todos';
    const version=++companyVersion;
    drawDirectory();
    detail.replaceChildren(detailHeader(company));
    const companyKpis=el('div','cs-v3-company-kpis');
    detail.append(companyKpis);
    const split=el('div','cs-v3-workspace');
    const formPanel=el('section','cs-v3-panel');
    const historyPanel=el('section','cs-v3-panel');
    const formSlot=el('div');
    formPanel.append(formSlot);
    const historyHead=el('div','cs-v3-history-heading');
    const h=el('div');h.append(el('h3','','Histórico de solicitações'),el('small','','Arquivos e andamento do atendimento'));
    const filterStatus=select({todos:'Todas as situações',...STATES},'todos');
    filterStatus.setAttribute('aria-label','Filtrar situação dos documentos');
    filterStatus.addEventListener('change',()=>{
      currentStatus=filterStatus.value;currentPage=1;void loadHistory(company,version);
    });
    const reload=act('Atualizar',()=>{void loadSummary(company,version);void loadHistory(company,version);});
    historyHead.append(h,filterStatus,reload);
    const historyList=el('div','cs-v3-history-list');
    const historyPager=el('div','cs-v3-history-pager');
    historyPanel.append(historyHead,historyList,historyPager);
    split.append(formPanel,historyPanel);detail.append(split);
    void loadProfile(company,version,formSlot);
    void loadSummary(company,version);
    void loadHistory(company,version);
  }
  async function refreshDirectory() {
    const version=++directoryVersion;
    refresh.disabled=true;
    message(notice,'Consultando a carteira autorizada…');
    placeholder(companyList,5);
    try {
      const data=await load(BASE);
      if(!alive||version!==directoryVersion)return;
      if(!Array.isArray(data.clients))throw Error('O servidor não retornou uma lista válida de empresas.');
      companies=data.clients;
      drawKpis();drawDirectory();
      notice.replaceChildren();
      if(!companies.length) {
        message(detail,'Nenhuma empresa disponível para seu perfil. Verifique o acesso à carteira.');
        return;
      }
      const id=companies.some(c=>c.id===currentId)?currentId:companies[0].id;
      void openCompany(id);
    } catch(error) {
      if(!alive||version!==directoryVersion)return;
      message(notice,error.message||'Falha ao carregar a carteira.','error',()=>void refreshDirectory());
      companyList.replaceChildren(el('p','cs-v3-empty',
        'A lista não pôde ser carregada. Use Tentar novamente acima.'));
      if(!companies.length)message(detail,'Aguardando acesso à lista de empresas.');
    } finally {if(alive&&version===directoryVersion)refresh.disabled=false;}
  }
  search.addEventListener('input',()=>{visibleLimit=MORE_DIRECTORY;drawDirectory();});
  filter.addEventListener('change',()=>{visibleLimit=MORE_DIRECTORY;drawDirectory();});
  drawKpis();
  message(detail,'Selecione uma empresa na carteira para acompanhar seus documentos.');
  void refreshDirectory();
  return () => {
    closeRequestDialog();
    alive=false;
    companyVersion++;directoryVersion++;historyVersion++;summaryVersion++;
    for(const controller of controllers)controller.abort();
    controllers.clear();
    if(root.contains(shell))root.replaceChildren();
  };
}
