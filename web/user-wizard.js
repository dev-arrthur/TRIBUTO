import { readResourceGrants, renderResourceGrants } from './resource-permissions.js';
const digits = value => value.replace(/\D/g, '');
const searchText = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const usernamePart = value => searchText(value).replace(/[^a-z0-9]/g, '').slice(0, 35);
const formatCep = value => digits(value).slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

export function latestAdmissionDate() {
  return localDate.format(new Date());
}

export function showRoleGrantOptions(container, administrator) {
  for (const row of container.querySelectorAll('.grant-module')) {
    row.hidden = administrator && row.dataset.module !== 'diretoria';
  }
}

function formatCpf(value) {
  return digits(value).slice(0, 11).replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3}\.\d{3})(\d)/, '$1.$2').replace(/(\d{3}\.\d{3}\.\d{3})(\d)/, '$1-$2');
}

function cpfIsValid(value) {
  const cpf = digits(value);
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const checkDigit = length => {
    const sum = [...cpf.slice(0, length)].reduce((total, number, index) => total + Number(number) * (length + 1 - index), 0);
    return (sum * 10 % 11) % 10;
  };
  return checkDigit(9) === Number(cpf[9]) && checkDigit(10) === Number(cpf[10]);
}

function latestBirthDate(today) {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export function mountCompanyPortfolio(prefix, companies, formatCnpj) {
  const field = suffix => document.getElementById(prefix + suffix);
  const selectedMode = field('CompanyAccessSelected');
  const allMode = field('CompanyAccessAll');
  const search = field('CompanySearch');
  const list = field('CompanyOptions');
  const pageSize = 40;
  let page = 1;
  let original = { companyAccessMode: 'selected', companyCnpjs: [] };
  let selected = new Set();

  function countSelected() {
    field('CompanyCount').textContent = selected.size === 1 ? '1 selecionada' : selected.size + ' selecionadas';
  }

  function render() {
    const manual = !allMode.checked;
    field('ManualCompanies').hidden = !manual;
    if (!manual) return;
    const term = searchText(search.value.trim());
    const documentSearch = /^[\d./\s-]+$/.test(term) ? digits(term) : '';
    const matches = companies().filter(company => searchText(company.name || '').includes(term) ||
      (documentSearch && company.cnpj.includes(documentSearch)));
    const pages = Math.max(1, Math.ceil(matches.length / pageSize));
    page = Math.min(page, pages);
    const start = (page - 1) * pageSize;
    list.replaceChildren();
    for (const company of matches.slice(start, start + pageSize)) {
      const row = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.name = 'companyCnpjs';
      input.value = company.cnpj;
      input.checked = selected.has(company.cnpj);
      const name = document.createElement('span');
      name.textContent = company.name + ' · ' + formatCnpj(company.cnpj);
      row.append(input, name);
      list.append(row);
    }
    countSelected();
    const empty = field('NoCompanies');
    empty.hidden = matches.length > 0;
    empty.textContent = term ? 'Nenhuma empresa corresponde à busca.' : 'Nenhuma empresa disponível para seleção.';
    field('CompanyPager').hidden = pages < 2;
    field('CompanyPage').textContent = 'Página ' + page + ' de ' + pages;
    field('CompaniesPrev').disabled = page === 1;
    field('CompaniesNext').disabled = page >= pages;
  }

  function reset(user) {
    original = { companyAccessMode: user?.companyAccessMode === 'all' ? 'all' : 'selected', companyCnpjs: [...(user?.companyCnpjs || [])] };
    selected = new Set(original.companyCnpjs);
    allMode.checked = original.companyAccessMode === 'all';
    selectedMode.checked = !allMode.checked;
    search.value = '';
    page = 1;
    render();
  }

  function value() {
    return { companyAccessMode: allMode.checked ? 'all' : 'selected', companyCnpjs: [...selected] };
  }

  function changes() {
    const current = value();
    const fields = {};
    if (current.companyAccessMode !== original.companyAccessMode) fields.companyAccessMode = current.companyAccessMode;
    if (selected.size !== original.companyCnpjs.length || original.companyCnpjs.some(cnpj => !selected.has(cnpj))) fields.companyCnpjs = current.companyCnpjs;
    if ('companyAccessMode' in fields || 'companyCnpjs' in fields) fields.expectedCompanyAccess = original;
    return fields;
  }

  selectedMode.addEventListener('change', render);
  allMode.addEventListener('change', render);
  function goToPage(nextPage) {
    page = Math.max(1, nextPage);
    list.scrollTop = 0;
    render();
  }
  search.addEventListener('input', () => goToPage(1));
  list.addEventListener('change', event => {
    const input = event.target;
    if (input?.name !== 'companyCnpjs') return;
    if (input.checked) selected.add(input.value);
    else selected.delete(input.value);
    countSelected();
  });
  field('CompaniesPrev').addEventListener('click', () => goToPage(page - 1));
  field('CompaniesNext').addEventListener('click', () => goToPage(page + 1));
  return { reset, render, value, changes };
}

export function mountUserWizard({ request, renderGrants, readGrants, portfolio, onCreated }) {
  const id = value => document.getElementById(value);
  const dialog = id('userWizardDialog');
  const form = id('userWizardForm');
  const content = form.querySelector('.user-wizard-content');
  const panels = [...content.querySelectorAll('.user-wizard-step')];
  const indicators = [...form.querySelectorAll('.user-wizard-steps li')];
  const primary = id('userWizardContinue');
  const back = id('userWizardBack');
  const error = id('newUserError');
  const fields = Object.fromEntries(['FirstName', 'LastName', 'Cpf', 'BirthDate', 'AdmissionDate', 'Email', 'Phone', 'HasChildren', 'ChildrenCount', 'Cep', 'Street', 'Neighborhood', 'AddressNumber', 'Role', 'Username', 'AccessEmail', 'Password'].map(name => [name, id(`newUser${name}`)]));
  const cepStatus = id('newUserCepStatus');
  const cepButton = id('newUserSearchCep');
  const accessPending = id('newUserAccessPending');
  const addressFields = [['street', fields.Street], ['neighborhood', fields.Neighborhood]];
  let step = 0, saving = false, cepRequest = 0, resolvedCep = '', editedAccessEmail = false;
  let filledAddress = new Map();

  function showError(message = '') {
    error.textContent = message;
    error.hidden = !message;
  }

  function showStep(index, focusHeading = true) {
    step = index;
    panels.forEach((panel, i) => { panel.hidden = i !== step; });
    indicators.forEach((indicator, i) => {
      if (i === step) indicator.setAttribute('aria-current', 'step');
      else indicator.removeAttribute('aria-current');
      indicator.classList.toggle('step-complete', i < step);
    });
    if (step === 3) {
      const parts = [fields.FirstName.value, fields.LastName.value].map(usernamePart);
      fields.Username.value = parts.every(Boolean) ? parts.join('.') : '';
      if (!editedAccessEmail) fields.AccessEmail.value = fields.Email.value.trim().toLowerCase();
      updateAccessState();
    } else primary.textContent = 'Continuar';
    back.hidden = step === 0;
    content.scrollTop = 0;
    showError();
    if (focusHeading) panels[step].querySelector('h3').focus({ preventScroll: true });
  }

  function updateChildren() {
    const hasChildren = fields.HasChildren.value === 'yes';
    id('newUserChildrenRow').hidden = !hasChildren;
    fields.ChildrenCount.disabled = !hasChildren;
  }

  function updateAccessState() {
    if (step !== 3) return;
    const canSignIn = fields.Password.value.length >= 12 && Boolean(fields.Username.value || fields.AccessEmail.value.trim());
    accessPending.hidden = canSignIn;
    primary.textContent = saving ? 'Salvando…' : canSignIn ? 'Criar acesso' : 'Salvar cadastro';
  }

  function updateRole() {
    const administrator = fields.Role.value === 'admin';
    id('newUserRoleNote').hidden = !administrator;
    showRoleGrantOptions(id('newUserGrantOptions'), administrator);
    id('newUserPortfolioNote').hidden = !administrator;
    id('newUserPortfolio').hidden = administrator;
  }

  async function lookupCep() {
    const cep = digits(fields.Cep.value);
    if (cep.length !== 8) {
      fields.Cep.setCustomValidity('Digite os 8 dígitos do CEP.');
      fields.Cep.reportValidity();
      return;
    }
    const current = ++cepRequest;
    const beforeLookup = new Map(addressFields.map(([, input]) => [input, input.value]));
    cepStatus.textContent = 'Consultando CEP…';
    cepButton.disabled = true;
    try {
      const address = await request(`/cep?cep=${cep}`);
      if (current !== cepRequest || !dialog.open) return;
      resolvedCep = cep;
      for (const [key, input] of addressFields) {
        if (address[key] && input.value === beforeLookup.get(input) && (!input.value || input.value === filledAddress.get(input))) {
          input.value = address[key];
          filledAddress.set(input, input.value);
        }
      }
      cepStatus.textContent = address.street && address.neighborhood ? 'CEP localizado.' : 'CEP localizado. Complete o endereço manualmente.';
    } catch (failure) {
      if (current !== cepRequest || !dialog.open) return;
      cepStatus.textContent = failure.status === 404 ? 'CEP não localizado. Preencha o endereço manualmente.' : 'Consulta indisponível. Preencha o endereço manualmente.';
    } finally {
      if (current === cepRequest) cepButton.disabled = false;
    }
  }

  function checkStep() {
    if (step === 0) {
      fields.Cpf.setCustomValidity(!fields.Cpf.value || cpfIsValid(fields.Cpf.value) ? '' : 'Informe um CPF válido.');
      const phone = fields.Phone.value.trim().replace(/[().\s-]/g, '');
      fields.Phone.setCustomValidity(!fields.Phone.value.trim() || /^(?:\+?55)?[1-9]\d{9,10}$/.test(phone) ? '' : 'Informe um telefone com DDD.');
      fields.Cep.setCustomValidity(!fields.Cep.value || digits(fields.Cep.value).length === 8 ? '' : 'Digite os 8 dígitos do CEP.');
      fields.Street.setCustomValidity(fields.Street.value.trim().length === 1 ? 'Informe um logradouro com pelo menos 2 caracteres.' : '');
    }
    if (step === 3) fields.Password.setCustomValidity(fields.Password.value && fields.Password.value.length < 12 ? 'Digite pelo menos 12 caracteres.' : '');
    for (const input of panels[step].querySelectorAll('input, select')) {
      if (input.willValidate && !input.reportValidity()) return false;
    }
    return true;
  }

  function buildProfile() {
    const includeProvided = entries => Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== '' && value !== undefined));
    const children = fields.HasChildren.value;
    const address = includeProvided({ cep: digits(fields.Cep.value), street: fields.Street.value.trim(), neighborhood: fields.Neighborhood.value.trim(), number: fields.AddressNumber.value.trim() });
    return includeProvided({
      firstName: fields.FirstName.value.trim(), lastName: fields.LastName.value.trim(), cpf: digits(fields.Cpf.value),
      birthDate: fields.BirthDate.value, admissionDate: fields.AdmissionDate.value, email: fields.Email.value.trim(), phone: digits(fields.Phone.value),
      hasChildren: children ? children === 'yes' : undefined,
      childrenCount: children === 'yes' && fields.ChildrenCount.value ? Number(fields.ChildrenCount.value) : undefined,
      address: Object.keys(address).length ? address : undefined,
    });
  }

  function toggleSaving(busy) {
    saving = busy;
    for (const button of [primary, back, ...form.querySelectorAll('[data-wizard-dismiss]')]) button.disabled = busy;
    updateAccessState();
  }

  async function submit(event) {
    event.preventDefault();
    if (saving || !checkStep()) return;
    if (step < 3) return showStep(step + 1);
    const profile = buildProfile();
    const role = fields.Role.value;
    const selections = readGrants(id('newUserGrantOptions'));
    const moduleGrants = role === 'admin'
      ? (selections.diretoria ? { diretoria: selections.diretoria } : {})
      : selections;
    const companyAccess = role === 'admin' ? {} : portfolio.value();
    showError();
    toggleSaving(true);
    let created;
    const email = fields.AccessEmail.value.trim().toLowerCase();
    const password = fields.Password.value;
    const body = { ...(email ? { email } : {}), ...(password ? { password } : {}), role, ...companyAccess, moduleGrants, resourceGrants: readResourceGrants(id('newUserResourceGrantOptions')), profile };
    try { created = await request('/users', { method: 'POST', body }); }
    catch (failure) { showError(failure.message); }
    finally { toggleSaving(false); }
    if (created) {
      dialog.close();
      onCreated(created.user);
    }
  }

  fields.HasChildren.addEventListener('change', updateChildren);
  fields.Role.addEventListener('change', updateRole);
  fields.AccessEmail.addEventListener('input', () => { editedAccessEmail = true; updateAccessState(); });
  fields.Password.addEventListener('input', updateAccessState);
  fields.Cpf.addEventListener('input', () => { fields.Cpf.value = formatCpf(fields.Cpf.value); });
  fields.Cep.addEventListener('input', () => {
    fields.Cep.value = formatCep(fields.Cep.value);
    if (resolvedCep && digits(fields.Cep.value) === resolvedCep) return;
    cepRequest++;
    cepStatus.textContent = '';
    cepButton.disabled = false;
    for (const [, input] of addressFields) if (input.value === filledAddress.get(input)) input.value = '';
    filledAddress = new Map();
    resolvedCep = '';
    if (digits(fields.Cep.value).length === 8) void lookupCep();
  });
  cepButton.addEventListener('click', () => void lookupCep());
  for (const input of Object.values(fields)) input.addEventListener('input', () => input.setCustomValidity(''));
  back.addEventListener('click', () => showStep(step - 1));
  form.addEventListener('submit', submit);
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    cepRequest++;
    resolvedCep = '';
    editedAccessEmail = false;
    filledAddress.clear();
    form.reset();
    for (const input of Object.values(fields)) input.setCustomValidity('');
    cepStatus.textContent = '';
    cepButton.disabled = false;
  });

  return function open() {
    const today = latestAdmissionDate();
    fields.BirthDate.min = '1900-01-01';
    fields.BirthDate.max = latestBirthDate(today);
    fields.AdmissionDate.max = today;
    renderGrants(id('newUserGrantOptions'));
    renderResourceGrants(id('newUserResourceGrantOptions'));
    portfolio.reset();
    updateChildren();
    updateRole();
    showStep(0, false);
    dialog.showModal();
    fields.FirstName.focus();
  };
}
