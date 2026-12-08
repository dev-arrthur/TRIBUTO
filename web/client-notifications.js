// Avisos do Portal do Cliente, derivados EXCLUSIVAMENTE de registros publicados
// em módulos que a sessão autenticada já está autorizada a consultar.
// Não utiliza notas fiscais, dados de outras empresas ou notificações inventadas.
const DAY = 86400000;
const MAX_NOTIFICATIONS = 18;

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value + 'T12:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value) ? ms : null;
}

function dateLabel(iso) {
  if (!validDate(iso)) return '';
  const [year, month, day] = iso.split('-');
  return day + '/' + month + '/' + year;
}

function daysBetween(date, today) {
  const a = validDate(date);
  const b = validDate(today);
  return a === null || b === null ? null : Math.round((a - b) / DAY);
}

function recentDocument(record, today) {
  if (record?.origin !== 'maximum' || record?.status === 'cancelado') return false;
  const createdAt = Date.parse(record?.createdAt || '');
  const now = validDate(today);
  return Number.isFinite(createdAt) && now !== null
    && (now + DAY / 2 - createdAt) >= 0
    && (now + DAY / 2 - createdAt) <= 30 * DAY;
}

export function buildClientNotifications(loaded, today, limit = MAX_NOTIFICATIONS) {
  if (validDate(today) === null) return [];
  const items = [];
  for (const [module, label, icon] of [
    ['financeiro', 'Cobrança', 'receipt'],
    ['guias', 'Guia', 'calculator'],
  ]) {
    const records = Array.isArray(loaded?.[module]?.items) ? loaded[module].items : [];
    for (const record of records) {
      if (record?.status !== 'aberto' || typeof record.id !== 'string') continue;
      const days = daysBetween(record.dueDate, today);
      if (days === null || days > 7) continue;
      const overdue = days < 0;
      items.push({
        id: module + ':' + record.id + ':' + record.dueDate,
        title: overdue ? label + ' vencida' : days === 0 ? label + ' vence hoje' : label + ' a vencer',
        message: String(record.title || label) + ' · Vencimento ' + dateLabel(record.dueDate),
        href: '#modulo-' + module,
        icon,
        kind: overdue ? 'urgent' : 'warning',
        order: overdue ? 0 : 1,
        timestamp: validDate(record.dueDate),
      });
    }
  }
  const requests = Array.isArray(loaded?.requests?.items) ? loaded.requests.items : [];
  for (const record of requests) {
    if (!['pendente','correcao-solicitada'].includes(record?.status) || typeof record.id !== 'string') continue;
    const departments = { sucesso: 'Sucesso do Cliente', fiscal: 'Fiscal', contabil: 'Contábil', dp: 'Departamento Pessoal' };
    items.push({
      id: 'solicitacao:' + record.id + ':' + record.status + ':' + (record.updatedAt || ''),
      title: record.status==='correcao-solicitada'?'Correção de documento solicitada':'Documento solicitado',
      message: String(record.title || 'Envio necessário') + ' · '
        + (record.status==='correcao-solicitada'?(record.correctionNote || 'Enviar nova versão')
          :(departments[record.department] || 'Maximum')),
      href: '#modulo-documentos',
      icon: 'folder2-open',
      kind: 'warning',
      order: 1,
      timestamp: Date.parse(record.createdAt || '') || validDate(today),
    });
  }
  const documents = Array.isArray(loaded?.documentos?.items) ? loaded.documentos.items : [];
  for (const record of documents) {
    if (typeof record?.id !== 'string' || !recentDocument(record, today)) continue;
    items.push({
      id: 'documentos:' + record.id,
      title: 'Novo documento disponível',
      message: String(record.title || 'Documento') + ' · Enviado pela Maximum',
      href: '#modulo-documentos',
      icon: 'file-earmark',
      kind: 'info',
      order: 2,
      timestamp: Date.parse(record.createdAt),
    });
  }
  const unique = items.filter((item, i) => items.findIndex(other => other.id === item.id) === i);
  // Vencimentos mais próximos primeiro; documentos mais novos primeiro.
  unique.sort((a, b) => a.order - b.order
    || (a.order === 2 ? b.timestamp - a.timestamp : a.timestamp - b.timestamp));
  return unique.slice(0, Math.max(0, Math.min(MAX_NOTIFICATIONS, Number.isFinite(limit) ? Math.trunc(limit) : MAX_NOTIFICATIONS)));
}

export function unreadClientNotifications(notices, readIds) {
  const seen = new Set(Array.isArray(readIds) ? readIds.filter(id => typeof id === 'string') : []);
  return notices.filter(notice => !seen.has(notice.id));
}
