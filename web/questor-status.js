import { eventResults } from './technology-agents.js';
import { fiscalCompanyTabUrl } from './fiscal-navigation.js';

const dates = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
function el(tag, value, className) {
  const node = document.createElement(tag);
  if (value != null) node.textContent = value;
  if (className) node.className = className;
  return node;
}
function when(value) {
  const date = new Date(value || NaN);
  return Number.isFinite(+date) ? dates.format(date) : 'Aguardando sincronização';
}

const modelNames = { NFE: 'NF-e', NFCE: 'NFC-e', CTE: 'CT-e', NFSE: 'NFS-e' };
export function questorProviderName(provider) {
  return ({ desktop: 'Questor Desktop', zen: 'Questor ZEN', zen_legacy: 'Questor ZEN antigo' })[provider] || 'Questor';
}

const readinessLabels = {
  not_selected: 'Selecione Questor como origem no cadastro da empresa.',
  not_assigned: 'Vincule este modelo e CNPJ ao agente em Tecnologia → Agentes.',
  schedule_disabled: 'Ative o horário deste modelo no cadastro da empresa.',
  never_connected: 'O agente vinculado ainda não enviou o primeiro sinal.',
  update_required: 'Atualize o pacote do agente no Windows para coletar notas.',
  offline: 'O agente fiscal está sem sinal recente. Confira a execução no Windows.',
  outside_window: 'Aguardando a janela de consulta.',
  queued: 'Solicitação aguardando leitura pelo agente.',
  error: 'Falha na última consulta.',
  collecting: 'Coleta em andamento.',
  empty: 'Consulta concluída sem documentos recebidos.',
  received: 'Documentos recebidos.',
  awaiting_first_page: 'Agente conectado. Aguardando o primeiro lote fiscal.',
};

export function mountQuestorStatus(root, { key, request, onUnauthorized, onReceived }) {
  let closed = false, active, timer;
  const card = el('section', null, 'surface fiscal-area-content');
  card.setAttribute('aria-label', 'Sincronização de notas pelo Questor');
  const heading = el('header', null, 'fiscal-company-header');
  const title = el('div');
  title.append(el('h2', 'Notas fiscais · Questor'), el('p', 'Recebimentos do agente por empresa e modelo fiscal.'));
  const refresh = el('button', 'Verificar sincronização', 'button button-quiet');
  refresh.type = 'button';
  const documentLink = el('a', 'Ver documentos fiscais', 'button button-quiet');
  documentLink.href = fiscalCompanyTabUrl(key, 'documentos');
  const actions = el('div', null, 'fiscal-company-actions');
  actions.append(documentLink, refresh);
  const state = el('p', 'Verificando a origem das notas…');
  state.setAttribute('role', 'status');
  const details = el('div');
  const feedback = el('p'); feedback.setAttribute('role', 'status'); feedback.hidden = true;
  let submitting = false;
  const life = new AbortController();
  heading.append(title, actions);
  card.append(heading, state, details, feedback);
  root.replaceChildren(card);

  async function requestSync(sources, buttons) {
    if (closed || submitting) return;
    submitting = true;
    for (const button of buttons) button.disabled = true;
    feedback.hidden = false;
    feedback.textContent = 'Registrando consulta…';
    const messages = [];
    try {
      for (const source of sources) {
        if (closed) return;
        try {
          const result = await request('/fiscal/questor/companies/' + encodeURIComponent(key) + '/sync/' + source,
            { method: 'POST', body: {}, signal: life.signal });
          messages.push(modelNames[source] + ' — consulta solicitada até ' + when(result.expiresAt) + ' (Brasília).');
        } catch (error) {
          if (closed || life.signal.aborted) return;
          messages.push(modelNames[source] + ' — ' + (error.message || 'Falha ao solicitar a consulta.'));
          if (error.status === 401) { onUnauthorized?.(error); break; }
        }
      }
    } finally {
      submitting = false;
      if (!closed) {
        feedback.textContent = messages.join(' ');
        for (const button of buttons) button.disabled = false;
        await load();
      }
    }
  }

  function showReadiness(data, streams) {
    const zen = data.zen;
    if (!data.selected || !Array.isArray(zen?.models)) return;
    if (!zen.hasAssignment && streams.some(stream => stream.provider === 'desktop')) return;
    details.append(el('h3', 'Coleta pelo ZEN antigo'));
    if (zen.models.every(model => model.state === 'not_assigned')) {
      details.append(el('p', 'Vincule este CNPJ e os modelos de notas em Tecnologia → Agentes → Gerenciar → Editar. O vínculo “Cadastro de empresas” permite a consulta ao CRM.'));
      return;
    }
    const buttons = [];
    const available = zen.models.filter(model => modelNames[model.source] && model.canRequest).map(model => model.source);
    function syncButton(label, sources) {
      const button = el('button', label, 'button button-quiet');
      button.type = 'button';
      button.disabled = submitting;
      button.addEventListener('click', () => void requestSync(sources, buttons));
      buttons.push(button);
      return button;
    }
    if (data.canRequestSync && available.length > 1) {
      details.append(syncButton('Consultar modelos disponíveis', available));
    }
    const wrap = el('div', null, 'fiscal-company-table-wrap');
    const table = el('table', null, 'fiscal-company-table');
    const head = el('tr'), thead = el('thead'), body = el('tbody');
    for (const label of ['Modelo', 'Coleta', 'Último sinal']) { const th = el('th', label); th.scope = 'col'; head.append(th); }
    thead.append(head); table.append(thead, body);
    for (const model of zen.models) {
      if (!modelNames[model.source]) continue;
      const row = el('tr'), status = el('td'), signal = el('td');
      status.append(el('span', readinessLabels[model.state] || 'Aguardando agente.'));
      if (model.state === 'outside_window' && model.schedule?.time) {
        status.append(el('div', 'Horário configurado: ' + model.schedule.time + ' (Brasília).'));
      }
      if (model.manual) {
        const { state, expiresAt, pages } = model.manual;
        const label = state === 'completed' ? 'Consulta avulsa concluída' : state === 'expired' ? 'Janela avulsa encerrada' : 'Janela avulsa até ' + when(expiresAt);
        status.append(el('div', label + ' · ' + pages + (pages === 1 ? ' lote recebido.' : ' lotes recebidos.')));
      }
      if (model.lastError) status.append(el('div', (eventResults[model.lastError.code] || 'Ocorrência ' + model.lastError.code) + ' · ' + when(model.lastError.at)));
      if (model.manualUpdateRequired) {
        status.append(el('div', 'Para repetir a consulta avulsa, atualize o agente no Windows. A versão 1.3 aceita apenas a primeira carga do modelo.'));
      }
      if (data.canRequestSync && model.canRequest) {
        const button = syncButton('Consultar agora', [model.source]);
        button.setAttribute('aria-label', 'Consultar agora ' + modelNames[model.source]);
        status.append(button);
      }
      if (model.lastSignalAt) {
        signal.append(el('span', when(model.lastSignalAt)));
        if (model.version) signal.append(el('div', model.version));
      } else signal.textContent = '—';
      row.append(el('td', modelNames[model.source]),status,signal); body.append(row);
    }
    wrap.append(table); details.append(wrap);
  }

  async function load() {
    if (closed || document.hidden || submitting) return;
    clearTimeout(timer); active?.abort();
    const controller = active = new AbortController();
    refresh.disabled = true;
    try {
      const data = await request('/fiscal/questor/companies/' + encodeURIComponent(key) + '/status', { signal: controller.signal });
      if (closed || controller.signal.aborted) return;
      const streams = Array.isArray(data.streams) ? data.streams : [];
      if (!data.selected) state.textContent = 'A empresa utiliza o coletor atual.';
      else if (streams.some(stream => stream.totalDocuments > 0)) state.textContent = 'Há documentos fiscais recebidos pelo Questor.';
      else if (streams.some(stream => stream.lastCompletedAt)) state.textContent = 'Consulta concluída. Confira a quantidade de documentos por modelo.';
      else state.textContent = 'Questor selecionado · aguardando recebimento de documentos.';
      details.replaceChildren();
      details.append(el('p', data.selected
        ? 'O agente consulta os modelos vinculados nos horários ativos da empresa.'
        : 'Para coletar pelo Desktop ou ZEN antigo, selecione a origem Questor e configure os horários na ficha da empresa.'));
      if (streams.length) {
        const wrap = el('div', null, 'fiscal-company-table-wrap');
        const table = el('table', null, 'fiscal-company-table');
        const head = el('tr');
        for (const label of ['Origem', 'Modelo', 'Documentos', 'Último recebimento', 'Última consulta completa']) {
          const th = el('th', label); th.scope = 'col'; head.append(th);
        }
        const thead = el('thead'); thead.append(head);
        const body = el('tbody');
        for (const stream of streams) {
          const row = el('tr');
          const model = el('td');
          if (modelNames[stream.source]) {
            const link = el('a', modelNames[stream.source], 'text-button');
            link.href = fiscalCompanyTabUrl(key, stream.source.toLowerCase());
            link.setAttribute('aria-label', 'Ver documentos do modelo ' + modelNames[stream.source]);
            model.append(link);
          } else model.textContent = stream.source || '—';
          row.append(el('td', questorProviderName(stream.provider)), model);
          for (const text of [Number.isInteger(stream.totalDocuments) ? stream.totalDocuments : '—', when(stream.lastReceivedAt), when(stream.lastCompletedAt)]) row.append(el('td', text));
          body.append(row);
        }
        table.append(thead, body); wrap.append(table); details.append(wrap);
      }
      showReadiness(data, streams);
      onReceived?.(streams);
      if (data.selected) timer = setTimeout(load, 30000);
    } catch (error) {
      if (closed || controller.signal.aborted) return;
      if (error.status === 401) onUnauthorized?.(error);
      state.textContent = 'Não foi possível verificar a sincronização Questor.';
    } finally { if (!closed && active === controller) refresh.disabled = false; }
  }
  const visibility = () => { if (document.hidden) { clearTimeout(timer); active?.abort(); } else void load(); };
  refresh.addEventListener('click', load);
  document.addEventListener('visibilitychange', visibility);
  void load();
  return () => { closed = true; clearTimeout(timer); active?.abort(); life.abort(); document.removeEventListener('visibilitychange', visibility); root.replaceChildren(); };
}
