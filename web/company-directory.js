import { openDirectChat } from './chat.js';

const byId = id => document.getElementById(id);

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function avatar(person) {
  const words = (person.name || '').trim().split(/\s+/);
  const initials = [words[0], ...(words.length > 1 ? words.slice(-1) : [])].map(word => Array.from(word)[0]).join('').toLocaleUpperCase('pt-BR');
  const photo = element('span', 'directory-avatar', initials);
  photo.setAttribute('aria-hidden', 'true');
  if (person.avatarUrl?.startsWith('/v1/platform/maxhub/avatar/')) {
    const image = element('img');
    image.alt = '';
    image.loading = 'lazy';
    image.addEventListener('error', () => image.remove(), { once: true });
    image.src = person.avatarUrl;
    photo.append(image);
  }
  return photo;
}

function iconAction(tag, action, label, symbol) {
  const control = element(tag, 'directory-icon');
  if (tag === 'button') control.type = 'button';
  control.dataset.clientAction = action;
  control.setAttribute('aria-label', label);
  control.title = label;
  const icon = element('i', 'bi bi-' + symbol);
  icon.setAttribute('aria-hidden', 'true');
  control.append(icon);
  return control;
}

function feedback(id, text = '') {
  const target = byId(id);
  target.hidden = !text;
  target.textContent = text;
}

export function mountCompanyDirectory({ request, session, permissions, currentView, sectorLabel, normalize, edit, update, onError }) {
  const peopleDialog = byId('companyPeopleDialog');
  const deactivateDialog = byId('companyDeactivateDialog');
  let panel = null;
  let deactivation = null;

  function refreshFocus(clientId, action) {
    if (currentView() !== 'companies' || document.querySelector('dialog[open]')) return;
    const row = byId('companiesList').querySelector('[data-client-id="' + CSS.escape(clientId) + '"]');
    (row?.querySelector('[data-client-action="' + action + '"]:not(:disabled)') || row?.querySelector('a') || byId('companySearch')).focus();
  }

  function renderPerson(person) {
    const info = element('span', 'directory-person-info');
    info.append(element('strong', '', person.name));
    if (person.sector) info.append(element('small', '', sectorLabel(person.sector)));
    return info;
  }

  function displayPeople() {
    const list = byId('companyPeopleList');
    list.replaceChildren();
    const members = panel.client.responsibles || [];
    byId('companyPeopleTitle').textContent = 'Responsáveis';
    byId('companyPeopleFilter').hidden = byId('companyPeopleCancel').hidden = byId('companyPeopleSave').hidden = true;
    byId('companyPeopleManage').hidden = !permissions().assign;
    byId('companyPeopleManage').disabled = false;
    feedback('companyPeopleError');
    feedback('companyPeopleStatus', members.length ? '' : 'Nenhum responsável definido.');
    for (const person of members) {
      const entry = element('li', 'directory-person');
      entry.append(avatar(person), renderPerson(person));
      if (person.id !== session()?.user.id && person.active !== false) {
        const chat = iconAction('button', 'message', 'Mensagem para ' + person.name + ' no Talk', 'chat-dots');
        chat.addEventListener('click', async () => {
          const context = panel;
          chat.disabled = true;
          feedback('companyPeopleError');
          try {
            const opened = await openDirectChat(person.id, () => {
              if (panel !== context || !peopleDialog.open) return false;
              peopleDialog.close();
            });
            if (!opened && panel === context) feedback('companyPeopleError', 'Esta pessoa não está disponível para uma conversa no Talk.');
          } catch (error) {
            if (panel === context) feedback('companyPeopleError', error.message || 'Não foi possível abrir o Talk.');
          } finally { chat.disabled = false; }
        });
        entry.append(chat);
      } else if (person.id === session()?.user.id) entry.append(element('small', 'directory-self', 'Você'));
      list.append(entry);
    }
  }

  function renderCandidates() {
    const list = byId('companyPeopleList');
    const query = normalize(byId('companyPeopleSearch').value.trim());
    list.replaceChildren();
    for (const person of panel.people) {
      if (query && !normalize(person.name + ' ' + sectorLabel(person.sector)).includes(query)) continue;
      const row = element('li');
      const label = element('label', 'directory-person directory-candidate');
      const control = element('input');
      control.type = 'checkbox';
      control.value = person.id;
      control.checked = panel.selected.has(person.id);
      control.disabled = panel.saving;
      control.addEventListener('change', () => {
        if (control.checked) panel.selected.add(person.id);
        else panel.selected.delete(person.id);
      });
      label.append(control, avatar(person), renderPerson(person));
      if (panel.portfolio.has(person.id)) label.append(element('small', 'directory-self', 'Na carteira'));
      row.append(label);
      list.append(row);
    }
    feedback('companyPeopleStatus', list.children.length ? '' : 'Nenhuma pessoa encontrada.');
  }

  async function managePeople() {
    const context = panel;
    if (!context || !permissions().assign) return;
    byId('companyPeopleManage').disabled = true;
    feedback('companyPeopleError');
    feedback('companyPeopleStatus', 'Carregando equipe…');
    try {
      const data = await request('/clients/' + encodeURIComponent(context.client.id) + '/responsibles');
      if (context !== panel || !peopleDialog.open) return;
      context.people = data.people;
      context.selected = new Set(data.assignedIds);
      context.portfolio = new Set(data.portfolioIds);
      context.revision = data.revision;
      byId('companyPeopleTitle').textContent = 'Gerenciar responsáveis';
      byId('companyPeopleManage').hidden = true;
      byId('companyPeopleFilter').hidden = byId('companyPeopleCancel').hidden = byId('companyPeopleSave').hidden = false;
      byId('companyPeopleSave').disabled = false;
      byId('companyPeopleSearch').value = '';
      renderCandidates();
      byId('companyPeopleSearch').focus();
    } catch (error) {
      if (context !== panel) return;
      displayPeople();
      if (error.status === 401) onError(error);
      else feedback('companyPeopleError', error.message);
    }
  }

  async function savePeople() {
    const context = panel;
    if (!context || !permissions().assign || context.saving) return;
    context.saving = true;
    byId('companyPeopleSave').disabled = byId('companyPeopleCancel').disabled = byId('companyPeopleClose').disabled = true;
    renderCandidates();
    feedback('companyPeopleError');
    try {
      const data = await request('/clients/' + encodeURIComponent(context.client.id) + '/responsibles', {
        method: 'PUT', body: { userIds: [...context.selected], revision: context.revision }
      });
      if (context !== panel) return;
      context.client.responsibles = data.responsibles;
      update(context.client.id, { responsibles: data.responsibles });
      displayPeople();
      feedback('companyPeopleStatus', 'Responsáveis atualizados.');
      byId('companyPeopleManage').focus();
    } catch (error) {
      if (context !== panel) return;
      if (error.status === 401) return onError(error);
      if (error.status === 409) {
        await managePeople();
        if (context === panel) feedback('companyPeopleError', 'A equipe foi alterada em outra sessão. Confira a seleção atualizada antes de salvar.');
      } else feedback('companyPeopleError', error.message);
    } finally {
      if (context === panel) {
        context.saving = false;
        byId('companyPeopleSave').disabled = byId('companyPeopleCancel').disabled = byId('companyPeopleClose').disabled = false;
        if (!byId('companyPeopleFilter').hidden) renderCandidates();
      }
    }
  }

  function showPeople(client) {
    panel = { client, saving: false };
    byId('companyPeopleClient').textContent = client.name;
    byId('companyPeopleClose').disabled = false;
    displayPeople();
    peopleDialog.showModal();
  }

  byId('companyPeopleManage').addEventListener('click', managePeople);
  byId('companyPeopleSearch').addEventListener('input', renderCandidates);
  byId('companyPeopleCancel').addEventListener('click', () => {
    displayPeople();
    byId('companyPeopleManage').focus();
  });
  byId('companyPeopleSave').addEventListener('click', savePeople);
  byId('companyPeopleClose').addEventListener('click', () => peopleDialog.close());
  peopleDialog.addEventListener('cancel', event => { if (panel?.saving) event.preventDefault(); });
  peopleDialog.addEventListener('close', () => {
    if (peopleDialog.open) return;
    if (panel) refreshFocus(panel.client.id, 'people');
    panel = null;
    byId('companyPeopleList').replaceChildren();
    byId('companyPeopleClient').textContent = '';
  });

  function confirmDeactivation(client) {
    if (!permissions().deactivate || !client.active) return;
    deactivation = { client, saving: false };
    feedback('companyDeactivateError');
    byId('companyDeactivateMessage').textContent = 'O cadastro de ' + client.name + ' ficará inativo e o acesso ao aplicativo do cliente será encerrado. O histórico será preservado.';
    byId('companyDeactivateCancel').disabled = byId('companyDeactivateConfirm').disabled = false;
    deactivateDialog.showModal();
    byId('companyDeactivateCancel').focus();
  }

  byId('companyDeactivateConfirm').addEventListener('click', async () => {
    const context = deactivation;
    if (!context || context.saving || !permissions().deactivate) return;
    context.saving = true;
    byId('companyDeactivateCancel').disabled = byId('companyDeactivateConfirm').disabled = true;
    feedback('companyDeactivateError');
    try {
      await request('/clients/' + encodeURIComponent(context.client.id) + '/deactivate', { method: 'POST', body: {} });
      if (deactivation !== context) return;
      update(context.client.id, { active: false });
      deactivateDialog.close();
    } catch (error) {
      if (deactivation !== context) return;
      if (error.status === 401) onError(error);
      else feedback('companyDeactivateError', error.message);
    } finally {
      if (context === deactivation) {
        context.saving = false;
        byId('companyDeactivateCancel').disabled = byId('companyDeactivateConfirm').disabled = false;
      }
    }
  });
  byId('companyDeactivateCancel').addEventListener('click', () => deactivateDialog.close());
  deactivateDialog.addEventListener('cancel', event => { if (deactivation?.saving) event.preventDefault(); });
  deactivateDialog.addEventListener('close', () => {
    if (deactivateDialog.open) return;
    if (deactivation) refreshFocus(deactivation.client.id, 'deactivate');
    deactivation = null;
    byId('companyDeactivateMessage').textContent = '';
  });

  async function editClient(client, button) {
    if (!permissions().edit) return;
    const current = session();
    button.disabled = true;
    try {
      const result = await request('/clients/' + encodeURIComponent(client.id));
      if (current === session() && currentView() === 'companies' && permissions().edit && button.isConnected) edit(result.client);
    } catch (error) {
      if (current === session()) onError(error);
    } finally { button.disabled = false; }
  }

  function row(client, documentLabel, href) {
    const entry = element('div', 'list-row directory-client-row');
    entry.dataset.clientId = client.id;
    const info = element('div', 'directory-client-info');
    const heading = element('div', 'directory-client-heading');
    heading.append(element('span', 'company-code', client.code || 'Sem código'), element('strong', '', client.name));
    const meta = element('div', 'directory-client-meta');
    meta.append(element('span', '', documentLabel), element('span', '', client.state || 'UF não informada'));
    info.append(heading, meta);
    const people = element('div', 'directory-members-cell');
    const members = client.responsibles || [];
    const control = element('button', 'directory-members-trigger');
    control.type = 'button';
    control.dataset.clientAction = 'people';
    control.setAttribute('aria-label', 'Responsáveis de ' + client.name + ' (' + members.length + ')');
    control.setAttribute('aria-haspopup', 'dialog');
    control.title = 'Ver responsáveis';
    if (members.length) {
      for (const person of members.slice(0, 3)) control.append(avatar(person));
      if (members.length > 3) control.append(element('span', 'directory-avatar directory-extra', '+' + (members.length - 3)));
    } else control.append(element('span', '', 'Sem responsável definido'));
    control.addEventListener('click', () => showPeople(client));
    people.append(control);
    const actions = element('div', 'directory-client-actions');
    const active = client.active !== false;
    actions.append(element('span', 'status-pill ' + (active ? 'status-ok' : 'status-warning'), active ? 'Ativo' : 'Inativo'));
    const view = iconAction('a', 'view', 'Ver ficha de ' + client.name, 'eye');
    view.classList.add('company-open');
    view.href = href;
    actions.append(view);
    if (permissions().edit) {
      const modify = iconAction('button', 'edit', 'Editar cadastro de ' + client.name, 'pencil');
      modify.addEventListener('click', () => void editClient(client, modify));
      actions.append(modify);
    }
    if (permissions().deactivate) {
      const block = iconAction('button', 'deactivate', active ? 'Desativar cadastro de ' + client.name : 'Cadastro inativo de ' + client.name, 'ban');
      block.disabled = !active;
      block.addEventListener('click', () => confirmDeactivation(client));
      actions.append(block);
    }
    entry.append(info, people, actions);
    return entry;
  }

  return {
    row,
    close() {
      panel = null;
      deactivation = null;
      peopleDialog.close();
      deactivateDialog.close();
    },
  };
}
