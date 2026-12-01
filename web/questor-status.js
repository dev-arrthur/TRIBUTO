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

export function mountQuestorStatus(root, { key, request, onUnauthorized }) {
  let closed = false, active, timer;
  const card = el('section', null, 'surface fiscal-area-content');
  card.setAttribute('aria-label', 'Sincronização de notas pelo Questor');
  const heading = el('header', null, 'fiscal-company-header');
  const title = el('div');
  title.append(el('h2', 'Notas fiscais · Questor'), el('p', 'Agente local do servidor da Maximum.'));
  const refresh = el('button', 'Verificar sincronização', 'button button-quiet');
  refresh.type = 'button';
  const state = el('p', 'Verificando a origem das notas…');
  state.setAttribute('role', 'status');
  const details = el('div');
  heading.append(title, refresh);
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
      state.textContent = data.selected ? (data.state === 'received' ? 'Dados recebidos do agente Questor.' : 'Questor selecionado · aguardando o agente local.')
        : 'A empresa utiliza o coletor atual. A troca para Questor está disponível no cadastro.';
      details.replaceChildren();
      details.append(el('p', data.selected
        ? 'A coleta segue os modelos e horários ativos desta empresa. O histórico recebido continua disponível.'
        : 'Configure o nWeb e valide as consultas no servidor antes de selecionar Questor como origem das notas.'));
      const streams = Array.isArray(data.streams) ? data.streams : [];
      if (streams.length) {
        const table = el('table');
        const head = el('tr');
        for (const label of ['Origem', 'Modelo', 'Último recebimento', 'Última consulta completa']) head.append(el('th', label));
        const thead = el('thead'); thead.append(head);
        const body = el('tbody');
        for (const stream of streams) {
          const row = el('tr');
          for (const text of [stream.provider === 'zen' ? 'Questor ZEN' : 'Questor Desktop', stream.source,
            when(stream.lastReceivedAt), when(stream.lastCompletedAt)]) row.append(el('td', text));
          body.append(row);
        }
        table.append(thead, body); details.append(table);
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
