function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function action(text, listener, primary = false) {
  const button = element('button', text, 'button ' + (primary ? 'button-primary' : 'button-quiet'));
  button.type = 'button';
  button.addEventListener('click', listener);
  return button;
}

function message(text, role = 'status') {
  const note = element('p', text, 'company-note');
  note.setAttribute('role', role);
  return note;
}

function labelled(text, input) {
  const label = element('label', null, 'visibility-field');
  label.append(element('span', text), input);
  return label;
}

export function mountCompanyVisibility({ host, request, isAdmin, onSaved, onSessionExpired }) {
  const dialog = element('dialog', null, 'form-dialog directory-dialog visibility-dialog');
  dialog.setAttribute('aria-label', 'Visibilidade de empresas');
  host.append(dialog);
  let controller;
  let saving = false;

  function clear() {
    controller?.abort();
    controller = null;
    saving = false;
    dialog.replaceChildren();
  }

  function close() {
    clear();
    if (dialog.open) dialog.close();
  }

  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => { if (!dialog.open) clear(); });

  function showError(error, target, signal) {
    if (signal.aborted) return;
    if (error.status === 401) { close(); onSessionExpired(error); return; }
    const text = error.message || 'Não foi possível consultar a visibilidade da empresa.';
    if (error.status === 403 || error.status === 404) {
      dialog.replaceChildren(element('h2', 'Visibilidade de empresas'), message(text, 'alert'), action('Fechar', close));
    } else if (target.tagName === 'P') {
      target.textContent = text;
      target.setAttribute('role', 'alert');
    } else {
      target.replaceChildren(message(text, 'alert'));
    }
  }

  async function open(key, name, initialNote) {
    if (!isAdmin() || saving) return;
    clear();
    controller = new AbortController();
    const { signal } = controller;
    const header = element('header', null, 'dialog-header');
    const heading = element('div');
    heading.append(element('h2', key ? 'Acesso à empresa' : 'Visibilidade de empresas'));
    if (key) heading.append(element('p', name || key));
    const dismiss = action('Fechar', close);
    header.append(heading, dismiss);
    const content = element('div', null, 'visibility-content');
    dialog.replaceChildren(header, content);
    if (!dialog.open) dialog.showModal();
    if (key) {
      content.append(message('Carregando permissões…'));
      const path = '/clients/' + encodeURIComponent(key) + '/visibility';
      try {
        const rule = await request(path, { signal });
        if (signal.aborted) return;
        editor(rule, path);
      } catch (error) { showError(error, content, signal); }
      return;
    }

    const direct = element('form', null, 'visibility-lookup');
    const lookup = element('input');
    lookup.type = 'text';
    lookup.required = true;
    lookup.maxLength = 40;
    lookup.autocomplete = 'off';
    const search = element('button', 'Abrir permissões', 'button button-quiet');
    search.type = 'submit';
    direct.append(labelled('CNPJ ou identificador da empresa', lookup), search);
    direct.addEventListener('submit', event => {
      event.preventDefault();
      const value = lookup.value.trim();
      if (value) void open(value.length < 20 ? value.replace(/[.\s/\-]/g, '') : value);
    });
    const listing = element('div', null, 'visibility-content');
    content.append(direct, element('h3', 'Empresas restritas'), listing);
    listing.append(message('Carregando empresas…'));
    try {
      const { companies } = await request('/clients/visibility', { signal });
      if (signal.aborted) return;
      listing.replaceChildren();
      if (!companies.length) listing.append(message('Nenhuma empresa com acesso restrito.'));
      else {
        const entries = element('ul', null, 'visibility-list');
        for (const company of companies) {
          const row = element('li');
          const label = company.visible && company.name ? company.name : 'Empresa restrita · ' + company.id;
          row.append(action(label, () => open(company.id, company.visible ? company.name : null)));
          entries.append(row);
        }
        listing.append(entries);
      }
    } catch (error) { showError(error, listing, signal); }

    function editor(rule, path) {
      const form = element('form', null, 'visibility-content');
      const mode = element('select');
      mode.add(new Option('Aplicar a carteira e as permissões de cada pessoa', 'shared'));
      mode.add(new Option('Somente os participantes selecionados', 'restricted'));
      mode.value = rule.restricted ? 'restricted' : 'shared';
      const members = element('section', null, 'visibility-content');
      const filter = element('input');
      filter.type = 'search';
      filter.placeholder = 'Buscar por nome, e-mail ou usuário';
      const list = element('ul', null, 'visibility-list');
      const selection = new Set(rule.memberIds);
      const availableIds = new Set(rule.people.map(person => person.id));
      const people = [...rule.people, ...rule.memberIds.filter(id => !availableIds.has(id)).map(id => ({
        id, name: 'Participante inativo · ' + id,
      }))];
      const count = message('');
      const note = message(initialNote || '');
      const save = element('button', 'Salvar visibilidade', 'button button-primary');
      save.type = 'submit';
      function describe() {
        count.textContent = selection.size === 0
          ? 'Sem participantes. Ao salvar, a ficha ficará oculta para todos, inclusive administradores.'
          : selection.size + (selection.size === 1 ? ' participante selecionado.' : ' participantes selecionados.')
            + ' Esta lista também se aplica a administradores e a quem tem a carteira de todas as empresas. As permissões de cada área continuam valendo.';
      }
      function displayMembers() {
        list.replaceChildren();
        const query = filter.value.trim().toLocaleLowerCase('pt-BR');
        for (const person of people) {
          const identity = person.email || person.username;
          if (![person.name, person.email, person.username].some(value => value?.toLocaleLowerCase('pt-BR').includes(query))) continue;
          const row = element('li');
          const label = element('label', null, 'visibility-member');
          const check = element('input');
          check.type = 'checkbox';
          check.checked = selection.has(person.id);
          check.addEventListener('change', () => {
            if (check.checked) selection.add(person.id);
            else selection.delete(person.id);
            describe();
          });
          const info = element('span', null, 'visibility-identity');
          info.append(element('span', person.name));
          if (identity) info.append(element('small', identity));
          label.append(check, info);
          row.append(label);
          list.append(row);
        }
        if (!list.children.length) list.append(element('li', 'Nenhum participante encontrado.'));
        describe();
      }
      members.append(labelled('Participantes autorizados', filter), list, count);
      function selectMode() { members.hidden = mode.value !== 'restricted'; }
      mode.addEventListener('change', selectMode);
      filter.addEventListener('input', displayMembers);
      displayMembers();
      selectMode();
      form.append(labelled('Quem pode ver esta empresa e seus dados?', mode), members, note, save);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving || !isAdmin()) return;
        saving = true;
        for (const control of [...form.elements, dismiss]) control.disabled = true;
        const restricted = mode.value === 'restricted';
        try {
          await request(path, { method: 'PUT', signal, body: { restricted, memberIds: restricted ? [...selection] : [], revision: rule.revision } });
          if (signal.aborted) return;
          close();
          onSaved();
        } catch (error) {
          if (signal.aborted) return;
          saving = false;
          if (error.status === 409) {
            void open(key, name, 'As permissões mudaram em outra sessão. Confira a seleção atual antes de salvar.');
            return;
          }
          for (const control of [...form.elements, dismiss]) control.disabled = false;
          showError(error, note, signal);
        }
      });
      content.replaceChildren(form);
    }
  }
  return { open, close };
}
