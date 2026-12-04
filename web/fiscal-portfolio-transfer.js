function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (className) item.className = className;
  return item;
}

export function mountFiscalPortfolioTransfer(root, { key, company, request, onSessionExpired, onTransferred }) {
  const lifetime = new AbortController();
  const endpoint = '/fiscal/companies/' + encodeURIComponent(key) + '/transfer';
  const button = element('button', 'Transferir carteira', 'button button-quiet');
  button.type = 'button';
  const dialog = element('dialog', null, 'form-dialog fiscal-transfer-dialog');
  dialog.setAttribute('aria-label', 'Transferir empresa da carteira');
  const form = element('form');
  const title = element('h2', 'Transferir carteira');
  const name = element('p', company.name, 'dialog-description');
  const explanation = element('p', 'Escolha quem assumirá esta empresa no Fiscal. Os documentos, as atividades e o histórico da empresa continuarão disponíveis para o novo responsável.', 'dialog-description');
  const label = element('label', 'Novo responsável no Fiscal');
  const select = element('select');
  select.required = true;
  label.append(select);
  const feedback = element('p', '', 'gob-feedback');
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-live', 'polite');
  const actions = element('div', null, 'dialog-actions');
  const cancel = element('button', 'Cancelar', 'button button-quiet');
  cancel.type = 'button';
  const confirm = element('button', 'Confirmar transferência', 'button button-primary');
  confirm.type = 'submit';
  actions.append(cancel, confirm);
  form.append(title, name, explanation, label, feedback, actions);
  dialog.append(form);
  root.append(button, dialog);
  let revision, busy = false, attempt = 0;

  function close() {
    if (busy) return;
    attempt++;
    if (dialog.open) dialog.close();
  }

  function showError(error) {
    if (error.status === 401) onSessionExpired?.(error);
    feedback.textContent = error.status === 409
      ? 'A carteira mudou enquanto você escolhia o responsável. Feche e reabra a transferência para conferir os dados atuais.'
      : error.status === 403
        ? 'Você não tem mais permissão para transferir esta empresa. Reabra sua carteira para conferir o responsável atual.'
        : error.message || 'Não foi possível transferir a empresa. Tente novamente.';
  }

  button.addEventListener('click', async () => {
    if (dialog.open || lifetime.signal.aborted) return;
    const current = ++attempt;
    revision = undefined;
    select.replaceChildren();
    select.disabled = confirm.disabled = true;
    feedback.textContent = 'Consultando as pessoas disponíveis no Fiscal…';
    dialog.showModal();
    try {
      const data = await request(endpoint, { signal: lifetime.signal });
      if (lifetime.signal.aborted || attempt !== current || !dialog.open) return;
      revision = data.revision;
      const placeholder = element('option', 'Selecione uma pessoa');
      placeholder.value = '';
      select.append(placeholder);
      for (const person of data.people || []) {
        const option = element('option', person.name);
        option.value = person.id;
        select.append(option);
      }
      select.value = '';
      select.disabled = !data.people?.length;
      feedback.textContent = data.people?.length ? '' : 'Nenhuma outra pessoa do Fiscal está disponível para receber esta empresa.';
    } catch (error) {
      if (!lifetime.signal.aborted && attempt === current && dialog.open) showError(error);
    }
  });
  select.addEventListener('change', () => { confirm.disabled = busy || select.disabled || !select.value || !revision; });
  cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); else attempt++; });
  dialog.addEventListener('close', () => { attempt++; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !dialog.open || select.disabled || !select.value || !revision || lifetime.signal.aborted) return;
    busy = true;
    select.disabled = confirm.disabled = cancel.disabled = true;
    feedback.textContent = 'Transferindo a empresa…';
    try {
      const result = await request(endpoint, { method: 'POST', body: { targetUserId: select.value, revision }, signal: lifetime.signal });
      if (lifetime.signal.aborted) return;
      busy = false;
      revision = undefined;
      button.hidden = true;
      dialog.close();
      onTransferred?.(result);
    } catch (error) {
      if (lifetime.signal.aborted) return;
      busy = false;
      cancel.disabled = false;
      if (error.status === 409 || error.status === 403) revision = undefined;
      select.disabled = !revision;
      confirm.disabled = !revision || !select.value;
      showError(error);
    }
  });
  return () => {
    lifetime.abort();
    if (dialog.open) dialog.close();
    button.remove();
    dialog.remove();
  };
}
