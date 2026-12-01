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
