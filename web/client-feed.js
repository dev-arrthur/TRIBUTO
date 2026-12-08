const DAY = 86400000;
const CATEGORY = {
  financeiro: { label:'Boletos', icon:'receipt', href:'#modulo-financeiro' },
  guias: { label:'Guias', icon:'calculator', href:'#modulo-guias' },
  documentos: { label:'Documentos', icon:'file-earmark', href:'#modulo-documentos' },
  solicitacoes: { label:'Documentos solicitados', icon:'folder2-open', href:'#modulo-documentos' },
};
const VALID_SECTORS = { sucesso:'Sucesso do Cliente',fiscal:'Fiscal',contabil:'Contábil',dp:'Departamento Pessoal' };

function isoTime(value) {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? time : 0;
}
function dueTime(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? isoTime(value + 'T12:00:00Z') : 0; }
function entry(category, id, title, description, time, extra = {}) {
  return { id: category + ':' + id, category, label:CATEGORY[category]?.label || category,
    icon:CATEGORY[category]?.icon || 'file-earmark', href:CATEGORY[category]?.href,
    title: String(title || 'Atualização').slice(0, 160),
    description: String(description || '').slice(0, 240),
    timestamp:time, ...extra };
}

/** Feed pessoal: estritamente baseado nos dados da empresa e nas notícias oficiais recebidas. */
export function buildClientFeed({financeiro, guias, documentos, requests, news} = {}, today = new Date()) {
  const now = typeof today === 'number' ? today : isoTime(today);
  const items = [];
  for (const [category, source] of [['financeiro',financeiro],['guias',guias]]) {
    for (const item of (Array.isArray(source?.items) ? source.items : []).slice(0,25)) {
      if (item.status === 'cancelado') continue;
      const due = dueTime(item.dueDate);
      const overdue = item.status === 'aberto' && due && due < now;
      items.push(entry(category,item.id,item.title || 'Cobrança',
        item.status === 'pago' ? 'Pagamento confirmado pela Maximum.'
          : overdue ? 'Vencido · ' + item.dueDate
            : item.status === 'aberto' ? 'Em aberto' + (item.dueDate ? ' · Vencimento ' + item.dueDate : '')
              : 'Atualização de situação',
        isoTime(item.createdAt) || due,
        { status: item.status === 'pago' ? 'pago' : overdue ? 'vencido' : item.status, isAttention: Boolean(overdue) }));
    }
  }
  for (const item of (Array.isArray(documentos?.items) ? documentos.items : []).slice(0,25)) {
    if (item.origin !== 'maximum') continue;
    items.push(entry('documentos',item.id,item.title,'Documento disponibilizado pela Maximum',
      isoTime(item.createdAt),{status:'disponivel'}));
  }
  for (const item of (Array.isArray(requests?.items) ? requests.items : []).slice(0,25)) {
    const sector = VALID_SECTORS[item.department] || 'Maximum';
    const purpose = { abertura:'Abertura',continuidade:'Continuidade',regularizacao:'Regularização' }[item.purpose] || '';
    const label = [sector,purpose].filter(Boolean).join(' · ');
    items.push(entry('solicitacoes',item.id,item.title,
      label + (item.status === 'pendente' ? ' · Envio solicitado' : ' · ' + (item.status || 'Em acompanhamento')),
      isoTime(item.updatedAt) || isoTime(item.createdAt), {status:item.status, isAttention:item.status === 'pendente'}));
  }
  for (const article of (Array.isArray(news) ? news : []).slice(0, 12)) {
    if (typeof article.url !== 'string' || typeof article.title !== 'string') continue;
    let url; try { url = new URL(article.url); } catch { continue; }
    if (url.protocol !== 'https:' || !['www.gov.br','agenciabrasil.ebc.com.br'].includes(url.hostname)) continue;
    items.push({
      id:'news:' + url.href, category:'noticias', label:article.category || 'Notícias',
      icon:'megaphone', title:article.title, description:article.source || 'Fonte oficial',
      href:url.href, timestamp:isoTime(article.publishedAt), status:'noticia', external:true,
    });
  }
  return items.filter(item=>item.timestamp > 0)
    .filter((item,i,all)=>all.findIndex(other=>other.id===item.id)===i)
    .sort((a,b)=>b.timestamp-a.timestamp)
    .slice(0,50);
}
export function activeDocumentRequests(requests) {
  return (Array.isArray(requests?.items)?requests.items:[])
    .filter(item=>['pendente','correcao-solicitada','enviado','aguardando-aprovacao','recebido','em-analise'].includes(item.status)).slice(0,5);
}
export function openGuides(guides, today = new Date()) {
  const now = typeof today === 'number' ? today : isoTime(today);
  return (Array.isArray(guides?.items)?guides.items:[])
    .filter(item=>item.status==='aberto')
    .map(item=>({...item, overdue: Boolean(dueTime(item.dueDate) && dueTime(item.dueDate)<now)}))
    .sort((a,b)=>(dueTime(a.dueDate)||Infinity)-(dueTime(b.dueDate)||Infinity)).slice(0,5);
}
