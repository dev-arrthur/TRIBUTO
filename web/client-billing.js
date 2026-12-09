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
export function renderClientBilling(data,{assistMode=false,adminCompanyId=null,renderAdminActions}={}){
  const section=el('div','','client-billing-experience');
  section.append(el('p','Consulte as faturas publicadas pela Maximum. Os pagamentos são feitos pelo boleto ou link disponibilizado, e a confirmação da situação é realizada pelo escritório.','client-billing-explainer'));
  const toolbar=el('div','','client-billing-tabs');
  const grid=el('div','','client-billing-grid');
  const list=Array.isArray(data?.items)?data.items:[];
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
    if(!shown.length){grid.append(el('p','Nenhuma fatura encontrada para este filtro nos registros recentes.','client-feed-message'));return;}
    for(const item of shown){
      const state=billingStatus(item);
      const card=el('article','','client-bill-card');
      const heading=el('div','','client-bill-card-top');
      const title=el('div');
      title.append(el('small','FATURA DA EMPRESA','client-bill-number'),el('h3',item.title||'Cobrança'));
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
        ['Arquivo',item.filename?'Boleto disponível':'Não anexado'],
      ]){const box=el('div');box.append(el('small',name),el('strong',value));values.append(box);}
      card.append(values);
      if(item.description)card.append(el('p',item.description,'client-bill-description'));
      const actions=el('div','','client-bill-actions');
      const canPay=state.value==='aberto'||state.value==='vencido';
      const href=safePaymentUrl(item.paymentUrl);
      if(canPay&&href){
        const link=el('a','','client-bill-action primary');link.href=href;link.target='_blank';link.rel='noopener noreferrer';
        link.append(icon('arrow-up-right'),el('span','Abrir pagamento'));actions.append(link);
      }
      if(item.filename){
        const link=el('a','','client-bill-action');
        link.href=clientResourceUrl('/v1/client/modules/financeiro/'+encodeURIComponent(item.id)+'/arquivo',{assistMode,adminCompanyId});
        link.download=item.filename;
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
      const adminActions=renderAdminActions?.(item);
      if(adminActions)card.append(adminActions);
      grid.append(card);
    }
  }
  for(const [id,label] of filters){
    const btn=el('button',label,'client-billing-tab');btn.type='button';
    btn.onclick=()=>{filter=id;redraw();};toolbar.append(btn);buttons.push([id,btn]);
  }
  section.append(toolbar,grid);redraw();return section;
}
