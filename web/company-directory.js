import { companyGroups, mountCompanyGroupDialog } from './company-groups.js';
import { mountCompanyVisibility } from './company-visibility.js';
import { clientDocumentLabel } from './client-wizard.js';
import { fiscalCompanyTabUrl } from './fiscal-navigation.js';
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

const syncModels = { NFE: 'NF-e', NFCE: 'NFC-e', CTE: 'CT-e', NFSE: 'NFS-e', GOB: 'Consultas GOB' };
const syncStates = { requested: 'Solicitada', in_progress: 'Em andamento', completed: 'Concluída', unavailable: 'Indisponível', error: 'Falhou' };
const syncTime = new Intl.DateTimeFormat('pt-BR', {dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo'});

function fiscalSyncEligible(client) {
  return client?.type === 'pj' && /^\d{14}$/.test(client.document) && client.active !== false;
}

function fiscalSyncPreview(client) {
  const schedules = { NFE: client.invoiceSchedule, NFCE: client.consumerSchedule, CTE: client.invoiceSchedule, NFSE: client.serviceInvoiceSchedule };
  const questor = client.notesProvider === 'questor';
  const items = Object.entries(schedules).map(([source, schedule]) => {
    if (!questor && source === 'NFSE') {
      let message = 'Coleta nacional com o certificado A1 cadastrado.';
      if (!['day', 'night'].includes(schedule?.period)) message = 'Consulta avulsa desativada no cadastro.';
      else if (!client.certificate) message = 'Cadastre o certificado A1 da empresa.';
      else if (Date.parse(client.certificate.expiresAt) <= Date.now()) message = 'O certificado A1 cadastrado está vencido.';
      return {source, message: 'ADN · ' + message};
    }
    const origin = questor ? 'Questor' : 'Coletor de pasta';
    const time = schedule?.time && schedule.period !== 'disabled' ? 'programada para ' + schedule.time + ' (Brasília)' : 'programação desativada';
    return {source, message: origin + ' · ' + time};
  });
  items.push({source: 'GOB', message: client.gobSchedule?.enabled ? 'Rotina habilitada no cadastro' : 'Rotina desativada no cadastro'});
  return items;
}

export function mountCompanyFiscalSync({request, isAdmin, onError}) {
  const dialog = byId('companyFiscalSyncDialog');
  const confirm = byId('companyFiscalSyncConfirm');
  const follow = byId('companyFiscalSyncLink');
  const status = byId('companyFiscalSyncStatus');
  const list = byId('companyFiscalSyncItems');
  let current;
  function clear() {
    current?.lifetime.abort();
    current = null;
    list.replaceChildren();
    byId('companyFiscalSyncCompany').textContent = status.textContent = '';
    follow.removeAttribute('href');
    feedback('companyFiscalSyncError');
  }
  function close() {
    clear();
    if (dialog.open) dialog.close();
  }
  byId('companyFiscalSyncClose').addEventListener('click', close);
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });

  function renderItems(items) {
    list.replaceChildren();
    for (const item of items) {
      const row = element('li');
      const name = element('strong', '', item.label || syncModels[item.source] || item.source);
      row.append(name, element('span', '', item.message));
      if (item.expiresAt && Number.isFinite(Date.parse(item.expiresAt))) {
        row.append(element('small', '', 'Janela até ' + syncTime.format(new Date(item.expiresAt)) + ' (Brasília)'));
      }
      if (syncStates[item.state]) {
        const flag = element('small', 'status-pill', syncStates[item.state]);
        flag.classList.add(({ requested: 'status-ok', completed: 'status-ok', in_progress: 'status-planned' })[item.state] || 'status-warning');
        name.append(flag);
      }
      list.append(row);
    }
  }
  function errorMessage(error, context) {
    if (current !== context) return;
    if (error.status === 401) { close(); onError(error); return; }
    status.textContent = '';
    feedback('companyFiscalSyncError', error.message || 'Não foi possível consultar esta empresa.');
  }
  async function open(client) {
    if (!isAdmin() || !fiscalSyncEligible(client) || dialog.open) return;
    clear();
    const context = current = {id: client.id, lifetime: new AbortController(), ready: false};
    byId('companyFiscalSyncCompany').textContent = client.name + ' · ' + clientDocumentLabel(client.type, client.document);
    follow.href = fiscalCompanyTabUrl(client.id, 'documentos');
    confirm.hidden = false;
    confirm.disabled = true;
    status.textContent = 'Carregando a configuração da empresa…';
    dialog.showModal();
    try {
      const {client: profile} = await request('/clients/' + encodeURIComponent(client.id), {signal:context.lifetime.signal});
      if (current !== context || !isAdmin()) return;
      if (!fiscalSyncEligible(profile)) throw new Error('A consulta fiscal exige uma empresa ativa com CNPJ numérico.');
      renderItems(fiscalSyncPreview(profile));
      status.textContent = 'Confira as fontes antes de solicitar a consulta.';
      context.ready = true;
      confirm.disabled = false;
    } catch (error) { errorMessage(error, context); }
  }
  confirm.addEventListener('click', async () => {
    const context = current;
    if (!context?.ready || !isAdmin() || !dialog.open) return;
    context.ready = false;
    confirm.disabled = true;
    feedback('companyFiscalSyncError');
    status.textContent = 'Solicitando as consultas…';
    try {
      const result = await request('/clients/' + encodeURIComponent(context.id) + '/fiscal-sync', {method:'POST', body:{}, signal: context.lifetime.signal});
      if (current !== context || !isAdmin()) return;
      renderItems(result.items);
      status.textContent = result.items.length ? 'Resultado da solicitação por fonte' : 'Nenhuma fonte disponível para esta empresa.';
      confirm.hidden = true;
    } catch (error) {
      errorMessage(error, context);
      if (current === context && error.status !== 403 && error.status !== 404) {
        context.ready = true;
        confirm.disabled = false;
      }
    }
  });
  return {open, close};
}

export function mountCompanyDirectory({ request, session, permissions, currentView, sectorLabel, normalize, edit, update, onError, onVisibilitySaved }) {
  const peopleDialog = byId('companyPeopleDialog');
  const statusDialog = byId('companyDeactivateDialog');
  const isAdmin = () => session()?.user?.role === 'admin';
  const fiscalSync = mountCompanyFiscalSync({request, isAdmin, onError});
  const visibility = mountCompanyVisibility({ host: byId('view-companies'), request, isAdmin, onSaved: onVisibilitySaved, onSessionExpired: onError });
  byId('companyVisibilityButton').addEventListener('click', () => visibility.open());
  const groups = mountCompanyGroupDialog({host: byId('view-companies'), request, permissions, update, onError});
  let panel = null;
  let statusChange = null;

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
      if (person.blockedByVisibility) label.append(element('small', 'directory-self', 'Sem acesso pela regra de visibilidade'));
      else if (panel.portfolio.has(person.id)) {
        label.append(element('small', 'directory-self', person.companyAccessMode === 'all' ? 'Carteira de todas as empresas' : 'Empresa selecionada na carteira'));
      }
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

  function confirmStatusChange(client, action) {
    if (!permissions()[action]) return;
    const reactivating = action === 'reactivate';
    const label = reactivating ? 'Reativar cadastro' : 'Desativar cadastro';
    statusChange = { client, action, focusAction: action, saving: false };
    byId('companyDeactivateTitle').textContent = label + '?';
    byId('companyDeactivateConfirm').textContent = label;
    feedback('companyDeactivateError');
    byId('companyDeactivateMessage').textContent = reactivating
      ? 'O cadastro de ' + client.name + ' voltará a ficar ativo. Para liberar o acesso ao portal do cliente, use Tecnologia → APP Cliente.'
      : 'O cadastro de ' + client.name + ' ficará inativo e o acesso ao aplicativo do cliente será encerrado. O histórico será preservado.';
    byId('companyDeactivateCancel').disabled = byId('companyDeactivateConfirm').disabled = false;
    statusDialog.showModal();
    byId('companyDeactivateCancel').focus();
  }

  byId('companyDeactivateConfirm').addEventListener('click', async () => {
    const context = statusChange;
    if (!context || context.saving || !permissions()[context.action]) return;
    context.saving = true;
    byId('companyDeactivateCancel').disabled = byId('companyDeactivateConfirm').disabled = true;
    feedback('companyDeactivateError');
    try {
      const { client } = await request('/clients/' + encodeURIComponent(context.client.id) + (context.action === 'reactivate' ? '/reactivate' : ''), { method: context.action === 'reactivate' ? 'POST' : 'DELETE', body: {} });
      if (statusChange !== context) return;
      context.focusAction = client.active ? 'deactivate' : 'reactivate';
      update(client.id, { active: client.active });
      statusDialog.close();
    } catch (error) {
      if (statusChange !== context) return;
      if (error.status === 401) onError(error);
      else feedback('companyDeactivateError', error.message);
    } finally {
      if (context === statusChange) {
        context.saving = false;
        byId('companyDeactivateCancel').disabled = byId('companyDeactivateConfirm').disabled = false;
      }
    }
  });
  byId('companyDeactivateCancel').addEventListener('click', () => statusDialog.close());
  statusDialog.addEventListener('cancel', event => { if (statusChange?.saving) event.preventDefault(); });
  statusDialog.addEventListener('close', () => {
    if (statusDialog.open) return;
    if (statusChange) refreshFocus(statusChange.client.id, statusChange.focusAction);
    statusChange = null;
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
    const labels = companyGroups(client);
    if (labels.length) {
      const tags = element('div', 'directory-group-labels');
      tags.setAttribute('aria-label', 'Grupos de empresas');
      for (const group of labels) tags.append(element('span', '', group));
      info.append(tags);
    }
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
      const membership = iconAction('button', 'groups', 'Editar grupos de ' + client.name, 'diagram-3');
      membership.setAttribute('aria-haspopup', 'dialog');
      membership.addEventListener('click', () => void groups.open(client));
      actions.append(membership);
    }
    if (isAdmin() && fiscalSyncEligible(client)) {
      const sync = iconAction('button', 'fiscal-sync', 'Consulta fiscal de ' + client.name, 'arrow-clockwise');
      sync.setAttribute('aria-haspopup', 'dialog');
      sync.addEventListener('click', () => void fiscalSync.open(client));
      actions.append(sync);
    }
    if (isAdmin()) {
      const control = iconAction('button', 'visibility', 'Visibilidade de ' + client.name, 'shield-lock');
      control.setAttribute('aria-haspopup', 'dialog');
      control.addEventListener('click', () => visibility.open(client.id, client.name));
      actions.append(control);
    }
    const action = active ? 'deactivate' : 'reactivate';
    if (permissions()[action]) {
      const button = iconAction('button', action, (active ? 'Desativar cadastro de ' : 'Reativar cadastro de ') + client.name, active ? 'ban' : 'arrow-clockwise');
      button.setAttribute('aria-haspopup', 'dialog');
      button.addEventListener('click', () => confirmStatusChange(client, action));
      actions.append(button);
    }
    entry.append(info, people, actions);
    return entry;
  }

  return {
    row,
    fiscalSync,
    close() {
      fiscalSync.close();
      panel = null;
      statusChange = null;
      groups.close();
      visibility.close();
      peopleDialog.close();
      statusDialog.close();
    },
  };
}
