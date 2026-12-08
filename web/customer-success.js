const moduleId = 'sucesso-do-cliente';
const taskPath = '/work-items?module=' + moduleId;
const dossierPath = '/dossiers?sector=' + moduleId + '&limit=100';
function el(tag, label, className) {
  const element = document.createElement(tag);
  if (label != null) element.textContent = label;
  if (className) element.className = className;
  return element;
}
async function pages(request, path) {
  const items = [];
  let first;
  for (let page = 1; ; page++) {
    const result = await request(path + '&page=' + page);
    first ??= result;
    items.push(...result.items);
    if (!result.hasMore) return {items, people:first.assignees || []};
  }
}
const monthFormat = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo', year:'numeric',month:'2-digit'});
function chart(card, records, months, line) {
  const dates = line ? [] : records.map(item => new Date(item.createdAt)).filter(date => Number.isFinite(+date)).map(date => monthFormat.format(date));
  const values = months.map(month => line
    ? records.reduce((sum,row) => sum + (row.month <= month ? Number(row.registrations) : 0),0)
    : dates.filter(date => date === month).length);
  const max = Math.max(1, ...values);
  const ns = 'http://www.w3.org/2000/svg';
  function shape(tag, attrs, content) {
    const node = document.createElementNS(ns,tag);
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
    if (content != null) node.textContent = content;
    return node;
  }
  const width = line ? 850 : 480, height = 165;
  const svg = shape('svg',{viewBox:'0 0 '+width+' '+height,role:'img','aria-label':months.map((m,i)=>m+': '+values[i]).join(', ')});
  const x = i => 38 + i*(width-76)/5;
  const y = v => 128 - v/max*94;
  for (const level of [0,.5,1]) svg.append(shape('line',{x1:12,x2:width-12,y1:y(level*max),y2:y(level*max),class:'cs-gridline'}));
  if (line) svg.append(shape('polyline',{points:values.map((v,i)=>x(i)+','+y(v)).join(' '),fill:'none',stroke:'currentColor','stroke-width':3}));
  values.forEach((v,i)=>{
    svg.append(line ? shape('circle',{cx:x(i),cy:y(v),r:4,fill:'currentColor'}) :
      shape('rect',{x:x(i)-13,y:y(v),width:26,height:128-y(v),rx:4,fill:'currentColor'}));
    svg.append(shape('text',{x:x(i),y:y(v)-9,'text-anchor':'middle'},v),
      shape('text',{x:x(i),y:153,'text-anchor':'middle'},months[i].slice(5)+'/'+months[i].slice(2,4)));
  });
  card.append(svg);
}
export function mountSuccessOverview(root,{request,name,tasks,dossiers}) {
  const shell = el('div',null,'cs-overview');
  const grid = el('div',null,'cs-charts');
  // A central de documentos está na aba exclusiva Clientes.
  shell.append(el('h1','Olá, '+name+'!'),grid);
  root.append(shell);
  const [year,month] = monthFormat.format(new Date()).split('-').map(Number);
  const months = Array.from({length:6},(_,i)=>new Date(Date.UTC(year,month-6+i,15)).toISOString().slice(0,7));
  function panel(title,caption,load,line=false) {
    const card = el('article',null,'cs-chart'+(line?' wide':''));
    card.append(el('h2',title),el('p',caption));
    grid.append(card);
    const status = el('p','Carregando…');
    card.append(status);
    load().then(records=>{ status.remove(); chart(card,records,months,line); }).catch(()=>{status.textContent='Não foi possível carregar este gráfico.';});
  }
  if (tasks) panel('Tarefas criadas','Novas tarefas por mês',async()=>(await pages(request,taskPath)).items);
  if (dossiers) panel('Dossiês cadastrados','Novos protocolos por mês, incluindo arquivados',async()=>{
    const sets = await Promise.all([pages(request,dossierPath),pages(request,dossierPath+'&archived=1')]);
    return [...new Map(sets.flatMap(s=>s.items).map(item=>[item.id,item])).values()];
  });
  panel('Crescimento da carteira','Empresas cadastradas na Maximum · acumulado mensal',async()=>
    (await request('/sucesso-do-cliente/crescimento')).months,true);
}

/* Solicitações integradas ao APP Cliente: sem acesso ao gerenciamento tecnológico. */
function mountSuccessDocumentDesk(parent, request) {
  const area = el('section',null,'surface cs-docdesk');
  const head = el('div',null,'surface-header');
  const copy = el('div');copy.append(el('h2','Documentos do cliente'),el('p','Solicite documentos diretamente no aplicativo e acompanhe o envio de cada empresa.'));
  head.append(copy);
  area.append(head);
  const toolbar = el('div',null,'cs-docdesk-toolbar');
  const search = el('input');search.type='search';search.placeholder='Buscar por nome, código ou CNPJ';search.setAttribute('aria-label','Pesquisar empresas');
  const company = el('select');company.setAttribute('aria-label','Selecionar empresa');company.add(new Option('Selecione uma empresa',''));
  const refresh = el('button','Atualizar','button button-quiet');refresh.type='button';
  toolbar.append(search,company,refresh);area.append(toolbar);
  const info=el('p','Carregando empresas…','cs-docdesk-status');info.setAttribute('role','status');area.append(info);
  const content=el('div');area.append(content);
  // O topo permanece acima dos gráficos e das outras atividades do setor.
  parent.append(area);
  let companies=[], selected='', page=1, serial=0;
  const path=()=>'/clients/success/document-requests/'+encodeURIComponent(selected);
  function renderCompanies(){
    const query=search.value.toLocaleLowerCase('pt-BR').trim();
    company.replaceChildren(new Option('Selecione uma empresa',''));
    for(const item of companies.filter(c=>[c.name,c.document,c.code].some(v=>String(v||'').toLocaleLowerCase('pt-BR').includes(query)))){
      company.add(new Option([item.code,item.name].filter(Boolean).join(' — '),item.id));
    }
    if(companies.some(c=>c.id===selected && [c.name,c.document,c.code].some(v=>String(v||'').toLocaleLowerCase('pt-BR').includes(query))))company.value=selected;
    else { selected='';content.replaceChildren(); }
  }
  async function loadCompanies(){
    info.textContent='Carregando empresas…';
    try {
      const data=await request('/clients/success/document-requests');
      companies=Array.isArray(data.clients)?data.clients:[];
      renderCompanies();
      info.textContent=companies.length+' empresa(s) disponível(is) conforme suas permissões.';
    } catch(error){info.textContent=error.message||'Não foi possível consultar as empresas.';}
  }
  async function loadRequests(){
    if(!selected)return;
    const ticket=++serial;content.replaceChildren(el('p','Carregando solicitações…'));
    const current=companies.find(c=>c.id===selected);
    if(!current)return;
    const form=el('form',null,'cs-docdesk-form');
    form.append(el('h3','Nova solicitação de documentação'));
    const purpose=el('select');purpose.name='purpose';
    for(const [v,t] of Object.entries({abertura:'Abertura / onboarding',continuidade:'Documentação recorrente',regularizacao:'Regularização'}))purpose.add(new Option(t,v));
    const title=el('input');title.name='title';title.placeholder='Documento solicitado (ex.: contrato social)';title.maxLength=160;title.required=true;
    const description=el('textarea');description.name='description';description.placeholder='Orientações claras para o cliente: formato, período e informações necessárias';description.maxLength=1500;description.rows=3;
    const due=el('input');due.name='dueDate';due.type='date';
    const field=(label,control)=>{const wrapper=el('label',null,'cs-docdesk-field');wrapper.append(el('span',label),control);return wrapper;};
    const submit=el('button','Enviar ao aplicativo','button button-primary');submit.type='submit';
    const message=el('p','');message.setAttribute('role','status');
    form.append(field('Finalidade',purpose),field('Documento necessário',title),field('Orientações para o cliente',description),field('Prazo de envio',due),submit,message);
    if(!current.active||!current.documentsEnabled){
      form.replaceChildren(el('p','Para enviar solicitações, a empresa precisa estar ativa e com o módulo Documentos habilitado no APP Cliente.'));
    } else form.addEventListener('submit',async event=>{
      event.preventDefault();submit.disabled=true;message.textContent='Registrando solicitação…';
      try{
        const body={purpose:purpose.value,title:title.value.trim(),description:description.value.trim()};
        if(due.value)body.dueDate=due.value;
        await request(path(),{method:'POST',body});
        message.textContent='Solicitação enviada ao aplicativo.';
        await loadRequests();
      }catch(error){message.textContent=error.message||'Não foi possível criar a solicitação.';}
      finally{submit.disabled=false;}
    });
    const list=el('div',null,'cs-docdesk-list');
    content.replaceChildren(form,el('h3','Histórico de solicitações'),list);
    try{
      const result=await request(path()+'?page='+page);
      if(ticket!==serial)return;
      list.replaceChildren();
      const states={pendente:'Aguardando documento',enviado:'Recebido','em-analise':'Em análise',concluido:'Concluído'};
      if(!result.items?.length)list.append(el('p','Nenhuma solicitação nesta página.'));
      for(const item of result.items||[]){
        const card=el('article',null,'cs-docdesk-item');
        card.append(el('strong',item.title),el('p',[item.department,item.purpose,item.dueDate&&'Prazo: '+item.dueDate.split('-').reverse().join('/')].filter(Boolean).join(' · ')));
        if(item.description)card.append(el('p',item.description));
        if(item.responseFilename){
          const link=el('a','Baixar documento: '+item.responseFilename,'button button-quiet');
          link.href='/v1/platform'+path()+'/'+encodeURIComponent(item.id)+'/file';
          card.append(link);
        }
        const controls=el('div',null,'cs-docdesk-actions');
        const state=el('select');state.setAttribute('aria-label','Situação: '+item.title);
        for(const [value,label] of Object.entries(states))state.add(new Option(label,value));
        state.value=item.status;
        const save=el('button','Atualizar situação','button button-quiet');save.type='button';
        const feedback=el('span');feedback.setAttribute('role','status');
        save.onclick=async()=>{save.disabled=true;try{
          await request(path()+'/'+encodeURIComponent(item.id),{method:'PATCH',body:{status:state.value}});
          feedback.textContent='Atualizado.';
        }catch(error){feedback.textContent=error.message||'Erro ao atualizar.';}finally{save.disabled=false;}};
        controls.append(state,save,feedback);card.append(controls);list.append(card);
      }
      const pagination=el('div',null,'cs-docdesk-actions');
      if(page>1){const prev=el('button','Anterior','button button-quiet');prev.onclick=()=>{page--;loadRequests();};pagination.append(prev);}
      if(result.hasMore){const next=el('button','Próxima','button button-quiet');next.onclick=()=>{page++;loadRequests();};pagination.append(next);}
      list.append(pagination);
      info.textContent='Solicitações da empresa '+current.name+' · página '+page;
    }catch(error){if(ticket===serial)list.replaceChildren(el('p',error.message||'Falha ao carregar solicitações.'));}
  }
  company.onchange=()=>{selected=company.value;page=1;loadRequests();};
  search.oninput=renderCompanies;
  refresh.onclick=()=>selected?loadRequests():loadCompanies();
  void loadCompanies();
}
