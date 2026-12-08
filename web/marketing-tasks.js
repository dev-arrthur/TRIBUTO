import { taskAssignees } from './sector-tasks.js';
import { mountMarketingTaskDetail, MARKETING_POST_METRICS } from './marketing-task-detail.js';
import { mountTaskCollaboration } from './marketing-tasks-collaboration.js';
import { appendPersonName, personOptionLabel } from './person-name.js';
import { publicationDateParts, publicationIso } from './marketing-publication-time.js';

const MARKETING = 'marketing';
const STATUSES = { open: 'A fazer', in_progress: 'Em andamento', done: 'Concluída', archived: 'Arquivada' };
export { STATUSES as MARKETING_TASK_STATUSES };
const PRIORITIES = { low: 'Baixa', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
const PUBLICATION_STATES = { planned: 'Em produção', ready: 'Pronto para postar', published: 'Publicado' };
const POST_FORMATS = { image: 'Imagem', carousel: 'Carrossel', reel: 'Reel', story: 'Story', video: 'Vídeo', text: 'Texto', email: 'E-mail / newsletter' };
const WIZARD_STEPS = ['Dados da tarefa', 'Métricas da publicação', 'Checklist e link do post'];
export const MARKETING_BOARD_PREVIEW_LIMIT = 12;
export function marketingTaskPreviewIds(tasks, limit = MARKETING_BOARD_PREVIEW_LIMIT) {
  const compare = (a, b) => (PRIORITY_RANK[a.priority || 'normal'] - PRIORITY_RANK[b.priority || 'normal'])
    || (a.dueAt || '9999').localeCompare(b.dueAt || '9999')
    || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  return new Set([...tasks].sort(compare).slice(0,limit).map(task => task.id));
}
export const MARKETING_CHANNELS = {
  linkedin: { title: 'LinkedIn', icons: ['linkedin'] },
  'somos-maximum-instagram': { title: 'Somos Maximum — Instagram', icons: ['instagram'] },
  'somos-maximum-tiktok': { title: 'Somos Maximum — TikTok', icons: ['tiktok'] },
  'maximum-contabil-instagram': { title: 'Maximum Contábil — Instagram', icons: ['instagram'] },
  'maximum-contabil-tiktok': { title: 'Maximum Contábil — TikTok', icons: ['tiktok'] },
  youtube: { title: 'YouTube', icons: ['youtube'] },
  'maximum-informa': { title: 'Maximum Informa', icons: ['megaphone'] },
  newsletter: { title: 'Newsletter', icons: ['newspaper'] },
  'somos-maximum': { title: 'Somos Maximum — Plataforma não informada', icons: ['tag'], legacy: true },
  'maximum-contabil': { title: 'Maximum Contábil — Plataforma não informada', icons: ['tag'], legacy: true },
};
const HISTORY_FIELDS = {
  memberIds: 'participantes', mentionIds: 'menções', attachments: 'anexos', removeAttachmentIds: 'anexos removidos',
  title: 'título', description: 'descrição', status: 'situação', dueAt: 'prazo', assigneeId: 'responsável',
  companyCnpj: 'empresa', priority: 'prioridade', tags: 'tags', checklist: 'checklist', campaign: 'campanha',
  referenceUrl: 'link do post', socialChannel: 'rede social', desiredReach: 'alcance desejado', estimatedReach: 'alcance estimado',
  scheduledAt: 'data e horário da publicação', publicationStatus: 'situação da publicação', publishedAt: 'registro da publicação', postFormat: 'formato do post', postCaption: 'legenda do post',
  ...Object.fromEntries(MARKETING_POST_METRICS.map(({name,label}) => [name,label.toLocaleLowerCase('pt-BR')])),
};
const UTC_DAY = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' });
const LOCAL_TIMESTAMP = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const LOCAL_DAY = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Sao_Paulo' });
const TASK_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function node(tag, className = '', content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function icon(name) {
  const element = node('i', `bi bi-${name}`);
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function labelIcon(name, label) {
  const element = node('span');
  element.append(icon(name), label);
  return element;
}

export function marketingChannelBadge(channel, { label = true } = {}) {
  if (!Object.hasOwn(MARKETING_CHANNELS, channel)) return null;
  const { title, icons } = MARKETING_CHANNELS[channel];
  const badge = node('span', 'mt-channel');
  badge.append(...icons.map(icon));
  if (label) badge.append(document.createTextNode(title));
  else badge.setAttribute('aria-hidden', 'true');
  return badge;
}

export function mountMarketingChannelSelect(select, placeholder, { showLegacy = false } = {}) {
  const customizable = CSS.supports('appearance: base-select') && 'HTMLSelectedContentElement' in window;
  const preview = customizable ? null : node('span', 'mt-channel-fallback');
  if (customizable) select.classList.add('mt-channel-select');
  else {
    select.before(preview);
    select.addEventListener('change', showSelectedIcon);
  }

  function showSelectedIcon() {
    if (!preview) return;
    const badge = marketingChannelBadge(select.value, { label: false });
    preview.replaceChildren(...(badge ? [badge] : []));
    preview.hidden = !badge;
  }

  return function setChannelOptions(value = '') {
    const options = Object.entries(MARKETING_CHANNELS).filter(([key, channel]) => !channel.legacy || showLegacy || value === key);
    const children = [new Option(placeholder, '')];
    if (customizable) {
      const button = node('button');
      button.type = 'button';
      button.append(node('selectedcontent'));
      children.unshift(button);
    }
    for (const [key, channel] of options) {
      const option = new Option(channel.title, key);
      if (customizable) {
        const content = node('span', 'mt-channel-option');
        content.append(...channel.icons.map(icon), node('span', '', channel.title));
        option.replaceChildren(content);
      }
      children.push(option);
    }
    select.replaceChildren(...children);
    select.value = options.some(([key]) => key === value) ? value : '';
    showSelectedIcon();
  };
}

function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}

function dateKey(value = new Date()) {
  const parts = Object.fromEntries(LOCAL_DAY.formatToParts(value).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dateAgo(today, days) {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days + 1);
  return date.toISOString().slice(0, 10);
}

function formatDate(value, timestamp = false) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return (timestamp ? LOCAL_TIMESTAMP : UTC_DAY).format(date);
}

function onOrAfter(value, day) {
  const date = value && new Date(value);
  return Boolean(date && !Number.isNaN(date.getTime()) && dateKey(date) >= day);
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function options(select, blank, entries, value = '') {
  select.replaceChildren(new Option(blank, ''), ...entries.map(([key, text]) => new Option(text, key)));
  select.value = entries.some(([key]) => key === value) ? value : '';
}

function companyLabel(company) {
  const cnpj = company.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  return `${company.name} · ${cnpj}`;
}

function isPending(status) {
  return status === 'open' || status === 'in_progress';
}

function cardDescription(description = '') {
  return description.split(/\r?\n/).filter(line => !/^\s*respons[aá]ve(?:l|is)(?: no planejamento)?\s*:/iu.test(line)).join('\n').trim();
}

function makeTaskCard(item, { assignees, companies, today, canUpdate, openDetails, openEditor, moveTask, confirmDelete }) {
  const card = node('article', 'mt-card');
  card.dataset.taskId = item.id;
  const top = node('header', 'mt-card-top');
  const title = node('button', 'mt-card-title', item.title);
  title.type = 'button';
  title.setAttribute('aria-label', 'Ver tarefa ' + item.title);
  top.append(title);
  if (item.dueAt) {
    const difference = (Date.parse(item.dueAt + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000;
    let label = formatDate(item.dueAt).slice(0, 5);
    if (isPending(item.status)) {
      if (difference < 0) label = 'Atrasada';
      else if (difference === 0) label = 'Hoje';
      else if (difference === 1) label = 'Amanhã';
      else if (difference <= 7) label = 'Em ' + difference + ' dias';
    }
    const badge = node('span', 'mt-due-badge', label);
    badge.title = 'Prazo em ' + formatDate(item.dueAt);
    badge.setAttribute('aria-label', label + ', ' + badge.title);
    if (difference <= 0 && isPending(item.status)) badge.dataset.urgent = 'true';
    top.append(badge);
  }
  const actions = node('details', 'mt-card-actions');
  actions.setAttribute('name', 'marketing-task-actions');
  const toggle = node('summary');
  toggle.title = 'Ações da tarefa';
  toggle.setAttribute('aria-label', 'Ações da tarefa ' + item.title);
  const dots = node('span', 'mt-action-dots', '•••');
  dots.setAttribute('aria-hidden', 'true');
  toggle.append(dots);
  const menu = node('div', 'mt-action-list');
  function action(label, symbol, run) {
    const button = node('button');
    button.type = 'button';
    button.append(icon(symbol), label);
    button.addEventListener('click', () => {
      actions.open = false;
      toggle.focus();
      run();
    });
    menu.append(button);
    return button;
  }
  if (canUpdate) {
    if (item.status !== 'archived') action('Arquivar', 'folder2-open', () => moveTask(item.id, 'archived'));
    action('Editar', 'pencil', () => openEditor(item.id));
    action('Excluir', 'trash', () => confirmDelete(item)).className = 'mt-delete-action';
    if (item.status !== 'done') action('Concluir', 'check2', () => moveTask(item.id, 'done'));
    if (!isPending(item.status)) action('Reabrir', 'arrow-clockwise', () => moveTask(item.id, 'open'));
  } else {
    action('Ver detalhes', 'eye', () => openDetails(item.id));
  }
  actions.append(toggle, menu);
  actions.addEventListener('keydown', event => {
    if (event.key === 'Escape') { actions.open = false; toggle.focus(); event.preventDefault(); }
  });
  top.append(actions);
  card.append(top);
  if (item.scheduledAt && !Number.isNaN(Date.parse(item.scheduledAt))) {
    const publication = node('div', 'mt-card-publication');
    publication.dataset.state = item.publicationStatus || 'planned';
    publication.title = 'Publicação em ' + formatDate(item.scheduledAt, true) + ' · horário de Brasília';
    publication.append(icon(item.publicationStatus === 'published' ? 'check2' : 'clock-history'),
      node('time', '', formatDate(item.scheduledAt, true)),
      node('span', '', PUBLICATION_STATES[item.publicationStatus] || PUBLICATION_STATES.planned));
    publication.querySelector('time').dateTime = item.scheduledAt;
    card.append(publication);
  }
  const company = companies.find(({ cnpj }) => cnpj === item.companyCnpj);
  if (item.campaign || company) card.append(node('span', 'mt-card-campaign', [item.campaign, company?.name].filter(Boolean).join(' · ')));
  const preview = cardDescription(item.description);
  if (preview) card.append(node('p', 'mt-card-description', preview));
  const channel = marketingChannelBadge(item.socialChannel);
  const priority = item.priority || 'normal';
  if (channel || item.tags?.length || priority !== 'normal') {
    const tags = node('span', 'mt-tags');
    if (priority !== 'normal') {
      const chip = node('span', 'mt-chip', PRIORITIES[priority]);
      chip.dataset.priority = priority;
      tags.append(chip);
    }
    if (channel) tags.append(channel);
    for (const tag of item.tags || []) tags.append(node('span', 'mt-tag', tag));
    card.append(tags);
  }
  if (item.checklist?.length) {
    const done = item.checklist.filter(entry => entry.done).length;
    const progress = node('span', 'mt-card-progress');
    const bar = node('progress', 'mt-progress');
    bar.max = item.checklist.length;
    bar.value = done;
    bar.setAttribute('aria-label', 'Progresso do checklist');
    progress.append(bar, node('span', '', `${done}/${item.checklist.length}`));
    card.append(progress);
  }
  const footer = node('footer', 'mt-card-footer');
  const names = taskAssignees(item, assignees).map(person => person.name);
  const people = labelIcon('people', names.join(', ') || 'Sem responsável');
  people.classList.add('mt-responsible-names');
  const due = labelIcon('calendar3', item.dueAt ? formatDate(item.dueAt) : 'Sem prazo');
  due.classList.add('mt-deadline');
  if (item.dueAt) {
    const late = isPending(item.status) && item.dueAt < today;
    due.title = (late ? 'Prazo vencido em ' : 'Prazo em ') + formatDate(item.dueAt);
    due.setAttribute('aria-label', due.title);
    if (late) due.classList.add('mt-overdue');
  }
  footer.append(people, due);
  card.append(footer);
  card.addEventListener('click', event => {
    if (!event.target.closest('.mt-card-actions')) void openDetails(item.id);
  });
  return card;
}

function buildShell(root) {
  const shell = node('section', 'mt-shell');
  shell.setAttribute('aria-labelledby', 'marketingTasksTitle');
  shell.innerHTML = `
    <header class="mt-header">
      <div><p class="mt-eyebrow">Marketing</p><h1 id="marketingTasksTitle">Tarefas</h1><p class="mt-description">Organize a rotina da equipe, os prazos e as entregas das campanhas.</p></div>
      <div class="mt-header-actions">
        <button type="button" class="mt-secondary" data-mt="refresh"><i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Atualizar</button>
        <button type="button" class="mt-primary" data-mt="newTask"><span aria-hidden="true">+</span> Nova tarefa</button>
      </div>
    </header>
    <div class="mt-work-board">
    <div class="mt-tools">
      <div class="mt-board-heading"><h3>Quadro de tarefas</h3><span data-mt="result" aria-live="polite"></span></div>
      <div class="mt-filters">
        <label class="mt-search"><span class="sr-only">Buscar tarefas</span><i class="bi bi-search" aria-hidden="true"></i><input type="search" placeholder="Buscar por tarefa, campanha ou tag" data-mt="search"></label>
        <div class="mt-filter"><label for="marketingFilterStatus">Situação</label><select id="marketingFilterStatus" data-mt="status"></select></div>
        <div class="mt-filter"><label for="marketingFilterPriority">Prioridade</label><select id="marketingFilterPriority" data-mt="priority"></select></div>
        <div class="mt-filter"><label for="marketingFilterAssignee">Responsável</label><select id="marketingFilterAssignee" data-mt="assignee"></select></div>
        <div class="mt-filter"><label for="marketingFilterTag">Tag</label><select id="marketingFilterTag" data-mt="tag"></select></div>
        <div class="mt-filter"><label for="marketingFilterPeriod">Período</label><select id="marketingFilterPeriod" data-mt="period"><option value="">Todo o período</option><option value="7">Criadas nos últimos 7 dias</option><option value="30">Criadas nos últimos 30 dias</option></select></div>
      </div>
    </div>
    <p class="mt-error" data-mt="error" role="alert" hidden></p>
    <p class="mt-feedback" data-mt="feedback" role="status" hidden></p>
    <div class="mt-board" data-mt="board" aria-label="Quadro por situação"></div>
    <div class="mt-load-more">
      <button type="button" class="mt-secondary" data-mt="more" hidden>Carregar mais tarefas</button>
      <button type="button" class="mt-secondary" data-mt="retry" hidden>Tentar novamente</button>
    </div>
    </div>
    <dialog class="mt-delete-dialog" data-mt="deleteDialog" aria-labelledby="marketingDeleteTitle">
      <h3 id="marketingDeleteTitle">Excluir tarefa?</h3>
      <p data-mt="deletePrompt"></p>
      <p data-mt="deleteError" role="alert" class="mt-error" hidden></p>
      <footer><button type="button" class="mt-secondary" data-mt="deleteCancel">Cancelar</button>
      <button type="button" class="mt-danger" data-mt="deleteConfirm">Excluir tarefa</button></footer>
    </dialog>
    <dialog class="mt-dialog" data-mt="dialog" aria-labelledby="marketingTaskDialogTitle">
      <form class="mt-dialog-form" data-mt="form" method="dialog" novalidate>
        <header class="mt-dialog-header">
          <div><p class="mt-eyebrow">Marketing</p><h2 id="marketingTaskDialogTitle" data-mt="dialogTitle"></h2></div>
          <button type="button" class="mt-icon-button" data-mt="close" aria-label="Fechar tarefa">×</button>
        </header>
        <ol class="mt-steps" data-mt="steps" aria-label="Etapas da tarefa" hidden>
          ${WIZARD_STEPS.map((name, index) => `<li><button type="button" data-mt-step="${index}" aria-controls="marketingTaskStep${index + 1}"><span class="mt-step-number" aria-hidden="true">${index + 1}</span><span>${name}</span></button></li>`).join('')}
        </ol>
        <div class="mt-dialog-body" data-mt="dialogBody">
          <p class="mt-feedback" data-mt="loadingDetails" role="status" hidden>Carregando tarefa…</p>
          <fieldset data-mt="fieldSet" class="mt-dialog-fields">
            <section id="marketingTaskStep1" class="mt-dialog-step" aria-labelledby="marketingTaskStep1Title">
              <h3 id="marketingTaskStep1Title" tabindex="-1">Dados da tarefa</h3>
              <div class="mt-form-grid">
                <label class="mt-field mt-wide">Título<input name="title" required minlength="3" maxlength="200" placeholder="Ex. Agendar posts da semana"></label>
                <div class="mt-field"><label for="marketingTaskPriority">Prioridade</label><select id="marketingTaskPriority" name="priority"></select></div>
                <div class="mt-field"><label for="marketingTaskStatus">Status da tarefa</label><select id="marketingTaskStatus" name="status"></select></div>
                <label class="mt-field mt-wide">Prazo da tarefa<input type="date" name="dueAt"></label>
                <div class="mt-field mt-wide mt-description-field"><label for="marketingTaskDescription">Descrição</label>
                  <textarea id="marketingTaskDescription" name="description" rows="4" maxlength="2000" placeholder="Descreva a tarefa. Digite @ para mencionar alguém." aria-autocomplete="list" aria-controls="marketingMentionList"></textarea>
                  <div id="marketingMentionList" class="mt-mention-list" role="listbox" aria-label="Pessoas para mencionar" data-mt="suggestions" hidden></div>
                </div>
              </div>
              <section class="mt-publication-fields" aria-labelledby="marketingTaskPublicationTitle">
                <header><span class="mt-publication-mark"><i class="bi bi-clock-history" aria-hidden="true"></i></span><div><h4 id="marketingTaskPublicationTitle">Planejar publicação</h4><p>Conteúdo, data e horário para o calendário de postagens.</p></div></header>
                <div class="mt-form-grid">
                  <div class="mt-field mt-wide">
                    <label for="marketingTaskSocialChannel">Rede social ou canal</label>
                    <span class="mt-channel-picker"><select id="marketingTaskSocialChannel" name="socialChannel"></select></span>
                  </div>
                  <label class="mt-field">Data da publicação<input type="date" name="publicationDate" min="1000-01-01" max="9998-12-31" aria-describedby="marketingPublicationScheduleHelp"></label>
                  <label class="mt-field">Horário de Brasília<input type="time" name="publicationTime" step="60" aria-describedby="marketingPublicationScheduleHelp"></label>
                  <div class="mt-publication-help mt-wide"><small id="marketingPublicationScheduleHelp">Preencha data e horário para ativar o lembrete nas 24 horas anteriores. O prazo da tarefa é informado separadamente.</small><button type="button" class="mt-secondary" data-mt="clearSchedule">Remover horário</button></div>
                  <label class="mt-field">Formato<select name="postFormat"></select></label>
                  <label class="mt-field">Situação da publicação<select name="publicationStatus"></select></label>
                  <label class="mt-field mt-wide">Legenda do post<textarea name="postCaption" rows="4" maxlength="5000" placeholder="Escreva a legenda, os links e as hashtags do conteúdo…" aria-describedby="marketingPostCaptionHelp"></textarea><small id="marketingPostCaptionHelp" data-mt="captionCount">0 / 5.000 caracteres</small></label>
                </div>
                <p class="mt-publication-note">Após publicar no canal escolhido, marque o conteúdo como Publicado.</p>
              </section>
              <div class="mt-collaboration" data-mt="collaboration"></div>
              <details class="mt-task-organization" data-mt="organization">
                <summary>Organização da tarefa</summary>
                <div class="mt-form-grid">
                  <div class="mt-field mt-wide"><label for="marketingTaskCompany">Empresa</label><select id="marketingTaskCompany" name="companyCnpj"></select><small data-mt="peopleStatus" role="status" hidden></small><button type="button" class="mt-secondary" data-mt="retryPeople" hidden>Tentar novamente</button></div>
                  <label class="mt-field mt-wide">Campanha<input name="campaign" maxlength="120" placeholder="Ex. Planejamento mensal"></label>
                  <div class="mt-field mt-wide"><label for="marketingTaskTags">Tags</label><input id="marketingTaskTags" name="tags" maxlength="416" placeholder="Ex. redes sociais, aprovação" aria-describedby="marketingTaskTagsHelp"><small id="marketingTaskTagsHelp">Separe as tags por vírgula.</small></div>
                </div>
              </details>
            </section>
            <section id="marketingTaskStep2" class="mt-dialog-step" aria-labelledby="marketingTaskStep2Title" hidden>
              <h3 id="marketingTaskStep2Title" tabindex="-1">Métricas da publicação</h3>
              <p class="mt-metrics-help" id="marketingPostMetricsHelp">Registre os resultados do conteúdo nas redes sociais. Deixe em branco quando ainda não tiver um número; informe 0 quando o resultado for zero.</p>
              <div class="mt-form-grid">
                <div class="mt-engagement-grid mt-wide">
                  ${MARKETING_POST_METRICS.map(({name,label,icon:metricIcon}) => `
                    <label class="mt-field mt-engagement-field">
                      <span class="mt-engagement-label"><i class="bi bi-${metricIcon}" aria-hidden="true"></i>${label}</span>
                      <input name="${name}" type="number" inputmode="numeric" min="0" max="999999999" step="1" placeholder="0" aria-describedby="marketingPostMetricsHelp">
                    </label>
                  `).join('')}
                </div>
                <details class="mt-legacy-reach mt-wide">
                  <summary>Metas de alcance anteriores (opcional)</summary>
                  <div class="mt-form-grid">
                    <label class="mt-field">Alcance desejado<input name="desiredReach" type="number" inputmode="numeric" min="0" max="999999999" step="1" placeholder="Ex. 20000"></label>
                    <label class="mt-field">Alcance estimado<input name="estimatedReach" type="number" inputmode="numeric" min="0" max="999999999" step="1" placeholder="Ex. 15000"></label>
                  </div>
                </details>
              </div>
            </section>
            <section id="marketingTaskStep3" class="mt-dialog-step" aria-labelledby="marketingTaskStep3Title" hidden>
              <h3 id="marketingTaskStep3Title" tabindex="-1">Checklist e link do post</h3>
              <section class="mt-checklist" aria-labelledby="marketingChecklistTitle">
                <div class="mt-checklist-heading"><h4 id="marketingChecklistTitle">Checklist</h4><span data-mt="checkCount"></span></div>
                <div data-mt="checkRows"></div>
                <div class="mt-check-add" data-mt="checkAddBox">
                  <label class="mt-field"><span class="sr-only">Novo item do checklist</span><input data-mt="checkInput" maxlength="140" placeholder="Novo item do checklist"></label>
                  <button type="button" class="mt-secondary" data-mt="checkAdd">Adicionar item</button>
                </div>
              </section>
              <label class="mt-field">Link do post<input type="url" name="referenceUrl" maxlength="1000" placeholder="https://"></label>
              <a class="mt-reference" data-mt="reference" target="_blank" rel="noopener noreferrer" hidden>Abrir link do post <span aria-hidden="true">↗</span></a>
              <div class="mt-share" data-mt="share" hidden>
                <button type="button" class="mt-secondary" data-mt="copyLink"><i class="bi bi-link-45deg" aria-hidden="true"></i> Copiar link da tarefa</button>
                <input type="text" aria-label="Link da tarefa" data-mt="shareUrl" readonly hidden>
                <p class="mt-feedback" data-mt="shareFeedback" role="status" hidden></p>
              </div>
              <section class="mt-history" data-mt="history" aria-labelledby="marketingTaskHistoryTitle" hidden>
                <h4 id="marketingTaskHistoryTitle">Histórico da tarefa</h4>
                <ol data-mt="historyEntries"></ol>
              </section>
            </section>
          </fieldset>
        </div>
        <p class="mt-error mt-dialog-error" data-mt="dialogError" role="alert" hidden></p>
        <footer class="mt-dialog-footer">
          <button type="button" class="mt-secondary mt-dialog-cancel" data-mt="cancel">Cancelar</button>
          <button type="button" class="mt-secondary" data-mt="back" hidden><i class="bi bi-chevron-left" aria-hidden="true"></i> Voltar</button>
          <button type="button" class="mt-primary" data-mt="next" hidden>Continuar <i class="bi bi-chevron-right" aria-hidden="true"></i></button>
          <button type="submit" class="mt-primary" data-mt="save" hidden>Salvar tarefa</button>
        </footer>
      </form>
    </dialog>`;
  root.replaceChildren(shell);
  return { shell, ui: Object.fromEntries([...shell.querySelectorAll('[data-mt]')].map(el => [el.dataset.mt, el])) };
}

export function mountMarketingTasks(root, { request, companies = [], canCreate, canUpdate, canReassignCompany = false, linkedItemId, newPublication, onChange } = {}) {
  const { shell, ui } = buildShell(root);
  const field = name => ui.form.elements.namedItem(name);
  const stepButtons = [...ui.steps.querySelectorAll('button')];
  const stepPanels = [...ui.fieldSet.querySelectorAll('.mt-dialog-step')];
  const setChannelOptions = mountMarketingChannelSelect(field('socialChannel'), 'Selecione uma rede');
  const listCompanies = () => typeof companies === 'function' ? companies() || [] : companies;
  const items = new Map();
  let teammates = [];
  let eligiblePeople = [];
  let peopleRequest = null, peopleError = '';
  let page = 0, more = false, loading = false, disposed = false;
  let pendingPublication = !linkedItemId && canCreate ? newPublication : null;
  const expandedColumns = new Set();
  let expandingColumnStatus = '';
  let activeItem = null, editing = false, saving = false, checklist = [], detailsRequest = 0, openTaskId = '';
  let deleting = null;
  let draggedId = '', moving = false;
  let returnToDetails = false;
  const detail = mountMarketingTaskDetail(shell, {
    request, canUpdate, people: () => teammates, channelBadge: marketingChannelBadge, companies: listCompanies,
    onUpdate(item) {
      if (disposed) return;
      items.set(item.id, item);
      syncFilters();
      renderBoard();
      taskChanged();
    },
    onEdit(id) { void openEditor(id, true); },
    onClose: focusTask,
  });

  function focusTask(id) {
    if (disposed) return;
    const trigger = id && ui.board.querySelector(`[data-task-id="${id}"] .mt-card-title`);
    (trigger?.getClientRects().length ? trigger : (canCreate ? ui.newTask : ui.search)).focus();
  }

  function taskChanged() {
    document.dispatchEvent(new CustomEvent('marketing:publication-changed'));
    onChange?.();
  }
  function clearDrag() {
    draggedId = '';
    for (const el of ui.board.querySelectorAll('.mt-dragging,.mt-drop-target')) el.classList.remove('mt-dragging','mt-drop-target');
  }
  async function moveTask(id, status) {
    const prior = items.get(id);
    clearDrag();
    if (!canUpdate || !prior || !Object.hasOwn(STATUSES, status) || prior.status === status || saving || moving || loading || disposed) return;
    moving = true;
    ui.board.setAttribute('aria-busy','true');
    message(ui.error);
    try {
      const { item } = await request('/work-items/' + encodeURIComponent(id), {
        method: 'PATCH', body: { status, expectedUpdatedAt: prior.updatedAt }
      });
      if (disposed) return;
      items.set(item.id,item);
      renderBoard();
      message(ui.feedback, 'Tarefa movida para ' + STATUSES[status] + '.');
      taskChanged();
    } catch (error) {
      if (!disposed) {
        message(ui.error, error.message || 'Não foi possível mover a tarefa.');
        if (error.status === 409) await load(1);
      }
    } finally {
      moving = false;
      if (!disposed) ui.board.removeAttribute('aria-busy');
    }
  }
  let step = 0, visitedStep = 0;

  const message = (target, text = '') => {
    target.textContent = text;
    target.hidden = !text;
  };

  const collaboration = mountTaskCollaboration({
    host: ui.collaboration, description: field('description'), suggestions: ui.suggestions,
    people: () => teammates, availablePeople: () => eligiblePeople, reportError: text => message(ui.dialogError, text)
  });

  function confirmDelete(item) {
    if (!canUpdate || saving || moving || ui.deleteDialog.open) return;
    deleting = item;
    message(ui.deleteError);
    ui.deletePrompt.textContent = 'A tarefa “' + item.title + '” será excluída do quadro.';
    ui.deleteConfirm.disabled = ui.deleteCancel.disabled = false;
    ui.deleteDialog.showModal();
    ui.deleteCancel.focus();
  }
  ui.deleteCancel.addEventListener('click', () => ui.deleteDialog.close());
  ui.deleteDialog.addEventListener('cancel', event => { if (moving) event.preventDefault(); });
  ui.deleteConfirm.addEventListener('click', async () => {
    const prior = deleting;
    if (!prior || moving || disposed || !canUpdate) return;
    moving = ui.deleteConfirm.disabled = ui.deleteCancel.disabled = true;
    try {
      await request('/work-items/' + encodeURIComponent(prior.id), { method: 'DELETE', body: { expectedUpdatedAt: prior.updatedAt } });
      if (disposed) return;
      items.delete(prior.id);
      syncFilters();
      renderBoard();
      ui.deleteDialog.close();
      message(ui.feedback, 'Tarefa excluída.');
      ui.search.focus();
      taskChanged();
    } catch (error) {
      if (!disposed) {
        message(ui.deleteError, error.message || 'Não foi possível excluir a tarefa.');
        if (error.status === 409) {
          await load();
          ui.deleteConfirm.disabled = true;
        } else ui.deleteConfirm.disabled = false;
      }
    } finally {
      moving = false;
      ui.deleteCancel.disabled = false;
    }
  });
  const events = new AbortController();
  document.addEventListener('pointerdown', event => {
    for (const menu of ui.board.querySelectorAll('.mt-card-actions[open]')) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  }, { signal: events.signal });

  ui.newTask.hidden = !canCreate;
  options(ui.status, 'Todas', Object.entries(STATUSES));
  options(ui.priority, 'Todas', Object.entries(PRIORITIES));
  options(ui.assignee, 'Todos', [['unassigned', 'Sem responsáveis']]);
  options(ui.tag, 'Todas', []);

  function syncFilters() {
    const tags = [...new Set([...items.values()].flatMap(item => item.tags || []))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    options(ui.tag, 'Todas', tags.map(tag => [tag, tag]), ui.tag.value);
    const byId = new Map(teammates.map(person => [person.id, person]));
    for (const item of items.values()) {
      for (const person of taskAssignees(item, teammates)) {
        if (!byId.has(person.id)) byId.set(person.id, person);
      }
    }
    options(ui.assignee, 'Todos', [['unassigned', 'Sem responsáveis'], ...[...byId.values()].map(person => [person.id, personOptionLabel(person)])], ui.assignee.value);
  }

  function renderBoard() {
    const today = dateKey();
    const filter = normalize(ui.search.value.trim());
    const periodStart = ui.period.value ? dateAgo(today, Number(ui.period.value)) : '';
    const portfolio = listCompanies();
    const visible = [...items.values()].filter(item => {
      if (ui.status.value && item.status !== ui.status.value) return false;
      if (ui.priority.value && (item.priority || 'normal') !== ui.priority.value) return false;
      const people = [item.assigneeId, ...(item.memberIds || [])].filter(Boolean);
      if (ui.assignee.value && (ui.assignee.value === 'unassigned' ? people.length : !people.includes(ui.assignee.value))) return false;
      if (ui.tag.value && !item.tags?.includes(ui.tag.value)) return false;
      if (periodStart && !onOrAfter(item.createdAt, periodStart)) return false;
      if (!filter) return true;
      const company = portfolio.find(({ cnpj }) => cnpj === item.companyCnpj);
      const names = taskAssignees(item, teammates).map(person => person.name);
      return normalize([item.title, item.description, item.campaign, MARKETING_CHANNELS[item.socialChannel]?.title, company?.name, ...names, ...(item.tags || [])].join(' ')).includes(filter);
    });
    const rank = (a,b) => (PRIORITY_RANK[a.priority || 'normal'] - PRIORITY_RANK[b.priority || 'normal'])
      || (a.dueAt || '9999').localeCompare(b.dueAt || '9999')
      || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    const groups = Object.fromEntries(Object.keys(STATUSES).map(status => [status, visible.filter(item => item.status === status).sort(rank)]));
    ui.result.textContent = loading && !page ? 'Carregando tarefas…'
      : `${visible.length} ${visible.length === 1 ? 'tarefa' : 'tarefas'}${more ? ' nas páginas carregadas' : ''}`;
    const archiveOpen = Boolean(ui.board.querySelector('.mt-column[data-status="archived"][open]'));
    ui.board.replaceChildren(...Object.entries(groups).map(([status, entries]) => {
      const archive = status === 'archived';
      const column = node(archive ? 'details' : 'section', 'mt-column');
      if (archive) column.open = archiveOpen || ui.status.value === 'archived' || Boolean(filter);
      column.dataset.status = status;
      const head = node(archive ? 'summary' : 'header', 'mt-column-header');
      const title = node('h3', '', { archived: 'Arquivadas', done: 'Concluídas' }[status] || STATUSES[status]);
      title.id = `marketingColumn-${status}`;
      column.setAttribute('aria-labelledby', title.id);
      const count=node('span','mt-column-count',String(entries.length));
      count.title=entries.length+' tarefa(s) nesta coluna entre as páginas carregadas';
      head.append(title,count);
      if (canCreate && !archive) {
        const add = node('button', 'mt-column-add', '+');
        add.type = 'button';
        add.setAttribute('aria-label', 'Nova tarefa em ' + STATUSES[status]);
        add.disabled = loading && !page;
        add.addEventListener('click', () => startNew(status));
        head.append(add);
      }
      if (canUpdate) {
        column.addEventListener('dragover', event => {
          if (!draggedId || moving || loading || items.get(draggedId)?.status === status) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          column.classList.add('mt-drop-target');
        });
        column.addEventListener('dragleave', event => {
          if (!column.contains(event.relatedTarget)) column.classList.remove('mt-drop-target');
        });
        column.addEventListener('drop', event => {
          if (!draggedId) return;
          event.preventDefault();
          void moveTask(draggedId,status);
        });
      }
      const content = node('div', 'mt-column-content');
      content.id='marketingColumnCards-'+status;
      const expanded = expandedColumns.has(status);
      const shown = expanded ? entries : entries.slice(0, MARKETING_BOARD_PREVIEW_LIMIT);
      if (!entries.length) content.append(node('p', 'mt-empty', loading && !page ? 'Carregando…' : 'Nenhuma tarefa nesta situação.'));
      else for (const [index,item] of shown.entries()) {
        const card = makeTaskCard(item, { assignees: teammates, companies: portfolio, today, canUpdate, openDetails, openEditor, moveTask, confirmDelete });
        card.dataset.status = status;
        card.dataset.motion = String(Math.min(index,4));
        if (canUpdate) {
          card.draggable = true;
          card.addEventListener('dragstart', event => {
            if (moving || loading || saving || ui.dialog.open || card.querySelector('.mt-card-actions[open]')) { event.preventDefault(); return; }
            draggedId = item.id;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', item.id);
            card.classList.add('mt-dragging');
          });
          card.addEventListener('dragend',clearDrag);
        }
        content.append(card);
      }
      column.append(head, content);
      if (entries.length > MARKETING_BOARD_PREVIEW_LIMIT || (more && entries.length > 0) || expanded) {
        const footer=node('div','mt-column-expand');
        const description=node('span','mt-column-visibility',
          expanded
            ? entries.length+' tarefa(s) exibida(s) nesta coluna'+(more?' · mais páginas disponíveis':'')
            : 'Mostrando '+shown.length+' de '+entries.length+' tarefa(s)'
              +(more?' entre as páginas carregadas':''));
        description.setAttribute('aria-live','polite');
        const toggle=node('button','mt-secondary mt-show-all');
        toggle.type='button';
        toggle.setAttribute('aria-controls',content.id);
        toggle.setAttribute('aria-expanded',String(expanded));
        toggle.setAttribute('aria-label',
          (expanded?'Mostrar somente 12':'Mostrar todas')+' as tarefas da coluna '+STATUSES[status]);
        toggle.disabled=loading || Boolean(expandingColumnStatus);
        toggle.append(icon(expanded?'arrows-angle-contract':'arrows-angle-expand'),
          node('span','',expandingColumnStatus===status?'Carregando tarefas…'
            : expanded?'Mostrar apenas 12 tarefas'
              :'Mostrar todas as tarefas'+(entries.length>MARKETING_BOARD_PREVIEW_LIMIT
                ? ` (${entries.length})` : '')));
        toggle.addEventListener('click',()=>void toggleColumn(status));
        footer.append(description,toggle);
        column.append(footer);
      }
      return column;
    }));
    ui.more.hidden = !more || !expandedColumns.size;
    ui.more.disabled = loading;
    ui.more.textContent = loading ? 'Carregando…' : 'Carregar mais tarefas';
    ui.refresh.disabled = loading;
    ui.newTask.disabled = loading && !page;
  }

  async function load(nextPage = 1) {
    if (loading) return;
    let loaded = false;
    loading = true;
    message(ui.error);
    ui.retry.hidden = true;
    renderBoard();
    try {
      const query = new URLSearchParams({ module: MARKETING, page: String(nextPage) });
      const data = await request(`/work-items?${query}`);
      if (disposed) return;
      if (nextPage === 1) {
        items.clear();
        teammates = Array.isArray(data.assignees) ? data.assignees : [];
      }
      for (const item of data.items || []) items.set(item.id, item);
      page = nextPage;
      more = data.hasMore === true;
      syncFilters();
      loaded = true;
      return true;
    } catch (error) {
      if (disposed) return;
      message(ui.error, error.message || 'Não foi possível carregar as tarefas.');
      if (nextPage === 1) ui.retry.hidden = false;
    } finally {
      loading = false;
      if (!disposed) {
        renderBoard();
        if (loaded && pendingPublication) {
          const preset = pendingPublication;
          pendingPublication = null;
          startNew('open', preset);
        }
      }
    }
  }

  function focusColumnToggle(status) {
    requestAnimationFrame(()=>{
      if(!disposed)ui.board.querySelector('.mt-column[data-status="'+status+'"] .mt-show-all')?.focus({preventScroll:true});
    });
  }
  async function toggleColumn(status) {
    if (disposed || loading || expandingColumnStatus || !Object.hasOwn(STATUSES,status)) return;
    if (expandedColumns.has(status)) {
      expandedColumns.delete(status);
      renderBoard();
      focusColumnToggle(status);
      return;
    }
    expandedColumns.add(status);
    expandingColumnStatus=status;
    renderBoard();
    try {
      // Recupera páginas adicionais sem alterar a expansão das outras colunas.
      for (let round=0; !disposed && more && round<50; round++) {
        const previousPage=page;
        await load(page+1);
        if (page<=previousPage) break;
      }
    } finally {
      expandingColumnStatus='';
      if(!disposed) {
        renderBoard();
        focusColumnToggle(status);
      }
    }
  }

  function updateCheckCount() {
    ui.checkCount.textContent = `${checklist.filter(item => item.done).length}/${checklist.length} concluídos`;
    ui.checkAdd.disabled = checklist.length >= 30 || saving;
    ui.checkInput.disabled = checklist.length >= 30 || saving;
  }

  function renderChecklist() {
    ui.checkRows.replaceChildren();
    if (!checklist.length) ui.checkRows.append(node('p', 'mt-empty', 'Nenhum item no checklist.'));
    checklist.forEach((entry, index) => {
      const row = node('div', 'mt-check-row');
      const label = node('label', 'mt-check-label');
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.checked = entry.done;
      checkbox.disabled = !editing;
      label.append(checkbox, node('span', '', entry.title));
      checkbox.addEventListener('change', () => { entry.done = checkbox.checked; updateCheckCount(); });
      row.append(label);
      if (editing) {
        const remove = node('button', 'mt-icon-button', '×');
        remove.type = 'button';
        remove.setAttribute('aria-label', `Remover item ${entry.title}`);
        remove.addEventListener('click', () => {
          checklist.splice(index, 1);
          renderChecklist();
          ui.checkInput.focus();
        });
        row.append(remove);
      }
      ui.checkRows.append(row);
    });
    updateCheckCount();
  }

  function addChecklistItem() {
    const title = ui.checkInput.value.trim();
    if (!editing || !title || checklist.length >= 30) return;
    checklist.push({ title, done: false });
    ui.checkInput.value = '';
    renderChecklist();
    ui.checkInput.focus();
  }

  function renderHistory(history) {
    ui.historyEntries.replaceChildren();
    ui.history.hidden = !activeItem;
    if (!activeItem) return;
    if (!history.length) ui.historyEntries.append(node('li', 'mt-empty', 'Sem eventos registrados.'));
    for (const event of history) {
      const entry = node('li');
      const names = (event.fields || []).map(key => HISTORY_FIELDS[key]).filter(Boolean);
      const status = names.includes('situação') && STATUSES[event.status];
      const fields = status ? names.filter(name => name !== 'situação') : names;
      const text = event.action === 'create' ? 'Criou a tarefa'
        : status ? `Alterou a situação para ${status.toLocaleLowerCase('pt-BR')}${fields.length ? ` e atualizou ${fields.join(', ')}` : ''}`
        : fields.length ? `Alterou ${fields.join(', ')}` : 'Atualizou a tarefa';
      const who = appendPersonName(node('small'), event.actorName, event.actorTenureYears, undefined, event.actorNameBadges);
      const when = formatDate(event.at, true);
      if (when) who.append(event.actorName ? ` · ${when}` : when);
      entry.append(node('strong', '', text), who);
      ui.historyEntries.append(entry);
    }
  }

  function setOptions(item) {
    for (const [name, values] of [['status', STATUSES], ['priority', PRIORITIES], ['publicationStatus', PUBLICATION_STATES], ['postFormat', POST_FORMATS]]) {
      field(name).replaceChildren(...Object.entries(values).map(([value, label]) => new Option(label, value)));
    }
    const companyOptions = listCompanies().map(company => [company.cnpj, companyLabel(company)]);
    if (item?.companyCnpj && !companyOptions.some(([cnpj]) => cnpj === item.companyCnpj)) companyOptions.push([item.companyCnpj, 'Empresa vinculada']);
    options(field('companyCnpj'), 'Atividade interna', companyOptions);
    setChannelOptions(item?.socialChannel);
  }

  async function updateEligiblePeople() {
    const company = field('companyCnpj').value;
    peopleRequest?.abort();
    peopleRequest = null;
    peopleError = '';
    ui.retryPeople.hidden = true;
    eligiblePeople = company && editing ? [] : teammates;
    collaboration.refreshPeople(Boolean(company && editing));
    message(ui.peopleStatus);
    if (!company || !editing) return;
    const controller = new AbortController();
    peopleRequest = controller;
    message(ui.peopleStatus, 'Consultando a equipe com acesso à empresa…');
    try {
      const params = new URLSearchParams({ module: MARKETING, page: '1', companyCnpj: company });
      const data = await request('/work-items?' + params, { signal: controller.signal });
      if (disposed || controller.signal.aborted) return;
      eligiblePeople = data.assignees || [];
      collaboration.refreshPeople();
      message(ui.peopleStatus);
    } catch (error) {
      if (disposed || controller.signal.aborted) return;
      peopleError = 'Não foi possível consultar as pessoas desta empresa. Tente novamente.';
      message(ui.peopleStatus, peopleError);
      ui.retryPeople.hidden = false;
    } finally {
      if (peopleRequest === controller) peopleRequest = null;
    }
  }
  field('companyCnpj').addEventListener('change', () => void updateEligiblePeople());
  ui.retryPeople.addEventListener('click', () => void updateEligiblePeople());

  function renderStep(index, focus = false) {
    step = index;
    visitedStep = Math.max(visitedStep, index);
    for (const [position, control] of stepButtons.entries()) {
      const current = position === index;
      if (current) control.setAttribute('aria-current', 'step');
      else control.removeAttribute('aria-current');
      control.disabled = saving || position > visitedStep;
      stepPanels[position].hidden = !current;
    }
    ui.back.hidden = index === 0;
    ui.next.hidden = index === stepPanels.length - 1;
    ui.save.hidden = !editing || !ui.next.hidden;
    ui.dialogBody.scrollTop = 0;
    if (focus) stepPanels[index].querySelector('h3').focus({ preventScroll: true });
  }

  function inputTags() {
    return [...new Map(field('tags').value.split(/[;,]/).map(value => value.trim()).filter(Boolean).map(value => [normalize(value), value])).values()];
  }

  function invalidField(index) {
    if (index === 0) {
      if (field('title').value.trim().length < 3) return ['title', 'Informe um título com pelo menos 3 caracteres.'];
      if (peopleRequest || peopleError) return ['companyCnpj', peopleError || 'Aguarde a consulta das pessoas com acesso à empresa.'];
      const companyChanged = field('companyCnpj').value !== (activeItem?.companyCnpj || '');
      const invalidPeople = collaboration.invalidPeople(companyChanged);
      if (invalidPeople) return invalidPeople;
      if (!field('dueAt').validity.valid) return ['dueAt', 'Informe uma data de prazo válida.'];
      const publicationDate = field('publicationDate').value;
      const publicationTime = field('publicationTime').value;
      if (!field('publicationDate').validity.valid || Boolean(publicationTime) && !publicationDate) return ['publicationDate', 'Informe a data da publicação para este horário.'];
      if (!field('publicationTime').validity.valid || Boolean(publicationDate) && !publicationTime) return ['publicationTime', 'Informe o horário de Brasília em que o conteúdo será publicado.'];
      if (publicationDate && !publicationIso(publicationDate, publicationTime)) return ['publicationDate', 'Informe uma data e um horário válidos para a publicação.'];
      if (field('postCaption').value.length > 5000) return ['postCaption', 'A legenda pode ter até 5.000 caracteres.'];
      const tags = inputTags();
      if (tags.length > 12 || tags.some(tag => tag.length > 32)) return ['tags', 'Use até 12 tags, com no máximo 32 caracteres cada.'];
    }
    if (index === 1) {
      for (const name of [...MARKETING_POST_METRICS.map(metric => metric.name), 'desiredReach', 'estimatedReach']) {
        if (!field(name).validity.valid) return [name, 'Use um número inteiro de 0 a 999.999.999 ou deixe em branco.'];
      }
    }
    if (index === 2) {
      const value = field('referenceUrl').value.trim();
      const href = safeUrl(value);
      if (value && (!href || href.length > 1000)) return ['referenceUrl', 'Informe um link HTTPS válido para o post.'];
    }
    return null;
  }

  function validateStep(index) {
    const invalid = editing && invalidField(index);
    if (!invalid) return true;
    const [name, error] = invalid;
    if (step !== index) renderStep(index);
    if (['tags','companyCnpj'].includes(name)) ui.organization.open = true;
    message(ui.dialogError, error);
    field(name).focus();
    return false;
  }

  function moveStep(index) {
    if (saving || ui.steps.hidden || index < 0 || index >= stepPanels.length || index === step) return;
    message(ui.dialogError);
    for (let position = step; position < index; position++) {
      if (!validateStep(position)) return;
    }
    renderStep(index, true);
  }

  function renderForm(item = null, history = []) {
    activeItem = item;
    editing = item ? Boolean(canUpdate) : Boolean(canCreate);
    ui.dialogTitle.textContent = item ? (editing ? 'Editar tarefa' : 'Detalhes da tarefa') : 'Nova tarefa';
    ui.fieldSet.hidden = false;
    ui.fieldSet.disabled = false;
    for (const control of ui.form.elements) {
      if (control.name) control.disabled = !editing;
    }
    ui.loadingDetails.hidden = true;
    ui.steps.hidden = false;
    ui.cancel.textContent = editing ? 'Cancelar' : 'Fechar';
    ui.save.disabled = false;
    ui.save.textContent = item ? 'Salvar alterações' : 'Salvar tarefa';
    message(ui.dialogError);
    setOptions(item);
    for (const name of ['title', 'description', 'dueAt', 'companyCnpj', 'campaign', 'referenceUrl']) field(name).value = item?.[name] || '';
    for (const name of [...MARKETING_POST_METRICS.map(metric => metric.name), 'desiredReach', 'estimatedReach']) {
      field(name).value = item?.[name] ?? '';
    }
    eligiblePeople = [];
    collaboration.reset(item, editing);
    void updateEligiblePeople();
    field('status').value = item?.status || 'open';
    field('priority').value = item?.priority || 'normal';
    const publication = publicationDateParts(item?.scheduledAt);
    field('publicationDate').value = publication.date || '';
    field('publicationTime').value = publication.time || '';
    field('publicationStatus').value = item?.publicationStatus || 'planned';
    field('postFormat').value = item?.postFormat || 'image';
    field('postCaption').value = item?.postCaption || '';
    ui.clearSchedule.hidden = !editing;
    updateCaptionCount();
    field('companyCnpj').disabled = !editing || Boolean(item && !canReassignCompany);
    field('tags').value = item?.tags?.join(', ') || '';
    ui.organization.open = Boolean(item?.companyCnpj || item?.campaign || item?.tags?.length);
    checklist = (item?.checklist || []).map(entry => ({ ...entry }));
    ui.checkInput.value = '';
    ui.checkAddBox.hidden = !editing;
    renderChecklist();
    renderHistory(history);
    const href = safeUrl(item?.referenceUrl);
    ui.reference.hidden = !href;
    if (href) ui.reference.href = href;
    else ui.reference.removeAttribute('href');
    ui.share.hidden = !item;
    ui.shareUrl.hidden = true;
    message(ui.shareFeedback);
    visitedStep = item ? stepPanels.length - 1 : 0;
    renderStep(0);
  }

  function startNew(status = 'open', publication = null) {
    if (!canCreate || saving || moving || ui.dialog.open) return;
    openTaskId = '';
    returnToDetails = false;
    renderForm();
    if (typeof status === 'string' && Object.hasOwn(STATUSES,status)) field('status').value = status;
    if (publication?.date && publicationIso(publication.date, '09:00')) {
      field('publicationDate').value = publication.date;
      field('publicationTime').value = '09:00';
      ui.dialogTitle.textContent = 'Nova publicação';
    }
    ui.dialog.showModal();
    field('title').focus();
  }

  function openDetails(id) {
    if (disposed || moving || !TASK_ID.test(id) || ui.dialog.open) return;
    return detail.open(id);
  }

  async function openEditor(id, fromDetails = false) {
    if (!canUpdate || disposed || moving || !TASK_ID.test(id) || ui.dialog.open) return;
    returnToDetails = fromDetails;
    const serial = ++detailsRequest;
    openTaskId = id;
    ui.dialogTitle.textContent = 'Editar tarefa';
    editing = false;
    ui.steps.hidden = ui.fieldSet.hidden = ui.back.hidden = ui.next.hidden = ui.save.hidden = true;
    ui.loadingDetails.hidden = false;
    ui.cancel.textContent = 'Fechar';
    message(ui.dialogError);
    ui.dialog.showModal();
    ui.close.focus();
    try {
      const { item, history } = await request(`/work-items/${id}`);
      if (disposed || serial !== detailsRequest || !ui.dialog.open) return;
      if (item?.module !== MARKETING) throw new Error('Tarefa de Marketing não encontrada.');
      renderForm(item, history || []);
    } catch (error) {
      if (disposed || serial !== detailsRequest || !ui.dialog.open) return;
      ui.loadingDetails.hidden = true;
      message(ui.dialogError, error.message || 'Não foi possível carregar a tarefa.');
    }
  }

  function getInput() {
    const values = Object.fromEntries(new FormData(ui.form));
    if (ui.checkInput.value.trim()) addChecklistItem();
    const priorPublication = publicationDateParts(activeItem?.scheduledAt);
    const scheduledAt = activeItem?.scheduledAt && values.publicationDate === priorPublication.date && values.publicationTime === priorPublication.time
      ? activeItem.scheduledAt : publicationIso(values.publicationDate, values.publicationTime);
    return {
      title: values.title.trim(), description: activeItem && field('description').value === activeItem.description?.replace(/\r\n/g, '\n') ? activeItem.description : values.description.trim(), status: values.status, priority: values.priority, dueAt: values.dueAt || null,
      companyCnpj: Object.hasOwn(values, 'companyCnpj') ? values.companyCnpj || null : activeItem?.companyCnpj ?? null,
      campaign: values.campaign.trim(),
      socialChannel: values.socialChannel,
      scheduledAt,
      publicationStatus: values.publicationStatus,
      postFormat: values.postFormat,
      postCaption: values.postCaption.trim(),
      desiredReach: values.desiredReach === '' ? null : field('desiredReach').valueAsNumber,
      estimatedReach: values.estimatedReach === '' ? null : field('estimatedReach').valueAsNumber,
      ...Object.fromEntries(MARKETING_POST_METRICS.map(({name}) => [
        name, values[name] === '' ? null : field(name).valueAsNumber
      ])),
      tags: inputTags(), checklist, referenceUrl: safeUrl(values.referenceUrl.trim()),
    };
  }

  function setSaving(value) {
    saving = value;
    ui.save.disabled = ui.cancel.disabled = ui.close.disabled = ui.back.disabled = ui.next.disabled = value;
    ui.fieldSet.disabled = value;
    for (const [position, control] of stepButtons.entries()) control.disabled = value || position > visitedStep;
    updateCheckCount();
    ui.save.textContent = value ? 'Salvando…' : (activeItem ? 'Salvar alterações' : 'Salvar tarefa');
  }

  async function saveTask(event) {
    event.preventDefault();
    if (!editing || saving) return;
    if (step < stepPanels.length - 1) { moveStep(step + 1); return; }
    message(ui.dialogError);
    if (!stepPanels.every((_, index) => validateStep(index))) return;
    const input = getInput();
    const prior = activeItem;
    const changes = prior ? Object.fromEntries(Object.entries(input).filter(([key, value]) => JSON.stringify(prior[key]) !== JSON.stringify(value))) : input;
    setSaving(true);
    try {
      Object.assign(changes, await collaboration.changes());
      if (disposed) return;
      if (prior && !Object.keys(changes).length) { ui.dialog.close(); return; }
      const data = await request(prior ? `/work-items/${prior.id}` : '/work-items', {
        method: prior ? 'PATCH' : 'POST',
        body: prior ? { ...changes, expectedUpdatedAt: prior.updatedAt } : { ...changes, module: MARKETING },
      });
      if (disposed) return;
      items.set(data.item.id, data.item);
      syncFilters();
      renderBoard();
      openTaskId = data.item.id;
      ui.dialog.close();
      message(ui.feedback, prior ? 'Tarefa atualizada.' : 'Tarefa criada.');
      taskChanged();
    } catch (error) {
      if (!disposed) message(ui.dialogError, error.message || 'Não foi possível salvar a tarefa.');
    } finally {
      if (!disposed) setSaving(false);
    }
  }

  async function copyTaskLink() {
    if (!activeItem) return;
    const url = new URL('/setor/marketing', location.origin);
    url.search = new URLSearchParams({ painel: 'tasks', atividade: activeItem.id });
    try {
      await navigator.clipboard.writeText(url.href);
      message(ui.shareFeedback, 'Link copiado. A tarefa só abre para quem tem acesso.');
    } catch {
      ui.shareUrl.value = url.href;
      ui.shareUrl.hidden = false;
      ui.shareUrl.focus();
      ui.shareUrl.select();
      message(ui.shareFeedback, 'Copie o link selecionado.');
    }
  }

  ui.search.addEventListener('input', renderBoard);
  function updateCaptionCount() {
    ui.captionCount.textContent = field('postCaption').value.length.toLocaleString('pt-BR') + ' / 5.000 caracteres';
  }
  field('postCaption').addEventListener('input', updateCaptionCount);
  ui.clearSchedule.addEventListener('click', () => {
    if (!editing || saving) return;
    field('publicationDate').value = '';
    field('publicationTime').value = '';
    field('publicationDate').focus();
  });
  for (const filter of [ui.status, ui.priority, ui.assignee, ui.tag, ui.period]) filter.addEventListener('change', renderBoard);
  ui.retry.addEventListener('click', () => void load());
  ui.refresh.addEventListener('click', () => void load());
  ui.more.addEventListener('click', () => void load(page + 1));
  ui.newTask.addEventListener('click', startNew);
  ui.back.addEventListener('click', () => moveStep(step - 1));
  ui.next.addEventListener('click', () => moveStep(step + 1));
  for (const [index, control] of stepButtons.entries()) control.addEventListener('click', () => moveStep(index));
  ui.checkAdd.addEventListener('click', addChecklistItem);
  ui.copyLink.addEventListener('click', () => void copyTaskLink());
  ui.checkInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); addChecklistItem(); }
  });
  ui.cancel.addEventListener('click', () => ui.dialog.close());
  ui.close.addEventListener('click', () => ui.dialog.close());
  ui.dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  ui.dialog.addEventListener('close', () => {
    detailsRequest++;
    peopleRequest?.abort();
    peopleRequest = null;
    ui.form.reset();
    if (disposed) return;
    if (returnToDetails) {
      returnToDetails = false;
      void openDetails(openTaskId);
    } else {
      focusTask(openTaskId);
    }
  });
  ui.form.addEventListener('submit', saveTask);
  void load().then(() => {
    if (disposed) return;
    if (linkedItemId) return openDetails(linkedItemId);
  });
  return () => {
    disposed = true;
    events.abort();
    detail.destroy();
    peopleRequest?.abort();
    if (ui.deleteDialog.open) ui.deleteDialog.close();
    if (ui.dialog.open) ui.dialog.close();
    shell.remove();
  };
}
