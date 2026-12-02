import { appendPersonName } from './person-name.js';
const base = '/maxhub/assessments';
const statusNames = {
  pending: 'A responder', draft: 'Em andamento', submitted: 'Enviada', expired: 'Prazo encerrado',
  recorded: 'Registrada', responded: 'Enviada',
};
const scaleLabels = ['Discordo totalmente', 'Discordo', 'Neutro', 'Concordo', 'Concordo totalmente'];
const dayFormat = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'medium' });
const timeFormat = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const todayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

function dateText(value, includeTime = false) {
  if (!value) return '';
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00Z' : value);
  return Number.isFinite(date.getTime()) ? (includeTime ? timeFormat : dayFormat).format(date) : '';
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(label, click, primary = false) {
  const node = el('button', 'people-button' + (primary ? ' people-button-primary' : ''), label);
  node.type = 'button';
  node.addEventListener('click', click);
  return node;
}

function field(label, control) {
  const node = el('label', 'people-field');
  node.append(el('span', '', label), control);
  return node;
}

function mark(name) {
  const icon = el('i', 'bi bi-' + name);
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

function statusBadge(status) {
  const badge = el('span', 'people-state', statusNames[status] || status);
  badge.dataset.state = ['submitted', 'responded'].includes(status) ? 'done' : status;
  return badge;
}

function assessmentPath(item) {
  return base + '/' + (item.legacy ? 'legacy/' : '') + encodeURIComponent(item.id);
}

function resultBlock(result) {
  const box = el('section', 'asmt-result');
  box.append(el('h3', '', 'Perfil comportamental'), el('strong', '', result.label),
    el('p', 'people-description', 'Tendências indicadas pelas respostas desta pesquisa.'));
  for (const [label, value] of Object.entries(result.scores || {})) {
    const row = el('div', 'people-result-row');
    const bar = el('progress', 'people-progress');
    bar.max = 100;
    bar.value = Number(value);
    bar.setAttribute('aria-label', label);
    row.append(el('span', '', label), bar, el('strong', '', value + '%'));
    box.append(row);
  }
  return box;
}

function answerList(questions, answers = {}) {
  const list = el('dl', 'asmt-answers');
  for (const question of questions) {
    const value = answers[question.id];
    const text = question.type === 'scale' && value ? value + ' · ' + scaleLabels[value - 1] : value;
    list.append(el('dt', '', question.label), el('dd', '', text || 'Sem resposta'));
  }
  return list;
}

function historyBlock(item) {
  const block = el('details', 'asmt-history');
  const entries = item.history || [];
  block.append(el('summary', '', 'Histórico de respostas (' + entries.length + ')'));
  for (const entry of entries) {
    const revision = el('details', 'asmt-revision');
    revision.append(el('summary', '', (entry.submitted ? 'Resposta enviada' : 'Rascunho salvo') + ' · ' + dateText(entry.savedAt, true) + ' · v' + entry.version));
    revision.addEventListener('toggle', () => {
      if (revision.open && !revision.querySelector('dl')) revision.append(answerList(item.questions, entry.answers));
    });
    block.append(revision);
  }
  return block;
}

function editor(dialog, item, path, ctx) {
  const form = el('form', 'asmt-form');
  const fields = el('fieldset', 'asmt-question-list');
  const foot = el('footer', 'people-dialog-actions');
  const notice = el('output', 'asmt-save-state');
  notice.setAttribute('aria-live', 'polite');
  const send = el('button', 'people-button people-button-primary', 'Enviar respostas');
  send.type = 'submit';
  const answers = { ...item.answers };
  let version = item.version;
  let changed = 0;
  let saved = 0;
  let writing = Promise.resolve();
  let timer;
  let closing = false;
  let submitting = false;
  let conflict = false;
  const repaint = () => {
    const answered = Object.values(answers).filter(v => String(v ?? '').trim()).length;
    progress.textContent = answered + ' de ' + item.questions.length + ' respondidas';
  };
  function persist(submit = false) {
    clearTimeout(timer);
    // A single queue owns the revision and snapshots the latest input at send time.
    const job = writing.then(async () => {
      if (conflict) throw new Error('Há alterações em outra janela. Consulte a versão salva antes de continuar.');
      if (!submit && changed === saved) return;
      const sequence = changed;
      const snapshot = { ...answers };
      notice.textContent = submit ? 'Enviando respostas…' : 'Salvando rascunho…';
      const { item: updated } = await ctx.request(path + '/response', { method: 'PUT', body: { answers: snapshot, version, submit, includeHistory: false } });
      version = updated.version;
      saved = sequence;
      notice.textContent = submit ? 'Respostas enviadas.' : 'Rascunho salvo.';
      return updated;
    });
    writing = job.catch(error => {
      if (error.status === 409 && (error.code === 'ASSESSMENT_VERSION' || !error.code)) {
        conflict = true;
        reload.hidden = false;
        reload.textContent = 'Abrir versão salva';
      }
      notice.textContent = error.message || 'Falha ao salvar. Tente novamente.';
      retry.hidden = conflict;
      ctx.handle(error);
    });
    return job;
  }
  function autosave() {
    changed++;
    repaint();
    notice.textContent = 'Alterações pendentes…';
    clearTimeout(timer);
    timer = setTimeout(() => { void persist().catch(() => {}); }, 400);
  }
  const progress = el('p', 'asmt-progress-label');
  repaint();
  const retry = button('Tentar salvar novamente', async () => {
    retry.hidden = true;
    try { await persist(); } catch { /* The autosave status includes the error. */ }
  });
  retry.hidden = true;
  const reload = button('Abrir versão salva', async () => {
    if (!window.confirm('Abrir a versão salva em outra janela e descartar as alterações locais?')) return;
    changed = saved;
    dialog.forceClose();
    await ctx.reopen();
  });
  reload.hidden = true;
  if (item.kind === 'behavioral') {
    fields.append(el('p', 'people-privacy-note', 'Escolha de 1 (discordo totalmente) a 5 (concordo totalmente), pensando em como você trabalha no dia a dia.'));
  }
  for (const q of item.questions) {
    if (q.type === 'scale') {
      const group = el('fieldset', 'people-scale');
      group.append(el('legend', '', q.label));
      const choices = el('div', 'people-scale-choices');
      scaleLabels.forEach((label, index) => {
        const option = el('label', 'people-scale-option');
        const input = el('input');
        Object.assign(input, { type: 'radio', name: q.id, required: true, value: String(index + 1), checked: Number(answers[q.id]) === index + 1 });
        input.onchange = () => { if (input.checked) { answers[q.id] = index + 1; autosave(); } };
        option.append(input, el('strong', '', index + 1), el('span', '', label));
        choices.append(option);
      });
      group.append(choices);
      fields.append(group);
    } else {
      const input = el('textarea');
      Object.assign(input, { name: q.id, rows: 3, maxLength: 4000, required: true, value: answers[q.id] || '' });
      input.oninput = () => {
        if (input.value.trim()) answers[q.id] = input.value;
        else delete answers[q.id];
        autosave();
      };
      input.onblur = () => { if (changed !== saved) void persist().catch(() => {}); };
      fields.append(field(q.label, input));
    }
  }
  const beforeUnload = event => {
    if (changed !== saved) { event.preventDefault(); event.returnValue = ''; }
  };
  const onVisibility = () => { if (document.hidden && changed !== saved) void persist().catch(() => {}); };
  window.addEventListener('beforeunload', beforeUnload);
  document.addEventListener('visibilitychange', onVisibility);
  dialog.dispose = () => {
    clearTimeout(timer);
    window.removeEventListener('beforeunload', beforeUnload);
    document.removeEventListener('visibilitychange', onVisibility);
    if (changed !== saved && !conflict && !submitting) void persist().catch(() => {});
  };
  dialog.beforeClose = async () => {
    if (closing || submitting) return false;
    closing = true;
    fields.disabled = true;
    try {
      if (conflict) {
        if (!window.confirm('Fechar e descartar as alterações locais desta janela?')) return false;
        changed = saved;
      } else await persist();
      if (saved) ctx.onDraftSaved();
      return true;
    } catch { return false; }
    finally { closing = false; fields.disabled = false; }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submitting || closing || !form.reportValidity()) return;
    submitting = true;
    fields.disabled = send.disabled = true;
    try {
      const updated = await persist(true);
      dialog.forceClose();
      ctx.submitted(updated);
    } catch { fields.disabled = send.disabled = false; }
    finally { submitting = false; }
  };
  notice.textContent = item.version ? 'Rascunho salvo.' : 'Suas respostas serão salvas durante o preenchimento.';
  foot.append(notice, retry, reload, button('Salvar e sair', () => dialog.close()), send);
  form.append(progress, fields);
  if (item.history?.length) form.append(historyBlock(item));
  form.append(foot);
  dialog.body.append(form);
}

function hasOpenResponse(item) {
  return item.status === 'pending' || item.status === 'draft';
}

function makeLegacyItem(row) {
  return { ...row, kind: 'review', legacy: true, submittedAt: row.response?.createdAt, dueDate: null };
}

export function mountMaxHubAssessments(root, { area, request, onAuthError, session, onSubmitted }) {
  const management = area === 'rh-assessments' || area === 'rh-behavioral';
  const behavioral = area === 'rh-behavioral';
  const compact = area === 'profile-history';
  const viewerId = session?.user?.id || session?.user?._id;
  const title = compact ? 'Histórico de avaliações' : behavioral ? 'Pesquisa comportamental' : management ? 'Avaliações' : 'Minhas avaliações';
  const panel = el('section', 'people-workspace maxhub-people asmt-workspace' + (compact ? ' asmt-compact' : ''));
  const header = el('header', 'maxpeople-heading');
  const heading = el('div', 'maxpeople-heading-body');
  const emblem = el('span', 'maxpeople-heading-mark');
  emblem.append(mark(behavioral ? 'person-badge' : 'journal-text'));
  heading.append(el(compact ? 'h3' : 'h2', '', title));
  if (!compact) heading.append(el('p', '', management ? (behavioral ? 'Envie o questionário e acompanhe os perfis gerados pelas respostas.' : 'Crie avaliações com prazo e acompanhe as respostas da equipe.') : 'Retome suas avaliações e consulte as respostas já enviadas.'));
  const actions = el('div', 'maxpeople-heading-action');
  header.append(emblem, heading, actions);
  const body = el('div', 'asmt-body');
  const announce = el('p', 'people-feedback');
  announce.setAttribute('role', 'status');
  announce.hidden = true;
  panel.append(header, announce, body);
  root.replaceChildren(panel);
  let disposed = false;
  let epoch = 0;
  let currentDialog;
  let filterStatus = 'all';
  let people = [];

  function handle(error) {
    if (error?.status === 401 && !disposed) onAuthError?.(error);
  }
  function success(message) {
    announce.textContent = message;
    announce.hidden = false;
  }
  function popup(caption) {
    currentDialog?.forceClose();
    const modal = el('dialog', 'people-dialog asmt-dialog');
    modal.setAttribute('aria-label', caption);
    const bar = el('header', 'people-dialog-header');
    const body = el('div', 'asmt-dialog-body');
    const closeButton = button('Fechar', () => controller.close());
    bar.append(el('h2', '', caption), closeButton);
    modal.append(bar, body);
    panel.append(modal);
    const controller = {
      body, modal, beforeClose: null, dispose: null,
      close: async () => {
        if (!controller.beforeClose || await controller.beforeClose()) controller.forceClose();
      },
      forceClose: () => {
        if (!modal.isConnected) return;
        controller.dispose?.();
        if (modal.open) modal.close();
        modal.remove();
        if (currentDialog === controller) currentDialog = null;
      },
    };
    modal.oncancel = event => { event.preventDefault(); void controller.close(); };
    currentDialog = controller;
    modal.showModal();
    return controller;
  }
  function errorMessage(target, error, retry) {
    handle(error);
    target.replaceChildren(el('p', 'people-description', error.message || 'Falha ao carregar os registros.'), button('Tentar novamente', retry));
  }
  async function showDetail(item, recipient, back) {
    const dialog = popup(item.title);
    const path = assessmentPath(item);
    if (back) dialog.body.append(button('Voltar aos resultados', back));
    const content = el('div', 'asmt-detail');
    content.append(el('p', 'people-meta', 'Carregando respostas…'));
    dialog.body.append(content);
    try {
      if (item.legacy && item.status === 'recorded') {
        content.replaceChildren(el('p', 'people-meta', dateText(item.createdAt)), el('p', 'people-description', item.text));
        return;
      }
      const suffix = recipient ? (item.legacy ? '?personId=' : '/results/') + encodeURIComponent(recipient.id) : '';
      const { item: detail } = await request(path + suffix);
      if (currentDialog !== dialog) return;
      content.replaceChildren();
      const label = [recipient?.name, detail.dueDate && 'Prazo até ' + dateText(detail.dueDate), statusNames[detail.status]].filter(Boolean);
      content.append(el('p', 'people-meta', label.join(' · ')));
      if (detail.result) content.append(resultBlock(detail.result));
      if (!recipient && hasOpenResponse(detail)) {
        editor(dialog, detail, path, { request, handle, onDraftSaved: load, reopen: () => showDetail(item), submitted: updated => {
          if (disposed) return;
          success(updated.result ? 'Pesquisa enviada. Perfil comportamental: ' + updated.result.label + '.' : 'Avaliação enviada.');
          window.dispatchEvent(new Event('maxhub:reviews-change'));
          onSubmitted?.(updated);
          void load();
        } });
      } else {
        content.append(answerList(detail.questions, detail.answers));
        if (detail.history?.length) content.append(historyBlock(detail));
      }
    } catch (error) { if (currentDialog === dialog) errorMessage(content, error, () => showDetail(item, recipient, back)); }
  }

  async function showResults(item) {
    const dialog = popup(item.title);
    dialog.body.textContent = 'Carregando resultados…';
    try {
      const { people: rows } = await request(assessmentPath(item) + '/results');
      if (currentDialog !== dialog) return;
      const list = el('div', 'asmt-records');
      const search = el('input', 'hub-input');
      search.type = 'search';
      search.placeholder = 'Buscar colaborador';
      search.setAttribute('aria-label', search.placeholder);
      function draw() {
        list.replaceChildren();
        for (const person of rows.filter(p => p.name.toLocaleLowerCase('pt-BR').includes(search.value.trim().toLocaleLowerCase('pt-BR')))) {
          const row = el('article', 'asmt-row');
          const main = el('div');
          main.append(appendPersonName(el('strong'), person.name, person.tenureYears, undefined, person.nameBadges), el('p', 'people-meta', [person.answered + ' de ' + person.total + ' respondidas', person.result?.label].filter(Boolean).join(' · ')));
          row.append(main, statusBadge(person.status), button('Ver respostas', () => showDetail(item, person, () => showResults(item))));
          list.append(row);
        }
        if (!list.childElementCount) list.append(el('p', 'people-meta', 'Nenhum colaborador encontrado.'));
      }
      search.oninput = draw;
      draw();
      dialog.body.replaceChildren(el('p', 'people-meta', rows.length + ' participantes · Prazo até ' + dateText(item.dueDate)), search, list);
    } catch (error) { if (currentDialog === dialog) errorMessage(dialog.body, error, () => showResults(item)); }
  }

  function create() {
    const dialog = popup(behavioral ? 'Gerar pesquisa comportamental' : 'Nova avaliação');
    const form = el('form', 'asmt-form');
    const fields = el('fieldset', 'asmt-question-list');
    const titleInput = el('input');
    Object.assign(titleInput, { required: true, maxLength: 160, value: behavioral ? 'Pesquisa comportamental' : '', placeholder: 'Nome da avaliação' });
    const due = el('input');
    Object.assign(due, { type: 'date', required: true, min: todayFormat.format(new Date()) });
    const who = el('select', 'hub-input');
    who.append(new Option('Pessoas específicas', 'selected'), new Option('Todos os colaboradores ativos', 'all'));
    fields.append(field('Título', titleInput), field('Prazo para responder', due), field('Destinatários', who));
    const picker = el('fieldset', 'asmt-picker');
    const legend = el('legend', '', 'Selecionar colaboradores');
    const search = el('input', 'hub-input');
    Object.assign(search, { type: 'search', placeholder: 'Buscar por nome' });
    search.setAttribute('aria-label', search.placeholder);
    const chosen = new Set();
    const count = el('output', 'people-meta', '0 selecionados');
    const users = el('div', 'asmt-options');
    picker.append(legend, search, users, count);
    const drawRecipients = () => {
      users.replaceChildren();
      for (const person of people.filter(p => p.name.toLocaleLowerCase('pt-BR').includes(search.value.trim().toLocaleLowerCase('pt-BR')))) {
        const label = el('label', 'asmt-option');
        const check = el('input');
        Object.assign(check, { type: 'checkbox', checked: chosen.has(person.id) });
        check.onchange = () => {
          if (check.checked) chosen.add(person.id); else chosen.delete(person.id);
          count.textContent = chosen.size + ' selecionado' + (chosen.size === 1 ? '' : 's');
        };
        label.append(check, appendPersonName(el('span'), person.name, person.tenureYears, undefined, person.nameBadges));
        users.append(label);
      }
      if (!users.childElementCount) users.append(el('p', 'people-meta', 'Nenhuma pessoa encontrada.'));
    };
    drawRecipients();
    search.oninput = drawRecipients;
    who.onchange = () => { picker.hidden = who.value !== 'selected'; };
    fields.append(picker);
    const questions = el('div', 'asmt-question-list');
    if (!behavioral) {
      const block = el('section', 'asmt-question-list');
      block.append(el('h3', '', 'Perguntas'), questions);
      const add = button('Adicionar pergunta', () => addQuestion().focus());
      function renumber() {
        [...questions.children].forEach((row, i) => {
          row.querySelector('label span').textContent = 'Pergunta ' + (i + 1);
          row.querySelector('button').setAttribute('aria-label', 'Remover pergunta ' + (i + 1));
          row.querySelector('button').disabled = questions.children.length === 1;
        });
        add.disabled = questions.children.length >= 20;
      }
      function addQuestion() {
        const row = el('div', 'asmt-question-row');
        const input = el('textarea');
        Object.assign(input, { required: true, maxLength: 300, rows: 2 });
        const remove = button('Remover', () => { row.remove(); renumber(); });
        row.append(field('Pergunta', input), remove);
        questions.append(row);
        renumber();
        return input;
      }
      addQuestion();
      block.append(add);
      fields.append(block);
    } else {
      fields.append(el('p', 'people-privacy-note', 'Cada participante recebe o questionário sobre execução, comunicação, planejamento e análise. Ao enviar as respostas, o perfil é calculado e registrado no MaxHUB.'));
    }
    const errorLine = el('p', 'asmt-message');
    errorLine.setAttribute('role', 'alert');
    const submit = el('button', 'people-button people-button-primary', behavioral ? 'Enviar pesquisa' : 'Publicar avaliação');
    submit.type = 'submit';
    const foot = el('footer', 'people-dialog-actions');
    foot.append(button('Cancelar', () => dialog.close()), submit);
    form.append(fields, errorLine, foot);
    dialog.body.append(form);
    let busy = false;
    dialog.beforeClose = () => !busy;
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || !form.reportValidity()) return;
      if (who.value === 'selected' && !chosen.size) {
        errorLine.textContent = 'Selecione pelo menos um colaborador.';
        search.focus();
        return;
      }
      const payload = { kind: behavioral ? 'behavioral' : 'review', title: titleInput.value.trim(), dueDate: due.value,
        audience: who.value, recipientIds: who.value === 'selected' ? [...chosen] : [] };
      if (!behavioral) payload.questions = [...questions.querySelectorAll('textarea')].map(input => input.value.trim());
      busy = fields.disabled = submit.disabled = true;
      errorLine.textContent = '';
      try {
        await request(base, { method: 'POST', body: payload });
        if (disposed) return;
        dialog.forceClose();
        success(behavioral ? 'Pesquisa comportamental enviada.' : 'Avaliação publicada.');
        void load();
      } catch (error) {
        handle(error);
        errorLine.textContent = error.message || 'Falha ao publicar.';
      } finally { busy = fields.disabled = submit.disabled = false; }
    };
  }

  function listView(items) {
    const wrap = el('div', 'asmt-records');
    const toolbar = el('div', 'asmt-toolbar');
    const count = el('strong');
    toolbar.append(count);
    let filter;
    if (!management && !compact) {
      filter = el('select', 'hub-input');
      filter.setAttribute('aria-label', 'Filtrar por situação');
      for (const [value, label] of [['all', 'Todas as situações'], ['open', 'A responder ou em andamento'], ['submitted', 'Enviadas ou registradas'], ['expired', 'Prazo encerrado']]) {
        filter.append(new Option(label, value));
      }
      filter.value = filterStatus;
      filter.onchange = () => { filterStatus = filter.value; draw(); };
      toolbar.append(filter);
    }
    const sorted = [...items].sort((a, b) => {
      if (!management && !compact && hasOpenResponse(a) !== hasOpenResponse(b)) return Number(hasOpenResponse(b)) - Number(hasOpenResponse(a));
      return String(b.submittedAt || b.createdAt).localeCompare(String(a.submittedAt || a.createdAt));
    });
    function draw() {
      wrap.replaceChildren();
      const visible = sorted.filter(item => management || compact || filterStatus === 'all' ||
        (filterStatus === 'open' && hasOpenResponse(item)) ||
        (filterStatus === 'submitted' && ['submitted', 'responded', 'recorded'].includes(item.status)) || item.status === filterStatus);
      count.textContent = visible.length + (visible.length === 1 ? ' registro' : ' registros');
      if (!visible.length) {
        const empty = el('div', 'people-empty');
        empty.append(mark(behavioral ? 'person-badge' : 'journal-text'), el('strong', '', management
          ? (behavioral ? 'Nenhuma pesquisa comportamental enviada.' : 'Nenhuma avaliação publicada.')
          : 'Nenhuma avaliação nesta seleção.'));
        wrap.append(empty);
      }
      for (const item of visible) {
        const row = el('article', 'asmt-row');
        const main = el('div', 'asmt-row-title');
        const meta = [
          item.kind === 'behavioral' ? 'Pesquisa comportamental' : 'Avaliação',
          item.legacy && management && item.recipient?.name,
          item.dueDate ? 'Prazo até ' + dateText(item.dueDate) : dateText(item.createdAt),
        ].filter(Boolean);
        main.append(el('h3', '', item.title), el('p', 'people-meta', meta.join(' · ')));
        if (item.result?.label) main.append(el('p', 'asmt-result-label', item.result.label));
        row.append(main);
        if (management && !item.legacy) {
          const stats = el('div', 'asmt-counts');
          stats.append(el('strong', '', item.submitted + '/' + item.total + ' enviadas'), el('span', '', item.drafts + ' em andamento'));
          row.append(stats, button('Ver resultados', () => showResults(item)));
        } else {
          const canAnswer = !management && hasOpenResponse(item);
          const label = canAnswer ? (item.status === 'draft' ? 'Continuar' : 'Responder') : 'Ver detalhes';
          row.append(statusBadge(item.status), button(label, () => showDetail(item, management ? item.recipient : null), canAnswer));
        }
        wrap.append(row);
      }
    }
    draw();
    body.replaceChildren(toolbar, wrap);
  }

  async function load() {
    const generation = ++epoch;
    body.setAttribute('aria-busy', 'true');
    if (!body.children.length) body.textContent = 'Carregando avaliações…';
    try {
      const kind = behavioral ? 'behavioral' : 'review';
      const data = await request(management ? base + '/manage?kind=' + kind : base);
      let items = [...data.items];
      if (!behavioral) {
        const { items: previous } = await request('/people/reviews' + (management ? '?scope=all' : ''));
        const legacy = management ? previous : previous.filter(row => row.recipient?.id === viewerId);
        items.push(...legacy.map(makeLegacyItem));
      }
      if (disposed || generation !== epoch) return;
      actions.replaceChildren();
      people = data.people || [];
      if (management && data.canCreate) actions.append(button(behavioral ? 'Gerar pesquisa' : 'Nova avaliação', create, true));
      listView(items);
    } catch (error) {
      if (disposed || generation !== epoch) return;
      errorMessage(body, error, load);
    } finally { if (!disposed && generation === epoch) body.removeAttribute('aria-busy'); }
  }
  void load();
  return () => {
    disposed = true;
    currentDialog?.forceClose();
    panel.remove();
  };
}
