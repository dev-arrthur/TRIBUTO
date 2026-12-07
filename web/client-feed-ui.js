import { activeDocumentRequests, openGuides } from './client-feed.js';
import { createClientStories } from './client-stories.js';
import { renderClientDeadlineAlert, todayForBrazil } from './client-due-alert.js';

const $ = id => document.getElementById(id);
const departments = { sucesso:'Sucesso do Cliente', fiscal:'Fiscal', contabil:'Contábil', dp:'DP' };
let storyController;

function node(tag, className = '', text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
function icon(name) {
  const el = node('i', 'bi bi-' + name);
  el.setAttribute('aria-hidden', 'true');
  return el;
}
function empty(holder, message) {
  holder.append(node('p', 'client-feed-message', message));
}

export function closeClientStories() {
  storyController?.close();
}

export async function hydrateClientFeed({ modules, request, isCurrent, clientId, assisted = false }) {
  const allowed = new Set((modules || []).map(item => item.id));
  const loaded = {};
  const tasks = [];
  if (!storyController) storyController = createClientStories({ request });
  for (const id of ['financeiro','guias']) if (allowed.has(id)) tasks.push((async () => {
    try { loaded[id] = (await request('modules/' + id)).data; }
    catch { loaded[id] = null; }
  })());
  if (allowed.has('documentos')) tasks.push((async () => {
    try { loaded.requests = await request('document-requests'); }
    catch { loaded.requests = null; }
  })());
  tasks.push((async () => {
    try { loaded.stories = (await request('stories')).items; }
    catch { loaded.stories = null; }
  })());
  await Promise.all(tasks);
  if (!isCurrent()) return;

  // Notícias e comunicados aparecem somente após a publicação pelo Marketing.
  const list = Array.isArray(loaded.stories) ? loaded.stories : [];
  $('atualizacoes').hidden = list.length === 0;
  renderClientDeadlineAlert({ loaded, allowed:[...allowed], today:todayForBrazil() });
  await storyController.setStories(list, { clientId, assisted });
  if (!isCurrent()) return;

  const guides = $('clientFeedGuides');
  guides.replaceChildren();
  $('clientFeedGuidesLink').hidden = !allowed.has('guias');
  if (!allowed.has('guias')) {
    empty(guides, 'Guias ainda não habilitadas.');
  } else if (!loaded.guias) {
    empty(guides, 'Não foi possível carregar as guias.');
  } else {
    const due = openGuides(loaded.guias).slice(0, 3);
    if (!due.length) empty(guides, 'Nenhuma guia em aberto.');
    for (const item of due) {
      const link = node('a', 'client-rail-item');
      link.href = '#modulo-guias';
      const symbol = node('span', 'client-rail-bullet');
      symbol.append(icon('calculator'));
      const copy = node('span', 'client-rail-item-copy');
      copy.append(node('strong', '', item.title || 'Guia'));
      copy.append(node('small', '', item.dueDate
        ? 'Vence em ' + item.dueDate.split('-').reverse().join('/')
        : 'Sem vencimento informado'));
      if (item.overdue) copy.append(node('span', 'client-rail-chip is-overdue', 'Vencida'));
      link.append(symbol, copy);
      guides.append(link);
    }
  }

  const requests = $('clientFeedRequests');
  requests.replaceChildren();
  $('clientFeedRequestsLink').hidden = !allowed.has('documentos');
  if (!allowed.has('documentos')) {
    empty(requests, 'Documentos ainda não habilitados.');
  } else if (!loaded.requests) {
    empty(requests, 'Não foi possível carregar os pedidos.');
  } else {
    const pending = activeDocumentRequests(loaded.requests).slice(0, 3);
    if (!pending.length) empty(requests, 'Nenhum documento pendente.');
    for (const item of pending) {
      const link = node('a', 'client-rail-item');
      link.href = '#modulo-documentos';
      const symbol = node('span', 'client-rail-bullet');
      symbol.append(icon('folder2-open'));
      const copy = node('span', 'client-rail-item-copy');
      copy.append(node('strong', '', item.title || 'Documento'));
      copy.append(node('small', '', departments[item.department] || 'Maximum'));
      if (item.status === 'pendente') copy.append(node('span', 'client-rail-chip', 'Aguardando envio'));
      link.append(symbol, copy);
      requests.append(link);
    }
  }
}
