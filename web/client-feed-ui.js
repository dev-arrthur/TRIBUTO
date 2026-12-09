import { activeDocumentRequests, openGuides } from './client-feed.js';
import { createClientStories } from './client-stories.js';
import { renderClientDeadlineAlert, todayForBrazil } from './client-due-alert.js';

const $ = id => document.getElementById(id);
const departments = { sucesso:'Sucesso do Cliente', fiscal:'Fiscal', contabil:'Contábil', dp:'DP' };
const BRL = new Intl.NumberFormat('pt-BR', { style:'currency', currency:'BRL' });
let storyController;

function node(tag, className = '', text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
function icon(name) {
  const el = node('i','bi bi-' + name);
  el.setAttribute('aria-hidden','true');
  return el;
}
function empty(holder, message) { holder.append(node('p','client-feed-message', message)); }
function dueLabel(iso) {
  return typeof iso === 'string' && /^\d{4}-\d\d-\d\d$/.test(iso)
    ? iso.split('-').reverse().join('/') : 'Não informado';
}
function amount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? ' · ' + BRL.format(value / 100) : '';
}
function loading(holder, message) {
  holder.replaceChildren();
  empty(holder, message);
  holder.setAttribute('aria-busy', 'true');
}
function resolved(holder) { holder.removeAttribute('aria-busy'); }

export function closeClientStories() { storyController?.close(); }

// Widgets independentes: o erro ou a lentidão de um endpoint jamais bloqueia os demais.
// Todos os acessos ao servidor são limitados em tempo pelo client-network.js.
export async function hydrateClientFeed({ modules, request, isCurrent, clientId, assisted = false, adminCompanyId = null, onRequestOpen } = {}) {
  const allowed = new Set((modules || []).map(module => module.id));
  const grants = [...allowed];
  const loaded = {};
  const current = () => isCurrent();

  const bills = $('clientUpcomingList');
  const guides = $('clientFeedGuides');
  const requests = $('clientFeedRequests');
  const stories = $('atualizacoes');
  $('clientFeedGuidesLink').hidden = !allowed.has('guias');
  $('clientFeedRequestsLink').hidden = !allowed.has('documentos');

  function updateDeadlines() {
    if (current()) renderClientDeadlineAlert({ loaded, allowed: grants, today:todayForBrazil() });
  }
  function failure(holder, message, retry) {
    if (!current()) return;
    holder.replaceChildren();
    resolved(holder);
    empty(holder, message);
    const control = node('button','client-panel-retry','Tentar novamente');
    control.type = 'button';
    control.addEventListener('click', () => { if (current()) void retry(); });
    holder.append(control);
  }

  async function loadBills() {
    if (!allowed.has('financeiro')) {
      bills.replaceChildren();
      empty(bills, 'Boletos ainda não habilitados.');
      resolved(bills);
      return;
    }
    loading(bills, 'Consultando boletos…');
    try {
      const result = await request('modules/financeiro');
      if (!current()) return;
      loaded.financeiro = result.data;
      updateDeadlines();
      bills.replaceChildren();
      resolved(bills);
      const items = (Array.isArray(result.data?.items) ? result.data.items : [])
        .filter(item => item.status === 'aberto')
        .sort((a,b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'))
        .slice(0, 3);
      if (!items.length) {
        empty(bills, 'Nenhum boleto em aberto nos registros recentes.');
        return;
      }
      for (const item of items) {
        const link = node('a','client-activity-item');
        link.href = '#modulo-financeiro';
        const mark = node('span','client-activity-symbol');
        mark.append(icon('receipt'));
        const copy = node('span','client-activity-copy');
        copy.append(node('strong','',item.title || 'Cobrança'),
          node('small','', 'Vence ' + dueLabel(item.dueDate) + amount(item.amountCents)));
        link.append(mark,copy,icon('chevron-right'));
        bills.append(link);
      }
    } catch {
      if (!current()) return;
      delete loaded.financeiro;
      updateDeadlines();
      failure(bills, 'Não foi possível consultar os boletos agora.',loadBills);
    }
  }

  async function loadGuides() {
    if (!allowed.has('guias')) {
      guides.replaceChildren();
      empty(guides, 'Guias ainda não habilitadas.');
      resolved(guides);
      return;
    }
    loading(guides, 'Consultando guias…');
    try {
      const result = await request('modules/guias');
      if (!current()) return;
      loaded.guias = result.data;
      updateDeadlines();
      guides.replaceChildren();
      resolved(guides);
      const due = openGuides(result.data).slice(0, 3);
      if (!due.length) { empty(guides, 'Nenhuma guia em aberto.'); return; }
      for (const item of due) {
        const link = node('a','client-rail-item');
        link.href = '#modulo-guias';
        const mark = node('span','client-rail-bullet');
        mark.append(icon('calculator'));
        const copy = node('span','client-rail-item-copy');
        copy.append(node('strong','',item.title || 'Guia'),
          node('small','', 'Vence ' + dueLabel(item.dueDate)));
        if (item.overdue) copy.append(node('span','client-rail-chip is-overdue','Vencida'));
        link.append(mark,copy);
        guides.append(link);
      }
    } catch {
      if (!current()) return;
      delete loaded.guias;
      updateDeadlines();
      failure(guides, 'Não foi possível consultar as guias agora.',loadGuides);
    }
  }

  async function loadRequests() {
    if (!allowed.has('documentos')) {
      requests.replaceChildren();
      empty(requests, 'Documentos ainda não habilitados.');
      resolved(requests);
      return;
    }
    loading(requests, 'Verificando documentos…');
    try {
      const data = await request('document-requests');
      if (!current()) return;
      requests.replaceChildren();
      resolved(requests);
      const pending = activeDocumentRequests(data).slice(0, 3);
      if (!pending.length) { empty(requests, 'Nenhum documento pendente.'); return; }
      for (const item of pending) {
        const link = node(typeof onRequestOpen==='function'?'button':'a','client-rail-item');
        if(typeof onRequestOpen==='function'){
          link.type='button';
          link.classList.add('client-rail-open-request');
          link.setAttribute('aria-label','Abrir solicitação: '+(item.title||'Documento'));
          link.addEventListener('click',()=>{if(current())onRequestOpen(item);});
        }else link.href = '#modulo-documentos';
        const mark = node('span','client-rail-bullet');
        mark.append(icon('folder2-open'));
        const copy = node('span','client-rail-item-copy');
        copy.append(node('strong','',item.title || 'Documento'),
          node('small','',departments[item.department] || 'Maximum'));
        const state={
          pendente:'Aguardando envio',
          'correcao-solicitada':'Correção solicitada',
          'aguardando-aprovacao':'Aguardando aprovação',
          enviado:'Enviado para conferência',
          recebido:'Recebido',
          'em-analise':'Em análise'
        }[item.status];
        if(state)copy.append(node('span','client-rail-chip'+(item.status==='correcao-solicitada'?' is-overdue':''),state));
        link.append(mark,copy);
        requests.append(link);
      }
    } catch {
      failure(requests, 'Não foi possível verificar os documentos agora.',loadRequests);
    }
  }

  async function loadStories() {
    // Os stories não são pré-requisito para mostrar boletos, guias ou documentos.
    try {
      const data = await request('stories');
      if (!current()) return;
      if (!storyController) storyController = createClientStories({ request });
      const list = Array.isArray(data.items) ? data.items : [];
      stories.hidden = !list.length;
      await storyController.setStories(list,{clientId,assisted,adminCompanyId});
    } catch {
      if (!current()) return;
      stories.hidden = false;
      $('clientStoriesCount').textContent = 'Atualizações indisponíveis';
      failure($('clientStoriesTrack'),'Não foi possível consultar as novidades.',loadStories);
    }
  }

  // Oculta alertas anteriores enquanto uma empresa diferente está sendo consultada.
  $('clientDeadlineAlert').hidden = true;
  // Cada widget publica o seu resultado imediatamente, independentemente dos outros.
  await Promise.allSettled([loadBills(), loadGuides(), loadRequests(), loadStories()]);
}
