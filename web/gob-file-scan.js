const number = new Intl.NumberFormat('pt-BR');
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const quantity = (n, one, many) => number.format(n) + ' ' + (n === 1 ? one : many);
const running = new Set(['queued', 'running', 'waiting']);
const states = {
  idle: 'Busca de documentos', busy: 'Coleta da empresa em andamento', queued: 'Busca na fila', running: 'Conferindo documentos no GOB',
  waiting: 'Conferindo documentos no GOB', paused: 'Busca pausada', completed: 'Busca concluída',
  partial: 'Busca concluída com pendências', failed: 'Busca interrompida', not_configured: 'Integração sem configuração',
};
const reasons = {
  GOB_RATE_LIMITED: 'O GOB limitou as consultas. Aguarde para retomar.',
  GOB_BUSY: 'O GOB está ocupado.',
  GOB_COLLECTION_COOLDOWN: 'Aguarde meio minuto antes de iniciar uma nova busca.',
  GOB_QUEUE_BUSY: 'Outra coleta manual está em andamento para esta empresa.',
  GOB_SCOPE_UNVERIFIED: 'O vínculo do registro com a empresa precisa de conferência.',
  GOB_ACCOUNT_UNMATCHED: 'O GOB não encontrou o cadastro pelo documento da empresa.',
  GOB_ACCOUNT_AMBIGUOUS: 'O documento corresponde a mais de um cadastro no GOB.',
  GOB_ACCOUNT_CHANGED: 'O vínculo da empresa mudou e precisa de conferência.',
  GOB_NOT_CONFIGURED: 'Configure a integração para buscar documentos.',
  GOB_AUTH_FAILED: 'O GOB recusou as credenciais da integração.',
  GOB_ACCESS_DENIED: 'O GOB recusou o acesso à consulta.',
  GOB_TIMEOUT: 'O GOB não respondeu no prazo.',
  GOB_QUERY_UNAVAILABLE: 'A área está indisponível no GOB.',
};

function el(tag, text, css) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (css) node.className = css;
  return node;
}

function button(text, action, css) {
  const node = el('button', text, css || 'button button-quiet');
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export function mountGobFileScan(root, { key, request, onUnauthorized, onUpdated }) {
  const path = '/fiscal/gob/companies/' + encodeURIComponent(key) + '/documentos-gob/conferencia';
  const section = el('section', null, 'gob-file-scan');
  const heading = el('div', null, 'gob-attachments-heading');
  const title = el('h3', 'Busca de documentos');
  const actions = el('div', null, 'gob-file-actions');
  const search = button('Buscar documentos no GOB', () => update(search.dataset.action || 'start'), 'button button-primary');
  const pause = button('Pausar busca', () => update('pause'));
  const inspect = button('Verificar progresso', () => update());
  actions.append(search, pause, inspect);
  heading.append(title, actions);
  const message = el('p', 'Verificando buscas desta empresa…', 'gob-collection-note');
  message.setAttribute('role', 'status');
  const bar = el('progress');
  bar.setAttribute('aria-label', 'Áreas fiscais percorridas');
  const details = el('details', null, 'gob-file-diagnostic');
  const caption = el('summary');
  const rows = el('ul');
  details.append(caption, rows);
  section.append(heading, message, bar, details);
  root.replaceChildren(section);
  pause.hidden = bar.hidden = details.hidden = true;
  search.disabled = true;
  let disposed = false, active, timer, last, revision;

  function render(data) {
    const state = data.status;
    const working = running.has(state);
    title.textContent = states[state] || 'Estado da busca indisponível';
    const canScan = data.canScan === true;
    search.hidden = !canScan || working || state === 'not_configured';
    pause.hidden = !canScan || !working;
    const resumable = ['paused', 'failed'].includes(state);
    search.dataset.action = resumable ? 'resume' : 'start';
    search.textContent = resumable ? 'Retomar busca' : 'Buscar documentos no GOB';
    const progress = data.progress || {};
    const sections = Array.isArray(data.sections) ? data.sections : [];
    const activeRun = !['idle', 'not_configured', 'busy'].includes(state);
    const total = progress.sectionsTotal, done = progress.sectionsCompleted;
    bar.hidden = !activeRun || !Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(done);
    if (!bar.hidden) { bar.max = total; bar.value = Math.min(total, Math.max(0, done)); }
    const counts = [];
    if (!bar.hidden) counts.push(number.format(bar.value) + ' de ' + number.format(total) + ' áreas percorridas');
    if (activeRun) {
      for (const [field, singular, plural] of [['records', 'registro percorrido', 'registros percorridos'],
        ['detailChecks', 'detalhe consultado', 'detalhes consultados'], ['attachments', 'referência a arquivo', 'referências a arquivos'],
        ['unverifiedRecords', 'registro sem confirmação', 'registros sem confirmação']]) {
        const count = progress[field];
        if (Number.isSafeInteger(count) && (count || field === 'records')) counts.push(quantity(count, singular, plural));
      }
    }
    if (working && data.activePanel?.label) counts.push('Área atual · ' + data.activePanel.label);
    if (!working && activeRun && data.queriedAt && Number.isFinite(Date.parse(data.queriedAt))) {
      counts.push('Última atualização em ' + dateTime.format(new Date(data.queriedAt)));
    }
    if (data.errorCode) counts.push(reasons[data.errorCode] || 'Parte da consulta precisa ser repetida.');
    if (!counts.length) counts.push(state === 'idle'
      ? 'Busque certidões, obrigações, guias e outros documentos disponíveis para esta empresa.'
      : state === 'busy' ? 'A empresa já tem uma coleta em andamento. Aguarde para iniciar a busca documental.'
        : state === 'not_configured' ? reasons.GOB_NOT_CONFIGURED : title.textContent);
    message.textContent = counts.join(' · ');
    const outstanding = sections.filter(item => item.status !== 'completed');
    details.hidden = !outstanding.length || !activeRun;
    caption.textContent = 'Áreas pendentes ou fora da busca (' + number.format(outstanding.length) + ')';
    rows.replaceChildren();
    const labels = { excluded: 'Fora da busca de arquivos', pending: 'Pendente', running: 'Em conferência',
      failed: 'Consulta falhou', partial: 'Conferência parcial' };
    for (const item of outstanding) {
      const parts = [item.label || item.entity, labels[item.status] || 'Pendente'];
      if (Number.isSafeInteger(item.unverifiedRecords) && item.unverifiedRecords > 0) parts.push(quantity(item.unverifiedRecords, 'registro sem confirmação', 'registros sem confirmação'));
      if (item.errorCode && reasons[item.errorCode]) parts.push(reasons[item.errorCode]);
      rows.append(el('li', parts.join(' · ')));
    }
    const next = JSON.stringify(sections.filter(s => ['completed', 'partial'].includes(s.status))
      .map(item => [item.entity, item.status, item.records, item.attachments]));
    if (last && (next !== revision || running.has(last.status) && !working)) onUpdated?.();
    last = data; revision = next;
  }
  function schedule(delay) {
    clearTimeout(timer);
    if (!disposed && document.hidden !== true) timer = setTimeout(() => update(), delay);
    timer?.unref?.();
  }
  async function update(action) {
    if (disposed || document.hidden === true) return;
    clearTimeout(timer); active?.abort();
    const { signal } = active = new AbortController();
    search.disabled = pause.disabled = inspect.disabled = true;
    if (action) message.textContent = action === 'pause' ? 'Pausando busca…' : 'Solicitando busca de documentos…';
    try {
      const data = await request(path, action ? { method: 'POST', body: { action }, signal } : { signal });
      if (signal.aborted) return;
      if (!Object.hasOwn(states, data?.status)) throw new Error('invalid_status');
      render(data);
      if (running.has(data.status) || data.status === 'busy') schedule(4000);
      else if (data.status === 'failed') schedule(30000);
    } catch (error) {
      if (signal.aborted) return;
      if (error.status === 401) { onUnauthorized?.(error); return; }
      if (action && ['GOB_QUEUE_BUSY', 'GOB_SCAN_STATE'].includes(error.code)) return update();
      message.textContent = reasons[error.code] || (error.status === 403 ? 'Seu acesso não permite executar esta busca.'
        : 'Não foi possível confirmar o estado da busca. Use Verificar progresso para tentar novamente.');
      if (running.has(last?.status) || last?.status === 'busy') schedule(10000);
    } finally {
      if (!signal.aborted) {
        inspect.disabled = pause.disabled = false;
        search.disabled = !last || last.canScan !== true || last.status === 'busy';
      }
    }
  }
  function visible() {
    if (document.hidden === true) { clearTimeout(timer); return; }
    void update();
  }
  document.addEventListener?.('visibilitychange', visible);
  void update();
  return () => {
    disposed = true; clearTimeout(timer); active?.abort();
    document.removeEventListener?.('visibilitychange', visible);
    root.replaceChildren();
  };
}
