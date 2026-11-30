// These are operational readings of the two monitored feeds. Neither a note nor a certificate
// used for authentication establishes tax compliance.
export const taxCategories = ['cnds', 'tributarias'];
const dayInBrazil = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});
const goodCertificate = new Set(['negativa', 'cnd', 'certidao negativa', 'certidao negativa de debitos',
  'positiva com efeitos de negativa', 'positiva com efeito de negativa', 'certidao positiva com efeitos de negativa',
  'certidao positiva com efeito de negativa', 'cpden', 'cpend', 'cp-en', 'regular']);
const settled = new Set(['regular', 'pago', 'paga', 'quitado', 'quitada', 'resolvido', 'resolvida',
  'baixado', 'baixada', 'sem pendencias', 'sem debitos', 'concluido', 'concluida']);
const pending = new Set(['pendente', 'pendencia', 'em aberto', 'aberto', 'aberta', 'irregular', 'em analise',
  'positiva', 'certidao positiva', 'com pendencias', 'com debitos']);
const overdue = new Set(['vencido', 'vencida', 'em atraso', 'atrasado', 'atrasada', 'expirada', 'expirado']);

function label(value) {
  return String(value ?? '').trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
}

export function taxRegularity(snapshots, now = new Date()) {
  const today = dayInBrazil.format(now);
  const oldest = now.getTime() - 30 * 86_400_000;
  let lastCheckedAt = null, coveredCategories = 0, complete = true, hasOverdue = false, hasPending = false;
  for (const category of taxCategories) {
    const snap = snapshots.get(category);
    if (snap && (!lastCheckedAt || snap.collectedAt > lastCheckedAt)) lastCheckedAt = snap.collectedAt;
    if (!snap || Date.parse(snap.collectedAt) < oldest) { complete = false; continue; }
    coveredCategories++;
    if (category === 'cnds' && !snap.items.length) complete = false;
    for (const { statusLabel, due } of snap.items) {
      const state = label(statusLabel);
      if (overdue.has(state)) { hasOverdue = true; continue; }
      if (pending.has(state)) {
        if (due && due < today) hasOverdue = true;
        else hasPending = true;
        continue;
      }
      if (category === 'cnds' && goodCertificate.has(state)) {
        if (!due) complete = false;
        else if (due < today) hasOverdue = true;
      } else if (category !== 'tributarias' || !settled.has(state)) complete = false;
    }
  }
  const status = hasOverdue ? 'overdue' : hasPending ? 'pending' : complete ? 'regular' : 'unknown';
  return { status, lastCheckedAt, coveredCategories };
}
