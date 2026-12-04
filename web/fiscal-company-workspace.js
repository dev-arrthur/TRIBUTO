import { mountCompanyFiscal } from './company-fiscal.js';
import { fiscalPanel, fiscalCompanyTab, fiscalCompanyTabUrl } from './fiscal-navigation.js';
import { mountGobFiscal, mountGobCollectionStatus } from './gob-fiscal.js';
import { mountGobFileIndex } from './gob-file-index.js';
import { mountFiscal360 } from './fiscal-360.js';
import { mountQuestorStatus } from './questor-status.js';
import { mountFiscalPortfolioTransfer } from './fiscal-portfolio-transfer.js';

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
  canReadWork, onSessionExpired, onCompany, onNavigate, onEditCompany }) {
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

  async function settings(company, snapshot) {
    const section = el('section', null, 'surface fiscal-company-card');
    section.append(el('h2', 'Configurações da empresa'));
    content.append(section);
    if (!snapshot.permissions?.canConfigure) {
      section.append(el('p', 'Seu acesso não permite alterar os dados de cadastro e carteira desta empresa.'));
      return;
    }
    section.append(el('p', 'Dados de cadastro e vínculos da carteira desta empresa.'));
    const status = el('p', 'Carregando cadastro…', 'fiscal-company-feedback');
    status.setAttribute('role', 'status');
    section.append(status);
    try {
      const { client } = await request('/clients/' + encodeURIComponent(company.id || key), { signal: controller.signal });
      if (controller.signal.aborted) return;
      status.remove();
      const header = el('header');
      header.append(el('h2', 'Dados de cadastro'));
      if (onEditCompany) {
        const edit = el('button', 'Editar cadastro', 'button');
        edit.type = 'button';
        edit.addEventListener('click', () => onEditCompany(client));
        header.append(edit);
      }
      const details = el('dl', null, 'fiscal-company-details');
      const field = (label, value) => {
        const entry = el('div');
        entry.append(el('dt', label), el('dd', value || 'Não informado'));
        details.append(entry);
      };
      field('Código', client.code);
      field('Apelido', client.nickname || client.name);
      field('Razão social', client.legalName);
      field('Nome fantasia', client.tradeName);
      field({ pj: 'CNPJ', pf: 'CPF', caepf: 'CAEPF' }[client.type] || 'Documento', client.document || client.cnpj);
      field('Regime tributário', client.taxRegime);
      field('CNAE', client.cnae);
      field('Cidade / UF', [client.city, client.state].filter(Boolean).join(' / '));
      field('Grupos', (client.groupNames || [client.groupName]).filter(Boolean).join(', '));
      section.append(header, details);
      const portfolio = el('section', null, 'surface fiscal-company-card');
      portfolio.append(el('h2', 'Carteira fiscal'));
      const responsiblePeople = snapshot.portfolio?.responsibles || [];
      if (!responsiblePeople.length) portfolio.append(el('p', 'Nenhum responsável vinculado à carteira fiscal.'));
      for (const person of responsiblePeople) {
        const row = el('div', null, 'fiscal-company-line');
        row.append(el('strong', person.name));
        portfolio.append(row);
      }
      portfolio.append(el('p', 'A transferência da carteira está disponível ao responsável no canto superior direito e preserva o histórico da empresa.'));
      content.append(portfolio);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 401) onSessionExpired?.(error);
      status.textContent = [403, 404].includes(error.status)
        ? 'Este cadastro não está disponível para o seu acesso.' : 'Não foi possível carregar os dados de cadastro.';
    }
  }

  function operationalArea() {
    const section = el('section', null, 'surface fiscal-company-card');
    const process = panel === 'processos';
    section.append(el('h2', process ? 'Processos da empresa' : 'Solicitações da empresa'),
      el('p', process ? 'A área de processos desta empresa ainda não possui uma fonte de registros configurada.' : 'A área de solicitações desta empresa ainda não possui uma fonte de registros configurada.'));
    content.append(section);
  }

  async function open() {
    try {
      const snapshot = await request('/fiscal/companies/' + encodeURIComponent(key) + '/summary', { signal: controller.signal });
      if (controller.signal.aborted) return;
      const company = snapshot.company;
      companySnapshot = snapshot;
      if (snapshot.permissions?.canTransferPortfolio) {
        cleanups.push(mountFiscalPortfolioTransfer(actions, { key, company, request, onSessionExpired,
          onTransferred: () => location.assign('/setor/fiscal?painel=carteira'),
        }));
      }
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
        return;
      }
      if (!['overview', 'configuracoes', 'processos', 'solicitacoes', 'obrigacoes', 'entregas'].includes(panel)) {
        const collectionStatus = el('section', null, 'fiscal-gob-collection');
        content.append(collectionStatus);
        cleanups.push(mountGobCollectionStatus(collectionStatus, { key, request, onUnauthorized: onSessionExpired }));
      }
      if (panel === 'configuracoes') {
        await settings(company, snapshot);
      } else if (['processos', 'solicitacoes'].includes(panel)) {
        operationalArea();
      } else if (panel === 'overview') {
        const mount = el('section', null, 'fiscal-360-content');
        content.append(mount);
        cleanups.push(mountFiscal360(mount, { key, snapshot, request, canReadWork, onNavigate, showGobDetails: false,
          onUnauthorized: onSessionExpired, onSupplement: openSupplement }));
      } else if (panel === 'carteira') {
        local('resumo');
      } else if (panel === 'clientes') {
        gob('overview');
      } else if (panel === 'procuracoes') {
        gob('procuracao-ecac');
        gob('procuracao-spe');
      } else if (panel === 'certificados') {
        local('acesso');
        gob('certificados');
      } else if (['obrigacoes', 'entregas'].includes(panel)) {
        void work(company);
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
