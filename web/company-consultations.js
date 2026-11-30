const groups = {
  Fiscal: { nfe: 'NF-e', nfce: 'NFC-e', cte: 'CT-e', nfse: 'NFS-e' },
  Pendências: { cnds: 'CNDs', tributarias: 'Tributárias e Fiscais', trabalhistas: 'Trabalhistas', contabeis: 'Contábeis', certificados: 'Certificados Digitais' },
};
const labels = { ...groups.Fiscal, ...groups.Pendências };
const statuses = { open: 'Em aberto', in_progress: 'Em andamento', done: 'Concluída' };
const documentStatus = { active: 'Ativo', cancelled: 'Cancelado', substituted: 'Substituído', unknown: 'Não informada' };
const date = value => value ? value.slice(0, 10).split('-').reverse().join('/') : '';
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const clientId = /^(?:[a-z\d]{11,14}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;

export function companyRoute(view) {
  const [base, step = '', module = '', ...extra] = view.split('/');
  if (extra.length) return null;
  if (base === 'companies' && (!step || Object.hasOwn(labels, step)) && !module) {
    return { view: 'companies', module: step };
  }
  const key = base.startsWith('client-') && base.slice(7);
  if (!key || !clientId.test(key)) return null;
  if (step === 'modulos' && (!module || Object.hasOwn(labels, module))) return { view: 'client-detail', key, step, module };
  if ((!step || step === 'aplicativo') && !module) return { view: 'client-detail', key, step: step || 'dados', module };
  return null;
}

export function directoryUrl(module = '') {
  return '/home#companies' + (module ? '/' + module : '');
}

export function clientUrl(key, step = 'dados', module = '') {
  return '/home#client-' + encodeURIComponent(key) + (step === 'dados' ? '' : '/' + step) + (module ? '/' + module : '');
}

function el(tag, text, cls) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}

function link(text, href, active) {
  const a = el('a', text);
  a.href = href;
  if (active) a.setAttribute('aria-current', 'page');
  return a;
}

function action(text, click, cls = 'button button-quiet') {
  const button = el('button', text, cls);
  button.type = 'button';
  button.addEventListener('click', click);
  return button;
}

function status(text) {
  const p = el('p', text, 'company-note');
  p.setAttribute('role', 'status');
  return p;
}

export function renderDirectoryNav(nav, module, key) {
  const list = link('Empresas & Clientes', directoryUrl(), !key && !module);
  const dropdown = el('details', null, 'company-dropdown');
  const summary = el('summary', module ? 'Módulos · ' + labels[module] : 'Módulos');
  if (module) summary.classList.add('current');
  const menu = el('div', null, 'company-dropdown-panel');
  for (const [group, entries] of Object.entries(groups)) {
    const sub = el('details');
    sub.open = Object.hasOwn(entries, module);
    sub.append(el('summary', group));
    for (const [id, label] of Object.entries(entries)) sub.append(link(label, key ? clientUrl(key, 'modulos', id) : directoryUrl(id), id === module));
    menu.append(sub);
  }
  dropdown.append(summary, menu);
  nav.replaceChildren(list, dropdown);
  dropdown.addEventListener('keydown', event => {
    if (event.key === 'Escape') { dropdown.open = false; summary.focus(); }
  });
  nav.onfocusout = event => {
    if (!nav.contains(event.relatedTarget)) dropdown.open = false;
  };
  return module ? 'Selecione uma empresa para consultar ' + labels[module] + '.' : 'Cadastros e acessos da carteira da Maximum.';
}

function field(label, tag, options) {
  const wrap = el('label', null, 'company-field');
  const control = el(tag);
  Object.assign(control, options);
  wrap.append(el('span', label), control);
  return wrap;
}

function appendPageControls(root, page, hasMore, load) {
  if (page === 1 && !hasMore) return;
  const nav = el('div', null, 'company-pages');
  if (page > 1) nav.append(action('Anterior', () => load(page - 1)));
  nav.append(el('span', 'Página ' + page));
  if (hasMore) nav.append(action('Próxima', () => load(page + 1)));
  root.append(nav);
}

export function renderConsultations(root, { client, module, fiscal, request, edit }) {
  const menu = el('nav', null, 'company-module-menu');
  menu.setAttribute('aria-label', 'Consultas da empresa');
  for (const [group, entries] of Object.entries(groups)) {
    const section = el('section');
    section.append(el('h3', group));
    for (const [key, label] of Object.entries(entries)) section.append(link(label, clientUrl(client.id, 'modulos', key), key === module));
    menu.append(section);
  }
  const panel = el('article', null, 'surface company-query');
  panel.append(el('h2', labels[module] || 'Consultas da empresa'));
  root.replaceChildren(menu, panel);
  if (!module) {
    panel.append(status('Escolha o documento ou a pendência que deseja consultar.'));
    return;
  }
  const heading = text => panel.append(el('p', text, 'company-note'));
  if (module === 'certificados') {
    const cert = client.certificate;
    if (cert) {
      const expired = Date.parse(cert.expiresAt) <= Date.now();
      panel.append(el('strong', cert.fileName, 'company-cert-name'), el('p', (expired ? 'Vencido em ' : 'Válido até ') + date(cert.expiresAt)));
    } else heading('Nenhum certificado A1 cadastrado para este cliente.');
    panel.append(action('Gerenciar certificado', edit));
    return;
  }
  const list = el('div', null, 'company-query-list');
  let serial = 0;
  async function load(page = 1) {
    const token = ++serial;
    list.replaceChildren(status('Consultando registros…'));
    const path = Object.hasOwn(groups.Fiscal, module)
      ? '/fiscal/documents?' + new URLSearchParams({ source: module.toUpperCase(), companyCnpj: fiscal, limit: 15, page })
      : '/clients/' + encodeURIComponent(client.id) + '/pendencias/' + module + '?page=' + page;
    try {
      const result = await request(path);
      if (!panel.isConnected || token !== serial) return;
      list.replaceChildren();
      const rows = result.documents || result.items;
      if (!rows.length) list.append(status(result.documents ? 'Nenhum documento deste tipo recebido para a empresa.' : 'Nenhum registro cadastrado nesta categoria.'));
      for (const row of rows) {
        const item = el('article', null, 'company-query-item');
        if (result.documents) {
          item.append(el('strong', labels[module] + ' nº ' + (row.number || '—')), el('small', row.documentKey, 'company-document-key'));
          const details = [date(row.issuedAt), row.amountCents != null ? money.format(Number(row.amountCents) / 100) : null, documentStatus[row.status]].filter(Boolean);
          item.append(el('span', details.join(' · ')));
        } else {
          item.append(el('strong', row.title));
          if (row.note) item.append(el('p', row.note));
          if (row.due) item.append(el('small', (module === 'cnds' ? 'Validade / prazo ' : 'Prazo ') + date(row.due)));
          const select = el('select');
          select.setAttribute('aria-label', 'Situação de ' + row.title);
          for (const [value, label] of Object.entries(statuses)) select.add(new Option(label, value));
          select.value = row.status;
          const feedback = status('');
          select.onchange = async () => {
            select.disabled = true;
            try {
              await request(path.split('?')[0] + '/' + encodeURIComponent(row.id), { method: 'PATCH', body: { status: select.value } });
              row.status = select.value;
              feedback.textContent = 'Situação atualizada.';
            } catch (error) { select.value = row.status; feedback.textContent = error.message; }
            finally { select.disabled = false; }
          };
          item.append(select, feedback);
        }
        list.append(item);
      }
      appendPageControls(list, page, result.hasMore, load);
    } catch (error) {
      if (panel.isConnected && token === serial) list.replaceChildren(status(error.message), action('Tentar novamente', () => load(page)));
    }
  }
  if (Object.hasOwn(groups.Fiscal, module)) {
    if (!fiscal) { heading('A consulta fiscal necessita de um CNPJ numérico vinculado à empresa.'); return; }
    heading('Documentos recebidos pelo agente fiscal para este CNPJ.');
    if (module === 'nfse') {
      const details = link('Abrir consulta por competência e situação', '/home#company-' + fiscal);
      details.className = 'text-button'; panel.append(details);
    }
    panel.append(action('Configurar consultas', edit), list);
  } else {
    heading(module === 'cnds' ? 'Certidões e prazos registrados pela equipe.' : 'Pendências registradas pela equipe para este cliente.');
    const expand = el('details', null, 'company-new-followup');
    expand.append(el('summary', module === 'cnds' ? 'Registrar certidão' : 'Adicionar pendência'));
    const form = el('form');
    form.append(field('Título', 'input', { name: 'title', required: true, maxLength: 160 }),
      field(module === 'cnds' ? 'Validade ou prazo' : 'Prazo', 'input', { name: 'due', type: 'date' }),
      field('Observação', 'textarea', { name: 'note', maxLength: 2000, rows: 2 }));
    const save = el('button', 'Salvar registro', 'button button-primary');
    save.type = 'submit';
    const feedback = status('');
    form.append(save, feedback);
    form.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true; feedback.textContent = '';
      try {
        await request('/clients/' + encodeURIComponent(client.id) + '/pendencias/' + module, {
          method: 'POST', body: Object.fromEntries(new FormData(form)),
        });
        if (panel.isConnected) { form.reset(); expand.open = false; await load(); }
      } catch (error) { feedback.textContent = error.message; }
      finally { save.disabled = false; }
    };
    expand.append(form);
    panel.append(expand, list);
  }
  void load();
}
