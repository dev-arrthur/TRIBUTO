import { companyGroups, fillGroupFilter, matchesCompanyGroup } from './company-groups.js';
import { CLIENT_MODULES } from './client-modules.js';
import { openClientAssistance } from './client-assist.js';
import { CLIENT_PORTAL_LOGIN_PATH, clientPortalLoginUrl, clientAccessInvitation, clientAccessEmailHref, clientAccessWhatsAppHref, clientAccessReadiness } from './client-access-invite.js';
import { withClientTimeout } from './client-network.js';

const workModules = {guias:'Guias', financeiro:'Boletos e cobranças', documentos:'Documentação', requests:'Solicitações por setor'};
const money = new Intl.NumberFormat('pt-BR', {style:'currency', currency:'BRL'});
const statuses = {aberto:'Em aberto', pago:'Pago', cancelado:'Cancelado', disponivel:'Disponível', recebido:'Recebido', 'em-analise':'Em análise', conferido:'Conferido'};
const accessStates = {active:'Acesso ativo', activation_pending:'Aguardando ativação', activation_in_progress:'Ativação em andamento', activation_expired:'Ativação expirada', revoked:'Revogado', unconfigured:'Sem acesso'};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
function action(label, onClick, primary = false) {
  const button = el('button', 'button ' + (primary ? 'button-primary' : 'button-quiet'), label);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}
function field(label, name, type, options = {}) {
  const wrapper = el('label', 'tech-field');
  const control = el(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') control.type = type;
  Object.assign(control, {name}, options);
  wrapper.append(el('span','',label), control);
  return wrapper;
}
function statusMessage(message) {
  const node = el('p','tech-app-note',message);
  node.setAttribute('role','status');
  return node;
}
function searchText(value) {
  return String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.onload = () => resolve({name:file.name, base64:reader.result.split(',')[1]});
    reader.readAsDataURL(file);
  });
}
function localDate(value) {
  if (!value) return '';
  return value.slice(0,10).split('-').reverse().join('/');
}

export function mountTechClientApp(root, {request, openAccess, clientId, onModulesSaved}) {
  // A consulta do painel interno também precisa terminar quando o servidor não responder.
  const lookup = (url, options) => withClientTimeout(request(url, options), { timeoutMs: 12000 });
  const shell = el('section','tech-app');
  const heading = el('header','tech-app-head');
  heading.append(el(clientId ? 'h2' : 'h1','','APP Cliente'));
  const portal = el('a','button button-quiet','Abrir login do cliente');
  portal.href = CLIENT_PORTAL_LOGIN_PATH;
  portal.target='_blank';portal.rel='noopener noreferrer';
  heading.append(portal);
  const grid = el('div','tech-app-grid');
  const directory = el('aside','tech-app-directory');
  const search = field('Buscar empresa','search','search',{placeholder:'Nome, código ou documento'});
  const groups = el('select');
  groups.setAttribute('aria-label','Filtrar empresas por grupo');
  const filter = el('label','tech-field','Grupo de empresas');
  filter.append(groups);
  const counter = el('small','tech-app-note');
  const companies = el('div','tech-app-companies');
  directory.append(search,filter,counter,companies);
  const content = el('section','tech-app-detail');
  content.setAttribute('aria-label','Empresa selecionada');
  const intro = statusMessage('Selecione uma empresa para gerenciar seu portal.');
  if (!clientId) grid.append(directory);
  else grid.classList.add('tech-app-single');
  grid.append(content);
  shell.append(heading,grid);
  root.replaceChildren(shell);
  content.append(intro);
  let disposed = false;
  let records = [];
  let selectedId;
  let detail;
  let activeTab = 'access';
  let serial = 0;
  const active = ticket => !disposed && serial === ticket;
  const path = () => '/clients/app/' + encodeURIComponent(selectedId);

  groups.addEventListener('change', renderDirectory);
  function renderDirectory() {
    const query = searchText(search.lastChild.value.trim());
    const digits = query.replace(/\D/g,'');
    const filtered = records.filter(client => matchesCompanyGroup(client, groups.value) && (
      [client.name,client.nickname,client.tradeName,client.document,client.code,...companyGroups(client)].some(value => searchText(value).includes(query))
      || (digits.length > 0 && /^[\d.\s/-]+$/.test(query) && client.document.replace(/\D/g,'').includes(digits))));
    counter.textContent = filtered.length === 1 ? '1 empresa' : filtered.length + ' empresas';
    companies.replaceChildren();
    if (!filtered.length) companies.append(statusMessage('Nenhuma empresa encontrada.'));
    for (const client of filtered) {
      const row = el('button','tech-company');
      row.type = 'button';
      row.setAttribute('aria-pressed',String(selectedId === client.id));
      row.append(el('strong','',client.name),el('small','',(client.code ? 'Cód. ' + client.code : 'Sem código') + ' · ' + client.document + (client.active ? '' : ' · Inativa')));
      const groupNames = companyGroups(client);
      if (groupNames.length) row.append(el('small','',groupNames.join(' · ')));
      row.onclick = () => selectCompany(client.id);
      companies.append(row);
    }
  }

  async function loadDirectory() {
    companies.replaceChildren(statusMessage('Buscando empresas…'));
    try {
      const {clients} = await lookup('/clients/app');
      if (disposed) return;
      if (!Array.isArray(clients)) throw new Error('A lista de empresas não pôde ser carregada.');
      records = clients;
      fillGroupFilter(groups, records);
      renderDirectory();
    } catch (err) {
      if (!disposed) companies.replaceChildren(statusMessage(err.message),action('Tentar novamente',loadDirectory));
    }
  }

  async function selectCompany(id) {
    const ticket = ++serial;
    selectedId = id;
    detail = undefined;
    activeTab = 'access';
    renderDirectory();
    content.replaceChildren(statusMessage('Carregando empresa…'));
    try {
      const {client} = await lookup(path());
      if (!active(ticket)) return;
      if (!client?.id || !client?.name) throw new Error('Os dados desta empresa estão indisponíveis.');
      detail = { ...records.find(item => item.id === client.id), ...client };
      drawTab();
    } catch (err) {
      if (active(ticket)) content.replaceChildren(statusMessage(err.message),action('Tentar novamente',()=>selectCompany(id)));
    }
  }

  function drawTab(page = 1) {
    const ticket = ++serial;
    const title = el('header','tech-app-identity');
    title.append(el('small','tech-app-note',detail.active ? 'Empresa ativa' : 'Empresa inativa'),el('h2','',detail.name),el('p','',detail.document));
    const memberships = companyGroups(detail);
    if (memberships.length) title.append(el('p','',memberships.join(' · ')));
    const tabs = el('div','tech-app-tabs');
    tabs.setAttribute('role','group'); tabs.setAttribute('aria-label','Seções da empresa');
    for (const [key,label] of Object.entries({access:'Acesso e módulos',...workModules})) {
      const button = action(label,()=>{activeTab=key;drawTab();});
      button.setAttribute('aria-pressed',String(key===activeTab)); tabs.append(button);
    }
    const panel = el('div','tech-tab-content');
    content.replaceChildren(...(clientId ? [] : [title]),tabs,panel);
    if (activeTab === 'access') drawAccess(panel,ticket);
    else if (activeTab === 'requests') void drawRequests(panel,ticket,page);
    else void drawWork(panel,ticket,page);
  }

  function drawAccess(panel,ticket) {
    const access = el('div','tech-access-status');
    const state = statusMessage('Consultando acesso…');
    const assist = action('Visualizar como suporte (leitura)', async () => {
      if (assist.disabled) return;
      assist.disabled = true;
      assistFeedback.textContent = 'Abrindo painel do cliente…';
      try {
        await openClientAssistance(lookup, detail.id);
      } catch (error) {
        assistFeedback.textContent = error.message || 'Não foi possível abrir o painel.';
        assist.disabled = false;
      }
    }, true);
    assist.disabled = !detail.active;
    const assistFeedback = statusMessage(detail.active
      ? 'Acesso imediato, sem senha do cliente. Apenas leitura por 15 minutos.'
      : 'Ative a empresa antes de iniciar o acesso assistido.');
    const invitePanel=el('section','tech-client-invite');
    invitePanel.append(el('h3','','Enviar acesso ao cliente'));
    invitePanel.append(el('p','tech-app-note','O link abre o login normal do aplicativo. Se for o primeiro acesso, gere o código na ficha da empresa e entregue-o ao cliente.'));
    const link=clientPortalLoginUrl(window.location.origin);
    const inviteActions=el('div','tech-app-actions');
    const copy=action('Copiar link de acesso',async()=>{
      try{
        await navigator.clipboard.writeText(link);
        copyStatus.textContent='Link copiado. O cliente precisará da própria senha ou código de ativação.';
      }catch(error){
        copyStatus.textContent='Não foi possível copiar automaticamente. Abra o login para copiar o endereço.';
      }
    });
    const invitation=action('Copiar mensagem pronta',async()=>{
      try{
        await navigator.clipboard.writeText(clientAccessInvitation({
          name:detail.name,username:detail.document,url:link,
        }));
        copyStatus.textContent='Mensagem copiada para compartilhar com o cliente.';
      }catch{
        copyStatus.textContent='Não foi possível copiar a mensagem. Use a aba Gerenciar acesso.';
      }
    });
    const mail=el('a','button button-quiet','Preparar e-mail de convite');
    const firstEmail=detail.contacts?.find(contact=>typeof contact.email==='string'&&contact.email.includes('@'))?.email||'';
    mail.href=clientAccessEmailHref({to:firstEmail,name:detail.name,username:detail.document,url:link});
    const whatsapp=el('a','button button-quiet','Preparar WhatsApp');
    whatsapp.href=clientAccessWhatsAppHref(link);
    whatsapp.target='_blank';whatsapp.rel='noopener noreferrer';
    whatsapp.title='Mensagem preparada, sem código de ativação. Revise antes de enviar.';
    const openLogin=el('a','button button-quiet','Abrir tela do cliente');
    openLogin.href=CLIENT_PORTAL_LOGIN_PATH;openLogin.target='_blank';openLogin.rel='noopener noreferrer';
    const copyStatus=statusMessage('');
    inviteActions.append(copy,invitation,mail,whatsapp,openLogin);
    invitePanel.append(inviteActions,copyStatus);
    const readiness=el('section','tech-client-readiness');
    readiness.setAttribute('aria-label','Checklist de acesso do cliente');
    access.append(state,readiness,invitePanel,assist,assistFeedback, action('Gerenciar acesso', async () => {
      const opening = openAccess(detail);
      const dialog = document.getElementById('clientWizardDialog');
      if (dialog?.open) dialog.addEventListener('close', () => { if (active(ticket)) loadAccess(); }, {once:true});
      await opening;
    }));
    function loadAccess() {
      lookup('/clients/'+encodeURIComponent(detail.id)+'/access')
        .then(({access})=>{
          if(!active(ticket))return;
          state.textContent=accessStates[access.status] || 'Sem acesso';
          const records=clientAccessReadiness(detail,access);
          readiness.replaceChildren();
          const heading=el('div','tech-client-readiness-head');
          heading.append(el('strong','','Pronto para o aplicativo?'),
            el('span','',records.filter(item=>!item.optional&&item.ready).length+'/3 essenciais'));
          readiness.append(heading);
          for(const entry of records){
            const item=el('div','tech-client-readiness-item'+(entry.ready?' is-ready':''));
            const symbol=el('i','bi bi-'+(entry.ready?'check-circle-fill':'exclamation-circle'));
            symbol.setAttribute('aria-hidden','true');
            item.append(symbol,el('span','',entry.label),el('small','',entry.detail));
            readiness.append(item);
          }
        })
        .catch(err=>{
          if(active(ticket)){
            state.textContent=err.message;
            readiness.replaceChildren(el('p','tech-app-note','Não foi possível conferir a preparação do acesso.'));
          }
        });
    }
    loadAccess();
    const form = el('form','tech-modules');
    const heading = el('h3','','Módulos do cliente');
    const options = el('div','tech-module-options');
    const checks = CLIENT_MODULES.map(module=>{
      const label = el('label','tech-module-option');
      const check = el('input');check.type='checkbox';check.value=module.id;check.checked=detail.modules.includes(module.id);
      const copy = el('span');copy.append(el('strong','',module.label),el('small','',module.description));
      label.append(check,copy);options.append(label);return check;
    });
    const feedback = statusMessage('');
    const save = el('button','button button-primary','Salvar módulos');save.type='submit';
    const actions = el('div','tech-app-actions');
    actions.append(action('Selecionar todos',()=>{for (const box of checks) box.checked=true;}),save);
    form.append(heading,options,actions,feedback);
    form.onsubmit = async event => {
      event.preventDefault(); if (save.disabled) return;
      const modules = checks.filter(box=>box.checked).map(box=>box.value);
      save.disabled = true;
      try {
        await lookup(path()+'/modules',{method:'PUT',body:{modules}});
        if (active(ticket)) {detail.modules=modules;onModulesSaved?.(modules);feedback.textContent='Módulos salvos.';}
      } catch (err) { if (active(ticket)) feedback.textContent=err.message; }
      finally {save.disabled=false;}
    };
    panel.append(access,form);
  }

  function publication(panel,ticket,module,collectionPath) {
    const toggle = el('details','tech-publish');
    toggle.append(el('summary','',module === 'documentos' ? 'Enviar documento ao cliente' : module === 'guias' ? 'Publicar guia' : 'Publicar boleto ou cobrança'));
    const form = el('form','tech-publish-form');
    form.append(field('Título','title','text',{required:true,maxLength:160}), field('Competência','competence','month'));
    if (module !== 'documentos') form.append(field('Vencimento','dueDate','date'),field('Valor (R$)','amount','number',{min:'0',step:'.01'}));
    if (module === 'financeiro') form.append(
      field('Link HTTPS de pagamento (opcional)', 'paymentUrl', 'url', {placeholder:'https://...'}),
      field('Linha digitável (47 ou 48 números, opcional)', 'digitableLine', 'text', {maxLength:88})
    );
    form.append(field('Descrição','description','textarea',{maxLength:2000}),
      field('Arquivo (até 2 MB)','attachment','file',{required:module==='documentos', accept:'.pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.xlsx,.docx,.pptx'}));
    const feedback = statusMessage('');
    const submit = el('button','button button-primary','Publicar');submit.type='submit';
    form.append(submit,feedback);
    form.onsubmit = async event => {
      event.preventDefault(); if(submit.disabled) return;
      submit.disabled = true;
      try {
        const fields = new FormData(form);
        const body = {title:fields.get('title').trim(), description:fields.get('description').trim()};
        for (const key of ['competence','dueDate']) if (fields.get(key)) body[key]=fields.get(key);
        if (fields.get('amount')) body.amountCents = Math.round(Number(fields.get('amount')) * 100);
        for (const key of ['paymentUrl','digitableLine']) if (fields.get(key)) body[key] = fields.get(key).trim();
        const file = form.elements.attachment.files[0];
        if (file) {
          if (file.size > 2*1024*1024 || file.size === 0) throw new Error('Selecione um arquivo entre 1 byte e 2 MB.');
          body.file = await readFile(file);
        }
        if (!active(ticket)) return;
        await lookup(collectionPath,{method:'POST',body});
        if (active(ticket)) drawTab();
      } catch (err) {if (active(ticket)) feedback.textContent=err.message;}
      finally {submit.disabled=false;}
    };
    toggle.append(form);panel.append(toggle);
  }

  async function drawWork(panel,ticket,page) {
    const module = activeTab;
    const collectionPath = path()+'/'+module;
    if (detail.active && detail.modules.includes(module)) publication(panel,ticket,module,collectionPath);
    else panel.append(statusMessage(detail.active ? 'Libere este módulo em Acesso e módulos para publicar.' : 'Cadastro inativo.'));
    const list = el('div','tech-work-list');
    const loading = statusMessage('Carregando registros…');
    list.append(loading); panel.append(list);
    try {
      const {items,hasMore} = await lookup(collectionPath+'?page='+page);
      if (!active(ticket)) return;
      if (!Array.isArray(items)) throw new Error('Os registros não puderam ser carregados.');
      list.replaceChildren();
      if (!items.length) list.append(statusMessage('Nenhum registro nesta seção.'));
      for (const item of items) {
        const article = el('article','tech-work-item');
        article.append(el('strong','',item.title));
        const meta = [item.competence && 'Competência '+item.competence, item.dueDate && 'Vence em '+localDate(item.dueDate),
          item.amountCents != null && money.format(item.amountCents/100),item.origin==='cliente' ? 'Enviado pelo cliente' : 'Publicado pela Maximum'];
        article.append(el('small','tech-app-note',meta.filter(Boolean).join(' · ')));
        if (item.description) article.append(el('p','',item.description));
        if (module === 'financeiro') {
          if (item.paymentUrl) {
            const pay = el('a','tech-download','Abrir link de pagamento');
            pay.href = item.paymentUrl; pay.target = '_blank'; pay.rel = 'noopener noreferrer'; article.append(pay);
          }
          if (item.digitableLine) article.append(el('small','tech-app-note','Linha digitável: '+item.digitableLine));
        }
        const itemPath = collectionPath+'/'+encodeURIComponent(item.id);
        if (item.filename) {
          const file = el('a','tech-download',item.filename);
          file.href = '/v1/platform'+itemPath+'/file'; file.download = item.filename;
          article.append(file);
        }
        const actions = el('div','tech-app-actions');
        const label = el('label','tech-field');
        const select = el('select');
        const options = module==='documentos' ? ['disponivel','recebido','em-analise','conferido'] : ['aberto','pago','cancelado'];
        for (const status of options) select.add(new Option(statuses[status],status));
        select.value=item.status;
        label.append(el('span','','Situação'),select);
        const message=statusMessage('');
        const save=action('Atualizar',async()=>{
          save.disabled=true;
          try {
            await lookup(itemPath,{method:'PATCH',body:{status:select.value}});
            if (active(ticket)) {item.status=select.value;message.textContent='Situação atualizada.';}
          } catch (err) {if (active(ticket)) message.textContent=err.message;}
          finally {save.disabled=false;}
        });
        actions.append(label,save);article.append(actions,message);list.append(article);
      }
      const paging = el('div','tech-app-actions');
      if(page>1) paging.append(action('Anterior',()=>drawTab(page-1)));
      if(hasMore) paging.append(action('Próxima',()=>drawTab(page+1)));
      list.append(paging);
    } catch (err) {
      if (active(ticket)) list.replaceChildren(statusMessage(err.message),action('Tentar novamente',()=>drawTab(page)));
    }
  }

  async function drawRequests(panel, ticket, page = 1) {
    const target = path() + '/document-requests';
    if (detail.active && detail.modules.includes('documentos')) {
      const form = el('form', 'tech-publish-form tech-request-form');
      form.append(el('h3','','Solicitar documentos à empresa'));
      const dept = el('label','tech-field');
      dept.append(el('span','','Setor responsável'));
      const deptSelect = el('select'); deptSelect.name='department';
      for (const [key,label] of Object.entries({
        sucesso:'Sucesso do Cliente', fiscal:'Fiscal', contabil:'Contábil', dp:'Departamento Pessoal',
      })) deptSelect.add(new Option(label,key));
      dept.append(deptSelect);
      const purpose = el('label','tech-field');purpose.append(el('span','','Finalidade'));
      const purposeSelect = el('select');purposeSelect.name='purpose';
      for (const [key,label] of Object.entries({
        abertura:'Abertura', continuidade:'Continuidade', regularizacao:'Regularização',
      })) purposeSelect.add(new Option(label,key));
      purpose.append(purposeSelect);
      form.append(dept,purpose,field('Qual documento é necessário?','title','text',{required:true,maxLength:160}),
        field('Instruções para o cliente','description','textarea',{maxLength:1500}),
        field('Prazo de envio (opcional)','dueDate','date'));
      const feedback = statusMessage('');
      const submit = el('button','button button-primary','Enviar solicitação');submit.type='submit';
      form.append(submit,feedback);
      form.onsubmit=async ev=>{
        ev.preventDefault();if(submit.disabled)return;submit.disabled=true;
        try{
          const data=new FormData(form);
          const body={department:data.get('department'),purpose:data.get('purpose'),title:data.get('title').trim(),
            description:data.get('description').trim()};
          if(data.get('dueDate'))body.dueDate=data.get('dueDate');
          await lookup(target,{method:'POST',body});
          if(active(ticket))drawTab();
        }catch(error){if(active(ticket))feedback.textContent=error.message;}
        finally{submit.disabled=false;}
      };
      panel.append(form);
    } else panel.append(statusMessage('Ative a empresa e libere Documentos para solicitar arquivos.'));
    const list = el('div','tech-work-list');
    list.append(statusMessage('Carregando solicitações…'));panel.append(list);
    try {
      const { items, hasMore } = await lookup(target+'?page='+page);
      if(!active(ticket))return;
      if (!Array.isArray(items)) throw new Error('As solicitações não puderam ser carregadas.');
      list.replaceChildren();
      if(!items.length)list.append(statusMessage('Nenhuma solicitação publicada nesta seção.'));
      const sectors={sucesso:'Sucesso do Cliente',fiscal:'Fiscal',contabil:'Contábil',dp:'Departamento Pessoal'};
      const labels={pendente:'Pendente',enviado:'Recebido', 'em-analise':'Em análise',concluido:'Concluído'};
      for(const item of items){
        const card=el('article','tech-work-item');
        card.append(el('strong','',item.title),
          el('small','tech-app-note',[sectors[item.department],item.purpose,item.dueDate&&'Prazo: '+localDate(item.dueDate)].filter(Boolean).join(' · ')));
        if(item.description)card.append(el('p','',item.description));
        if(item.responseFilename){
          const link=el('a','tech-download','Baixar resposta: '+item.responseFilename);
          link.href='/v1/platform'+target+'/'+encodeURIComponent(item.id)+'/file';
          card.append(link);
        }
        const actions=el('div','tech-app-actions');
        const label=el('label','tech-field');
        label.append(el('span','','Situação'));
        const select=el('select');
        for(const [state,name] of Object.entries(labels))select.add(new Option(name,state));
        select.value=item.status; label.append(select);
        const message=statusMessage('');
        const save=action('Salvar situação',async()=>{
          save.disabled=true;
          try{await lookup(target+'/'+encodeURIComponent(item.id),{method:'PATCH',body:{status:select.value}});
            if(active(ticket))message.textContent='Situação atualizada.';}
          catch(error){if(active(ticket))message.textContent=error.message;}
          finally{save.disabled=false;}
        });
        actions.append(label,save);card.append(actions,message);list.append(card);
      }
      const paging=el('div','tech-app-actions');
      if(page>1)paging.append(action('Anterior',()=>drawTab(page-1)));
      if(hasMore)paging.append(action('Próxima',()=>drawTab(page+1)));
      list.append(paging);
    }catch(error){if(active(ticket))list.replaceChildren(statusMessage(error.message),action('Tentar novamente',()=>drawTab(page)));}
  }

  search.lastChild.oninput=renderDirectory;
  if (clientId) void selectCompany(clientId);
  else void loadDirectory();
  return () => {disposed=true;serial++;root.replaceChildren();};
}
