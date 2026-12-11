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
function percent(value) { return Number.isFinite(value) ? PERCENT.format(value) : '—'; }
function humanDate(value) {
  const stamp = value ? new Date(value) : null;
  return stamp && Number.isFinite(stamp.getTime()) ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' }).format(stamp) : '—';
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
  let feedbackReport = null;
  let feedbackLoading = false;
  let feedbackFailed = false;
  let statusLoading = false;
  let statusFailed = false;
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
  async function mutation(path, opts, done) {
    try {
      const result = await request(BASE + path, opts);
      showMessage(result?.message || 'Alterações salvas com sucesso.');
      integrations = null;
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
      button('Resultados dos e-mails', () => navigate('feedback'), false, 'graph-up-arrow'));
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

    const htmlCard = el('div', 'mcrm-central-integration-line');
    htmlCard.append(glyph('envelope-open'),
      el('span', '', 'Métricas dos HTMLs enviados pela Maximum: aberturas estimadas, cliques em links, pesquisas e descadastros. Não é necessário Google Analytics.'),
      button('Ver respostas e cliques', () => navigate('feedback'), false, 'arrow-right'));
    panel.append(htmlCard);
    if (!feedbackReport && !feedbackLoading && !feedbackFailed) void loadFeedback();
    if (feedbackReport) {
      const box = el('div', 'mcrm-central-stats mcrm-central-stats-compact');
      box.append(metric('Respostas confirmadas', MONEYLESS(feedbackReport.totals?.answers), 'star-half', 'Respostas com contato identificado'),
        metric('Destinatários que responderam', MONEYLESS(feedbackReport.totals?.respondents), 'people', 'Sem duplicar destinatários'),
        metric('Links mais clicados', MONEYLESS(feedbackReport.topLinks?.reduce((n, item)=>n + Number(item.clicks || 0),0)), 'cursor','Soma dos links exibidos'));
      panel.append(box);
      const recentAnswers = (feedbackReport.answers || []).slice(0, 5);
      if (recentAnswers.length) {
        const entries = recentAnswers.map(item => [item.name || item.email, item.campaign, item.answer]);
        panel.append(card('Últimas respostas do e-mail', table(['Contato','Campanha','Resposta'],entries),'chat-square-text'));
      }
    }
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

  function integrationsView() {
    const panel = el('div', 'mcrm-central-stack');
    panel.append(sectionHeading('ENVIO DE E-MAIL', 'Integração Google Workspace', 'Configure somente o remetente seguro do Nodemailer. As métricas são coletadas dos HTMLs enviados pelo CRM.'));
    if (!integrations) {
      if (!statusLoading && !statusFailed) void loadStatus();
      panel.append(empty(statusFailed ? 'Falha ao consultar conexões' : 'Carregando conexões...', 'As credenciais não são exibidas no navegador.', 'plug'));
      if (statusFailed) panel.append(button('Tentar novamente', () => void loadStatus(true)));
      return panel;
    }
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
      integrations = feedbackReport = null;
      feedbackLoading = feedbackFailed = false;
      statusLoading = statusFailed = false;
    },
  };
}
