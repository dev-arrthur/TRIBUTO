import { mountCompanyFiscal } from './company-fiscal.js';
import { fiscalPanel, fiscalCompanyTab, fiscalCompanyTabUrl } from './fiscal-navigation.js';
import { mountGobFiscal, mountGobCollectionStatus } from './gob-fiscal.js';
import { mountGobFileIndex } from './gob-file-index.js';
import { mountFiscal360 } from './fiscal-360.js';
import { mountQuestorStatus } from './questor-status.js';

function el(tag, text, cls) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (cls) item.className = cls;
  return item;
}

function link(text, href, cls = 'button button-quiet') {
  const item = el('a', text, cls);
  item.href = href;
  return item;
}

export function mountFiscalCompanyWorkspace(root, { key, panel = 'overview', tab, period, noteKey, request, admin,
  canReadWork, onSessionExpired, onCompany, onNavigate }) {
  const controller = new AbortController();
  const cleanups = [];
  let closeSupplement;
  let supplement;
  const metadata = fiscalPanel(panel);
  const main = el('div', null, 'fiscal-company-workspace');
  const header = el('header', null, 'fiscal-company-header');
  const heading = el('div');
  const title = el('h1', panel === 'overview' ? 'Visão 360° da empresa' : metadata?.label || 'Fiscal da empresa');
  const identity = el('p', 'Carregando empresa…');
  heading.append(el('p', 'Fiscal da empresa', 'eyebrow'), title, identity);
  const actions = el('div', null, 'fiscal-company-actions');
  actions.append(link('Acessar outra empresa', '/setor/fiscal?painel=carteira'));
  if (admin) actions.append(link('Ficha do cliente', '/home#client-' + encodeURIComponent(key), 'text-button'));
  header.append(heading, actions);
  const content = el('div', null, 'fiscal-company-body');
  content.append(el('p', 'Consultando os dados desta empresa…', 'gob-feedback'));
  main.append(header, content);
  root.replaceChildren(main);

  let reloadDocuments, lastReceipt, companySnapshot;
  function local(tabName, parent = content) {
    const mount = el('section', null, 'fiscal-local-content');
    parent.append(mount);
    cleanups.push(mountCompanyFiscal(mount, {
      key, tab: tabName, period, noteKey, request, admin, embedded: true, onSessionExpired, initialSnapshot: companySnapshot,
      onDocumentsReady: refresh => { reloadDocuments = refresh; },
      tabUrl: value => fiscalCompanyTabUrl(key, value),
      changeUrl: '/setor/fiscal?painel=carteira',
    }));
  }

  function openSupplement(id) {
    if (fiscalPanel(id)) { onNavigate?.(id); return; }
    if (!/^[a-z][a-z0-9-]{0,80}$/.test(id)) return;
    closeSupplement?.();
    if (!supplement) { supplement = el('section', null, 'fiscal-gob-supplement'); content.append(supplement); }
    const toolbar = el('div', null, 'fiscal-company-actions');
    const close = el('button', 'Fechar consulta adicional', 'button button-quiet');
    close.type = 'button';
    close.addEventListener('click', () => { closeSupplement?.(); supplement.replaceChildren(); });
    toolbar.append(close);
    const details = el('div');
    supplement.replaceChildren(toolbar, details);
    closeSupplement = mountGobFiscal(details, { key, panel: id, request, onUnauthorized: onSessionExpired });
    supplement.scrollIntoView({ block: 'start' });
  }

  function gob(panelId, parent = content) {
    const mount = el('section', null, 'fiscal-gob-content');
    parent.append(mount);
    cleanups.push(mountGobFiscal(mount, { key, panel: panelId, request, onUnauthorized: onSessionExpired,
      onNavigate: openSupplement }));
  }

  async function work(company) {
    const section = el('section', null, 'surface fiscal-area-content');
    section.append(el('h2', panel === 'entregas' ? 'Entregas registradas no TRIBUTO' : 'Obrigações registradas no TRIBUTO'));
    content.append(section);
    if (!canReadWork) { section.append(el('p', 'A consulta das atividades não está liberada para o seu acesso.')); return; }
    if (!/^\d{14}$/.test(company.cnpj || '')) {
      section.append(el('p', 'As atividades internas deste cadastro ainda não estão disponíveis.'));
      return;
    }
    let page = 1, sequence = 0;
    const list = el('div', null, 'list-content');
    const pager = el('nav', null, 'fiscal-pager');
    const previous = el('button', 'Anterior', 'button button-quiet');
    const next = el('button', 'Próxima', 'button button-quiet');
    previous.type = next.type = 'button';
    const pageLabel = el('span');
    pager.setAttribute('aria-label', 'Páginas de obrigações da empresa');
    pager.append(previous, pageLabel, next);
    section.append(list, pager);
    previous.addEventListener('click', () => { page--; void load(); });
    next.addEventListener('click', () => { page++; void load(); });
    async function load() {
      const active = ++sequence;
      list.replaceChildren(el('p', 'Carregando…'));
      pager.hidden = true;
      try {
        const query = new URLSearchParams({ module: 'fiscal', lista: panel, companyCnpj: company.cnpj, page });
        const data = await request('/work-items?' + query, { signal: controller.signal });
        if (controller.signal.aborted || active !== sequence) return;
        list.replaceChildren();
        if (!data.items.length) list.append(el('p', 'Nenhum registro interno encontrado para esta empresa.'));
        for (const item of data.items) {
          const row = el('article', null, 'list-row');
          const info = el('div');
          info.append(el('strong', item.title), el('small', item.description || ''));
          const status = { done: 'Entregue', in_progress: 'Em andamento', open: 'Em aberto' }[item.status] || item.status;
          row.append(info, el('span', status, 'status-pill'));
          list.append(row);
        }
        previous.disabled = page <= 1;
        next.disabled = !data.hasMore;
        pageLabel.textContent = 'Página ' + page;
        pager.hidden = page === 1 && !data.hasMore;
      } catch (error) {
        if (controller.signal.aborted || active !== sequence) return;
        if (error.status === 401) onSessionExpired(error);
        list.replaceChildren(el('p', 'Não foi possível consultar as atividades desta empresa.'));
      }
    }
    await load();
  }

  async function open() {
    try {
      const snapshot = await request('/fiscal/companies/' + encodeURIComponent(key) + '/summary', { signal: controller.signal });
      if (controller.signal.aborted) return;
      const company = snapshot.company;
      companySnapshot = snapshot;
      identity.textContent = [company.name, company.document || company.cnpj, company.state].filter(Boolean).join(' · ');
      document.title = (panel === 'overview' ? 'Visão 360°' : metadata?.label || 'Fiscal') + ' · ' + (company.name || 'Empresa') + ' | Central Maximum';
      onCompany?.(company);
      content.replaceChildren();
      const invoiceList = panel.startsWith('notas-') || tab === 'documentos';
      if (invoiceList) local(tab === 'documentos' ? tab : fiscalCompanyTab(panel));
      if (panel === 'overview' || invoiceList) {
        const questorStatus = el('section');
        content.append(questorStatus);
        cleanups.push(mountQuestorStatus(questorStatus, { key, request, onUnauthorized: onSessionExpired,
          onReceived(streams) {
            if (!reloadDocuments) return;
            const markers = streams.map(stream =>
              [stream.source, stream.provider, stream.receivedBatches, stream.lastReceivedAt, stream.totalDocuments]);
            const receipt = JSON.stringify(markers);
            if (lastReceipt !== receipt && (lastReceipt !== undefined || markers.length)) reloadDocuments();
            lastReceipt = receipt;
          },
        }));
      }
      if (invoiceList) return;
      if (panel === 'documentos-gob') {
        const index = el('section', null, 'fiscal-gob-content');
        content.append(index);
        cleanups.push(mountGobFileIndex(index, { key, company, request, onUnauthorized: onSessionExpired }));
      }
      if (panel !== 'overview') {
        const collectionStatus = el('section', null, 'fiscal-gob-collection');
        content.append(collectionStatus);
        cleanups.push(mountGobCollectionStatus(collectionStatus, { key, request, onUnauthorized: onSessionExpired }));
      }
      if (panel === 'documentos-gob') return;
      if (panel === 'overview') {
        const mount = el('section', null, 'fiscal-360-content');
        content.append(mount);
        cleanups.push(mountFiscal360(mount, { key, snapshot, request, canReadWork, onNavigate,
          onUnauthorized: onSessionExpired, onSupplement: openSupplement }));
      } else if (['carteira', 'clientes'].includes(panel)) {
        local('resumo');
        gob('overview');
      } else if (panel === 'certificados') {
        local('acesso');
        gob('certificados');
      } else if (['obrigacoes', 'entregas'].includes(panel)) {
        void work(company);
        gob(panel);
      } else if (tab === 'pendencias' || panel === 'situacao-fiscal-federal') {
        local('pendencias');
        gob(panel);
      } else gob(panel);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) onSessionExpired(error);
      identity.textContent = 'Consulta indisponível';
      content.replaceChildren(el('p', error.status === 403 || error.status === 404
        ? 'Esta empresa não está disponível para o seu acesso.' : 'Não foi possível carregar esta empresa. Reabra a consulta para tentar novamente.', 'gob-feedback'));
    }
  }
  void open();
  return () => { controller.abort(); closeSupplement?.(); for (const cleanup of cleanups) cleanup?.(); root.replaceChildren(); };
}
