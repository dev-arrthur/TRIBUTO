const $ = id => document.getElementById(id);

const dateTime = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Sao_Paulo' });
const referenceDate = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).filter(item => item.type !== 'literal').map(item => [item.type, item.value]));
  return [parts.year, parts.month, parts.day].join('-');
};
const daysFrom = (date, today) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return null;
  return Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86_400_000);
};

export function summarizeClientDashboard(loaded, today) {
  const guides = loaded.guias?.items;
  const documents = loaded.documentos?.items;
  const financial = loaded.financeiro?.items;
  const pending = guides?.filter(item => item.status === 'aberto') ?? [];
  const dated = pending.filter(item => daysFrom(item.dueDate, today) !== null)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return {
    openGuides: guides ? pending.length : null,
    upcoming: guides ? dated.filter(item => { const d = daysFrom(item.dueDate, today); return d >= 0 && d <= 7; }).length : null,
    documents: documents ? documents.length : null,
    financial: financial ? financial.length : null,
    deadlines: dated.slice(0, 5),
    recentDocuments: documents?.slice(0, 5) || [],
  };
}

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function icon(name) {
  const item = node('i', '', 'bi bi-' + name);
  item.setAttribute('aria-hidden', 'true');
  return item;
}
function placeholder(message) {
  return node('p', message, 'client-overview-placeholder');
}
function metric(valueId, captionId, number, caption) {
  $(valueId).textContent = number == null ? '—' : String(number);
  $(captionId).textContent = caption;
}

export async function hydrateClientDashboard({ modules, request, isCurrent }) {
  const enabled = new Set(modules.map(module => module.id));
  const ids = ['guias', 'documentos', 'financeiro'].filter(id => enabled.has(id));
  const loaded = {};
  const errors = [];
  await Promise.all(ids.map(async id => {
    try {
      const reply = await request('modules/' + id);
      loaded[id] = reply.data;
    } catch (error) { errors.push(error); }
  }));
  if (!isCurrent()) return;
  const data = summarizeClientDashboard(loaded, referenceDate());
  metric('clientStatOpen', 'clientStatOpenCaption', data.openGuides, enabled.has('guias') ? 'Nos registros consultados' : 'Módulo não habilitado');
  metric('clientStatUpcoming', 'clientStatUpcomingCaption', data.upcoming, enabled.has('guias') ? 'Vencimentos na semana' : 'Módulo não habilitado');
  metric('clientStatDocuments', 'clientStatDocumentsCaption', data.documents, enabled.has('documentos') ? 'Últimos registros' : 'Módulo não habilitado');
  metric('clientStatFinance', 'clientStatFinanceCaption', data.financial, enabled.has('financeiro') ? 'Últimos lançamentos' : 'Módulo não habilitado');
  $('clientOverviewStatus').textContent = errors.length
    ? 'Alguns dados não puderam ser atualizados. Abra o módulo correspondente para tentar novamente.'
    : 'Indicadores referentes à primeira página de cada módulo habilitado (até 25 registros), não ao total histórico.';
  const upcoming = $('clientUpcomingList');
  const recent = $('clientRecentDocuments');
  upcoming.replaceChildren();
  recent.replaceChildren();
  if (!loaded.guias) {
    upcoming.append(placeholder(enabled.has('guias') ? 'Não foi possível carregar as guias.' : 'O módulo de guias ainda não está habilitado.'));
  } else if (!data.deadlines.length) {
    upcoming.append(placeholder('Nenhuma guia em aberto com vencimento informado nos registros recentes.'));
  } else {
    for (const item of data.deadlines) {
      const link = node('a', '', 'client-activity-item');
      link.href = '#modulo-guias';
      const symbol = node('span', '', 'client-activity-symbol'); symbol.append(icon('calendar2-check'));
      const copy = node('span', '', 'client-activity-copy');
      copy.append(node('strong', item.title), node('small', item.dueDate ? 'Vence em ' + dateTime.format(new Date(item.dueDate + 'T12:00:00Z')) : 'Sem vencimento'));
      const d = daysFrom(item.dueDate, referenceDate());
      const chip = node('span', d < 0 ? 'Vencida' : d === 0 ? 'Hoje' : 'Pendente', 'client-activity-chip');
      if (d < 0) chip.classList.add('is-overdue');
      link.append(symbol, copy, chip);
      upcoming.append(link);
    }
  }
  if (!loaded.documentos) {
    recent.append(placeholder(enabled.has('documentos') ? 'Não foi possível carregar os documentos.' : 'O módulo de documentos ainda não está habilitado.'));
  } else if (!data.recentDocuments.length) {
    recent.append(placeholder('Nenhum documento disponível nos registros recentes.'));
  } else {
    for (const item of data.recentDocuments) {
      const link = node('a', '', 'client-activity-item');
      link.href = '#modulo-documentos';
      const symbol = node('span', '', 'client-activity-symbol'); symbol.append(icon('file-earmark-text'));
      const copy = node('span', '', 'client-activity-copy');
      copy.append(node('strong', item.title), node('small', item.origin === 'cliente' ? 'Enviado por sua empresa' : 'Disponibilizado pela Maximum'));
      link.append(symbol, copy, icon('chevron-right'));
      recent.append(link);
    }
  }
}
