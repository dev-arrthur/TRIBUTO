const groupKey = name => name.trim().normalize('NFC').toLocaleLowerCase('pt-BR');
export const NO_COMPANY_GROUP = '__none__';

function unique(values) {
  const known = new Set();
  return values.filter(value => {
    if (typeof value !== 'string' || !value.trim() || known.has(groupKey(value))) return false;
    known.add(groupKey(value));
    return true;
  }).map(value => value.trim());
}

export function companyGroups(record) {
  return unique([record?.groupName, ...(Array.isArray(record?.groupNames) ? record.groupNames : [])]);
}

export function groupsForFilter(records) {
  return unique(records.flatMap(companyGroups)).sort((a,b) => a.localeCompare(b,'pt-BR', {numeric:true, sensitivity:'base'}));
}

export function fillGroupFilter(control, records) {
  const selected = control.value;
  control.replaceChildren(new Option('Todos os grupos', ''), new Option('Sem grupo', NO_COMPANY_GROUP),
    ...groupsForFilter(records).map(name => new Option(name, 'group:' + groupKey(name))));
  if ([...control.options].some(option => option.value === selected)) control.value = selected;
}

export function matchesCompanyGroup(record, selected) {
  if (!selected) return true;
  const groups = companyGroups(record);
  return selected === NO_COMPANY_GROUP ? groups.length === 0 : groups.some(name => 'group:' + groupKey(name) === selected);
}

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

let pickerId = 0;

export function groupPicker() {
  const root = node('fieldset','company-group-picker');
  const legend = node('legend', '', 'Grupos de empresas');
  const list = node('ul','company-group-chips');
  const tools = node('div','company-group-controls');
  const input = node('input');
  input.type = 'text'; input.maxLength = 120; input.autocomplete = 'off';
  input.placeholder = 'Selecione ou digite um grupo';
  input.setAttribute('aria-label', 'Nome do grupo');
  const datalist = node('datalist');
  datalist.id = 'clientGroupOptions' + ++pickerId;
  input.setAttribute('list', datalist.id);
  const add = node('button','button button-quiet','Adicionar grupo');
  add.type = 'button';
  tools.append(input, add, datalist);
  root.append(legend,list,tools);
  let names = [], available = [];

  function draw() {
    list.replaceChildren();
    names.forEach((name, index) => {
      const li = node('li');
      li.append(node('span','',name));
      if (!index) li.append(node('small','','Principal'));
      const remove = node('button','', '×');
      remove.type = 'button'; remove.setAttribute('aria-label', 'Remover grupo ' + name);
      remove.addEventListener('click', () => { names.splice(index, 1); draw(); input.focus(); });
      li.append(remove); list.append(li);
    });
    const keys = new Set(names.map(groupKey));
    datalist.replaceChildren(...available.filter(name => !keys.has(groupKey(name))).map(name => new Option(name)));
  }
  function addTyped() {
    const value = input.value.trim();
    if (value) {
      names = unique([...names, available.find(name => groupKey(name) === groupKey(value)) || value]);
      input.value = '';
      draw();
    }
  }
  add.addEventListener('click', () => { addTyped(); input.focus(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); addTyped(); }
  });
  return { root, input, set(record) { names = companyGroups(record); input.value = ''; draw(); },
    options(entries) { available = unique(entries || []); draw(); },
    value() { addTyped(); return names.slice(); } };
}

export function mountCompanyGroupDialog({host, request, permissions, update, onError}) {
  const dialog = node('dialog','form-dialog directory-dialog');
  dialog.setAttribute('aria-label', 'Editar grupos da empresa');
  const heading = node('h2','','Editar grupos da empresa');
  const subtitle = node('p');
  const picker = groupPicker();
  const message = node('p','form-message');
  message.setAttribute('role','alert');
  const actions = node('div','dialog-actions');
  const cancel = node('button','button button-quiet','Cancelar');
  const save = node('button','button button-primary','Salvar grupos');
  save.type = cancel.type = 'button';
  actions.append(cancel, save); dialog.append(heading,subtitle,picker.root,message,actions); host.append(dialog);
  let current, expected = [], busy = false;
  const close = () => { current = undefined; dialog.close(); };
  cancel.onclick = close;
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); else current = undefined; });
  save.onclick = async () => {
    if (!current || busy || !permissions().edit) return;
    const record = current, groupNames = picker.value();
    busy = true; save.disabled = cancel.disabled = true; picker.root.disabled = true; message.textContent = '';
    try {
      const {client} = await request('/clients/' + encodeURIComponent(record.id), {method:'PATCH', body:{groupNames,expectedGroupNames:expected}});
      if (record !== current) return;
      update(record.id, {groupNames:companyGroups(client), groupName:client.groupName ?? null});
      close();
    } catch (error) {
      if (record !== current) return;
      if (error.status === 401) onError(error);
      else if (error.code === 'STALE_CLIENT_GROUPS') {
        message.textContent = error.message;
        try {
          const fresh = await request('/clients/' + encodeURIComponent(record.id));
          if (current !== record) return;
          expected = companyGroups(fresh.client);
          picker.set(fresh.client);
          update(record.id, { groupNames:expected, groupName:expected[0] || null });
          message.textContent = 'Os grupos mudaram. Confira a seleção atualizada e salve novamente.';
        } catch (reloadError) { if (current === record) message.textContent = reloadError.message; }
      } else message.textContent = error.message;
    } finally { busy = false; save.disabled = cancel.disabled = picker.root.disabled = false; }
  };
  return {
    async open(record) {
      if (dialog.open || !permissions().edit) return;
      subtitle.textContent = record.name; message.textContent = '';
      current = record; expected = companyGroups(record); picker.set(record); picker.options([]); dialog.showModal(); picker.input.focus();
      try {
        const result = await request('/clients/groups');
        if (record === current && dialog.open) picker.options(result.groups);
      } catch (error) {
        if (record === current && dialog.open && error.status === 401) onError(error);
      }
    }, close
  };
}
