const $ = id => document.getElementById(id);

const dateTime = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Sao_Paulo',
});
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function referenceDate() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).filter(item => item.type !== 'literal').map(item => [item.type, item.value]));
  return [parts.year, parts.month, parts.day].join('-');
}

function daysFrom(date, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(Date.parse(date + 'T12:00:00Z'))) return null;
  return Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86_400_000);
}

// Nunca apresentar números fictícios nem somar dados de módulos não habilitados.
// Os dados são apenas a primeira página, portanto não representam toda a carteira.
export function summarizeClientDashboard(loaded, today) {
  const finance = loaded.financeiro?.items;
  const documents = loaded.documentos?.items;
  const guides = loaded.guias?.items;
  const pendingBills = finance?.filter(item => item.status === 'aberto') ?? [];
  const pendingGuides = guides?.filter(item => item.status === 'aberto') ?? [];
  const billsWithDueDate = pendingBills.filter(item => daysFrom(item.dueDate, today) !== null)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return {
    billsToPay: finance ? pendingBills.length : null,
    dueSoon: finance ? billsWithDueDate.filter(item => {
      const days = daysFrom(item.dueDate, today);
      return days >= 0 && days <= 7;
    }).length : null,
    documents: documents ? documents.length : null,
    openGuides: guides ? pendingGuides.length : null,
    bills: billsWithDueDate.slice(0, 5),
    recentDocuments: documents?.slice(0, 5) ?? [],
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

function placeholder(message) { return node('p', message, 'client-overview-placeholder'); }

function metric(valueId, captionId, value, caption) {
  $(valueId).textContent = value == null ? '—' : String(value);
  $(captionId).textContent = caption;
}

function shortDueDate(value) {
  const parsed = Date.parse(value + 'T12:00:00Z');
  return Number.isFinite(parsed) ? dateTime.format(parsed) : 'Data não informada';
}

function amount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? currency.format(value / 100) : null;
}

export async function hydrateClientDashboard({ modules, request, isCurrent }) {
  const enabled = new Set(modules.map(module => module.id));
  const ids = ['financeiro', 'documentos', 'guias'].filter(id => enabled.has(id));
  const loaded = {};
  const errors = [];
  await Promise.all(ids.map(async id => {
    try {
      const reply = await request('modules/' + id);
      loaded[id] = reply.data;
    } catch (error) { errors.push(error); }
  }));
  if (!isCurrent()) return;
  const today = referenceDate();
  const data = summarizeClientDashboard(loaded, today);
  metric('clientStatBills', 'clientStatBillsCaption', data.billsToPay,
    enabled.has('financeiro') ? 'Cobranças em aberto nos registros' : 'Serviço ainda não habilitado');
  metric('clientStatDueSoon', 'clientStatDueSoonCaption', data.dueSoon,
    enabled.has('financeiro') ? 'Cobranças com vencimento na semana' : 'Serviço ainda não habilitado');
  metric('clientStatDocuments', 'clientStatDocumentsCaption', data.documents,
    enabled.has('documentos') ? 'Registros recentes' : 'Serviço ainda não habilitado');
  metric('clientStatOpen', 'clientStatOpenCaption', data.openGuides,
    enabled.has('guias') ? 'Guias publicadas em aberto' : 'Serviço ainda não habilitado');
  $('clientOverviewStatus').textContent = errors.length
    ? 'Não foi possível atualizar todos os serviços. Você pode abri-los individualmente para tentar novamente.'
    : 'Resumo apenas dos registros recentes de cada serviço (até 25 por módulo), não do histórico completo.';
  const bills = $('clientUpcomingList');
  const docs = $('clientRecentDocuments');
  bills.replaceChildren();
  docs.replaceChildren();

  if (!loaded.financeiro) {
    bills.append(placeholder(enabled.has('financeiro')
      ? 'Não foi possível consultar as cobranças agora.'
      : 'O serviço de boletos e cobranças ainda não está habilitado para esta empresa.'));
  } else if (!data.bills.length) {
    bills.append(placeholder('Não há cobranças em aberto com vencimento informado nos registros recentes.'));
  } else {
    for (const item of data.bills) {
      const link = node('a', '', 'client-activity-item');
      link.href = '#modulo-financeiro';
      const symbol = node('span', '', 'client-activity-symbol'); symbol.append(icon('receipt'));
      const copy = node('span', '', 'client-activity-copy');
      const price = amount(item.amountCents);
      copy.append(node('strong', item.title),
        node('small', 'Vencimento ' + shortDueDate(item.dueDate) + (price ? ' · ' + price : '')));
      const days = daysFrom(item.dueDate, today);
      const badge = node('span', days < 0 ? 'Vencida' : days === 0 ? 'Hoje' : 'A vencer', 'client-activity-chip');
      if (days < 0) badge.classList.add('is-overdue');
      link.append(symbol, copy, badge);
      bills.append(link);
    }
  }

  if (!loaded.documentos) {
    docs.append(placeholder(enabled.has('documentos')
      ? 'Não foi possível consultar os documentos agora.'
      : 'O serviço de documentos ainda não está habilitado para esta empresa.'));
  } else if (!data.recentDocuments.length) {
    docs.append(placeholder('Ainda não há documentos disponibilizados ou enviados nos registros recentes.'));
  } else {
    for (const item of data.recentDocuments) {
      const link = node('a', '', 'client-activity-item');
      link.href = '#modulo-documentos';
      const symbol = node('span', '', 'client-activity-symbol'); symbol.append(icon('file-earmark'));
      const copy = node('span', '', 'client-activity-copy');
      copy.append(node('strong', item.title),
        node('small', item.origin === 'cliente' ? 'Enviado por sua empresa' : 'Disponibilizado pela Maximum'));
      link.append(symbol, copy, icon('chevron-right'));
      docs.append(link);
    }
  }
}
