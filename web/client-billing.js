import { clientResourceUrl } from './client-session-context.js';
const money = new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' });
function el(tag,text='',klass='') { const node=document.createElement(tag);node.textContent=text;node.className=klass;return node; }
function icon(name){const i=el('i','','bi bi-'+name);i.setAttribute('aria-hidden','true');return i;}
const PAYMENT_STATES={aberto:'Em aberto',pago:'Pago',cancelado:'Cancelado'};
export function billingStatus(item,today=new Date()){
  if(item.status==='pago')return {value:'pago',label:'Pago'};
  if(item.status==='cancelado')return {value:'cancelado',label:'Cancelado'};
  const due=typeof item.dueDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(item.dueDate)
    ? Date.parse(item.dueDate+'T12:00:00Z') : NaN;
  const now = typeof today==='string' ? Date.parse(today+'T12:00:00Z') : (() => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US',{
      timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',
    }).formatToParts(today).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));
    return Date.parse([parts.year,parts.month,parts.day].join('-')+'T12:00:00Z');
  })();
  if(item.status==='aberto'&&Number.isFinite(due)&&Number.isFinite(now)&&due<now)return {value:'vencido',label:'Vencido'};
  return {value:'aberto',label:PAYMENT_STATES[item.status]||'Em aberto'};
}
function safePaymentUrl(value){
  try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;}
  catch{return null;}
}
export function renderClientBilling(data,{assistMode=false,adminCompanyId=null,clientCompanyId=null,request,renderAdminActions}={}){
  const context={assistMode,adminCompanyId,clientCompanyId};
  const section=el('div','','client-billing-experience');
  section.append(el('p','Acompanhe as cobranças da sua empresa, baixe os boletos disponíveis e consulte as notas fiscais de serviço.','client-billing-explainer'));
  const toolbar=el('div','','client-billing-tabs');
  const grid=el('div','','client-billing-grid');
  const list=[...(Array.isArray(data?.items)?data.items:[]),...(Array.isArray(data?.omie?.receivables?.items)?data.omie.receivables.items:[])];
  let filter='todos';
  const filters=[['todos','Todas'],['aberto','Em aberto'],['vencido','Vencidas'],['pago','Pagas']];
  const buttons=[];
  function redraw(){
    grid.replaceChildren();
    for(const [value,button] of buttons){
      const selected=filter===value;button.classList.toggle('active',selected);button.setAttribute('aria-pressed',String(selected));
    }
    const shown=list.filter(item=>{
      const state=billingStatus(item).value;
      return filter==='todos'||filter==='aberto'&&(state==='aberto'||state==='vencido')||state===filter;
    });
    if(!shown.length){grid.append(el('p',data?.omie?.status==='unavailable'?'A consulta das cobranças integradas está temporariamente indisponível. Tente novamente em alguns instantes.':'Nenhuma fatura encontrada para este filtro nos registros recentes.','client-feed-message'));return;}
    for(const item of shown){
      const state=billingStatus(item);
      const card=el('article','','client-bill-card');
      const heading=el('div','','client-bill-card-top');
      const title=el('div');
      title.append(el('small',item.origin==='omie'?'COBRANÇA · OMIE':'FATURA DA EMPRESA','client-bill-number'),el('h3',item.title||'Cobrança'));
      const badge=el('span',state.label,'client-bill-status is-'+(
        state.value==='vencido'?'overdue':state.value==='pago'?'paid':state.value==='cancelado'?'cancelled':'open'));
      heading.append(title,badge);
      card.append(heading);
      card.append(el('strong',Number.isSafeInteger(item.amountCents)?money.format(item.amountCents/100):'Valor não informado','client-bill-value'));
      const values=el('div','','client-bill-values');
      for(const [name,value] of [
        ['Vencimento',item.dueDate?item.dueDate.split('-').reverse().join('/'):'Não informado'],
        ['Competência',item.competence?item.competence.slice(5)+'/'+item.competence.slice(0,4):'Não informada'],
        ['Situação',state.label],
        ['Arquivo',item.filename||item.boletoAvailable?'Boleto disponível':'Não anexado'],
      ]){const box=el('div');box.append(el('small',name),el('strong',value));values.append(box);}
      card.append(values);
      if(item.description)card.append(el('p',item.description,'client-bill-description'));
      if(item.partiallyPaid)card.append(el('p','Esta cobrança tem pagamento parcial. Confira o saldo com a Maximum antes de pagar.','client-omie-notice'));
      const actions=el('div','','client-bill-actions');
      const canPay=state.value==='aberto'||state.value==='vencido';
      const href=safePaymentUrl(item.paymentUrl);
      if(canPay&&href){
        const link=el('a','','client-bill-action primary');link.href=href;link.target='_blank';link.rel='noopener noreferrer';
        link.append(icon('arrow-up-right'),el('span','Abrir pagamento'));actions.append(link);
      }
      if(item.filename||item.origin==='omie'&&item.boletoAvailable){
        const link=el('a','','client-bill-action');
        const path=item.origin==='omie'?'/v1/client/financeiro/receivables/'+encodeURIComponent(item.id)+'/documents/pdf':'/v1/client/modules/financeiro/'+encodeURIComponent(item.id)+'/arquivo';
        link.href=clientResourceUrl(path,context);
        link.download=item.filename||'boleto.pdf';
        link.append(icon('download'),el('span',canPay?'Baixar boleto':'Ver arquivo'));actions.append(link);
      }
      if(canPay&&item.digitableLine&&/^\d{47,48}$/.test(item.digitableLine)){
        const digits=el('code',item.digitableLine,'client-bill-barcode');
        digits.style.overflowWrap='anywhere';
        const button=el('button','Copiar linha digitável','client-bill-action');button.type='button';
        button.addEventListener('click',async()=>{
          try{await navigator.clipboard.writeText(item.digitableLine);button.textContent='Copiada!';}
          catch{button.textContent='Selecione o código abaixo';}
        });
        actions.append(button,digits);
      }
      if(!actions.children.length)actions.append(el('small',state.value==='pago'?'Pagamento confirmado pela Maximum.':'Nenhum meio de pagamento foi anexado a esta fatura.','client-feed-message'));
      card.append(actions);
      const adminActions=item.origin==='omie'?null:renderAdminActions?.(item);
      if(adminActions)card.append(adminActions);
      grid.append(card);
    }
  }
  for(const [id,label] of filters){
    const btn=el('button',label,'client-billing-tab');btn.type='button';
    btn.onclick=()=>{filter=id;redraw();};toolbar.append(btn);buttons.push([id,btn]);
  }
  section.append(toolbar,grid);redraw();
  if(data?.omie&&data.omie.status!=='not_applicable'){
    const sync=data.omie.sync;
    if(sync?.lastSyncAt){
      const date=new Date(sync.lastSyncAt);
      if(!Number.isNaN(date.getTime()))section.append(el('p','Dados Omie atualizados em '+date.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'})+'.','client-omie-sync'));
    }
    if(sync?.partial||sync?.lastError)section.append(el('p','A atualização das cobranças está pendente de conferência pela Maximum. Os últimos dados confirmados continuam disponíveis.','client-omie-notice'));
    appendOmieMore(section,'receivables',data.omie.receivables,request,items=>{const ids=new Set(list.filter(i=>i.origin==='omie').map(i=>i.id));list.push(...items.filter(i=>!ids.has(i.id)));redraw();});
    const notes=el('section','','client-omie-notes');
    notes.setAttribute('aria-label','Notas fiscais de serviço da empresa');
    const heading=el('div','','client-omie-heading');heading.append(el('h3','Notas fiscais de serviço'),el('p','Consulte as NFS-e emitidas para o CNPJ desta empresa.','client-billing-explainer'));notes.append(heading);
    const noteGrid=el('div','','client-billing-grid'), noteItems=[...(data.omie.nfse?.items||[])];
    const renderNotes=()=>{
      noteGrid.replaceChildren();
      for(const item of noteItems){
        const card=el('article','','client-bill-card client-nfse-card');
        const top=el('div','','client-bill-card-top'), name=el('div');name.append(el('small','NOTA FISCAL · OMIE','client-bill-number'),el('h3',item.number?'NFS-e '+item.number:'NFS-e em processamento'));
        top.append(name,el('span',({emitida:'Emitida',cancelada:'Cancelada',processando:'Processando'})[item.status]||'Em conferência','client-bill-status '+(item.status==='cancelada'?'is-cancelled':'is-open')));
        card.append(top,el('strong',Number.isSafeInteger(item.amountCents)?money.format(item.amountCents/100):'Valor em conferência','client-bill-value'));
        if(item.issuedAt)card.append(el('p','Emissão: '+item.issuedAt.slice(0,10).split('-').reverse().join('/'),'client-omie-sync'));
        if(item.description)card.append(el('p',item.description,'client-bill-description'));
        const actions=el('div','','client-bill-actions');
        for(const format of ['pdf','xml'])if(item[format==='pdf'?'canDownloadPdf':'canDownloadXml']){
          const link=el('a','','client-bill-action');link.href=clientResourceUrl('/v1/client/financeiro/nfse/'+encodeURIComponent(item.id)+'/documents/'+format,context);link.download='nfse-'+(item.number||item.id)+'.'+format;link.append(icon('download'),el('span','Baixar '+format.toUpperCase()));actions.append(link);
        }
        if(!actions.children.length)actions.append(el('p','O documento ficará disponível após a confirmação da emissão.','client-feed-message'));
        card.append(actions);noteGrid.append(card);
      }
      if(!noteItems.length)noteGrid.append(el('p',data.omie.status==='unavailable'?'A consulta das notas fiscais está temporariamente indisponível.':'Nenhuma nota fiscal de serviço disponível para esta empresa.','client-feed-message'));
    };
    notes.append(noteGrid);renderNotes();appendOmieMore(notes,'nfse',data.omie.nfse,request,items=>{const ids=new Set(noteItems.map(i=>i.id));noteItems.push(...items.filter(i=>!ids.has(i.id)));renderNotes();});section.append(notes);
  }
  return section;
}

function appendOmieMore(parent,kind,initial,request,onItems){
  if(!initial?.hasMore||typeof request!=='function')return;
  let page=Number(initial.page)||1;
  const holder=el('div','','client-omie-pager'),control=el('button',kind==='nfse'?'Carregar mais NFS-e':'Carregar mais cobranças Omie','client-bill-action'),status=el('p','','client-feed-message');control.type='button';status.setAttribute('role','status');
  control.addEventListener('click',async()=>{
    if(control.disabled)return;control.disabled=true;status.textContent='Carregando…';
    try{
      const result=await request('financeiro/'+kind+'?page='+(page+1));
      if(!holder.isConnected)return;
      if(!Array.isArray(result?.items))throw new Error('Não foi possível consultar a próxima página.');
      onItems(result.items);page++;status.textContent='Mais registros carregados.';control.hidden=!result.hasMore;
    }catch(error){if(holder.isConnected)status.textContent=error.message||'Não foi possível carregar. Tente novamente.';}
    finally{control.disabled=false;}
  });
  holder.append(control,status);parent.append(holder);
}
