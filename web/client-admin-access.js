const CLIENT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

// A API valida o administrador, a empresa e a sessão; o cliente nunca recebe
// uma senha ou um token de acesso na URL.
export async function openClientAdminAccess(request, clientId, navigate = url => window.location.assign(url)) {
  if (typeof clientId !== 'string' || !CLIENT_ID.test(clientId)) {
    throw new Error('Selecione uma empresa válida para acessar o aplicativo.');
  }
  const portalUrl = '/cliente?admin=1&empresa=' + encodeURIComponent(clientId);
  const response = await request('/clients/' + encodeURIComponent(clientId) + '/access/admin', {
    method: 'POST', body: {},
  });
  if (response?.portalUrl !== portalUrl || response?.administrative !== true || response?.readOnly !== false) {
    throw new Error('Não foi possível validar o acesso administrativo. Tente novamente.');
  }
  navigate(portalUrl);
  return response;
}

function node(tag, className = '', text = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function documentLabel(value) {
  const raw = String(value || '');
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 14) return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (digits.length === 11) return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return raw;
}

export function mountClientAdminAccess({ trigger, request, allowed, onAuthError = () => {} }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'form-dialog client-admin-access';
  dialog.setAttribute('aria-labelledby', 'clientAdminAccessTitle');
  dialog.setAttribute('aria-describedby', 'clientAdminAccessDescription');
  dialog.innerHTML = `
    <header class="dialog-header">
      <div><span class="client-admin-kicker">APP CLIENTE</span><h2 id="clientAdminAccessTitle">Qual empresa deseja acessar?</h2></div>
      <button type="button" class="icon-button client-admin-close" aria-label="Fechar seleção de empresa"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
    </header>
    <p id="clientAdminAccessDescription" class="client-admin-description">Abra o aplicativo da empresa com seu acesso de administrador para visualizar e editar os dados disponíveis.</p>
    <form class="client-admin-search" role="search" aria-label="Buscar empresa para acessar o aplicativo">
      <div class="field"><label for="clientAdminCompanyQuery">Código ou nome da empresa</label><input id="clientAdminCompanyQuery" type="search" maxlength="100" autocomplete="off" placeholder="Ex.: 914 ou nome da empresa" aria-describedby="clientAdminCompanyStatus" required></div>
      <button type="submit" class="button button-primary">Buscar</button>
    </form>
    <p id="clientAdminCompanyStatus" class="client-admin-status" role="status" aria-live="polite">Digite o código ou o nome da empresa para começar.</p>
    <ul class="client-admin-results" aria-label="Empresas encontradas"></ul>
    <button type="button" class="button button-quiet client-admin-retry" hidden>Tentar novamente</button>
    <footer class="client-admin-footer"><i class="bi bi-person-badge" aria-hidden="true"></i><span>Você continua identificado como administrador da Maximum.</span></footer>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  const input = dialog.querySelector('input');
  const closeButton = dialog.querySelector('.client-admin-close');
  const status = dialog.querySelector('.client-admin-status');
  const list = dialog.querySelector('.client-admin-results');
  const retry = dialog.querySelector('.client-admin-retry');
  const searchButton = form.querySelector('button');
  let timer;
  let controller;
  let version = 0;
  let opening = false;

  function abortSearch() {
    clearTimeout(timer);
    controller?.abort();
    controller = undefined;
    version++;
    list.removeAttribute('aria-busy');
  }

  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle('is-error', error);
  }

  function setOpening(value) {
    opening = value;
    closeButton.disabled = value;
    input.disabled = value;
    searchButton.disabled = value;
    retry.disabled = value;
    for (const button of list.querySelectorAll('button')) button.disabled = value || button.dataset.inactive === 'true';
    if (value) dialog.setAttribute('aria-busy', 'true');
    else dialog.removeAttribute('aria-busy');
  }

  async function enter(company) {
    if (opening || !dialog.open || !allowed() || company.active !== true) return;
    abortSearch();
    const current = version;
    const timeout = new AbortController();
    const timeoutId = setTimeout(() => timeout.abort(), 20_000);
    setOpening(true);
    retry.hidden = true;
    message('Abrindo o aplicativo de ' + company.name + '…');
    try {
      await openClientAdminAccess((path, options) => request(path, { ...options, signal: timeout.signal }), company.id, url => {
        if (current === version && allowed() && dialog.open) window.location.assign(url);
      });
    } catch (error) {
      if (current !== version || !dialog.open) return;
      message(error.message || 'Não foi possível abrir o aplicativo. Tente novamente.', true);
      if (error.status === 401) onAuthError(error);
    } finally {
      clearTimeout(timeoutId);
      if (current === version) setOpening(false);
    }
  }

  function renderCompanies(companies) {
    list.replaceChildren();
    for (const company of companies) {
      const item = node('li');
      const button = node('button', 'client-admin-company');
      button.type = 'button';
      button.disabled = company.active !== true;
      button.dataset.inactive = String(company.active !== true);
      const icon = node('i', 'bi bi-buildings');
      icon.setAttribute('aria-hidden', 'true');
      const text = node('span', 'client-admin-company-text');
      const code = company.code ? 'Código ' + company.code : 'Sem código';
      text.append(node('small', 'client-admin-company-code', code), node('strong', '', company.name || 'Empresa sem nome'));
      const details = [documentLabel(company.document), company.active !== true ? 'Cadastro inativo' : ''].filter(Boolean).join(' · ');
      if (details) text.append(node('small', '', details));
      const action = node('span', 'client-admin-company-action', company.active === true ? 'Acessar' : 'Inativa');
      if (company.active === true) {
        const arrow = node('i', 'bi bi-arrow-right');
        arrow.setAttribute('aria-hidden', 'true');
        action.append(arrow);
      }
      button.append(icon, text, action);
      button.addEventListener('click', () => void enter(company));
      item.append(button);
      list.append(item);
    }
  }

  async function search() {
    if (opening || !dialog.open || !allowed()) return;
    abortSearch();
    const query = input.value.trim();
    const current = version;
    list.replaceChildren();
    retry.hidden = true;
    if (!query) {
      message('Digite o código ou o nome da empresa para começar.');
      return;
    }
    const searchController = new AbortController();
    controller = searchController;
    const signal = searchController.signal;
    const timeoutId = setTimeout(() => searchController.abort(), 15_000);
    list.setAttribute('aria-busy', 'true');
    message('Buscando empresas…');
    try {
      const data = await request('/clients/admin-app-search?' + new URLSearchParams({ q: query }), { signal });
      if (current !== version || !dialog.open || !allowed()) return;
      const companies = Array.isArray(data.clients) ? data.clients : [];
      renderCompanies(companies);
      message(companies.length
        ? (companies.length === 1 ? '1 empresa encontrada. Selecione para acessar.' : companies.length + ' empresas encontradas. Selecione para acessar.')
          + (data.hasMore ? ' Há mais resultados; informe um nome mais completo ou o código.' : '')
        : 'Nenhuma empresa encontrada. Confira o código ou tente outro nome.');
    } catch (error) {
      if (current !== version || !dialog.open) return;
      message(error.message || 'Não foi possível buscar as empresas. Tente novamente.', true);
      retry.hidden = false;
      if (error.status === 401) onAuthError(error);
    } finally {
      clearTimeout(timeoutId);
      if (current === version) list.removeAttribute('aria-busy');
    }
  }

  function open() {
    if (!allowed()) return;
    trigger.closest('[data-portal-popover]')?.removeAttribute('open');
    abortSearch();
    input.value = '';
    list.replaceChildren();
    retry.hidden = true;
    message('Digite o código ou o nome da empresa para começar.');
    if (!dialog.open) dialog.showModal();
    input.focus();
  }

  function reset() {
    abortSearch();
    if (dialog.open) dialog.close();
    input.value = '';
    list.replaceChildren();
    retry.hidden = true;
    setOpening(false);
  }

  trigger.addEventListener('click', open);
  closeButton.addEventListener('click', () => { if (!opening) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (opening) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    abortSearch();
    if (!trigger.hidden) (trigger.closest('[data-portal-popover]')?.querySelector('summary') || trigger).focus();
  });
  input.addEventListener('input', () => {
    abortSearch();
    list.replaceChildren();
    retry.hidden = true;
    message(input.value.trim() ? 'Buscando empresas…' : 'Digite o código ou o nome da empresa para começar.');
    timer = setTimeout(() => void search(), 250);
  });
  form.addEventListener('submit', event => { event.preventDefault(); void search(); });
  retry.addEventListener('click', () => void search());
  return { reset };
}
