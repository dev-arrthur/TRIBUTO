import { buildClientFeed, activeDocumentRequests, openGuides } from './client-feed.js';

const $ = id => document.getElementById(id);
const dateFormat = new Intl.DateTimeFormat('pt-BR', { day:'2-digit', month:'short', year:'numeric', timeZone:'America/Sao_Paulo' });
const departments = {sucesso:'Sucesso do Cliente',fiscal:'Fiscal',contabil:'Contábil',dp:'Departamento Pessoal'};
function el(tag, value='', klass='') {
  const e=document.createElement(tag);
  e.textContent=value;
  if(klass)e.className=klass;
  return e;
}
function ico(name) {
  const i=el('i','','bi bi-'+name);
  i.setAttribute('aria-hidden','true');return i;
}
function date(time) {return Number.isFinite(time) && time>0 ? dateFormat.format(new Date(time)) : 'Recente';}
function status(elm, value) {elm.textContent=value;}
function text(value, max=120) {return String(value ?? '').slice(0,max);}

export async function hydrateClientFeed({modules,request,isCurrent}) {
  const allowed = new Set((modules||[]).map(x=>x.id));
  const loaded = {};
  const errors = [];
  const tasks = ['financeiro','guias','documentos'].filter(id=>allowed.has(id)).map(async id=>{
    try { loaded[id]=(await request('modules/'+id)).data; }
    catch(error){errors.push(error);}
  });
  if(allowed.has('documentos'))tasks.push((async()=>{
    try{loaded.requests=await request('document-requests');}catch(error){errors.push(error);}
  })());
  tasks.push((async()=>{
    try{loaded.news=(await request('news')).items;}catch(error){errors.push(error);}
  })());
  await Promise.all(tasks);
  if(!isCurrent()) return;
  const items=buildClientFeed(loaded, Date.now());
  $('clientUpdatesCount').textContent = items.length
    ? items.length + (items.length === 1 ? ' atualização' : ' atualizações') : 'Sem novidades';
  $('clientFeedStatus').textContent = errors.length
    ? 'Parte das informações não pôde ser atualizada. Você pode abrir os serviços para tentar novamente.'
    : 'Registros recentes da sua empresa e notícias de fontes públicas (sem acesso a notas fiscais).';
  const filters=[...document.querySelectorAll('.client-feed-filter')];
  let selected='todos';
  function renderFilter() {
    filters.forEach(button=>{
      const active=button.dataset.feedFilter===selected;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    });
    const entries=items.filter(item=>selected==='todos'
      || item.category===selected
      || selected==='documentos' && item.category==='solicitacoes');
    const holder=$('clientFeedList');
    holder.replaceChildren();
    if(!entries.length){
      holder.append(el('p','Nenhuma atualização disponível para este filtro no momento.','client-feed-message'));
      return;
    }
    for(const item of entries.slice(0,16)) {
      const link=el('a','','client-feed-entry');
      link.href=item.href;
      if(item.external){link.target='_blank';link.rel='noopener noreferrer';}
      const symbol=el('span','','client-feed-entry-icon'+(item.isAttention?' is-attention':''));
      symbol.append(ico(item.icon));
      const content=el('span','','client-feed-entry-content');
      content.append(el('small',item.label.toLocaleUpperCase('pt-BR'),'client-feed-entry-meta'),
        el('strong',item.title),el('p',item.description));
      link.append(symbol,content,el('time',date(item.timestamp),'client-feed-entry-time'));
      holder.append(link);
    }
  }
  for(const button of filters)button.onclick=()=>{selected=button.dataset.feedFilter;renderFilter();};
  renderFilter();

  const guides=$('clientFeedGuides');
  guides.replaceChildren();
  $('clientFeedGuidesLink').hidden=!allowed.has('guias');
  if(!allowed.has('guias'))guides.append(el('p','O serviço de guias ainda não está habilitado para esta empresa.','client-feed-message'));
  else if(!loaded.guias)guides.append(el('p','Não foi possível carregar as guias.','client-feed-message'));
  else {
    const due=openGuides(loaded.guias);
    if(!due.length)guides.append(el('p','Nenhuma guia em aberto nos registros recentes.','client-feed-message'));
    for(const guide of due){
      const link=el('a','','client-rail-item');link.href='#modulo-guias';
      const mark=el('span','','client-rail-bullet');mark.append(ico('calculator'));
      const copy=el('span','','client-rail-item-copy');
      copy.append(el('strong',text(guide.title)));
      const statusLine=guide.dueDate?'Vencimento '+guide.dueDate.split('-').reverse().join('/'):'Vencimento não informado';
      copy.append(el('small',statusLine));
      if(guide.overdue)copy.append(el('span','Vencida','client-rail-chip is-overdue'));
      link.append(mark,copy);guides.append(link);
    }
  }

  const requests=$('clientFeedRequests');
  requests.replaceChildren();
  $('clientFeedRequestsLink').hidden=!allowed.has('documentos');
  if(!allowed.has('documentos'))requests.append(el('p','A seção Documentos ainda não está habilitada para sua empresa.','client-feed-message'));
  else if(!loaded.requests)requests.append(el('p','Não foi possível consultar os pedidos de documentos.','client-feed-message'));
  else {
    const records=activeDocumentRequests(loaded.requests);
    if(!records.length)requests.append(el('p','Nenhuma solicitação pendente nos registros recentes.','client-feed-message'));
    for(const item of records){
      const link=el('a','','client-rail-item');link.href='#modulo-documentos';
      const mark=el('span','','client-rail-bullet');mark.append(ico('folder2-open'));
      const copy=el('span','','client-rail-item-copy');
      copy.append(el('strong',text(item.title)),
        el('small',(departments[item.department]||'Maximum')+' · '+(item.purpose||'Continuidade')));
      const badge=el('span',item.status==='pendente'?'Envio solicitado':item.status==='enviado'?'Arquivo recebido':'Em análise',
        'client-rail-chip'+(item.status==='pendente'?' is-overdue':''));
      copy.append(badge);
      link.append(mark,copy);requests.append(link);
    }
  }

  const news=$('clientFeedNews');
  news.replaceChildren();
  if(!Array.isArray(loaded.news)||!loaded.news.length)news.append(el('p','Sem notícias recentes disponíveis das fontes oficiais.','client-feed-message'));
  else for(const item of loaded.news.slice(0,4)){
    const link=el('a','','client-rail-item');
    link.href=item.url;link.target='_blank';link.rel='noopener noreferrer';
    const symbol=el('span','','client-rail-bullet');symbol.append(ico('megaphone'));
    const copy=el('span','','client-rail-item-copy');
    copy.append(el('strong',text(item.title,160)),
      el('small',text(item.source,60)+' · '+date(Date.parse(item.publishedAt))));
    link.append(symbol,copy);news.append(link);
  }
}
