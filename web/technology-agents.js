import { fiscalCompanyTabUrl } from './fiscal-navigation.js';

const API = '/technology/agents';
export const AGENT_OVERVIEW = 'agentes-visao-geral';
export const AGENT_MANAGE = 'agentes-gerenciar';
const models = { NFE: 'NF-e', NFCE: 'NFC-e', CTE: 'CT-e', NFSE: 'NFS-e', ZEN_EMPRESA: 'Cadastro de empresas' };
const fiscalModels = ['NFE', 'NFCE', 'CTE', 'NFSE'];
const assignmentLimit = 1000;
const profileNames = {
  desktop: 'Questor Desktop · nWeb',
  zen: 'Novo ZEN · Cadastro de empresas',
  zen_legacy: 'Questor ZEN antigo · Cadastro e notas fiscais',
};
const setupNotes = {
  desktop: 'No Windows, configure o acesso ao nWeb e os mapeamentos do Questor Desktop para as fontes selecionadas.',
  zen: 'No Windows, configure a origem da API do Novo ZEN e a credencial de acesso para consultar os cadastros.',
  zen_legacy: 'Selecione a empresa e as fontes desta instalação. Para coletar notas, use o pacote atual do agente e ative Questor e os horários dos modelos na ficha da empresa.',
};
export const eventResults = {
  ZEN_COMPANY_VERIFIED: 'Cadastro confirmado no ZEN',
  ZEN_COMPANY_NOT_FOUND: 'Empresa não encontrada no ZEN',
  ZEN_COMPANY_AMBIGUOUS: 'Mais de um cadastro encontrado',
  ZEN_SCOPE_MISMATCH: 'O cadastro retornado diverge do CNPJ vinculado',
  ZEN_UNAUTHORIZED: 'Credencial do ZEN inválida ou expirada',
  ZEN_FORBIDDEN: 'Acesso negado pelo ZEN',
  ZEN_RATE_LIMIT: 'Limite de consultas do ZEN atingido',
  ZEN_API_UNAVAILABLE: 'API do ZEN indisponível',
  ZEN_INVALID_RESPONSE: 'Resposta do ZEN inválida',
  ZEN_LEGACY_INVALID_ORIGIN: 'Endereço do ZEN antigo inválido',
  ZEN_LEGACY_INVALID_TOKEN: 'Token API Questor Zen inválido',
  ZEN_LEGACY_INVALID_RESPONSE: 'Resposta do ZEN antigo inválida',
  ZEN_LEGACY_INVALID_JOBS: 'Vínculos para a consulta do ZEN antigo inválidos',
  ZEN_LEGACY_COMPANY_NOT_FOUND: 'Empresa não encontrada no ZEN antigo',
  ZEN_LEGACY_SCOPE_MISMATCH: 'O cadastro no ZEN antigo diverge do CNPJ vinculado',
  ZEN_LEGACY_UNAUTHORIZED: 'O ZEN antigo recusou a credencial',
  ZEN_LEGACY_FORBIDDEN: 'Acesso negado pelo ZEN antigo',
  ZEN_LEGACY_RATE_LIMIT: 'Limite de consultas do ZEN antigo atingido',
  ZEN_LEGACY_API_UNAVAILABLE: 'API do ZEN antigo indisponível',
  ZEN_FISCAL_INVALID_RESPONSE: 'O Q-Drive retornou uma resposta inválida',
  ZEN_FISCAL_INVALID_CURSOR: 'Posição de leitura do Q-Drive inválida',
  ZEN_FISCAL_PARTIAL_DOCUMENTS: 'Algumas notas aguardam nova tentativa. As notas verificadas estão disponíveis no Fiscal.',
  ZEN_FISCAL_REVIEW_STATE: 'Abra o agente na conta Windows original e confira a pasta de estado das pendências do Q-Drive.',
  ZEN_FISCAL_INCOMPLETE_PAGE: 'O Q-Drive devolveu uma página incompleta',
  ZEN_FISCAL_SCOPE_MISMATCH: 'A consulta do Q-Drive diverge da empresa ou do modelo',
  ZEN_FISCAL_RANGE_LIMIT: 'Limite do Q-Drive atingido para o período',
  ZEN_FISCAL_XML_NOT_FOUND: 'Arquivo XML não encontrado no Q-Drive',
  ZEN_FISCAL_INTERRUPTED: 'Consulta fiscal interrompida',
  ZEN_LEGACY_FISCAL_INVALID_DOCUMENT: 'O documento do Q-Drive contém dados inválidos',
  ZEN_LEGACY_FISCAL_SCOPE_MISMATCH: 'Os participantes do documento divergem do CNPJ vinculado',
  ZEN_LEGACY_FISCAL_INVALID_XML: 'O XML do Q-Drive não passou na conferência',
  ZEN_LEGACY_FISCAL_UNSUPPORTED_XML: 'Formato do XML não reconhecido',
  QUESTOR_ZEN_XML_ARCHIVE: 'O arquivo XML não pôde ser salvo ou conferido no servidor Windows',
  QUESTOR_DESKTOP_ACCESS_DENIED: 'Acesso ao nWeb negado',
  QUESTOR_DESKTOP_TIMEOUT: 'Tempo de resposta do nWeb excedido',
  QUESTOR_DESKTOP_UNAVAILABLE: 'nWeb indisponível',
  QUESTOR_DESKTOP_QUERY_NOT_CONFIGURED: 'Consulta do nWeb ainda não configurada',
};
export function sourcesFor(profile) {
  if (profile === 'zen') return ['ZEN_EMPRESA'];
  if (profile === 'zen_legacy') return ['ZEN_EMPRESA', ...fiscalModels];
  return profile === 'desktop' ? [...fiscalModels] : [];
}
// Prepare the complete change before applying it so the editor can reject an oversized draft.
export function fiscalBindingsForLinkedCompanies(bindings, companiesById) {
  const linked = new Set([...bindings.values()].map(item => item.companyCnpj));
  const additions = [];
  for (const companyCnpj of linked) {
    const company = companiesById.get(companyCnpj);
    if (!company || company.active === false) continue;
    for (const source of fiscalModels) {
      if (!bindings.has(companyCnpj + ':' + source)) additions.push({ companyCnpj, source, startNsu: '0' });
    }
  }
  return { additions, exceedsLimit: bindings.size + additions.length > assignmentLimit };
}

const dates = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  dateStyle: 'short',
  timeStyle: 'short',
});
const numbers = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

const el = (tag, cls, text) => {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (text != null) item.textContent = text;
  return item;
};
function action(label, fn, primary = false) {
  const button = el('button', 'ta-button' + (primary ? ' ta-primary' : ''), label);
  button.type = 'button';
  button.addEventListener('click', fn);
  return button;
}
function installationGuide() {
  const link = el('a', 'ta-button', 'Guia de instalação');
  link.href = '/guia-agentes-questor.html';
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}
function field(caption, input) {
  const label = el('label', 'ta-field');
  label.append(el('span', '', caption), input);
  return label;
}
function stamp(value) {
  const date = value && new Date(value);
  return date && Number.isFinite(date.getTime()) ? dates.format(date) : '—';
}
function clock(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const minutes = Math.floor(seconds / 60);
  if (!minutes) return Math.max(0, Math.round(seconds)) + ' s';
  if (minutes < 60) return minutes + ' min';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + ' h ' + (minutes % 60) + ' min';
  return Math.floor(hours / 24) + ' d ' + (hours % 24) + ' h';
}
function percent(n) {
  return Number.isFinite(n) ? numbers.format(n) + '%' : '—';
}
function cnpj(n) {
  return String(n || '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

export function agentStatus(agent) {
  if (!agent.active && agent.managed !== false) return ['Desativado', 'disabled'];
  if (agent.online) return ['Online', 'online'];
  if (!agent.lastSeenAt) return ['Aguardando conexão', 'pending'];
  return ['Offline', 'offline'];
}
function status(agent) {
  const [text, cls] = agentStatus(agent);
  return el('span', 'ta-status ta-' + cls, text);
}
function table(columns) {
  const wrap = el('div', 'ta-table-wrap'),
    grid = el('table', 'ta-table');
  const header = el('thead'),
    head = el('tr');
  header.append(head);
  for (const label of columns) {
    const cell = el('th', '', label);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = el('tbody');
  grid.append(header, body);
  wrap.append(grid);
  return { wrap, body };
}
function metrics(summary) {
  const values = el('dl', 'ta-metrics');
  const add = (label, value, hint) => {
    const cell = el('div', 'ta-metric');
    cell.append(el('dt', '', label), el('dd', '', value), el('small', '', hint));
    values.append(cell);
  };
  add('Online agora', summary.online + ' / ' + summary.total, 'Agentes em comunicação');
  add(
    'Uptime médio',
    percent(summary.averageUptimePercent),
    summary.observedAgents
      ? 'Média de ' +
          summary.observedAgents +
          (summary.observedAgents === 1 ? ' agente observado' : ' agentes observados')
      : 'Aguardando a primeira comunicação'
  );
  add('Tempo online médio', clock(summary.averageOnlineSeconds), 'Por agente observado');
  add('Última consulta', stamp(summary.lastQueryAt), 'Horário de Brasília');
  add('Consultas', numbers.format(summary.queries), 'No período selecionado');
  add('Com sucesso', numbers.format(summary.successes), 'Consultas concluídas');
  add('Com erro', numbers.format(summary.errors), 'Consultas com falha');
  return values;
}
function failure(host, error, retry) {
  const panel = el('div', 'ta-message');
  panel.setAttribute('role', 'alert');
  panel.append(el('p', '', error.message || 'Não foi possível carregar as informações.'));
  if (retry) panel.append(action('Tentar novamente', retry));
  host.replaceChildren(panel);
}
export function assignmentPatch(current, nextName, nextBindings) {
  const payload = {};
  if (current.name !== nextName) payload.name = nextName;
  const normalize = (rows) =>
    rows
      .map((r) => [r.companyCnpj, r.source, String(r.startNsu ?? '0')].join(':'))
      .sort()
      .join(',');
  if (normalize(current.assignments) !== normalize(nextBindings)) payload.assignments = nextBindings;
  if (Object.keys(payload).length)
    payload.expected = {
      name: current.name,
      assignments: current.assignments.map((a) => ({
        companyCnpj: a.companyCnpj,
        source: a.source,
        startNsu: String(a.startNsu ?? '0'),
      })),
    };
  return payload;
}

export function mountTechnologyAgents(host, { page, request, canManage, canReadFiscal = false, navigate, onAuthError, onChange }) {
  const management = page === AGENT_MANAGE;
  const panel = el('section', 'ta-workspace');
  const title = el('header', 'ta-title');
  const heading = el('div');
  heading.append(
    el('h1', '', management ? 'Gerenciar agentes' : 'Visão geral dos agentes'),
    el(
      'p',
      '',
      management
        ? 'Gerencie as instalações Windows e os vínculos com as empresas.'
        : 'Acompanhe as consultas e a disponibilidade dos agentes.'
    )
  );
  const refreshButton = action('Atualizar', () => void load());
  const headingActions = el('div', 'ta-actions');
  if (management) headingActions.append(installationGuide());
  if (management && canManage) headingActions.append(action('Novo agente', () => editor(), true));
  headingActions.append(
    action('Histórico', () => {
      const id = management ? '' : selected;
      const owner = selectedAgent(id);
      const d = dialog(owner ? 'Histórico de ' + owner.name : 'Histórico dos agentes', true);
      historyView(d.body, id, 'all', d.valid);
    }),
    refreshButton
  );
  title.append(heading, headingActions);
  const controls = el('div', 'ta-controls'),
    selector = el('select'),
    period = el('select');
  const statusLine = el('p', 'ta-notice');
  statusLine.setAttribute('role', 'status');
  statusLine.hidden = true;
  const dashboard = el('div', 'ta-dashboard'),
    listing = el('div');
  if (!management) controls.append(field('Agente', selector), field('Período', period));
  for (const [v, t] of [
    [1, 'Últimas 24 horas'],
    [7, 'Últimos 7 dias'],
    [30, 'Últimos 30 dias'],
  ])
    period.append(new Option(t, String(v)));
  period.value = '7';
  panel.append(title, controls, statusLine, dashboard, listing);
  host.replaceChildren(panel);
  let agents = [],
    selected = '',
    days = 7,
    revision = 0,
    active = true,
    popup,
    timer;
  const pendingDownloads = new Set();
  const notify = (text) => {
    const dialogMessage = popup?.querySelector('[data-download-notice]');
    if (dialogMessage) dialogMessage.textContent = text;
    statusLine.textContent = text;
    statusLine.hidden = !text;
  };
  const authenticate = (error) => {
    if (error?.status === 401 && active) {
      onAuthError?.(error);
      return true;
    }
    return false;
  };
  const query = (id, dayCount) => {
    const p = new URLSearchParams({ days: String(dayCount) });
    if (id) p.set('agentId', id);
    return p;
  };
  const selectedAgent = (id) => agents.find((a) => a.id === id);

  function closeDialog() {
    if (!popup) return;
    if (popup.open) popup.close();
    popup.remove();
    popup = undefined;
  }
  function dialog(caption, full = false) {
    closeDialog();
    const modal = el('dialog', 'ta-dialog' + (full ? ' ta-full' : ''));
    modal.setAttribute('aria-label', caption);
    const header = el('header', 'ta-dialog-head'),
      body = el('div', 'ta-dialog-body');
    const close = action('Fechar', closeDialog);
    header.append(el('h2', '', caption), close);
    modal.append(header, body);
    panel.append(modal);
    popup = modal;
    modal.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeDialog();
    });
    modal.showModal();
    return { body, modal, close, valid: () => active && popup === modal };
  }
  async function download(agent, button) {
    if (pendingDownloads.has(agent.id)) return;
    pendingDownloads.add(agent.id);
    button.disabled = true;
    try {
      const blob = await request(API + '/' + encodeURIComponent(agent.id) + '/package', {
        method: 'POST',
        responseType: 'blob',
      });
      if (!active) return;
      const url = URL.createObjectURL(blob);
      try {
        const link = el('a');
        link.download = 'TRIBUTO-Agente-' + agent.id + '.zip';
        link.href = url;
        document.body.append(link);
        link.click();
        link.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
      notify(
        'Extraia o ZIP no servidor Windows e abra Iniciar.cmd. O navegador abrirá o painel de configuração do Questor. Na primeira instalação, inicie em até 20 minutos após o download.'
      );
    } catch (error) {
      if (active && !authenticate(error)) notify(error.message);
    } finally {
      pendingDownloads.delete(agent.id);
      button.disabled = false;
    }
  }
  function downloadButton(agent) {
    const btn = action('Baixar', () => void download(agent, btn));
    btn.disabled = !agent.active || pendingDownloads.has(agent.id);
    btn.setAttribute('aria-label', 'Baixar instalador de ' + agent.name);
    return btn;
  }
  function removeAgent(agent) {
    const d = dialog('Excluir agente');
    d.body.append(
      el(
        'p',
        '',
        'Excluir “' +
          agent.name +
          '”? A credencial será revogada imediatamente e a instalação deixará de sincronizar.'
      )
    );
    const actions = el('div', 'ta-actions');
    const msg = el('p', 'ta-notice');
    msg.setAttribute('role', 'alert');
    const remove = action('Excluir agente', async () => {
      remove.disabled = true;
      try {
        await request(API + '/' + encodeURIComponent(agent.id), { method: 'DELETE' });
        if (!active) return;
        if (selected === agent.id) selected = '';
        if (d.valid()) closeDialog();
        agents = agents.filter((a) => a.id !== agent.id);
        drawList();
        notify('Agente excluído e acesso revogado.');
        onChange?.();
        await load();
      } catch (error) {
        if (d.valid() && !authenticate(error)) msg.textContent = error.message;
      } finally {
        remove.disabled = false;
      }
    });
    remove.classList.add('ta-danger');
    actions.append(action('Cancelar', closeDialog), remove);
    d.body.append(msg, actions);
  }
  function historyView(body, id, dayCount, valid) {
    const filter = el('select');
    for (const [value, caption] of [
      ['all', 'Todo o histórico'],
      ['1', 'Últimas 24 horas'],
      ['7', 'Últimos 7 dias'],
      ['30', 'Últimos 30 dias'],
    ])
      filter.append(new Option(caption, value));
    filter.value = String(dayCount);
    const feed = el('div');
    body.replaceChildren(field('Período do histórico', filter), feed);
    filter.onchange = () => refresh(1);
    let seq = 0;
    async function refresh(pageIndex = 1) {
      const token = ++seq;
      const p = query(id, filter.value);
      p.set('page', String(pageIndex));
      p.set('limit', '25');
      body.setAttribute('aria-busy', 'true');
      try {
        const result = await request(API + '/monitor/history?' + p);
        if (!valid() || seq !== token) return;
        const section = el('section', 'ta-card');
        section.append(el('h3', '', 'Histórico de consultas e envios'));
        if (!result.items.length) section.append(el('p', 'ta-empty', 'Nenhum evento registrado no período.'));
        else {
          const { wrap, body: rows } = table([
            'Data e hora',
            ...(!id ? ['Agente'] : []),
            'Empresa',
            'Fonte',
            'Operação',
            'Resultado',
            'Documentos',
            'Duração',
          ]);
          for (const item of result.items) {
            const tr = el('tr');
            rows.append(tr);
            for (const value of [
              stamp(item.observedAt),
              ...(!id ? [item.agentName || item.agentId] : []),
              cnpj(item.companyCnpj) || '—',
              [models[item.source] || item.source || '—', { zen_legacy: 'ZEN antigo', zen: 'Novo ZEN' }[item.provider]].filter(Boolean).join(' · '),
              { query: 'Consulta', batch: 'Envio de lote', snapshot: 'Consulta registrada' }[item.kind] ||
                item.kind,
              eventResults[item.code] ||
                (item.status === 'error' ? 'Erro' + (item.code ? ' · ' + item.code : '') : 'Sucesso'),
              Number.isFinite(item.documents) ? numbers.format(item.documents) : '—',
              Number.isFinite(item.durationMs) ? numbers.format(item.durationMs / 1000) + ' s' : '—',
            ])
              tr.append(el('td', '', value));
          }
          section.append(wrap);
        }
        const pager = el('div', 'ta-pager');
        const back = action('Anterior', () => refresh(pageIndex - 1)),
          next = action('Próxima', () => refresh(pageIndex + 1));
        back.disabled = pageIndex === 1;
        next.disabled = !result.hasMore;
        pager.append(back, el('span', '', 'Página ' + pageIndex + ' · ' + result.total + ' eventos'), next);
        section.append(pager);
        feed.replaceChildren(section);
      } catch (error) {
        if (valid() && seq === token && !authenticate(error)) failure(feed, error, () => refresh(pageIndex));
      } finally {
        if (valid() && seq === token) body.removeAttribute('aria-busy');
      }
    }
    void refresh();
  }
  function information(agent) {
    const d = dialog('Informações de ' + agent.name, true);
    const header = el('div', 'ta-controls'),
      span = el('select');
    for (const opt of period.options) span.append(new Option(opt.textContent, opt.value));
    span.value = String(days);
    header.append(status(agent), field('Período', span));
    const stats = el('div'),
      detail = el('div', 'ta-config'),
      history = el('div');
    const bindings = el('details', 'ta-card');
    bindings.append(el('summary', '', 'Empresas e fontes vinculadas (' + agent.assignments.length + ')'));
    const ul = el('ul', 'ta-bindings');
    for (const item of agent.assignments) {
      const row = el('li', '', cnpj(item.companyCnpj) + ' · ' + (models[item.source] || item.source));
      if (canReadFiscal && fiscalModels.includes(item.source)) {
        const link = el('a', 'text-button', 'Ver notas');
        link.href = fiscalCompanyTabUrl(item.companyCnpj, item.source.toLowerCase());
        link.setAttribute('aria-label', 'Ver ' + models[item.source] + ' da empresa ' + cnpj(item.companyCnpj));
        row.append(' ', link);
      }
      ul.append(row);
    }
    if (!agent.assignments.length) ul.append(el('li', 'ta-empty', 'Nenhuma empresa vinculada para consulta.'));
    bindings.append(ul);
    d.body.append(header, stats, detail, bindings, history);
    let token = 0;
    async function render() {
      const serial = ++token,
        duration = Number(span.value);
      const valid = () => d.valid() && serial === token;
      stats.textContent = 'Carregando indicadores…';
      historyView(history, agent.id, duration, valid);
      try {
        const data = await request(API + '/monitor?' + query(agent.id, duration));
        if (!valid()) return;
        const item = data.agents.find((a) => a.id === agent.id) || agent;
        stats.replaceChildren(metrics(data.summary));
        detail.replaceChildren();
        if (item.profile === 'zen_legacy') detail.append(el('p', 'ta-form-note', 'O pacote python-1.4.3 permite localizar e baixar os XMLs arquivados no Windows e mantém a consulta avulsa de até 60 minutos por modelo. Para atualizar, use o ZIP deste mesmo agente na instalação Windows.'));
        for (const [label, value] of Object.entries({
          'Tipo de agente': profileNames[item.profile] || 'Instalação anterior',
          Servidor: item.hostname || '—',
          Versão: item.version || '—',
          'Última comunicação': stamp(item.lastSeenAt),
          'Última consulta': stamp(item.lastQueryAt),
          'Tempo do processo na última comunicação': clock(item.processUptimeSeconds),
          'Lotes na fila': String(item.queuedBatches ?? '—'),
        })) {
          const row = el('div');
          row.append(el('span', '', label), el('strong', '', value));
          detail.append(row);
        }
      } catch (error) {
        if (valid() && !authenticate(error)) failure(stats, error, render);
      }
    }
    span.onchange = render;
    void render();
  }
  function drawList() {
    const records = selected && !management ? agents.filter((a) => a.id === selected) : agents;
    const card = el('section', 'ta-card');
    card.append(el('h2', '', management ? 'Instalações' : 'Agentes no período'));
    if (!records.length) {
      card.append(el('p', 'ta-empty', 'Nenhum agente cadastrado para as empresas deste acesso.'));
      if (canManage)
        card.append(
          action('Cadastrar o primeiro agente', management ? () => editor() : () => navigate(AGENT_MANAGE), true)
        );
    } else {
      const { wrap, body } = table(['Nome do agente', 'Situação', 'Data da consulta', 'Ações']);
      for (const agent of records) {
        const tr = el('tr'),
          identity = el('td');
        body.append(tr);
        tr.append(identity);
        identity.append(el('strong', '', agent.name));
        identity.append(
          el(
            'small',
            'ta-sub',
            (profileNames[agent.profile] || 'Instalação anterior') + ' · ' + agent.assignments.length + ' vínculos'
          )
        );
        const state = el('td');
        state.append(status(agent));
        tr.append(state, el('td', '', agent.lastQueryAt ? stamp(agent.lastQueryAt) : 'Sem consulta registrada'));
        const actions = el('div', 'ta-actions');
        actions.append(action('Informações', () => information(agent)));
        if (canManage && agent.managed !== false) {
          if (management) actions.append(action('Editar', () => editor(agent)));
          actions.append(downloadButton(agent));
          const del = action('Excluir', () => removeAgent(agent));
          del.classList.add('ta-danger');
          actions.append(del);
        }
        const cell = el('td');
        cell.append(actions);
        tr.append(cell);
      }
      card.append(wrap);
    }
    listing.replaceChildren(card);
  }
  async function load() {
    const seq = ++revision;
    refreshButton.disabled = true;
    if (!listing.childElementCount) listing.textContent = 'Carregando agentes…';
    if (!management) dashboard.setAttribute('aria-busy', 'true');
    try {
      const all = await request(management ? API : API + '/monitor?' + query('', days));
      if (!active || seq !== revision) return;
      agents = all.agents;
      if (selected && !selectedAgent(selected)) selected = '';
      selector.replaceChildren(new Option('Todos os agentes', ''), ...agents.map((a) => new Option(a.name, a.id)));
      selector.value = selected;
      drawList();
      if (!management) {
        const data = selected ? await request(API + '/monitor?' + query(selected, days)) : all;
        if (!active || seq !== revision) return;
        dashboard.replaceChildren(metrics(data.summary));
      }
    } catch (error) {
      if (active && seq === revision && !authenticate(error)) {
        dashboard.replaceChildren();
        failure(listing, error, load);
      }
    } finally {
      if (active && seq === revision) {
        refreshButton.disabled = false;
        dashboard.removeAttribute('aria-busy');
      }
    }
  }

  async function editor(agent) {
    const d = dialog(agent ? 'Editar agente' : 'Novo agente');
    d.body.textContent = 'Carregando empresas…';
    let companies;
    try {
      ({ companies } = await request('/companies'));
      if (!d.valid()) return;
    } catch (error) {
      if (d.valid() && !authenticate(error)) failure(d.body, error, () => editor(agent));
      return;
    }
    d.body.replaceChildren();
    const form = el('form', 'ta-form'),
      name = el('input');
    name.required = true;
    name.minLength = 2;
    name.maxLength = 100;
    name.value = agent?.name || '';
    const search = el('input');
    search.type = 'search';
    search.placeholder = 'Nome ou CNPJ';
    const companySelect = el('select'),
      source = el('select'),
      nsu = el('input');
    const nsuField = field('NSU inicial', nsu);
    const profile = el('select');
    for (const [key, caption] of Object.entries(profileNames)) profile.append(new Option(caption, key));
    profile.value = agent?.profile || 'desktop';
    profile.disabled = Boolean(agent);
    const connectorNote = el('p', 'ta-form-note');
    const singleSource = field('Fonte', source);
    const sourceGroup = el('fieldset', 'ta-source-group');
    sourceGroup.append(el('legend', '', 'Fontes da empresa'));
    const sourceChecks = new Map();
    for (const key of sourcesFor('zen_legacy')) {
      const input = el('input');
      input.type = 'checkbox';
      input.value = key;
      sourceChecks.set(key, input);
      const label = el('label');
      label.append(input, el('span', '', models[key]));
      sourceGroup.append(label);
    }
    sourceGroup.append(action('Marcar os quatro modelos fiscais', () => {
      fiscalModels.forEach(key => { sourceChecks.get(key).checked = true; });
    }));
    let currentProfile = profile.value;
    function updateSources() {
      singleSource.hidden = profile.value === 'zen_legacy';
      sourceGroup.hidden = !singleSource.hidden;
      nsuField.hidden = profile.value !== 'desktop';
      if (nsuField.hidden) nsu.value = '0';
      source.replaceChildren(...sourcesFor(profile.value).map((key) => new Option(models[key], key)));
      connectorNote.textContent = setupNotes[profile.value] || '';
    }
    updateSources();
    profile.onchange = () => {
      if (bindings.size && !window.confirm('Trocar o tipo de agente e limpar os vínculos deste cadastro?')) {
        profile.value = currentProfile;
        return;
      }
      currentProfile = profile.value;
      bindings.clear();
      for (const input of sourceChecks.values()) input.checked = false;
      showBindings();
      updateSources();
    };
    Object.assign(nsu, { value: '0', inputMode: 'numeric', maxLength: 15, pattern: '0|[1-9][0-9]{0,14}' });
    const bindings = new Map(
      (agent?.assignments || []).map((a) => [
        a.companyCnpj + ':' + a.source,
        { companyCnpj: a.companyCnpj, source: a.source, startNsu: String(a.startNsu ?? '0') },
      ])
    );
    const companiesById = new Map(companies.map((c) => [c.cnpj, c]));
    function filter() {
      const term = search.value.trim().toLocaleLowerCase('pt-BR');
      const keep = companySelect.value;
      companySelect.replaceChildren(
        new Option('Selecione uma empresa', ''),
        ...companies
          .filter((c) => c.active !== false)
          .filter(
            (c) =>
              !term ||
              [c.name, c.cnpj, cnpj(c.cnpj)].some((v) => String(v).toLocaleLowerCase('pt-BR').includes(term))
          )
          .map((c) => new Option(c.name + ' · ' + cnpj(c.cnpj), c.cnpj))
      );
      if ([...companySelect.options].some((o) => o.value === keep)) companySelect.value = keep;
    }
    search.oninput = filter;
    filter();
    const list = el('ul', 'ta-assigned');
    const note = el('p', 'ta-form-note');
    note.setAttribute('role', 'status');
    function showBindings() {
      list.replaceChildren();
      for (const [key, item] of bindings) {
        const row = el('li');
        row.append(
          el(
            'span',
            '',
            (companiesById.get(item.companyCnpj)?.name || cnpj(item.companyCnpj)) +
              ' · ' +
              (models[item.source] || item.source) +
              (profile.value === 'desktop' ? ' · NSU ' + item.startNsu : '')
          ),
          action('Remover', () => {
            bindings.delete(key);
            showBindings();
          })
        );
        list.append(row);
      }
      if (!bindings.size) list.append(el('li', 'ta-empty', 'Nenhum vínculo adicionado.'));
    }
    showBindings();
    if (!companies.some((c) => c.active !== false))
      note.textContent = 'Nenhuma empresa ativa disponível para vincular. Confira a carteira deste acesso.';
    const add = action('Adicionar vínculo', () => {
      const chosen = profile.value === 'zen_legacy' ? [...sourceChecks.values()].filter(input => input.checked).map(input => input.value) : [source.value].filter(Boolean);
      if (!companySelect.value || !chosen.length || !/^(0|[1-9]\d{0,14})$/.test(nsu.value)) {
        note.textContent = nsuField.hidden ? 'Selecione uma empresa e pelo menos uma fonte.' : 'Selecione a empresa, a fonte e um NSU válido.';
        return;
      }
      const added = chosen.filter(model => !bindings.has(companySelect.value + ':' + model));
      if (bindings.size + added.length > assignmentLimit) {
        note.textContent = 'O limite é de 1.000 vínculos por agente.';
        return;
      }
      for (const model of chosen) {
        bindings.set(companySelect.value + ':' + model, { companyCnpj: companySelect.value, source: model, startNsu: nsu.value });
      }
      showBindings();
      note.textContent = chosen.length === 1 ? 'Vínculo atualizado.' : chosen.length + ' vínculos atualizados.';
    });
    const bind = el('fieldset', 'ta-form');
    bind.append(
      el('legend', '', 'Empresas e fontes'),
      field('Buscar empresa', search),
      field('Empresa', companySelect),
      singleSource,
      sourceGroup,
      nsuField,
      add
    );
    if (agent?.profile === 'zen_legacy') {
      bind.append(action('Adicionar notas às empresas já vinculadas', () => {
        const { additions, exceedsLimit } = fiscalBindingsForLinkedCompanies(bindings, companiesById);
        if (exceedsLimit) {
          note.textContent = 'A inclusão das ' + additions.length + ' fontes ultrapassaria o limite de 1.000 vínculos. Escolha os modelos por empresa.';
          return;
        }
        if (!additions.length) {
          note.textContent = 'Nenhum modelo a acrescentar às empresas ativas já vinculadas e visíveis na sua carteira.';
          return;
        }
        for (const item of additions) bindings.set(item.companyCnpj + ':' + item.source, item);
        showBindings();
        note.textContent = additions.length + (additions.length === 1 ? ' vínculo fiscal preparado.' : ' vínculos fiscais preparados.') + ' Revise a lista e salve as alterações.';
      }));
    }
    bind.append(list);
    const save = el('button', 'ta-button ta-primary', agent ? 'Salvar alterações' : 'Criar agente');
    save.type = 'submit';
    form.append(field('Nome do agente', name), field('Tipo de agente', profile), connectorNote, bind, note, save);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (save.disabled) return;
      const next = [...bindings.values()],
        label = name.value.trim();
      if (label.length < 2 || (!agent && !next.length)) {
        note.textContent =
          'Informe um nome de pelo menos dois caracteres e adicione um vínculo para criar o agente.';
        return;
      }
      const body = agent
        ? assignmentPatch(agent, label, next)
        : { name: label, profile: profile.value, assignments: next };
      if (!Object.keys(body).length) {
        closeDialog();
        return;
      }
      save.disabled = true;
      try {
        const response = await request(API + (agent ? '/' + encodeURIComponent(agent.id) : ''), {
          method: agent ? 'PATCH' : 'POST',
          body,
        });
        if (!active) return;
        if (d.valid()) closeDialog();
        notify(
          agent ? 'Agente atualizado.' : 'Agente cadastrado. Baixe o instalador para conectar o servidor Windows.'
        );
        onChange?.();
        void load();
        if (!agent && !popup) {
          const setup = dialog('Instalar ' + response.agent.name);
          const report = el('p', 'ta-form-note');
          report.dataset.downloadNotice = 'true';
          report.setAttribute('role', 'status');
          const installActions = el('div', 'ta-actions');
          installActions.append(downloadButton(response.agent), installationGuide());
          setup.body.append(
            el(
              'p',
              '',
              'Extraia o ZIP no servidor Windows e abra Iniciar.cmd em até 20 minutos. Configure e teste a conexão no painel local. O arquivo Guia-de-instalacao.html acompanha o pacote.'
            ),
            installActions,
            report
          );
        }
      } catch (error) {
        if (d.valid() && !authenticate(error)) note.textContent = error.message;
      } finally {
        save.disabled = false;
      }
    };
    d.body.append(form);
    name.focus();
  }
  selector.onchange = () => {
    selected = selector.value;
    void load();
  };
  period.onchange = () => {
    days = Number(period.value);
    void load();
  };
  timer = setInterval(() => {
    if (active && !document.hidden && !popup && !refreshButton.disabled) void load();
  }, 60000);
  void load();
  return () => {
    active = false;
    revision++;
    clearInterval(timer);
    closeDialog();
    panel.remove();
  };
}
