import { createCrmJourneys } from './marketing-crm-journeys.js';

const BASE = '/marketing/crm';
const FORMAT = new Intl.NumberFormat('pt-BR');
const PERCENT = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
const MONEYLESS = value => Number.isFinite(value) ? FORMAT.format(value) : '—';

function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function glyph(name) {
  const item = el('i', 'bi bi-' + name);
  item.setAttribute('aria-hidden', 'true');
  return item;
}
function button(label, listener, primary = false, symbol) {
  const control = el('button', 'mcrm-action' + (primary ? ' mcrm-primary' : ''));
  control.type = 'button';
  if (symbol) control.append(glyph(symbol));
  control.append(document.createTextNode(label));
  control.addEventListener('click', listener);
  return control;
}
function sectionHeading(eyebrow, title, subtitle) {
  const head = el('header', 'mcrm-central-heading');
  head.append(el('span', 'mcrm-eyebrow', eyebrow), el('h3', '', title), el('p', '', subtitle));
  return head;
}
function card(title, body, iconName) {
  const block = el('article', 'mcrm-central-card');
  const header = el('div', 'mcrm-central-card-title');
  if (iconName) header.append(glyph(iconName));
  header.append(el('h4', '', title));
  block.append(header);
  if (body) block.append(body);
  return block;
}
function empty(title, description, iconName = 'inbox') {
  const box = el('div', 'mcrm-central-empty');
  box.append(glyph(iconName), el('strong', '', title), el('p', '', description));
  return box;
}
function metric(label, value, symbol, detail) {
  const item = el('article', 'mcrm-central-metric');
  const title = el('div', 'mcrm-central-metric-label');
  title.append(glyph(symbol), el('span', '', label));
  item.append(title, el('strong', '', value));
  if (detail) item.append(el('small', '', detail));
  return item;
}
function textField(label, value = '', type = 'text', required = false) {
  const group = el('label', 'mcrm-central-field');
  const input = el('input');
  input.type = type;
  input.value = value || '';
  input.required = required;
  group.append(el('span', '', label), input);
  return { group, input };
}
function selector(label, options, selected) {
  const group = el('label', 'mcrm-central-field');
  const select = el('select');
  for (const [value, description] of options) select.append(new Option(description, value));
  select.value = selected ?? '';
  group.append(el('span', '', label), select);
  return { group, select };
}
function percent(value) { return Number.isFinite(value) ? PERCENT.format(value) : '—'; }
function humanDate(value) {
  const stamp = value ? new Date(value) : null;
  return stamp && Number.isFinite(stamp.getTime()) ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' }).format(stamp) : '—';
}
function dateRange() {
  const today = new Date();
  const end = new Date(today);
  end.setDate(end.getDate() - 1);
  const start = new Date(end);
  start.setDate(start.getDate() - 27);
  const local = value => [value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-');
  return { from: local(start), to: local(end) };
}
function table(headers, rows) {
  const wrap = el('div', 'mcrm-central-table-wrap');
  const grid = el('table', 'mcrm-central-table');
  const thead = el('thead');
  const header = el('tr');
  headers.forEach(label => header.append(el('th', '', label)));
  thead.append(header);
  const tbody = el('tbody');
  for (const values of rows) {
    const row = el('tr');
    values.forEach(value => row.append(el('td', '', String(value ?? '—'))));
    tbody.append(row);
  }
  grid.append(thead, tbody);
  wrap.append(grid);
  return wrap;
}

export function createCrmCentralPanels({ request, onAuthError, showMessage, refresh, reload, navigate, canManage }) {
  const journeys = createCrmJourneys({ request, onAuthError, showMessage, reload, canManage, navigate });
  let integrations = null;
  let options = null;
  let report = null;
  let feedbackReport = null;
  let feedbackLoading = false;
  let feedbackFailed = false;
  let selectedRange = dateRange();
  let statusLoading = false;
  let optionsLoading = false;
  let optionsFailed = false;
  let reportLoading = false;
  let statusFailed = false;
  let reportFailed = false;
  let current = '';
  let lastData = null;
  let alive = true;
  let epoch = 0;

  function notify(error) {
    if (error?.status === 401) onAuthError?.(error);
    else showMessage(error?.message || 'Não foi possível concluir a operação.', true);
  }
  function rerender() { if (alive && current) refresh(); }

  async function loadStatus(force = false) {
    if (statusLoading || (!force && integrations)) return;
    const version = epoch;
    statusLoading = true;
    statusFailed = false;
    try {
      const result = await request(BASE + '/integrations/status');
      if (version === epoch && alive) integrations = result;
    } catch (error) {
      if (version === epoch && alive) { statusFailed = true; notify(error); }
    } finally {
      if (version === epoch && alive) { statusLoading = false; rerender(); }
    }
  }
  async function loadOptions(force = false) {
    if (optionsLoading || (!force && (options || optionsFailed))) return;
    const version = epoch;
    optionsLoading = true;
    optionsFailed = false;
    try {
      const result = await request(BASE + '/google/options');
      if (version === epoch && alive) options = result;
    } catch (error) {
      if (version === epoch && alive) { optionsFailed = true; notify(error); }
    } finally {
      if (version === epoch && alive) { optionsLoading = false; rerender(); }
    }
  }
  async function loadReport(force = false) {
    if (reportLoading || (!force && report)) return;
    if (!integrations?.google?.connected) return;
    const version = epoch;
    reportLoading = true;
    reportFailed = false;
    if (force) report = null;
    try {
      const url = BASE + '/analytics?' + new URLSearchParams(selectedRange);
      const result = await request(url);
      if (version === epoch && alive) report = result;
    } catch (error) {
      if (version === epoch && alive) { reportFailed = true; notify(error); }
    } finally {
      if (version === epoch && alive) { reportLoading = false; rerender(); }
    }
  }
  async function mutation(path, opts, done) {
    try {
      const result = await request(BASE + path, opts);
      showMessage(result?.message || 'Alterações salvas com sucesso.');
      integrations = null;
      options = null;
      optionsFailed = false;
      report = null;
      await loadStatus(true);
      done?.(result);
      return result;
    } catch (error) { notify(error); return null; }
  }

  async function loadFeedback(force = false) {
    if (feedbackLoading || (!force && feedbackReport)) return;
    const version = epoch;
    feedbackLoading = true;
    feedbackFailed = false;
    try {
      const result = await request(BASE + '/feedback/report');
      if (version === epoch && alive) feedbackReport = result;
    } catch (error) {
      if (version === epoch && alive) { feedbackFailed = true; notify(error); }
    } finally {
      if (version === epoch && alive) { feedbackLoading = false; rerender(); }
    }
  }
  function feedbackView() {
    const panel = el('div', 'mcrm-central-stack');
    panel.append(sectionHeading('RELACIONAMENTO', 'Respostas & Avaliações',
      'Veja as notas, as respostas às perguntas e os cliques associados a cada campanha e destinatário.'));
    if (!feedbackReport && !feedbackLoading && !feedbackFailed) void loadFeedback();
    if (!feedbackReport) {
      panel.append(empty(feedbackFailed ? 'Falha ao carregar avaliações' : 'Carregando respostas...',
        feedbackFailed ? 'Revise as permissões do CRM e tente novamente.' : 'As respostas confirmadas aparecem aqui, identificadas por e-mail.', 'star-half'));
      if (feedbackFailed) panel.append(button('Tentar novamente', () => void loadFeedback(true), false, 'arrow-clockwise'));
      return panel;
    }
    const { answers = [], topLinks = [], totals = {} } = feedbackReport;
    const stats = el('div', 'mcrm-central-stats');
    stats.append(metric('Respostas', MONEYLESS(totals.answers), 'chat-square-heart', 'Perguntas respondidas'),
      metric('Pessoas', MONEYLESS(totals.respondents), 'people', 'Destinatários únicos'),
      metric('Campanhas', MONEYLESS(totals.campaigns), 'envelope-paper', 'Campanhas com respostas'),
      metric('Links clicados', MONEYLESS(topLinks.reduce((n, r) => n + r.clicks, 0)), 'cursor',
        'Cliques nas URLs mais acessadas'));
    panel.append(stats);
    if (answers.length) {
      const rating = answers.filter(row => row.kind === 'rating');
      if (rating.length) {
        const dist = [0,1,2,3,4,5].map(n => ({ label: String(n), count: rating.filter(row => row.answer === String(n)).length }));
        const max = Math.max(1, ...dist.map(row => row.count));
        const diagram = el('div', 'mcrm-feedback-chart');
        for (const item of dist) {
          const bar = el('div', 'mcrm-feedback-bar');
          bar.append(el('span', '', 'Nota ' + item.label));
          const track = el('div');
          const fill = el('span');
          fill.style.width = Math.max(2, 100 * item.count / max) + '%';
          track.append(fill);
          bar.append(track, el('strong', '', String(item.count)));
          diagram.append(bar);
        }
        panel.append(card('Distribuição das avaliações', diagram, 'bar-chart'));
      }
      const list = card('Histórico de respostas', table(
        ['Data', 'Contato', 'E-mail', 'Campanha', 'Pergunta', 'Resposta'],
        answers.map(row => [humanDate(row.answered_at), row.name || '—', row.email,
          row.campaign, row.question, row.answer])), 'chat-square-text');
      const csv = button('Exportar respostas CSV', () => {
        const safe = value => {
          let s = String(value ?? '');
          if (/^[\s\u0000-\u001f]*[=+\-@]/.test(s)) s = "'" + s;
          return '"' + s.replace(/"/g, '""') + '"';
        };
        const rows = [['Data','Contato','Email','Campanha','Pergunta','Resposta'],
          ...answers.map(row => [humanDate(row.answered_at),row.name,row.email,row.campaign,row.question,row.answer])];
        const content = '\ufeff' + rows.map(row => row.map(safe).join(';')).join('\r\n');
        const blob = URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));
        const anchor = document.createElement('a');
        anchor.href = blob;
        anchor.download = 'maximum-crm-avaliacoes.csv';
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(blob), 1000);
      }, false, 'download');
      list.append(csv);
      panel.append(list);
    } else {
      panel.append(empty('Nenhuma resposta confirmada',
        'Crie uma página usando o template Maximum Avalia, adicione perguntas e envie o HTML pela campanha para coletar respostas.', 'star'));
    }
    if (topLinks.length) {
      panel.append(card('Links mais clicados', table(['Link', 'Cliques'],
        topLinks.map(row => [row.targetUrl, MONEYLESS(row.clicks)])), 'cursor'));
    }
    panel.append(el('p', 'mcrm-central-footnote', feedbackReport.note || 'Aberturas por pixel são aproximações.'));
    return panel;
  }

  function overview(data) {
    const panel = el('div', 'mcrm-central-stack');
    const hero = el('section', 'mcrm-central-hero');
    const copy = el('div');
    copy.append(el('span', 'mcrm-eyebrow', 'MAXIMUM • CENTRAL DE RELACIONAMENTO'), el('h3', '', 'Marketing em uma única central'),
      el('p', '', 'Visualize seus contatos, acompanhe resultados e organize comunicações com controle de consentimento.'));
    const actions = el('div', 'mcrm-central-hero-actions');
    actions.append(button('Nova campanha', () => navigate('campaigns'), true, 'plus-lg'),
      button('Ver relatórios', () => navigate('analytics'), false, 'graph-up-arrow'));
    hero.append(copy, actions);
    panel.append(hero);

    const totals = data?.totals || {};
    const stats = el('div', 'mcrm-central-stats');
    stats.append(
      metric('Inscritos ativos', MONEYLESS(totals.subscribed), 'people', 'Base apta a receber campanhas'),
      metric('E-mails enviados', MONEYLESS(totals.sent), 'send', 'Total registrado'),
      metric('Taxa de abertura', percent(Number.isFinite(totals.openRate) ? totals.openRate / 100 : null), 'envelope-open', 'Quando disponível no provedor'),
      metric('Conversões', MONEYLESS(totals.conversions), 'bullseye', 'Conversões rastreadas'),
    );
    panel.append(stats);
    const contactDays = [];
    const today = new Date();
    for (let d = 13; d >= 0; d--) {
      const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - d));
      const key = day.toISOString().slice(0,10);
      contactDays.push({ date: key.replaceAll('-', ''), sessions: (data?.subscribers || [])
        .filter(person => String(person.createdAt || '').slice(0,10) === key).length });
    }
    const charts = el('div', 'mcrm-central-grid');
    charts.append(card('Novos contatos • últimos 14 dias', chart(contactDays, 'contatos'), 'graph-up-arrow'));
    const engagement = el('div', 'mcrm-central-health');
    engagement.append(el('p', '', 'Desempenho das campanhas'),
      el('strong', '', MONEYLESS(totals.clicked) + ' cliques registrados'),
      el('p', 'mcrm-central-disclaimer', 'Aberturas estimadas: ' + MONEYLESS(totals.opened)
        + ' · E-mails enviados: ' + MONEYLESS(totals.sent)),
      el('p', 'mcrm-central-disclaimer', 'Dados capturados nas campanhas; sem simulações.'));
    charts.append(card('Engajamento por e-mail', engagement, 'cursor'));
    panel.append(charts);


    const grid = el('div', 'mcrm-central-grid');
    const recent = el('div', 'mcrm-central-list');
    const campaigns = [...(data?.campaigns || [])].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)).slice(0, 5);
    if (!campaigns.length) recent.append(empty('Sua primeira campanha começa aqui', 'Crie uma campanha para acompanhar seus resultados em um só lugar.', 'envelope-paper'));
    for (const campaign of campaigns) {
      const row = el('div', 'mcrm-central-list-row');
      const text = el('div');
      text.append(el('strong', '', campaign.name || 'Campanha sem título'),
        el('small', '', (campaign.status === 'sent' ? 'Enviada' : campaign.status === 'draft' ? 'Rascunho' : 'Em andamento') + ' · ' + humanDate(campaign.updatedAt)));
      row.append(glyph('envelope'), text, el('span', 'mcrm-central-list-count', MONEYLESS(campaign.sentCount)));
      recent.append(row);
    }
    const campaignCard = card('Campanhas recentes', recent, 'activity');
    campaignCard.append(button('Ver todas as campanhas', () => navigate('campaigns'), false, 'arrow-right'));
    const health = el('div', 'mcrm-central-health');
    const total = (data?.subscribers || []).length;
    const subscribed = (data?.subscribers || []).filter(c => c.status === 'subscribed').length;
    const unsubscribed = (data?.subscribers || []).filter(c => c.status === 'unsubscribed').length;
    const pending = Math.max(0, total - subscribed - unsubscribed);
    const meter = el('div', 'mcrm-central-progress');
    const bar = el('span');
    bar.style.width = (total ? Math.round(subscribed / total * 100) : 0) + '%';
    meter.append(bar);
    health.append(el('p', '', 'Público apto para comunicação'), el('strong', '', total ? percent(subscribed / total) : '—'), meter);
    const legend = el('div', 'mcrm-central-legend');
    for (const [label, value, state] of [
      ['Inscritos', subscribed, 'active'], ['Pendentes', pending, 'pending'], ['Descadastrados', unsubscribed, 'inactive'],
    ]) {
      const item = el('div');
      item.dataset.state = state;
      item.append(el('span', '', label), el('strong', '', MONEYLESS(value)));
      legend.append(item);
    }
    health.append(legend);
    const baseCard = card('Saúde da base', health, 'person-check');
    baseCard.append(button('Gerenciar contatos', () => navigate('subscribers'), false, 'arrow-right'));
    grid.append(campaignCard, baseCard);
    panel.append(grid);

    const line = el('div', 'mcrm-central-integration-line');
    const connected = Boolean(integrations?.google?.connected);
    line.append(glyph(connected ? 'check-circle' : 'plug'),
      el('span', '', connected ? 'Google conectado: relatórios de tráfego disponíveis no Analytics.'
        : 'Conecte Google Analytics 4 e Search Console para acompanhar o desempenho do site.'),
      button(connected ? 'Abrir Analytics' : 'Configurar Google', () => navigate(connected ? 'analytics' : 'integrations')));
    panel.append(line);
    if (!integrations && !statusLoading) void loadStatus();
    return panel;
  }

  function chart(daily, unit = 'sessões') {
    const wrap = el('div', 'mcrm-central-chart');
    const max = Math.max(1, ...daily.map(item => Number(item.sessions || 0)));
    const step = Math.max(1, Math.ceil(daily.length / 14));
    daily.forEach((item, index) => {
      const group = el('div', 'mcrm-central-bar-group');
      const bar = el('div', 'mcrm-central-bar');
      bar.style.height = Math.max(3, Number(item.sessions || 0) / max * 100) + '%';
      bar.title = item.date + ': ' + MONEYLESS(item.sessions) + ' ' + unit;
      const foot = el('small', '', index % step === 0 ? String(item.date || '').slice(6, 8) + '/' + String(item.date || '').slice(4, 6) : '');
      group.append(bar, foot);
      wrap.append(group);
    });
    return wrap;
  }

  function analytics() {
    const panel = el('div', 'mcrm-central-stack');
    panel.append(sectionHeading('GOOGLE • DADOS REAIS', 'Analytics & aquisição', 'Consulte o GA4 e as pesquisas do Google Search Console diretamente no CRM.'));
    if (!integrations) {
      if (!statusLoading && !statusFailed) void loadStatus();
      panel.append(empty(statusFailed ? 'Não foi possível carregar as integrações' : 'Verificando conexão...', statusFailed
        ? 'Atualize o painel para tentar novamente.' : 'Consultando permissões e dados disponíveis.', 'arrow-repeat'));
      if (statusFailed) panel.append(button('Tentar novamente', () => void loadStatus(true)));
      return panel;
    }
    if (!integrations.google.connected) {
      const box = empty('Conecte sua conta Google', 'Autorize uma conta que tenha acesso ao Analytics 4 e ao Search Console. Nenhuma métrica será inventada.', 'google');
      box.append(button('Ir para integrações', () => navigate('integrations'), true, 'plug'));
      panel.append(box);
      return panel;
    }
    const filters = el('div', 'mcrm-central-date-bar');
    const from = textField('De', selectedRange.from, 'date', true);
    const to = textField('Até', selectedRange.to, 'date', true);
    const go = button('Atualizar indicadores', () => {
      if (!from.input.reportValidity() || !to.input.reportValidity()) return;
      const start = new Date(from.input.value), end = new Date(to.input.value);
      if (end < start || end - start > 90 * 86400000) { showMessage('Selecione um período de até 90 dias.', true); return; }
      selectedRange = { from: from.input.value, to: to.input.value };
      void loadReport(true);
    }, true, 'arrow-clockwise');
    filters.append(from.group, to.group, go);
    panel.append(filters);
    if (!integrations.google.propertyId && !integrations.google.siteUrl) {
      const box = empty('Selecione as propriedades', 'Defina uma propriedade do GA4 ou um site do Search Console na aba Integrações.', 'sliders');
      box.append(button('Escolher propriedades', () => navigate('integrations'), true));
      panel.append(box);
      return panel;
    }
    if (!report && !reportLoading && !reportFailed) void loadReport();
    if (!report) {
      panel.append(empty(reportFailed ? 'Não foi possível obter os relatórios' : 'Consultando dados do Google...', reportFailed
        ? 'Confira se o acesso às propriedades ainda está autorizado.' : 'As métricas são consultadas por API, sem valores simulados.', 'graph-up'));
      return panel;
    }
    if (report.warnings?.length) {
      const warning = el('p', 'mcrm-central-warning', report.warnings.join(' '));
      panel.append(warning);
    }
    if (report.ga4) {
      panel.append(sectionHeading('GA4', 'Visão do site', 'Usuários, visitas e engajamento no período selecionado.'));
      const stats = el('div', 'mcrm-central-stats');
      const totals = report.ga4.totals || {};
      stats.append(
        metric('Usuários', MONEYLESS(totals.totalUsers), 'people', 'Pessoas com atividade'),
        metric('Sessões', MONEYLESS(totals.sessions), 'activity', 'Visitas registradas'),
        metric('Visualizações', MONEYLESS(totals.screenPageViews), 'eye', 'Páginas e telas'),
        metric('Engajamento', percent(totals.sessions ? totals.engagedSessions / totals.sessions : null), 'graph-up-arrow', 'Sessões engajadas / sessões'),
      );
      panel.append(stats);
      const grid = el('div', 'mcrm-central-grid');
      const trend = card('Sessões por dia', report.ga4.daily?.length ? chart(report.ga4.daily) : empty('Sem dados no período', 'Não há sessões registradas.', 'graph-up'), 'bar-chart');
      const channels = card('Canais de aquisição', report.ga4.channels?.length
        ? table(['Origem', 'Sessões'], report.ga4.channels.map(item => [item.name, MONEYLESS(item.sessions)]))
        : empty('Sem canais registrados', 'Nenhum canal disponível.', 'diagram-3'), 'diagram-3');
      grid.append(trend, channels);
      panel.append(grid);
    }
    if (report.searchConsole) {
      panel.append(sectionHeading('SEARCH CONSOLE', 'Desempenho nas pesquisas', 'Consultas de busca que trouxeram visibilidade para o site.'));
      const sc = report.searchConsole;
      if (sc.topQueries?.length) {
        const stats = el('div', 'mcrm-central-stats mcrm-central-stats-compact');
        stats.append(metric('Cliques nas consultas exibidas', MONEYLESS(sc.clicks), 'cursor', 'Soma das consultas retornadas'),
          metric('Impressões nas consultas exibidas', MONEYLESS(sc.impressions), 'eye', 'Não representa necessariamente o total do site'));
        panel.append(stats);
        panel.append(card('Principais buscas', table(['Consulta', 'Cliques', 'Impressões', 'CTR', 'Posição'], sc.topQueries.map(item => [
          item.query, MONEYLESS(item.clicks), MONEYLESS(item.impressions), percent(item.ctr), Number(item.position || 0).toFixed(1).replace('.', ','),
        ])), 'search'));
      } else panel.append(empty('Sem pesquisas no período', 'Não há consultas disponíveis para o intervalo selecionado.', 'search'));
    }
    return panel;
  }

  function integrationsView() {
    const panel = el('div', 'mcrm-central-stack');
    panel.append(sectionHeading('CONEXÕES', 'Central de integrações', 'Gerencie o remetente de e-mail e as contas Google com credenciais protegidas no servidor.'));
    if (!integrations) {
      if (!statusLoading && !statusFailed) void loadStatus();
      panel.append(empty(statusFailed ? 'Falha ao consultar conexões' : 'Carregando conexões...', 'As credenciais não são exibidas no navegador.', 'plug'));
      if (statusFailed) panel.append(button('Tentar novamente', () => void loadStatus(true)));
      return panel;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get('google') === 'connected') panel.append(el('p', 'mcrm-central-success', 'Conta Google conectada. Agora escolha as propriedades a acompanhar.'));
    if (params.get('google') === 'error') panel.append(el('p', 'mcrm-central-warning', 'Não foi possível concluir a autorização Google. Tente conectar novamente.'));
    const grid = el('div', 'mcrm-central-grid');
    const mail = integrations.email;
    const mailContent = el('div', 'mcrm-central-setting');
    mailContent.append(el('p', '', mail.provider === 'workspace'
      ? 'Google Workspace ativo: no-reply@maximumcontabil.com.br'
      : 'O remetente padrão será no-reply@maximumcontabil.com.br. Use uma senha de app Google (não a senha normal da conta).'));
    const meta = el('div', 'mcrm-central-metadata');
    meta.append(el('span', '', mail.provider === 'workspace' ? '● Google Workspace configurado' : '○ Workspace pendente'),
      el('span', '', mail.provider === 'workspace' ? 'Nodemailer · SMTP TLS' : 'smtp.gmail.com · porta 465'));
    mailContent.append(meta);
    if (canManage()) {
      if (!mail.readyToConfigure) mailContent.append(el('p', 'mcrm-central-warning',
        'Para armazenar as credenciais com segurança, configure CRM_INTEGRATIONS_KEY e CRM_PUBLIC_URL no servidor.'));
      const form = el('form', 'mcrm-central-config-form');
      const user = textField('Conta Google Workspace de autenticação', mail.user || 'no-reply@maximumcontabil.com.br', 'email', true);
      const appPassword = textField('Senha de aplicativo (16 letras)', '', 'password', !mail.workspaceConfigured);
      appPassword.input.placeholder = mail.workspaceConfigured ? 'Deixe vazio para manter a senha atual' : 'Senha de app do Google Workspace';
      appPassword.input.autocomplete = 'new-password';
      appPassword.input.maxLength = 30;
      const reply = textField('Responder para (opcional)', mail.replyTo || '', 'email');
      form.append(user.group, appPassword.group, reply.group, el('p', 'mcrm-central-disclaimer',
        'Remetente obrigatório: no-reply@maximumcontabil.com.br. O endereço autenticado deve ser do domínio da Maximum. Para usar um alias, autorize-o previamente na conta Workspace.'));
      const save = button('Salvar conexão Workspace', () => form.requestSubmit(), true, 'check2');
      save.disabled = !mail.readyToConfigure;
      const actions = el('div', 'mcrm-central-form-actions');
      actions.append(save);
      if (mail.workspaceConfigured) actions.append(button('Desconectar Workspace', async () => {
        if (!window.confirm('Remover as credenciais do Google Workspace? Os envios em fila não continuarão sem outro provedor configurado.')) return;
        await mutation('/integrations/workspace', { method: 'DELETE' });
      }, false, 'trash'));
      form.append(actions);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (!form.reportValidity()) return;
        save.disabled = true;
        try {
          await mutation('/integrations/workspace', { method: 'PUT', body: {
            user: user.input.value.trim(), appPassword: appPassword.input.value.trim(), replyTo: reply.input.value.trim(),
          } });
        } finally { if (save.isConnected) save.disabled = !mail.readyToConfigure; }
      });
      mailContent.append(form);
      if (mail.provider === 'workspace') {
        const testForm = el('form', 'mcrm-central-test-form');
        const recipient = textField('Enviar e-mail de teste para', '', 'email', true);
        const verify = button('Verificar SMTP', async () => {
          verify.disabled = true;
          try { await mutation('/integrations/workspace/verify', { method: 'POST' }); }
          finally { verify.disabled = false; }
        }, false, 'shield-check');
        const send = button('Enviar teste', () => testForm.requestSubmit(), true, 'send');
        testForm.append(recipient.group, verify, send);
        testForm.addEventListener('submit', async event => {
          event.preventDefault();
          if (!testForm.reportValidity()) return;
          send.disabled = true;
          try { await mutation('/integrations/email/test', { method: 'POST', body: { to: recipient.input.value.trim() } }); }
          finally { send.disabled = false; }
        });
        mailContent.append(testForm);
      }
    }
    grid.append(card('Envio via Google Workspace • Nodemailer', mailContent, 'envelope-paper'));

    const google = integrations.google;
    const googleContent = el('div', 'mcrm-central-setting');
    googleContent.append(el('p', '', google.connected
      ? 'Conta conectada: ' + google.email : 'Conecte uma conta Google com acesso autorizado ao GA4 e ao Search Console.'));
    googleContent.append(el('p', 'mcrm-central-disclaimer', 'Permissões solicitadas: leitura do Analytics, leitura do Search Console e identificação da conta.'));
    if (canManage()) {
      const setup = el('form', 'mcrm-central-config-form');
      const clientId = textField('OAuth Client ID (Google Cloud)', google.clientId || '', 'text', true);
      const clientSecret = textField('OAuth Client Secret', '', 'password', !google.clientConfigured);
      clientSecret.input.autocomplete = 'new-password';
      clientSecret.input.placeholder = google.clientConfigured ? 'Deixe vazio para manter o segredo atual' : 'GOCSPX-…';
      const callback = el('div', 'mcrm-central-callback');
      callback.append(el('strong', '', 'URI de retorno HTTPS para cadastrar no Google Cloud'),
        el('code', '', google.redirectUri || 'Configure CRM_PUBLIC_URL para gerar a URI.'));
      setup.append(clientId.group, clientSecret.group, callback);
      const saveOAuth = button('Salvar aplicativo OAuth', () => setup.requestSubmit(), false, 'shield-lock');
      saveOAuth.disabled = !mail.readyToConfigure;
      setup.append(saveOAuth);
      setup.addEventListener('submit', async event => {
        event.preventDefault();
        if (!setup.reportValidity()) return;
        saveOAuth.disabled = true;
        try {
          await mutation('/integrations/google-client', { method: 'PUT',
            body: { clientId: clientId.input.value.trim(), clientSecret: clientSecret.input.value.trim() } });
        } finally { if (saveOAuth.isConnected) saveOAuth.disabled = !mail.readyToConfigure; }
      });
      googleContent.append(setup);
      googleContent.append(el('p', 'mcrm-central-disclaimer',
        'O Google exige uma criação inicial do aplicativo no Google Cloud. Depois disso, a autorização e a seleção das propriedades são feitas inteiramente aqui no CRM.'));
      if (!google.readyToConnect) googleContent.append(el('p', 'mcrm-central-warning',
        'Cadastre o cliente OAuth acima e configure CRM_INTEGRATIONS_KEY e CRM_PUBLIC_URL no servidor.'));
      if (!google.connected) {
        const connect = button('Conectar conta Google', async () => {
          connect.disabled = true;
          try {
            const data = await request(BASE + '/google/connect', { method: 'POST' });
            const url = new URL(data.authorizationUrl);
            if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth') throw new Error();
            window.location.assign(url.href);
          } catch (error) { notify(error); connect.disabled = false; }
        }, true, 'google');
        connect.disabled = !google.readyToConnect;
        googleContent.append(connect);
      } else {
        if (!options && !optionsLoading && !optionsFailed) void loadOptions();
        if (options) {
          const form = el('form', 'mcrm-central-config-form');
          const properties = selector('Propriedade Google Analytics 4', [['', 'Nenhuma propriedade'], ...options.properties.map(item =>
            [item.id, item.name + ' • ' + item.id])], google.propertyId);
          const sites = selector('Site do Google Search Console', [['', 'Nenhum site'], ...options.sites.map(item =>
            [item.url, item.url])], google.siteUrl);
          form.append(properties.group, sites.group);
          const save = button('Salvar propriedades', () => form.requestSubmit(), true, 'check2');
          form.append(save);
          form.addEventListener('submit', async event => {
            event.preventDefault();
            save.disabled = true;
            await mutation('/google/selection', {
              method: 'PUT', body: { propertyId: properties.select.value, siteUrl: sites.select.value },
            });
          });
          googleContent.append(form);
          if (!options.analyticsAvailable || !options.searchAvailable) googleContent.append(el('p', 'mcrm-central-warning',
            'Uma das APIs não respondeu. Ative as APIs Analytics Data, Analytics Admin e Search Console no Google Cloud.'));
        } else if (optionsFailed) {
          googleContent.append(el('p', 'mcrm-central-warning', 'Não foi possível consultar as propriedades. Verifique as permissões do Google Cloud.'));
          googleContent.append(button('Tentar novamente', () => void loadOptions(true), false, 'arrow-clockwise'));
        } else googleContent.append(el('p', 'mcrm-central-disclaimer', 'Consultando propriedades autorizadas...'));
        googleContent.append(button('Desconectar Google', async () => {
          if (!window.confirm('Desconectar o Google e interromper o acesso aos relatórios?')) return;
          await mutation('/google/disconnect', { method: 'POST' });
        }, false, 'plug'));
      }
    } else if (google.connected) googleContent.append(el('p', 'mcrm-central-disclaimer',
      'GA4: ' + (google.propertyId || 'não selecionada') + ' • Search Console: ' + (google.siteUrl || 'não selecionado')));
    grid.append(card('Google Analytics & Search Console', googleContent, 'google'));
    panel.append(grid);
    panel.append(el('p', 'mcrm-central-footnote',
      'Os envios em massa seguem os limites do provedor. O descadastro por link e o bloqueio de contatos descadastrados continuam ativos nas campanhas.'));
    return panel;
  }

  return {
    render(view, data) {
      alive = true;
      current = view;
      lastData = data;
      if (view === 'overview') return overview(data);
      if (view === 'analytics') return analytics();
      if (view === 'integrations') return integrationsView();
      if (view === 'feedback') return feedbackView();
      if (view === 'segments' || view === 'automations') return journeys.render(view, data);
      return el('div');
    },
    refresh() { if (current === 'integrations') void loadStatus(true); },
    clear() {
      epoch += 1;
      alive = false;
      current = '';
      lastData = null;
      integrations = options = report = feedbackReport = null;
      feedbackLoading = feedbackFailed = false;
      statusLoading = optionsLoading = reportLoading = statusFailed = reportFailed = optionsFailed = false;
    },
  };
}
