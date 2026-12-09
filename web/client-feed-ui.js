import { clientHomePayments, clientHomeRequests } from './client-dashboard.js';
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
function dueLabel(iso) {
  return typeof iso === 'string' && /^\d{4}-\d\d-\d\d$/.test(iso)
    ? iso.split('-').reverse().join('/') : '';
}
function amount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? BRL.format(value / 100) : null;
}
function empty(holder, title, description) {
  const state = node('div','client-home-empty');
  const mark = node('span','client-home-empty-icon'); mark.append(icon('check2-circle'));
  state.append(mark,node('strong','',title),node('p','',description));
  holder.append(state);
  holder.dataset.state = 'empty';
}
function loading(holder, message) {
  holder.replaceChildren(node('p','client-feed-message is-loading',message));
  holder.setAttribute('aria-busy','true');
  holder.dataset.state = 'loading';
}
function resolved(holder) { holder.removeAttribute('aria-busy'); holder.dataset.state = 'ready'; }
function paymentAside(item) {
  const aside = node('span','client-home-item-aside');
  const price = amount(item.amountCents);
  if (price) aside.append(node('strong','client-home-item-price',price));
  const state = node('span','client-home-item-status',item.deadline.label);
  state.dataset.tone = item.deadline.tone;
  aside.append(state);
  return aside;
}
function previewNote(holder, hasMore) {
  if (hasMore) holder.append(node('p','client-home-preview-note','Veja a lista completa para consultar os demais registros.'));
}

export function closeClientStories() { storyController?.close(); }

// Cada quadro publica seu resultado assim que a consulta termina. Os dados de
// uma primeira página nunca são apresentados como o total de toda a empresa.
export async function hydrateClientFeed({ modules, request, isCurrent, clientId, assisted = false, adminCompanyId = null, clientCompanyId = null, onRequestOpen, onStoriesReady } = {}) {
  const allowed = new Set((modules || []).map(module => module.id));
  const grants = [...allowed];
  const loaded = {};
  const current = () => isCurrent();
  const pending = new Set();
  const failed = new Set();
  const today = todayForBrazil();
  const bills = $('clientUpcomingList');
  const guides = $('clientFeedGuides');
  const requests = $('clientFeedRequests');
  const stories = $('atualizacoes');
  const activePanels = ['financeiro','guias','documentos'].filter(id => allowed.has(id));
  $('clientBillsPanel').hidden = !allowed.has('financeiro');
  $('clientGuidesPanel').hidden = !allowed.has('guias');
  $('clientRequestsPanel').hidden = !allowed.has('documentos');
  $('clientHomeFollow').hidden = !activePanels.length;
  $('clientHomePanels').dataset.count = String(activePanels.length);
  $('clientFeedGuidesLink').hidden = !allowed.has('guias');
  $('clientFeedRequestsLink').hidden = !allowed.has('documentos');
  stories.hidden = true;

  function begin(id, holder, message) {
    pending.add(id);
    $('clientHomeRefresh').disabled = true;
    $('clientHomeRefresh').setAttribute('aria-busy','true');
    $('clientHomeUpdatedAt').textContent = 'Consultando sua empresa…';
    if (holder) loading(holder,message);
  }
  function finish(id, success) {
    if (!current()) return;
    pending.delete(id);
    if (success) failed.delete(id); else failed.add(id);
    if (pending.size) return;
    $('clientHomeRefresh').disabled = false;
    $('clientHomeRefresh').removeAttribute('aria-busy');
    const time = new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}).format(new Date());
    $('clientHomeUpdatedAt').textContent = (failed.size ? 'Consulta parcial às ' : 'Última consulta às ') + time;
  }
  function updateDeadlines() {
    if (current()) renderClientDeadlineAlert({ loaded, allowed: grants, today });
  }
  function failure(holder, message, retry) {
    if (!current()) return;
    holder.replaceChildren(); resolved(holder); holder.dataset.state = 'error';
    holder.append(node('p','client-feed-message',message));
    const control = node('button','client-panel-retry','Tentar novamente');
    control.type = 'button';
    control.addEventListener('click', () => { if (current()) void retry(); });
    holder.append(control);
  }

  async function loadBills() {
    if (!allowed.has('financeiro')) { bills.replaceChildren(); resolved(bills); return; }
    begin('financeiro',bills,'Consultando cobranças…');
    let success = false;
    try {
      const result = await request('modules/financeiro');
      if (!current()) return;
      if (!Array.isArray(result?.data?.items)) throw new Error('Resposta de cobranças indisponível.');
      const partialFinance = result.data.omie?.status === 'unavailable' || result.data.omie?.sync?.partial === true;
      result.data = { ...result.data, items: [...result.data.items, ...(result.data.omie?.receivables?.items || [])],
        hasMore: Boolean(result.data.hasMore || result.data.omie?.receivables?.hasMore || partialFinance) };
      loaded.financeiro = result.data; updateDeadlines();
      bills.replaceChildren(); resolved(bills); success = !partialFinance;
      const records = clientHomePayments(result.data,today);
      if (!records.length) {
        if (partialFinance) {
          empty(bills, 'Consulta de cobranças incompleta', 'A Maximum está conferindo a atualização dos dados integrados. Abra a lista para consultar os registros disponíveis.');
          return;
        }
        empty(bills, result.data?.hasMore ? 'Sem boletos em aberto nesta prévia' : 'Nenhum boleto em aberto',
          result.data?.hasMore ? 'Abra a lista completa para revisar as cobranças mais antigas.' : 'As cobranças em aberto publicadas pela Maximum aparecerão aqui.');
        return;
      }
      for (const item of records.slice(0,3)) {
        const link = node('a','client-activity-item'); link.href = '#modulo-financeiro';
        link.dataset.tone = item.deadline.tone;
        const mark = node('span','client-activity-symbol'); mark.append(icon('receipt'));
        const copy = node('span','client-activity-copy');
        copy.append(node('strong','',item.title || 'Cobrança'),node('small','',item.deadline.detail));
        link.append(mark,copy,paymentAside(item)); bills.append(link);
      }
      previewNote(bills,records.length > 3 || result.data?.hasMore);
    } catch {
      if (!current()) return;
      delete loaded.financeiro; updateDeadlines();
      failure(bills,'Não foi possível consultar as cobranças. Tente novamente ou abra a lista completa.',loadBills);
    } finally { finish('financeiro',success); }
  }

  async function loadGuides() {
    if (!allowed.has('guias')) { guides.replaceChildren(); resolved(guides); return; }
    begin('guias',guides,'Consultando guias…');
    let success = false;
    try {
      const result = await request('modules/guias');
      if (!current()) return;
      if (!Array.isArray(result?.data?.items)) throw new Error('Resposta de guias indisponível.');
      loaded.guias = result.data; updateDeadlines();
      guides.replaceChildren(); resolved(guides); success = true;
      const records = clientHomePayments(result.data,today);
      if (!records.length) {
        empty(guides,result.data?.hasMore ? 'Sem guias em aberto nesta prévia' : 'Nenhuma guia em aberto',
          result.data?.hasMore ? 'Abra a lista completa para consultar as demais competências.' : 'As próximas guias publicadas pela Maximum serão exibidas aqui.');
        return;
      }
      for (const item of records.slice(0,3)) {
        const link = node('a','client-rail-item'); link.href = '#modulo-guias'; link.dataset.tone = item.deadline.tone;
        const mark = node('span','client-rail-bullet'); mark.append(icon('calculator'));
        const copy = node('span','client-rail-item-copy');
        copy.append(node('strong','',item.title || 'Guia'),node('small','',item.deadline.detail));
        link.append(mark,copy,paymentAside(item)); guides.append(link);
      }
      previewNote(guides,records.length > 3 || result.data?.hasMore);
    } catch {
      if (!current()) return;
      delete loaded.guias; updateDeadlines();
      failure(guides,'Não foi possível consultar as guias. Atualize este quadro ou abra o serviço.',loadGuides);
    } finally { finish('guias',success); }
  }

  async function loadRequests() {
    if (!allowed.has('documentos')) { requests.replaceChildren(); resolved(requests); return; }
    begin('documentos',requests,'Consultando solicitações…');
    let success = false;
    try {
      const data = await request('document-requests');
      if (!current()) return;
      if (!Array.isArray(data?.items)) throw new Error('Resposta de solicitações indisponível.');
      requests.replaceChildren(); resolved(requests); success = true;
      const records = clientHomeRequests(data);
      if (!records.length) {
        empty(requests,data?.hasMore ? 'Sem pendências nesta prévia' : 'Nenhuma solicitação pendente',
          data?.hasMore ? 'Consulte a lista completa para acompanhar os demais pedidos.' : 'Quando a Maximum solicitar um documento, você poderá enviá-lo por aqui.');
        return;
      }
      for (const item of records.slice(0,3)) {
        const link = node(typeof onRequestOpen === 'function' ? 'button' : 'a','client-rail-item');
        if (typeof onRequestOpen === 'function') {
          link.type = 'button'; link.className += ' client-rail-open-request';
          link.setAttribute('aria-label','Abrir solicitação: ' + (item.title || 'Documento'));
          link.addEventListener('click', () => { if (current()) onRequestOpen(item); });
        } else link.href = '#modulo-documentos';
        const mark = node('span','client-rail-bullet'); mark.append(icon('file-earmark'));
        const copy = node('span','client-rail-item-copy');
        const detail = [departments[item.department] || 'Maximum',item.dueDate ? 'Prazo ' + dueLabel(item.dueDate) : ''].filter(Boolean).join(' · ');
        copy.append(node('strong','',item.title || 'Documento'),node('small','',detail));
        const label = {pendente:'Enviar documento','correcao-solicitada':'Corrigir envio','aguardando-aprovacao':'Em conferência',enviado:'Em conferência',recebido:'Recebido','em-analise':'Em análise'}[item.status];
        const chip = node('span','client-home-item-status',label);
        chip.dataset.tone = item.status === 'correcao-solicitada' ? 'overdue' : item.status === 'pendente' ? 'soon' : 'neutral';
        copy.append(chip);
        link.append(mark,copy,icon('chevron-right')); requests.append(link);
      }
      previewNote(requests,records.length > 3 || data?.hasMore);
    } catch {
      failure(requests,'Não foi possível carregar as solicitações. Tente novamente para acompanhar seus envios.',loadRequests);
    } finally { finish('documentos',success); }
  }

  async function loadStories() {
    begin('stories');
    let success = false;
    try {
      const data = await request('stories');
      if (!current()) return;
      if (!Array.isArray(data?.items)) throw new Error('Resposta de atualizações indisponível.');
      if (!storyController) storyController = createClientStories({ request });
      const list = Array.isArray(data.items) ? data.items : [];
      stories.hidden = !list.length;
      await storyController.setStories(list,{clientId,assisted,adminCompanyId,clientCompanyId});
      if (current()) onStoriesReady?.();
      success = true;
    } catch {
      if (!current()) return;
      stories.hidden = false;
      $('clientStoriesCount').textContent = 'Atualizações indisponíveis';
      failure($('clientStoriesTrack'),'Não foi possível consultar as atualizações das últimas 48h.',loadStories);
      onStoriesReady?.();
    } finally { finish('stories',success); }
  }

  $('clientDeadlineAlert').hidden = true;
  await Promise.allSettled([loadBills(),loadGuides(),loadRequests(),loadStories()]);
}
