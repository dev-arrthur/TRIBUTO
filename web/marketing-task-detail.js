import { appendPersonName } from './person-name.js';
import { taskAssignees } from './sector-tasks.js';
import { taskAvatar } from './marketing-tasks-collaboration.js';

const STATES = { open: 'A fazer', in_progress: 'Em andamento', done: 'Concluída', archived: 'Arquivada' };
const PRIORITIES = { low: 'Baixa', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
const PUBLICATION_STATES = { planned: 'Em produção', ready: 'Pronto para postar', published: 'Publicado' };
const POST_FORMATS = { image: 'Imagem', carousel: 'Carrossel', reel: 'Reel', story: 'Story', video: 'Vídeo', text: 'Texto', email: 'E-mail / newsletter' };
export const MARKETING_POST_METRICS = Object.freeze([
  { name:'views', label:'Visualizações', icon:'eye' },
  { name:'likes', label:'Curtidas', icon:'heart' },
  { name:'postComments', label:'Comentários', icon:'chat-left-text' },
  { name:'shares', label:'Compartilhamentos', icon:'share' },
  { name:'saves', label:'Salvamentos', icon:'bookmark' },
  { name:'profileVisits', label:'Visitas ao perfil', icon:'person-circle' },
  { name:'reposts', label:'Reposts', icon:'arrow-repeat' },
]);
const FIELDS = {
  title: 'título', description: 'descrição', status: 'situação', dueAt: 'prazo', assigneeId: 'responsável',
  memberIds: 'participantes', mentionIds: 'menções', attachments: 'anexos', removeAttachmentIds: 'anexos',
  companyCnpj: 'empresa', priority: 'prioridade', tags: 'tags', checklist: 'checklist', campaign: 'campanha',
  referenceUrl: 'link do post', socialChannel: 'rede social', desiredReach: 'alcance desejado', estimatedReach: 'alcance estimado',
  scheduledAt: 'data e horário da publicação', publicationStatus: 'situação da publicação', publishedAt: 'registro da publicação', postFormat: 'formato do post', postCaption: 'legenda do post',
  ...Object.fromEntries(MARKETING_POST_METRICS.map(({name,label}) => [name,label.toLocaleLowerCase('pt-BR')]))
};
const SHORT_DATE = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const TIMESTAMP = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
let nextDialog = 0;

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function icon(symbol) {
  const mark = node('i', 'bi bi-' + symbol);
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}
function notice(el, text = '') {
  el.textContent = text;
  el.hidden = !text;
}
function time(value, format) {
  const result = node('time');
  const date = value && new Date(value);
  if (date && !Number.isNaN(date.getTime())) {
    result.dateTime = value;
    result.textContent = format.format(date);
  }
  return result;
}
function mentionText(text, ids, people) {
  const content = document.createDocumentFragment();
  const allow = new Set(ids || []);
  const names = [...new Set(people.filter(person => allow.has(person.id) && person.name).map(person => person.name))];
  if (!names.length) { content.append(text); return content; }
  const pattern = names.sort((a, b) => b.length - a.length).map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const expression = new RegExp('(^|[^\\p{L}\\p{N}_])(@(?:' + pattern + '))(?![\\p{L}\\p{N}_])', 'gu');
  let end = 0;
  for (const match of text.matchAll(expression)) {
    content.append(text.slice(end, match.index), match[1], node('mark', 'mtd-mention', match[2]));
    end = match.index + match[0].length;
  }
  content.append(text.slice(end));
  return content;
}
function mergeComments(records) {
  const comments = [...new Map(records.map(comment => [String(comment.id), comment])).values()];
  return comments.sort((a, b) => {
    const left = String(a.id), right = String(b.id);
    return right.length - left.length || right.localeCompare(left, 'en');
  });
}
function readableBytes(size) {
  if (!Number.isFinite(size)) return '';
  return size < 1048576 ? Math.max(1, Math.round(size / 1024)) + ' KB' : (size / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' MB';
}
function historyLabel(event) {
  if (event.action === 'create') return 'Criou a tarefa';
  const fields = [...new Set((event.fields || []).map(key => FIELDS[key]).filter(Boolean))];
  if (fields.includes('situação') && STATES[event.status]) {
    const other = fields.filter(label => label !== 'situação');
    return 'Mudou a situação para ' + STATES[event.status] + (other.length ? ' e atualizou ' + other.join(', ') : '');
  }
  return fields.length ? 'Atualizou ' + fields.join(', ') : 'Atualizou a tarefa';
}

export function mountMarketingTaskDetail(host, { request, canUpdate, people = () => [], companies = () => [], channelBadge, onUpdate, onEdit, onClose }) {
  const dialog = node('dialog', 'mtd-dialog');
  const titleId = 'marketingTaskDetailTitle' + (++nextDialog);
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.innerHTML = `
    <div class="mtd-frame">
      <header class="mtd-toolbar">
        <span class="mtd-context"><i class="bi bi-megaphone" aria-hidden="true"></i>Marketing</span>
        <div class="mtd-toolbar-actions">
          <button type="button" class="mtd-icon" data-detail="copyLink" aria-label="Copiar link da tarefa" title="Copiar link da tarefa" hidden><i class="bi bi-link-45deg" aria-hidden="true"></i></button>
          <button type="button" class="mtd-edit" data-detail="edit" hidden><i class="bi bi-journal-text" aria-hidden="true"></i> Editar</button>
          <button type="button" class="mtd-close" data-detail="close" aria-label="Fechar detalhes">×</button>
        </div>
      </header>
      <div class="mtd-scroll">
        <p class="mtd-loading" data-detail="loading" role="status" hidden></p>
        <div class="mtd-feedback" data-detail="feedback" role="status" hidden></div>
        <div class="mtd-error" data-detail="error" role="alert" hidden></div>
        <input class="mtd-share-url" data-detail="shareUrl" type="text" aria-label="Link da tarefa" readonly hidden>
        <button class="mtd-retry" type="button" data-detail="retry" hidden>Tentar novamente</button>
        <div class="mtd-layout" data-detail="layout" hidden>
          <article class="mtd-content">
            <header class="mtd-title-block">
              <h2 class="mtd-title" data-detail="title" tabindex="-1"></h2>
              <div class="mtd-metadata" data-detail="metadata"></div>
              <div class="mtd-people" data-detail="people" aria-label="Participantes"></div>
            </header>
            <section class="mtd-section mtd-post-caption" data-detail="captionSection" hidden>
              <div class="mtd-section-heading"><h3>Legenda do post</h3><button class="mtd-retry" type="button" data-detail="copyCaption"><i class="bi bi-journal-text" aria-hidden="true"></i> Copiar</button></div>
              <div data-detail="caption"></div>
            </section>
            <section class="mtd-section"><h3>Descrição</h3><div class="mtd-description" data-detail="description"></div></section>
            <section class="mtd-section mtd-post-metrics" data-detail="postMetrics" hidden>
              <div class="mtd-section-heading"><h3>Resultados da publicação</h3></div>
              <div class="mtd-post-metrics-grid" data-detail="postMetricsGrid"></div>
            </section>
            <section class="mtd-section">
              <div class="mtd-section-heading"><h3>Checklist</h3><span class="mtd-count" data-detail="progress"></span></div>
              <div class="mtd-checklist" data-detail="checklist"></div>
            </section>
            <section class="mtd-section"><h3>Anexos</h3><ul class="mtd-files" data-detail="files"></ul></section>
            <details class="mtd-more" data-detail="more" hidden><summary>Dados complementares</summary>
              <dl data-detail="extra"></dl></details>
          </article>
          <aside class="mtd-side" aria-label="Prazo e acompanhamento">
            <section class="mtd-publication-schedule" data-detail="publication" hidden>
              <h3>Publicação</h3>
              <strong data-detail="publicationDate"></strong>
              <small>Horário de Brasília</small>
              <div class="mtd-publication-labels"><span class="mtd-publication-state" data-detail="publicationState"></span><span data-detail="postFormat"></span></div>
              <p class="mtd-subtle" data-detail="publishedDate" hidden></p>
            </section>
            <section class="mtd-schedule">
              <div class="mtd-due"><h3>Prazo da tarefa</h3><strong data-detail="deadline"></strong></div>
            </section>
            <section class="mtd-discussion">
              <div class="mtd-section-heading"><h3>Comentários</h3><button class="mtd-icon" type="button" data-detail="refreshComments" title="Atualizar comentários" aria-label="Atualizar comentários"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i></button></div>
              <form data-detail="commentForm" class="mtd-comment-form" hidden>
                <textarea data-detail="commentInput" aria-label="Novo comentário" placeholder="Escreva um comentário…" maxlength="2000" rows="3"></textarea>
                <button class="mtd-primary" data-detail="post" type="submit">Comentar</button>
              </form>
              <p data-detail="commentStatus" class="mtd-subtle" role="status" hidden></p>
              <p data-detail="commentError" class="mtd-error" role="alert" hidden></p>
              <button type="button" class="mtd-retry" data-detail="retryComments" hidden>Tentar carregar comentários novamente</button>
              <ol data-detail="comments" class="mtd-comment-list" aria-label="Comentários mais recentes primeiro"></ol>
              <button type="button" class="mtd-retry" data-detail="older" hidden>Ver comentários anteriores</button>
            </section>
            <label class="mtd-status-label"><span data-detail="statusLabel"></span><select data-detail="status"></select></label>
            <details class="mtd-history" data-detail="history"><summary>Histórico da tarefa</summary>
              <ol data-detail="historyList"></ol></details>
          </aside>
        </div>
      </div>
    </div>`;
  const ui = Object.fromEntries([...dialog.querySelectorAll('[data-detail]')].map(el => [el.dataset.detail, el]));
  ui.title.id = titleId;
  ui.statusLabel.textContent = canUpdate ? 'Mudar status da tarefa' : 'Status da tarefa';
  host.append(dialog);
  const drafts = new Map();
  let view = null, disposed = false;
  const current = state => !disposed && view === state && dialog.open;
  const url = state => '/work-items/' + encodeURIComponent(state.id);

  function syncControls(state) {
    ui.copyLink.hidden = !state.item;
    ui.edit.hidden = !state.item || !canUpdate || !onEdit;
    ui.edit.disabled = state.saving || state.posting;
    ui.status.disabled = !canUpdate || state.saving || !state.item;
    ui.checklist.querySelectorAll('input').forEach(input => { input.disabled = !canUpdate || state.saving; });
    ui.commentForm.hidden = !canUpdate || !state.item;
    ui.commentInput.readOnly = state.posting;
    ui.post.disabled = state.posting || !ui.commentInput.value.trim() || !state.item;
    ui.post.textContent = state.posting ? 'Enviando…' : 'Comentar';
  }
  function renderHistory(state) {
    ui.historyList.replaceChildren();
    if (!state.history.length) ui.historyList.append(node('li', 'mtd-subtle', 'Nenhuma alteração registrada.'));
    for (const event of state.history) {
      const entry = node('li');
      const actor = appendPersonName(node('span'), event.actorName || 'Pessoa indisponível', event.actorTenureYears, undefined, event.actorNameBadges);
      entry.append(node('strong', '', historyLabel(event)), actor, time(event.at, TIMESTAMP));
      ui.historyList.append(entry);
    }
  }
  function renderItem(state) {
    const item = state.item;
    ui.layout.hidden = false;
    ui.title.textContent = item.title;
    const team = people() || [];
    const tags = item.tags || [];
    ui.metadata.replaceChildren();
    if (item.campaign) ui.metadata.append(node('span', 'mtd-campaign', item.campaign));
    if (item.priority && item.priority !== 'normal') {
      const priority = node('span', 'mtd-priority', 'Prioridade ' + (PRIORITIES[item.priority] || item.priority).toLocaleLowerCase('pt-BR'));
      priority.dataset.priority = item.priority;
      ui.metadata.append(priority);
    }
    for (const tag of tags) ui.metadata.append(node('span', 'mtd-tag', tag));
    ui.people.replaceChildren();
    const assigned = taskAssignees(item, team);
    ui.people.hidden = !assigned.length;
    for (const identity of assigned) {
      const person = team.find(candidate => candidate.id === identity.id) || identity;
      const chip = node('span', 'mtd-person');
      const avatar = taskAvatar(person);
      avatar.setAttribute('aria-hidden', 'true');
      chip.append(avatar, appendPersonName(node('span'), person?.name || 'Participante indisponível', person?.tenureYears, undefined, person?.nameBadges));
      ui.people.append(chip);
    }
    ui.extra.replaceChildren();
    function extra(label, value) {
      if (value === undefined || value === null || value === '') return;
      const field = node('div');
      const content = node('dd');
      content.append(value);
      field.append(node('dt', '', label), content);
      ui.extra.append(field);
    }
    const company = (companies() || []).find(candidate => candidate.cnpj === item.companyCnpj);
    if (item.companyCnpj) extra('Empresa', company?.name || item.companyCnpj);
    if (item.socialChannel) extra('Rede social', channelBadge?.(item.socialChannel) || item.socialChannel);
    const formatReach = value => value == null ? '' : Number(value).toLocaleString('pt-BR');
    extra('Alcance desejado', formatReach(item.desiredReach));
    extra('Alcance estimado', formatReach(item.estimatedReach));
    if (item.referenceUrl) {
      try {
        const address = new URL(item.referenceUrl);
        if (address.protocol === 'https:' && !address.username && !address.password) {
          const link = node('a', '', 'Abrir post');
          link.href = address.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
          extra('Link do post', link);
        }
      } catch { /* Registros antigos podem conter links incompletos. */ }
    }
    ui.more.hidden = !ui.extra.childElementCount;
    ui.postMetricsGrid.replaceChildren();
    for (const metric of MARKETING_POST_METRICS) {
      const value = item[metric.name];
      if (value === undefined || value === null) continue; // zero é um valor registrado
      const tile = node('div', 'mtd-post-metric');
      tile.append(icon(metric.icon), node('span', '', metric.label),
        node('strong', '', Number(value).toLocaleString('pt-BR')));
      ui.postMetricsGrid.append(tile);
    }
    ui.postMetrics.hidden = !ui.postMetricsGrid.childElementCount;
    const hasPublication = Boolean(item.scheduledAt || item.postCaption || item.socialChannel || item.publicationStatus === 'published');
    ui.publication.hidden = !hasPublication;
    ui.publicationDate.replaceChildren(icon('clock-history'), item.scheduledAt ? time(item.scheduledAt, TIMESTAMP) : 'Sem horário definido');
    ui.publicationState.textContent = PUBLICATION_STATES[item.publicationStatus] || PUBLICATION_STATES.planned;
    ui.publicationState.dataset.state = item.publicationStatus || 'planned';
    ui.postFormat.textContent = POST_FORMATS[item.postFormat] || POST_FORMATS.image;
    const publishedDate = item.publishedAt && new Date(item.publishedAt);
    notice(ui.publishedDate, publishedDate && !Number.isNaN(publishedDate.getTime()) ? 'Marcado como publicado em ' + TIMESTAMP.format(publishedDate) : '');
    ui.captionSection.hidden = !item.postCaption;
    ui.caption.textContent = item.postCaption || '';
    const description = item.description || '';
    ui.description.replaceChildren(mentionText(description || 'Sem descrição.', item.mentionIds, team));
    ui.description.classList.toggle('mtd-subtle', !description);
    const list = item.checklist || [];
    ui.progress.textContent = list.length ? list.filter(entry => entry.done).length + '/' + list.length : '';
    ui.progress.hidden = !list.length;
    ui.checklist.replaceChildren();
    if (!list.length) ui.checklist.append(node('p', 'mtd-subtle', 'Nenhum item no checklist.'));
    for (const [i, entry] of list.entries()) {
      const label = node('label', 'mtd-check');
      const check = node('input');
      check.type = 'checkbox';
      check.checked = entry.done;
      check.dataset.index = String(i);
      label.append(check, node('span', '', entry.title));
      ui.checklist.append(label);
    }
    ui.files.replaceChildren();
    if (!item.attachments?.length) ui.files.append(node('li', 'mtd-subtle', 'Nenhum arquivo anexado.'));
    for (const attachment of item.attachments || []) {
      const row = node('li'), link = node('a', 'mtd-file');
      link.href = '/v1/platform' + url(state) + '/attachments/' + encodeURIComponent(attachment.id);
      link.download = attachment.name;
      const name = node('span');
      name.append(node('strong', '', attachment.name), node('small', '', readableBytes(attachment.size)));
      link.append(icon('paperclip'), name, icon('download'));
      row.append(link); ui.files.append(row);
    }
    ui.deadline.replaceChildren(icon('clock-history'), item.dueAt ? time(item.dueAt, SHORT_DATE) : 'Sem prazo');
    ui.status.replaceChildren(...Object.entries(STATES).filter(([status]) => status !== 'archived' || item.status === 'archived').map(([status, name]) => new Option(name, status)));
    if (item.status === 'archived') ui.status.querySelector('[value="archived"]').disabled = true;
    ui.status.value = item.status;
    ui.status.dataset.state = item.status;
    renderHistory(state);
    syncControls(state);
  }

  function renderComments(state) {
    const scroll = ui.comments.scrollTop;
    ui.comments.replaceChildren();
    ui.comments.tabIndex = state.comments.length ? 0 : -1;
    ui.comments.setAttribute('aria-busy', String(Boolean(state.loadingComments)));
    for (const comment of state.comments) {
      const entry = node('li', 'mtd-comment');
      const known = (people() || []).find(person => person.id === comment.authorId);
      const name = comment.authorName || known?.name || 'Pessoa indisponível';
      const head = node('header');
      const author = appendPersonName(node('strong'), name, known?.tenureYears, undefined, comment.authorNameBadges ?? known?.nameBadges);
      head.append(taskAvatar({ ...known, name }), author, time(comment.createdAt, TIMESTAMP));
      entry.append(head, node('p', '', comment.text));
      ui.comments.append(entry);
    }
    ui.comments.scrollTop = scroll;
    let status = '';
    if (state.loadingComments && !state.comments.length) status = 'Carregando comentários…';
    else if (!state.loadingComments && !state.commentLoadError && !state.comments.length) status = 'Nenhum comentário ainda.';
    notice(ui.commentStatus, status);
    notice(ui.commentError, state.postError || state.commentLoadError);
    ui.older.hidden = !state.nextBefore || Boolean(state.commentLoadError);
    ui.older.disabled = ui.refreshComments.disabled = state.loadingComments;
    ui.retryComments.hidden = !state.commentLoadError;
  }
  async function loadComments(state, before = null) {
    if (!current(state) || state.loadingComments) return;
    const priorLength = state.comments.length;
    const focusMore = Boolean(before && [ui.older, ui.retryComments].includes(document.activeElement));
    state.loadingComments = true; state.commentLoadError = ''; state.failedBefore = before;
    renderComments(state);
    try {
      const path = url(state) + '/comments' + (before ? '?' + new URLSearchParams({ before }) : '');
      const result = await request(path, { signal: state.controller.signal });
      if (!current(state)) return;
      const latest = result.comments[0];
      const pending = latest ? state.posted.filter(comment => BigInt(comment.id) > BigInt(latest.id)) : state.posted;
      state.comments = mergeComments(before ? [...state.comments, ...result.comments] : [...pending, ...result.comments]);
      state.nextBefore = result.nextBefore;
    } catch (error) {
      if (current(state)) state.commentLoadError = error.message || 'Não foi possível carregar os comentários.';
    } finally {
      if (current(state)) {
        state.loadingComments = false; renderComments(state);
        if (focusMore && state.comments.length > priorLength && !state.commentLoadError) {
          ui.comments.focus({ preventScroll: true });
          ui.comments.children[priorLength]?.scrollIntoView({ block: 'nearest' });
        }
      }
    }
  }

  async function getItem(state) {
    const result = await request(url(state), { signal: state.controller.signal });
    if (!current(state)) return;
    if (result.item?.module !== 'marketing') throw new Error('Tarefa de Marketing não encontrada.');
    state.item = result.item;
    state.history = result.history || [];
    renderItem(state);
  }
  async function load(state) {
    ui.retry.hidden = true;
    notice(ui.error);
    notice(ui.loading, 'Carregando tarefa…');
    try {
      await getItem(state);
      if (!current(state)) return;
      void loadComments(state);
    } catch (error) {
      if (current(state)) {
        notice(ui.error, error.message || 'Não foi possível carregar esta tarefa.');
        ui.retry.hidden = false;
      }
    } finally {
      if (current(state)) notice(ui.loading);
    }
  }

  async function patch(state, changes, feedback, focus) {
    if (!current(state) || !canUpdate || state.saving || !state.item) return;
    state.saving = true; syncControls(state);
    notice(ui.feedback); notice(ui.error);
    try {
      const result = await request(url(state), { method: 'PATCH', body: { ...changes, expectedUpdatedAt: state.item.updatedAt } });
      if (!disposed) onUpdate?.(result.item);
      if (!current(state)) return;
      state.item = result.item;
      state.historyStale = true;
      renderItem(state);
      notice(ui.feedback, feedback);
      if (ui.history.open) void updateHistory(state);
    } catch (error) {
      if (!current(state)) return;
      renderItem(state);
      if (error.status === 409) {
        try {
          await getItem(state);
          if (!current(state)) return;
          onUpdate?.(state.item);
          notice(ui.error, 'A tarefa foi alterada por outra pessoa. Confira a versão atual antes de tentar novamente.');
        } catch (reloadError) {
          if (!current(state)) return;
          state.item = null; ui.layout.hidden = true; ui.retry.hidden = false;
          notice(ui.error, reloadError.message || 'Não foi possível carregar a versão atual.');
        }
      } else notice(ui.error, error.message || 'Não foi possível atualizar a tarefa.');
    } finally {
      if (current(state)) {
        state.saving = false;
        syncControls(state);
        if (document.activeElement === document.body || dialog === document.activeElement) focus?.()?.focus({ preventScroll: true });
      }
    }
  }
  async function updateHistory(state) {
    if (!state.historyStale) return;
    const version = state.item.updatedAt;
    try {
      const result = await request(url(state), { signal: state.controller.signal });
      if (!current(state) || state.item?.updatedAt !== version) return;
      state.history = result.history || [];
      state.historyStale = false;
      renderHistory(state);
    } catch {
      if (current(state)) notice(ui.error, 'Não foi possível atualizar o histórico. Feche e reabra o histórico para tentar novamente.');
    }
  }
  async function post(state) {
    const text = ui.commentInput.value.trim();
    if (!text || !current(state) || !state.item || !canUpdate || state.posting) return;
    const draft = drafts.get(state.id) || {};
    if (draft.sentText !== text || !draft.requestId) draft.requestId = crypto.randomUUID();
    draft.sentText = text; draft.value = ui.commentInput.value;
    drafts.set(state.id, draft);
    state.posting = true; state.postError = ''; syncControls(state); renderComments(state);
    try {
      const { comment } = await request(url(state) + '/comments', { method: 'POST', body: { text, requestId: draft.requestId } });
      if (drafts.get(state.id)?.requestId === draft.requestId) drafts.delete(state.id);
      if (!current(state)) return;
      state.posted = mergeComments([comment, ...state.posted]);
      state.comments = mergeComments([comment, ...state.comments]);
      ui.commentInput.value = '';
      ui.comments.scrollTop = 0;
      notice(ui.feedback, 'Comentário publicado.');
    } catch (error) {
      if (current(state)) state.postError = error.message || 'Não foi possível enviar o comentário. Tente novamente.';
    } finally {
      if (current(state)) { state.posting = false; syncControls(state); renderComments(state); }
    }
  }

  ui.checklist.addEventListener('change', event => {
    const check = event.target.closest('input[type="checkbox"]');
    if (!check || !view?.item || !canUpdate) return;
    const i = Number(check.dataset.index);
    const checklist = view.item.checklist.map((entry, index) => index === i ? { ...entry, done: check.checked } : entry);
    void patch(view, { checklist }, 'Checklist atualizado.', () => ui.checklist.querySelector('[data-index="' + i + '"]'));
  });
  ui.status.addEventListener('change', () => {
    if (view?.item && ui.status.value !== view.item.status) void patch(view, { status: ui.status.value }, 'Situação atualizada.', () => ui.status);
  });
  ui.history.addEventListener('toggle', () => { if (ui.history.open && view?.item) void updateHistory(view); });
  ui.commentInput.addEventListener('input', () => {
    if (!view) return;
    if (ui.commentInput.value) drafts.set(view.id, { ...drafts.get(view.id), value: ui.commentInput.value });
    else drafts.delete(view.id);
    syncControls(view);
  });
  ui.commentForm.addEventListener('submit', event => { event.preventDefault(); if (view) void post(view); });
  ui.retry.addEventListener('click', () => { if (view) void load(view); });
  ui.retryComments.addEventListener('click', () => { if (view) void loadComments(view, view.failedBefore); });
  ui.older.addEventListener('click', () => { if (view?.nextBefore) void loadComments(view, view.nextBefore); });
  ui.refreshComments.addEventListener('click', () => { if (view) void loadComments(view); });
  ui.copyLink.addEventListener('click', async () => {
    const state = view;
    if (!state?.item) return;
    const address = new URL('/setor/marketing', location.origin);
    address.search = new URLSearchParams({ painel: 'tasks', atividade: state.id });
    try {
      await navigator.clipboard.writeText(address.href);
      if (current(state)) notice(ui.feedback, 'Link da tarefa copiado.');
    } catch {
      if (!current(state)) return;
      ui.shareUrl.value = address.href; ui.shareUrl.hidden = false;
      ui.shareUrl.focus(); ui.shareUrl.select();
      notice(ui.feedback, 'Copie o link selecionado.');
    }
  });
  ui.copyCaption.addEventListener('click', async () => {
    const state = view;
    if (!state?.item?.postCaption) return;
    try {
      await navigator.clipboard.writeText(state.item.postCaption);
      if (current(state)) notice(ui.feedback, 'Legenda copiada.');
    } catch {
      if (current(state)) notice(ui.feedback, 'Selecione o texto da legenda para copiá-lo.');
    }
  });
  ui.close.addEventListener('click', () => dialog.close());
  ui.edit.addEventListener('click', () => {
    if (!view?.item || !canUpdate || view.saving || view.posting) return;
    view.editOnClose = true;
    dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open || !view) return;
    const state = view;
    state.controller.abort();
    view = null;
    if (!disposed) (state.editOnClose ? onEdit : onClose)?.(state.id);
  });
  return {
    open(id) {
      if (disposed || !id || (dialog.open && view?.id === id)) return;
      view?.controller.abort();
      const state = { id, controller: new AbortController(), item: null, history: [], comments: [], posted: [], nextBefore: null };
      view = state;
      ui.layout.hidden = ui.copyLink.hidden = ui.shareUrl.hidden = ui.edit.hidden = true;
      ui.more.open = false;
      ui.history.open = false;
      ui.title.textContent = 'Detalhes da tarefa';
      ui.commentInput.value = drafts.get(id)?.value || '';
      notice(ui.feedback); notice(ui.error);
      if (!dialog.open) dialog.showModal();
      ui.close.focus({ preventScroll: true });
      return load(state);
    },
    close() { if (dialog.open) dialog.close(); },
    destroy() {
      disposed = true; view?.controller.abort(); drafts.clear(); view = null;
      if (dialog.open) dialog.close();
      dialog.remove();
    }
  };
}
