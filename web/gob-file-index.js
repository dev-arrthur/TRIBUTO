import { attachmentMessage, downloadName, gobAttachmentRow } from './gob-fiscal.js';
import { mountGobFileScan } from './gob-file-scan.js';
import { gobZipVolume } from './gob-zip.js';
import { fiscalCompanyUrl } from './fiscal-navigation.js';

const limit = 25;
const number = new Intl.NumberFormat('pt-BR');
const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const panelSlug = /^[a-z][a-z0-9-]{0,70}$/;
const recordKey = /^[a-z\d_-]{1,128}$/i;
const indexChanged = () => Object.assign(new Error(), { code: 'GOB_INDEX_CHANGED' });

function filePath(base, file) {
  if (!file || !panelSlug.test(file.panelId || '') || !recordKey.test(file.recordId || '') ||
    !recordKey.test(file.id || '') || typeof file.name !== 'string' || !file.name.trim() ||
    ['Account', 'Certificado'].includes(file.entity)) throw indexChanged();
  return base + '/' + encodeURIComponent(file.panelId) + '/records/' + encodeURIComponent(file.recordId) + '/attachments';
}

async function indexPage(base, page, request, signal) {
  const data = await request(base + '/documentos-gob?' + new URLSearchParams({ page, limit }), { signal });
  const p = data?.pagination;
  if (!Array.isArray(data?.files) || !p || p.page !== page || p.limit !== limit ||
      !Number.isSafeInteger(p.total) || p.total < 0 || typeof p.hasMore !== 'boolean' ||
      p.hasMore !== (page * limit < p.total) ||
      data.files.length !== Math.max(0, Math.min(limit, p.total - (page - 1) * limit))) throw indexChanged();
  for (const file of data.files) filePath(base, file);
  return data;
}

// Keep the cursor at the first unread file so a failed download can resume.
export function gobFileExport(base, request, signal, progress, { volumeBytes = 32 * 1024 * 1024, volumeFiles = 100 } = {}) {
  let page = 1, offset = 0, completed = 0, total, data, part = 0;
  let volume = gobZipVolume();
  const seen = new Set();
  return async function nextVolume() {
    while (total === undefined || completed < total) {
      if (signal.aborted) return null;
      if (!data || offset === data.files.length) {
        const nextPage = data ? page + 1 : page;
        const result = await indexPage(base, nextPage, request, signal);
        if (signal.aborted) return null;
        if (total !== undefined && total !== result.pagination.total) throw indexChanged();
        total = result.pagination.total;
        data = result;
        page = nextPage;
        offset = 0;
        if (!total) return null;
      }
      const file = data.files[offset];
      const path = filePath(base, file) + '/' + encodeURIComponent(file.id);
      if (seen.has(file.id)) throw indexChanged();
      progress(completed, total, file.name);
      const response = await request(path, { responseType: 'attachment', signal });
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (signal.aborted) return null;
      if (!bytes.byteLength) throw Object.assign(new Error(), { code: 'GOB_ATTACHMENT_INTEGRITY' });
      const filename = downloadName(response, file.name);
      const name = file.panelId + '/registro-' + file.recordId + '/' + String(completed + 1).padStart(5, '0') + '-' + filename;
      volume.add(name, bytes);
      seen.add(file.id);
      completed++;
      offset++;
      if (completed === total || volume.size >= volumeBytes || volume.count >= volumeFiles) {
        const result = { blob: volume.blob(), count: volume.count, part: ++part, completed, total, last: completed === total };
        volume = gobZipVolume();
        return result;
      }
    }
    return null;
  };
}

function el(tag, text, css) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (css) item.className = css;
  return item;
}

function button(label, action, css = 'button button-quiet') {
  const control = el('button', label, css);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}

export function mountGobFileIndex(root, { key, company, request, onUnauthorized }) {
  const base = '/fiscal/gob/companies/' + encodeURIComponent(key);
  let page = 1, pageController, exportController, nextVolume, objectUrl, total = 0;
  const panel = el('section', null, 'gob-workspace gob-file-index');
  const header = el('header', null, 'gob-heading');
  const title = el('div');
  title.append(el('h2', 'Arquivos da empresa'), el('p', [company.name, company.document || company.cnpj].filter(Boolean).join(' · ')));
  const actions = el('div', null, 'gob-file-actions');
  const refresh = button('Atualizar lista', () => load());
  const prepare = button('Exportar em ZIP', () => buildVolume(), 'button button-primary');
  actions.append(refresh, prepare);
  header.append(title, actions);
  const summary = el('p', null, 'gob-result');
  summary.setAttribute('role', 'status');
  const note = el('p', null, 'gob-file-note');
  const exportBox = el('section', null, 'gob-file-export');
  exportBox.hidden = true;
  const message = el('p', null, 'gob-attachment-message');
  message.setAttribute('role', 'status');
  const exportActions = el('div', null, 'gob-file-actions');
  const save = el('a', '', 'button button-primary');
  const advance = button('Preparar próximo ZIP', () => buildVolume());
  const cancel = button('Cancelar exportação', () => { stopExport(); message.textContent = 'Exportação cancelada.'; });
  exportActions.append(save, advance, cancel);
  exportBox.append(message, exportActions);
  const list = el('ul', null, 'gob-attachment-list');
  const fileMessage = el('p', null, 'gob-attachment-message');
  fileMessage.setAttribute('role', 'status');
  const pager = el('nav', null, 'gob-pager');
  pager.setAttribute('aria-label', 'Páginas de documentos do GOB');
  const previous = button('Anterior', () => { page--; load(); });
  const next = button('Próxima', () => { page++; load(); });
  const pageLabel = el('span');
  pager.append(previous, pageLabel, next);
  const scan = el('div');
  panel.append(header, scan, summary, note, exportBox, list, fileMessage, pager);
  root.replaceChildren(panel);

  const release = () => { if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; } save.removeAttribute('href'); save.hidden = true; };
  function stopExport() {
    exportController?.abort(); exportController = null; nextVolume = null;
    release(); advance.hidden = cancel.hidden = true;
    prepare.disabled = !total;
  }
  function exportError(error) {
    return error.code === 'GOB_INDEX_CHANGED' ? 'A lista de documentos mudou ou está incompleta. Atualize a lista e reinicie a exportação.' : attachmentMessage(error);
  }
  async function buildVolume() {
    release();
    exportBox.hidden = false; advance.hidden = true; cancel.hidden = false; prepare.disabled = true;
    message.textContent = 'Consultando todas as páginas de documentos…';
    exportController = exportController || new AbortController();
    const { signal } = exportController;
    nextVolume = nextVolume || gobFileExport(base, request, signal, (n, max, name) => {
      message.textContent = number.format(n) + ' de ' + number.format(max) + ' preparados · ' + name;
    });
    try {
      const part = await nextVolume();
      if (signal.aborted) return;
      if (!part) { stopExport(); message.textContent = 'Nenhum documento disponível para exportar.'; return; }
      objectUrl = URL.createObjectURL(part.blob);
      save.href = objectUrl;
      save.download = 'GOB-' + key + '-parte-' + String(part.part).padStart(3, '0') + '.zip';
      save.textContent = part.last && part.part === 1 ? 'Baixar ZIP' : 'Baixar ZIP ' + part.part;
      save.hidden = false;
      advance.disabled = true; advance.hidden = part.last;
      advance.textContent = 'Preparar próximo ZIP';
      message.textContent = (part.part === 1 && part.last ? 'ZIP pronto' : 'Parte ' + part.part + ' pronta') + ' · '
        + number.format(part.completed) + ' de ' + number.format(part.total) + ' documentos preparados.'
        + (part.last ? '' : ' Baixe esta parte para continuar com os próximos arquivos.');
      if (part.last) { nextVolume = null; exportController = null; cancel.hidden = true; prepare.disabled = !total; }
    } catch (error) {
      if (signal.aborted) return;
      if (error.status === 401) onUnauthorized?.(error);
      message.textContent = exportError(error);
      if (error.code === 'GOB_INDEX_CHANGED' || error.status === 401 || error.status === 403) { stopExport(); return; }
      advance.hidden = advance.disabled = false; advance.textContent = 'Tentar novamente';
    }
  }
  save.addEventListener('click', () => { advance.disabled = false; });

  async function load() {
    pageController?.abort();
    const { signal } = pageController = new AbortController();
    pager.hidden = true; refresh.disabled = true; prepare.disabled = true;
    list.replaceChildren(); note.replaceChildren(); fileMessage.textContent = '';
    summary.textContent = 'Consultando documentos do GOB…';
    try {
      const data = await indexPage(base, page, request, signal);
      if (signal.aborted) return;
      total = data.pagination.total;
      if (!data.files.length && page > 1) { page = Math.max(1, Math.ceil(total / limit)); return load(); }
      const date = new Date(data.queriedAt);
      summary.textContent = (total ? number.format(total) + (total === 1 ? ' documento disponível' : ' documentos disponíveis')
        : data.needsRefresh || data.status === 'pending' ? 'Aguardando documentos da coleta' : 'Nenhum documento anexado no GOB')
        + (data.queriedAt && Number.isFinite(date.getTime()) ? ' · Última consulta em ' + dateTime.format(date) : '');
      if (data.needsRefresh || data.status === 'pending') {
        const cnd = el('a', 'Abrir CND Federal', 'text-button');
        cnd.href = fiscalCompanyUrl(key, 'cnd-federal');
        const overview = el('a', 'Ver coleta da empresa', 'text-button');
        overview.href = fiscalCompanyUrl(key, 'overview');
        const links = el('span', null, 'gob-file-actions');
        links.append(cnd, overview);
        note.append(el('span', 'Há áreas ou registros pendentes de conferência. Para consultar uma área separadamente, abra a área, use Conferir anexos desta página e depois Atualizar lista neste índice.'), links);
      }
      for (const file of data.files) {
        const row = gobAttachmentRow(file, { path: filePath(base, file), request, signal, onUnauthorized, message: fileMessage });
        const caption = el('small', [file.label || file.entity || 'GOB', 'Registro ' + file.recordId].join(' · '), 'gob-file-parent');
        row.append(caption);
        list.append(row);
      }
      prepare.disabled = !total || Boolean(exportController);
      previous.disabled = page <= 1; next.disabled = !data.pagination.hasMore;
      pageLabel.textContent = 'Página ' + page + ' de ' + Math.max(1, Math.ceil(total / limit));
      pager.hidden = !total || page === 1 && !data.pagination.hasMore;
    } catch (error) {
      if (signal.aborted) return;
      total = 0; prepare.disabled = true;
      if (error.status === 401) onUnauthorized?.(error);
      summary.textContent = error.status === 403 || error.status === 404 ? 'Esta consulta está indisponível para o seu acesso.'
        : 'Não foi possível carregar os documentos do GOB. Use Atualizar lista para tentar novamente.';
    } finally { if (!signal.aborted) refresh.disabled = false; }
  }
  const collected = event => { if (event.detail?.key === key) void load(); };
  document.addEventListener?.('gob:collected', collected);
  const closeScan = mountGobFileScan(scan, { key, request, onUnauthorized, onUpdated: () => void load() });
  void load();
  return () => {
    closeScan();
    pageController?.abort(); stopExport();
    document.removeEventListener?.('gob:collected', collected);
    root.replaceChildren();
  };
}
