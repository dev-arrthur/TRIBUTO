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

export function mountQuestorStatus(root, { key, request, onUnauthorized }) {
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
  heading.append(title, actions);
  card.append(heading, state, details);
  root.replaceChildren(card);

  async function load() {
    if (closed || document.hidden) return;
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
  return () => { closed = true; clearTimeout(timer); active?.abort(); document.removeEventListener('visibilitychange', visibility); root.replaceChildren(); };
}
