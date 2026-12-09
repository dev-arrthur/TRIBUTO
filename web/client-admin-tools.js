import { CLIENT_MODULES } from './client-modules.js';

const invoiceStates = [['aberto','Em aberto'],['pago','Pago'],['cancelado','Cancelado']];
const documentStates = [['disponivel','Disponível'],['recebido','Recebido'],['em-analise','Em análise'],['conferido','Conferido']];
const requestStates = [['pendente','Aguardando envio'],['enviado','Enviado'],['recebido','Recebido'],['em-analise','Em análise'],['concluido','Aprovado e concluído'],['correcao-solicitada','Solicitar correção']];
const states = ['',...'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO EX'.split(' ')];
const el = (tag, text = '', className = '') => { const node = document.createElement(tag); node.textContent = text; node.className = className; return node; };

export function adminAmountCents(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(text)) throw new Error('Informe o valor sem separador de milhar, por exemplo 1250,50.');
  const [whole, fraction = ''] = text.replace(',', '.').split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('Informe um valor válido.');
  return amount;
}

function inputField(form, label, { value = '', type = 'text', required = false, maxLength = 160, rows, options, help } = {}) {
  const wrapper = el('label', '', 'client-admin-field');
  wrapper.append(el('span', label));
  const input = el(options ? 'select' : rows ? 'textarea' : 'input');
  if (options) for (const [key, name] of options) { const option = el('option', name); option.value = key; input.append(option); }
  else if (rows) input.rows = rows;
  else input.type = type;
  if (type !== 'file') input.value = value ?? '';
  input.required = required;
  if (!options && type !== 'file') input.maxLength = maxLength;
  wrapper.append(input);
  if (help) wrapper.append(el('small', help));
  form.append(wrapper);
  return input;
}

function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.readAsDataURL(file);
  });
}

export function createClientAdminTools({ request, onSaved, isAdmin, modules = () => [] } = {}) {
  let dialog = null;
  let serial = 0;
  let saving = false;
  let activeClose = null;

  function open(title, description = '') {
    if (!isAdmin?.()) return null;
    if (!dialog) {
      dialog = el('dialog', '', 'client-admin-dialog');
      dialog.setAttribute('aria-labelledby', 'clientAdminDialogHeading');
      dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
      dialog.addEventListener('close', () => { serial++; });
      document.body.append(dialog);
    }
    serial++;
    dialog.replaceChildren();
    const header = el('header', '', 'client-admin-dialog-header');
    const copy = el('div');
    copy.append(el('small', 'ADMINISTRAÇÃO DO APP CLIENTE'));
    const heading = el('h2', title); heading.id = 'clientAdminDialogHeading';
    copy.append(heading);
    if (description) copy.append(el('p', description));
    activeClose = el('button', 'Fechar', 'client-admin-close'); activeClose.type = 'button';
    activeClose.addEventListener('click', () => { if (!saving) dialog.close(); });
    header.append(copy, activeClose);
    const content = el('div', '', 'client-admin-dialog-body');
    dialog.append(header, content);
    if (!dialog.open) dialog.showModal();
    return { content, version: serial };
  }

  function formIn(content) {
    const form = el('form', '', 'client-admin-form');
    const fields = el('fieldset', '', 'client-admin-fields');
    form.append(fields); content.append(form);
    return { form, fields };
  }

  function submit({ form, fields, version, label = 'Salvar alterações', action, notice }) {
    const footer = el('div', '', 'client-admin-form-footer');
    const status = el('p', '', 'client-admin-form-status'); status.setAttribute('role', 'status');
    const button = el('button', label, 'button button-primary'); button.type = 'submit';
    footer.append(status, button); form.append(footer);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (saving || version !== serial || !isAdmin?.()) return;
      saving = true; fields.disabled = true; button.disabled = true; activeClose.disabled = true;
      status.textContent = 'Salvando…';
      try {
        await action();
        if (version === serial) dialog.close();
        await onSaved?.(notice || 'Alterações salvas.');
      } catch (error) {
        if (version === serial) status.textContent = error.message || 'Não foi possível salvar. Tente novamente.';
      } finally {
        saving = false; fields.disabled = false; button.disabled = false; activeClose.disabled = false;
      }
    });
  }

  async function openProfile() {
    const opened = open('Editar dados da empresa', 'As informações salvas também serão exibidas no aplicativo do cliente.');
    if (!opened) return;
    const { content, version } = opened;
    content.append(el('p', 'Carregando cadastro…'));
    try {
      const { profile } = await request('profile');
      if (version !== serial || !dialog.open || !isAdmin?.()) return;
      content.replaceChildren();
      const { form, fields } = formIn(content);
      fields.append(el('p', 'Documento: ' + (profile.document || 'Não informado'), 'client-admin-form-note'));
      const values = {};
      for (const [key, label, maxLength] of [
        ['nickname','Nome de exibição',120],['legalName','Razão social / nome completo',160],
        ['tradeName','Nome fantasia',160],['code','Código da empresa',24],['groupName','Grupo de empresas',120],
        ['street','Logradouro',180],['streetNumber','Número',24],['complement','Complemento',120],
        ['district','Bairro',100],['city','Cidade',100],['postalCode','CEP',9],['website','Site',500],
      ]) values[key] = inputField(fields, label, { value: profile[key], maxLength, required:key === 'nickname' && Boolean(profile.nickname), type:key === 'website' ? 'url' : 'text' });
      values.state = inputField(fields, 'Estado', { value: profile.state, options: states.map(state => [state, state || 'Não informado']) });
      const phones = inputField(fields, 'Telefones', { value: (profile.phones || []).join(', '), maxLength:260, help:'Separe os telefones por vírgula.' });
      const contactSection = el('section', '', 'client-admin-contact-section');
      contactSection.append(el('h3', 'Contatos da empresa'));
      const contactsHolder = el('div', '', 'client-admin-contact-list');
      const contactFields = [];
      const add = el('button', 'Adicionar contato', 'button button-quiet'); add.type = 'button';
      function addContact(contact = {}) {
        if (contactFields.length >= 3) return;
        const card = el('div', '', 'client-admin-contact-card');
        const values = {};
        values.name = inputField(card, 'Nome do contato', { value:contact.name, required:true, maxLength:120 });
        values.role = inputField(card, 'Cargo / vínculo', { value:contact.role, maxLength:80 });
        values.email = inputField(card, 'E-mail', { value:contact.email, type:'email', maxLength:254 });
        values.phone = inputField(card, 'Telefone', { value:contact.phone, type:'tel', maxLength:30 });
        const remove = el('button', 'Remover contato', 'client-admin-text-button'); remove.type = 'button';
        remove.addEventListener('click', () => {
          contactFields.splice(contactFields.indexOf(values), 1); card.remove(); add.disabled = false;
        });
        card.append(remove); contactsHolder.append(card); contactFields.push(values); add.disabled = contactFields.length >= 3;
      }
      for (const contact of profile.contacts || []) addContact(contact);
      add.addEventListener('click', () => addContact());
      contactSection.append(el('p', 'Cada contato deve ter nome e ao menos um telefone ou e-mail.'), contactsHolder, add); fields.append(contactSection);
      submit({ form, fields, version, notice:'Cadastro da empresa atualizado.', action:async () => {
        // Envie somente os campos alterados. Cadastros legados e dados não
        // expostos neste formulário permanecem intactos ao editar outro campo.
        const body = Object.fromEntries(Object.entries(values)
          .filter(([key,input]) => input.value.trim() !== String(profile[key] ?? '').trim())
          .map(([key,input]) => [key,input.value.trim()]));
        const nextPhones = phones.value.split(',').map(value => value.trim()).filter(Boolean);
        if (JSON.stringify(nextPhones) !== JSON.stringify(profile.phones || [])) body.phones = nextPhones;
        const nextContacts = contactFields.map(record => Object.fromEntries(
          Object.entries(record).map(([key,input]) => [key,input.value.trim()])));
        const oldContacts = (profile.contacts || []).map(contact => Object.fromEntries(
          ['name','role','email','phone'].map(key => [key,String(contact[key] || '').trim()])));
        if (JSON.stringify(nextContacts) !== JSON.stringify(oldContacts)) body.contacts = nextContacts;
        if (!Object.keys(body).length) throw new Error('Altere ao menos um campo antes de salvar.');
        return request('profile', { method:'PATCH', body });
      } });
    } catch (error) {
      if (version === serial) content.replaceChildren(el('p', error.message || 'Não foi possível carregar o cadastro.', 'client-admin-form-status'));
    }
  }

  function openModules() {
    const opened = open('Serviços disponíveis ao cliente', 'Escolha quais serviços aparecem na navegação desta empresa.');
    if (!opened) return;
    const { content, version } = opened;
    const { form, fields } = formIn(content);
    const granted = new Set(modules().map(module => module.id));
    const inputs = [];
    for (const module of CLIENT_MODULES) {
      const label = el('label', '', 'client-admin-module-choice');
      const input = el('input'); input.type = 'checkbox'; input.value = module.id; input.checked = granted.has(module.id);
      const copy = el('span'); copy.append(el('strong', module.label), el('small', module.description));
      label.append(input, copy); fields.append(label); inputs.push(input);
    }
    submit({ form, fields, version, notice:'Serviços do cliente atualizados.', action:() => request('modules', {
      method:'PUT', body:{modules:inputs.filter(input => input.checked).map(input => input.value)},
    }) });
  }

  function openWorkspace(module, item = null) {
    const isDocument = module.id === 'documentos';
    const titleText = { documentos:'documento', guias:'guia', financeiro:'cobrança' }[module.id];
    const opened = open((item ? 'Editar ' : 'Publicar ') + titleText,
      item ? 'Atualize o registro exibido ao cliente. Selecione um arquivo apenas para substituir o atual.' : 'O registro ficará disponível para esta empresa no aplicativo.');
    if (!opened) return;
    const { content, version } = opened;
    const { form, fields } = formIn(content);
    const title = inputField(fields, 'Título', { value:item?.title, required:true });
    const description = inputField(fields, 'Descrição / orientações', { value:item?.description, rows:3, maxLength:2000 });
    const competence = inputField(fields, 'Competência', { type:'month', value:item?.competence });
    const dueDate = !isDocument ? inputField(fields, 'Vencimento', { type:'date', value:item?.dueDate }) : null;
    const amount = !isDocument ? inputField(fields, 'Valor (R$)', {
      value:item?.amountCents == null ? '' : (Number(item.amountCents) / 100).toFixed(2).replace('.', ','),
      maxLength:20, help:'Exemplo: 1250,50',
    }) : null;
    if (amount) amount.inputMode = 'decimal';
    const status = inputField(fields, 'Situação', { options:isDocument ? documentStates : invoiceStates,
      value:item?.status || (isDocument ? 'disponivel' : 'aberto') });
    const paymentUrl = module.id === 'financeiro' ? inputField(fields, 'Link de pagamento', { type:'url', value:item?.paymentUrl, maxLength:700 }) : null;
    const digitableLine = module.id === 'financeiro' ? inputField(fields, 'Linha digitável', { value:item?.digitableLine, maxLength:88 }) : null;
    const file = inputField(fields, item ? 'Substituir arquivo (opcional)' : 'Arquivo' + (isDocument ? '' : ' (opcional)'), {
      type:'file', required:isDocument && !item, help:'PDF, Word, Excel, TXT, CSV ou imagem. Até 2 MB.' });
    file.accept = '.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp';
    if (item?.filename) fields.append(el('p', 'Arquivo atual: ' + item.filename, 'client-admin-form-note'));
    submit({ form, fields, version, label:item ? 'Salvar alterações' : 'Publicar no aplicativo',
      notice:item ? 'Registro atualizado.' : 'Registro publicado no aplicativo.', action:async () => {
        const body = {title:title.value.trim(), description:description.value.trim(), competence:competence.value, status:status.value};
        if (!isDocument) { body.dueDate = dueDate.value; body.amountCents = adminAmountCents(amount.value); }
        if (paymentUrl) { body.paymentUrl = paymentUrl.value.trim(); body.digitableLine = digitableLine.value.trim(); }
        const chosen = file.files?.[0];
        if (chosen) {
          if (!chosen.size || chosen.size > 2 * 1024 * 1024) throw new Error('Escolha um arquivo de até 2 MB.');
          body.file = {name:chosen.name,base64:await fileBase64(chosen)};
        }
        return request('workspace/' + module.id + (item ? '/' + encodeURIComponent(item.id) : ''), {method:item ? 'PATCH' : 'POST',body});
      } });
  }

  function openDocumentRequest(item = null) {
    const opened = open(item ? 'Editar solicitação' : 'Solicitar documentação',
      item ? 'Atualize as orientações e a situação mantendo os arquivos e o histórico da solicitação.' : 'A solicitação aparecerá no aplicativo da empresa, com opção de envio do arquivo.');
    if (!opened) return;
    const { content, version } = opened;
    const { form, fields } = formIn(content);
    const title = inputField(fields, 'Título do documento', {required:true,value:item?.title});
    const department = inputField(fields, 'Setor responsável', { value:item?.department || 'sucesso', options:[['sucesso','Sucesso do Cliente'],['fiscal','Fiscal'],['contabil','Contábil'],['dp','Departamento Pessoal']] });
    const purpose = inputField(fields, 'Finalidade', { value:item?.purpose || 'continuidade', options:[['abertura','Abertura'],['continuidade','Continuidade'],['regularizacao','Regularização']] });
    const description = inputField(fields, 'Orientações', {rows:3,maxLength:1500,value:item?.description});
    const dueDate = inputField(fields, 'Prazo de envio', {type:'date',value:item?.dueDate});
    let status = null, note = null;
    if (item) {
      const choices = item.status === 'aguardando-aprovacao'
        ? [['aguardando-aprovacao','Aguardando aprovação (atual)'],...requestStates] : requestStates;
      status = inputField(fields, 'Situação', { options:choices, value:item.status });
      note = inputField(fields, 'Observação sobre a situação', { rows:3, maxLength:500, help:'Ao pedir uma nova correção, explique o que precisa ser ajustado.' });
      status.addEventListener('change', () => { note.required = status.value === 'correcao-solicitada' && status.value !== item.status; });
    }
    submit({form,fields,version,label:item ? 'Salvar alterações' : 'Criar solicitação',
      notice:item ? 'Solicitação atualizada.' : 'Solicitação de documento criada.',action:() => {
        const entries = {title:title.value.trim(),department:department.value,purpose:purpose.value,description:description.value.trim(),dueDate:dueDate.value};
        const body = item ? Object.fromEntries(Object.entries(entries).filter(([key,value]) => value !== String(item[key] ?? ''))) : entries;
        if (status && status.value !== item.status) body.status = status.value;
        if (note?.value.trim()) { body.note = note.value.trim(); body.status = status.value; }
        if (body.status === 'aguardando-aprovacao') throw new Error('Para registrar uma observação, escolha uma nova situação.');
        if (!Object.keys(body).length) throw new Error('Altere ao menos um campo antes de salvar.');
        return request('document-requests' + (item ? '/' + encodeURIComponent(item.id) : ''), {method:item ? 'PATCH' : 'POST',body});
      }});
  }

  function actionButton(label, callback) {
    const button = el('button', label, 'client-admin-action'); button.type = 'button';
    button.addEventListener('click', () => { if (isAdmin?.()) void callback(); });
    return button;
  }

  return {
    openProfile, openModules,
    close() { if (dialog?.open && !saving) dialog.close(); },
    moduleControls(module) {
      if (!isAdmin?.()) return null;
      const controls = el('div', '', 'client-admin-module-actions');
      if (module.id === 'cadastro') controls.append(actionButton('Editar dados da empresa', openProfile));
      else {
        controls.append(actionButton({guias:'Publicar guia',financeiro:'Publicar cobrança',documentos:'Publicar documento'}[module.id], () => openWorkspace(module)));
        if (module.id === 'documentos') controls.append(actionButton('Solicitar documentação', () => openDocumentRequest()));
      }
      return controls;
    },
    workspaceActions(module, item) {
      return isAdmin?.() ? actionButton('Editar registro', () => openWorkspace(module, item)) : null;
    },
    requestActions(item) {
      return isAdmin?.() ? actionButton('Editar solicitação', () => openDocumentRequest(item)) : null;
    },
  };
}
