// Exibe alerta real apenas para itens em aberto vencidos ou próximos do prazo.
// O resultado jamais consulta módulos que não foram liberados para a empresa.
function isoDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms=Date.parse(value+'T12:00:00Z');
  return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,10)===value?ms:null;
}
export function todayForBrazil(now=new Date()) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{
    timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',
  }).formatToParts(now).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
  return [parts.year,parts.month,parts.day].join('-');
}
export function summarizeDeadlines(loaded, today, allowed=[]) {
  const start=isoDay(today);
  if(start===null)return {overdue:0,upcoming:0,total:0,firstModule:null};
  const grants=new Set(allowed);
  let overdue=0,upcoming=0,firstModule=null;
  const modules=['financeiro','guias'];
  for(const module of modules){
    if(!grants.has(module))continue;
    const records=Array.isArray(loaded?.[module]?.items)?loaded[module].items:[];
    for(const item of records){
      if(item.status!=='aberto')continue;
      const due=isoDay(item.dueDate);
      if(due===null)continue;
      const diff=Math.round((due-start)/86400000);
      if(diff>7)continue;
      if(!firstModule)firstModule=module;
      if(diff<0)overdue++;
      else upcoming++;
    }
  }
  return {overdue,upcoming,total:overdue+upcoming,firstModule};
}

export function renderClientDeadlineAlert({loaded,allowed,today}){
  const alert=document.getElementById('clientDeadlineAlert');
  if(!alert)return;
  const result=summarizeDeadlines(loaded,today,allowed);
  alert.hidden=result.total===0;
  if(result.total===0)return;
  const title=document.getElementById('clientDeadlineTitle');
  const subtitle=document.getElementById('clientDeadlineSubtitle');
  const action=document.getElementById('clientDeadlineAction');
  title.textContent=result.overdue
    ? (result.overdue===1?'1 pagamento em atraso':result.overdue+' pagamentos em atraso')
    : (result.upcoming===1?'1 vencimento próximo':result.upcoming+' vencimentos próximos');
  subtitle.textContent=result.overdue&&result.upcoming
    ? result.upcoming+(result.upcoming===1?' item vence':' itens vencem')+' nos próximos 7 dias.'
    : result.overdue ? 'Confira as cobranças e guias pendentes.' : 'Confira o prazo de pagamento.';
  action.href='#modulo-'+(result.firstModule||'financeiro');
  action.textContent='Ver pendências';
  alert.dataset.urgent=result.overdue?'true':'false';
}
