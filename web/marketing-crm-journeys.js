const BASE = '/marketing/crm';
const ICONS = { segments: 'tags', automations: 'lightning-charge' };

function element(tag, className = '', value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
function icon(symbol) {
  const node = element('i', 'bi bi-' + symbol);
  node.setAttribute('aria-hidden', 'true');
  return node;
}
function control(label, click, primary = false, symbol) {
  const button = element('button', 'mcrm-action' + (primary ? ' mcrm-primary' : ''));
  button.type = 'button';
  if (symbol) button.append(icon(symbol));
  button.append(document.createTextNode(label));
  button.addEventListener('click', click);
  return button;
}
function field(label, { type = 'text', value = '', required = false, maxLength = 0, placeholder = '' } = {}) {
  const labelNode = element('label', 'mcrm-central-field');
  const input = element(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') input.type = type;
  if (maxLength) input.maxLength = maxLength;
  input.required = required;
  input.value = value == null ? '' : String(value);
  if (placeholder) input.placeholder = placeholder;
  if (type === 'textarea') input.rows = 4;
  labelNode.append(element('span', '', label), input);
  return { group: labelNode, input };
}
function choice(label, entries, value) {
  const labelNode = element('label', 'mcrm-central-field');
  const select = element('select');
  for (const [key, title] of entries) select.append(new Option(title, key));
  select.value = value || '';
  labelNode.append(element('span', '', label), select);
  return { group: labelNode, input: select };
}
function modal({ title, fields, submit, submitLabel = 'Salvar alterações' }) {
  const dialog = element('dialog', 'mcrm-dialog mcrm-central-journey-dialog');
  dialog.setAttribute('aria-label', title);
  const form = element('form', 'mcrm-central-journey-form');
  const heading = element('header', 'mcrm-dialog-head');
  heading.append(element('h2', '', title));
  const close = control('Fechar', () => dialog.close(), false, 'x-lg');
  close.setAttribute('aria-label', 'Fechar');
  heading.append(close);
  const body = element('div', 'mcrm-dialog-content');
  body.append(fields);
  const message = element('p', 'mcrm-dialog-error');
  message.setAttribute('role', 'alert');
  message.hidden = true;
  const footer = element('footer', 'mcrm-dialog-actions');
  const cancel = control('Cancelar', () => dialog.close());
  const save = element('button', 'mcrm-action mcrm-primary', submitLabel);
  save.type = 'submit';
  footer.append(cancel, save);
  form.append(heading, body, message, footer);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity() || save.disabled) return;
    save.disabled = true;
    try {
      const result = await submit();
      if (result !== false) dialog.close();
    } catch (error) {
      message.textContent = error?.message || 'Não foi possível salvar. Confira os campos e tente novamente.';
      message.hidden = false;
      save.disabled = false;
    }
  });
  dialog.append(form);
  dialog.addEventListener('close', () => { dialog.remove(); });
  return dialog;
}
function arrayTags(text) {
  return [...new Set(String(text || '').split(/[,;\n]/).map(item => item.trim()).filter(Boolean))];
}
function heading(eyebrow, title, note, action) {
  const container = element('div', 'mcrm-central-section-head');
  const words = element('div');
  words.append(element('span', 'mcrm-eyebrow', eyebrow), element('h3', '', title), element('p', '', note));
  container.append(words);
  if (action) container.append(action);
  return container;
}
function resourceCard(record, { iconName, description, children, edit } = {}) {
  const card = element('article', 'mcrm-central-card mcrm-central-resource-card');
  const title = element('div', 'mcrm-central-card-title');
  title.append(icon(iconName), element('h4', '', record.name || 'Sem nome'));
  card.append(title, element('p', 'mcrm-central-disclaimer', description));
  if (children) card.append(children);
  if (edit) card.append(control('Editar', edit, false, 'pencil-square'));
  return card;
}

export function createCrmJourneys({ request, onAuthError, showMessage, reload, canManage, navigate }) {
  const guarded = async (path, options) => {
    try {
      const result = await request(BASE + path, options);
      showMessage('Registro salvo com sucesso.');
      await reload();
      return result;
    } catch (error) {
      if (error?.status === 401) onAuthError?.(error);
      throw error;
    }
  };
  function startDialog(host, config) {
    const dialog = modal(config);
    host.append(dialog);
    dialog.showModal();
  }
  function segmentEditor(host, data, selected) {
    if (!canManage()) return;
    const form = element('div', 'mcrm-central-config-form');
    const name = field('Nome do segmento', { value: selected?.name, required: true, maxLength: 120, placeholder: 'Ex.: Clientes do Simples Nacional' });
    const tags = field('Interesses (separados por vírgula)', {
      type: 'textarea', value: selected?.tags?.join(', '), required: true,
      placeholder: 'reforma-tributária, fiscal, newsletter',
    });
    tags.input.maxLength = 930;
    form.append(name.group, tags.group, element('p', 'mcrm-central-disclaimer',
      'O público será formado pelos contatos inscritos que possuam os interesses selecionados. Descadastrados nunca entram no envio.'));
    startDialog(host, {
      title: selected ? 'Editar segmento' : 'Criar segmento',
      fields: form,
      submit: () => {
        const values = arrayTags(tags.input.value);
        if (values.length < 1 || values.length > 20 || values.some(tag => tag.length > 45)) {
          throw new Error('Informe de 1 a 20 interesses, com até 45 caracteres cada.');
        }
        return guarded('/segments' + (selected ? '/' + encodeURIComponent(selected.id) : ''), {
          method: selected ? 'PATCH' : 'POST', body: { name: name.input.value.trim(), tags: values },
        });
      },
    });
  }

  function automationEditor(host, data, selected) {
    if (!canManage()) return;
    const pages = (data.landings || []).filter(page => page.kind !== 'unsubscribe'
      && (page.status === 'published' || page.id === selected?.landingId));
    if (!pages.length) {
      const box = element('div', 'mcrm-central-empty');
      box.append(icon('file-earmark'), element('strong', '', 'Primeiro, crie uma página de captura'),
        element('p', '', 'As jornadas se iniciam com uma inscrição confirmada numa página de captura publicada.'));
      box.append(control('Abrir páginas', () => navigate('landings'), true));
      host.prepend(box);
      return;
    }
    const fields = element('div', 'mcrm-central-config-form');
    const name = field('Nome da automação', { value: selected?.name, required: true, maxLength: 120, placeholder: 'Ex.: Boas-vindas ao Maximum Informa' });
    const landing = choice('Página de captura', [['', 'Selecione uma página'], ...pages.map(item => [
      item.id, item.title + (item.status !== 'published' ? ' • não publicada' : ''),
    ])], selected?.landingId);
    landing.input.required = true;
    const status = choice('Situação', [
      ['draft', 'Rascunho'], ['active', 'Ativa'], ['paused', 'Pausada'],
    ], selected?.status || 'draft');
    fields.append(name.group, landing.group, status.group);
    const stageHead = element('div', 'mcrm-central-automation-heading');
    stageHead.append(element('strong', '', 'Sequência de e-mails'));
    const stages = element('div', 'mcrm-central-automation-steps');
    const values = [...(selected?.steps || [{ delayDays: 0, subject: '', content: '' }])];
    const appendStep = (stage = { delayDays: 0, subject: '', content: '' }) => {
      if (stages.children.length >= 8) return;
      const index = stages.children.length;
      const panel = element('section', 'mcrm-central-automation-step');
      const stepTop = element('div', 'mcrm-central-automation-step-title');
      stepTop.append(element('strong', '', 'E-mail ' + (index + 1)));
      if (index) stepTop.append(control('Remover', () => {
        panel.remove();
        [...stages.children].forEach((node, i) => node.querySelector('.mcrm-central-automation-step-title strong').textContent = 'E-mail ' + (i + 1));
        add.disabled = stages.children.length >= 8;
      }, false, 'trash'));
      const delay = field('Dias após a etapa anterior', { type: 'number', value: stage.delayDays, required: true });
      delay.input.min = '0';
      delay.input.max = '90';
      delay.input.step = '1';
      const subject = field('Assunto', { value: stage.subject, required: true, maxLength: 160 });
      const content = field('Mensagem', { type: 'textarea', value: stage.content, required: true });
      content.input.maxLength = 24000;
      panel.append(stepTop, delay.group, subject.group, content.group);
      panel.getData = () => ({ delayDays: Number(delay.input.value), subject: subject.input.value.trim(), content: content.input.value.trim() });
      stages.append(panel);
      add.disabled = stages.children.length >= 8;
    };
    const add = control('Adicionar e-mail', () => appendStep({ delayDays: 1, subject: '', content: '' }), false, 'plus');
    stageHead.append(add);
    fields.append(stageHead, stages, element('p', 'mcrm-central-disclaimer',
      'Até 8 e-mails por jornada. Os disparos dependem do consentimento confirmado e do remetente conectado.'));
    for (const step of values) appendStep(step);
    startDialog(host, {
      title: selected ? 'Editar automação' : 'Criar automação',
      fields,
      submit: () => {
        if (status.input.value === 'active' && !data.deliveryConfigured) throw new Error('Conecte o serviço de e-mail antes de ativar uma automação.');
        return guarded('/automations' + (selected ? '/' + encodeURIComponent(selected.id) : ''), {
          method: selected ? 'PATCH' : 'POST',
          body: {
            name: name.input.value.trim(), landingId: landing.input.value, status: status.input.value,
            steps: [...stages.children].map(item => item.getData()),
          },
        });
      },
    });
  }

  function segmentView(data) {
    const wrapper = element('div', 'mcrm-central-stack');
    const manage = canManage();
    wrapper.append(heading('AUDIÊNCIAS', 'Segmentos inteligentes', 'Organize públicos por interesses e envie campanhas somente para contatos inscritos.',
      manage ? control('Novo segmento', () => segmentEditor(wrapper, data), true, 'plus-lg') : null));
    const records = data?.segments || [];
    if (!records.length) {
      const box = element('div', 'mcrm-central-empty');
      box.append(icon('tags'), element('strong', '', 'Nenhum segmento ainda'),
        element('p', '', 'Crie uma audiência por assunto, serviço ou interesse dos seus contatos.'));
      wrapper.append(box);
    } else {
      const cards = element('div', 'mcrm-central-resource-grid');
      for (const segment of records) {
        const matches = (data?.subscribers || []).filter(person => person.status === 'subscribed'
          && (person.tags || []).some(tag => segment.tags.includes(tag))).length;
        const tags = element('div', 'mcrm-tags');
        (segment.tags || []).forEach(tag => tags.append(element('span', 'mcrm-tag', tag)));
        const detail = element('div', 'mcrm-central-resource-detail');
        detail.append(element('strong', '', matches.toLocaleString('pt-BR') + ' contatos elegíveis'), tags);
        cards.append(resourceCard(segment, {
          iconName: ICONS.segments, description: 'Lista dinâmica de pessoas interessadas',
          children: detail,
          edit: manage ? () => segmentEditor(wrapper, data, segment) : null,
        }));
      }
      wrapper.append(cards);
    }
    return wrapper;
  }

  function automationView(data) {
    const wrapper = element('div', 'mcrm-central-stack');
    const manage = canManage();
    wrapper.append(heading('JORNADAS', 'Automações de e-mail', 'Crie fluxos de boas-vindas e relacionamento acionados pelas suas páginas de captura.',
      manage ? control('Nova automação', () => automationEditor(wrapper, data), true, 'plus-lg') : null));
    const records = data?.automations || [];
    if (!records.length) wrapper.append(element('div', 'mcrm-central-empty'));
    if (!records.length) {
      const box = wrapper.lastElementChild;
      box.append(icon('lightning-charge'), element('strong', '', 'Crie sua primeira jornada'),
        element('p', '', 'Programe sequências de e-mails com intervalos entre as etapas.'));
    } else {
      const cards = element('div', 'mcrm-central-resource-grid');
      for (const automation of records) {
        const page = (data.landings || []).find(item => item.id === automation.landingId);
        const stepList = element('ol', 'mcrm-central-steps-preview');
        (automation.steps || []).forEach(step => stepList.append(element('li', '', step.subject + ' · ' + step.delayDays + ' dia(s) após etapa anterior')));
        const detail = element('div', 'mcrm-central-resource-detail');
        detail.append(element('span', 'mcrm-central-status-label', automation.status === 'active' ? 'Ativa' :
          automation.status === 'paused' ? 'Pausada' : 'Rascunho'),
          element('p', 'mcrm-central-disclaimer', 'Página: ' + (page?.title || 'Não disponível')),
          stepList);
        cards.append(resourceCard(automation, {
          iconName: ICONS.automations, description: (automation.steps || []).length + ' e-mails na sequência',
          children: detail,
          edit: manage ? () => automationEditor(wrapper, data, automation) : null,
        }));
      }
      wrapper.append(cards);
    }
    return wrapper;
  }

  return { render(view, data) {
    if (view === 'segments') return segmentView(data);
    if (view === 'automations') return automationView(data);
    return element('div');
  } };
}
