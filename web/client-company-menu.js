import { clientProfileInitials } from './client-navigation.js';

const COMPANY_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PHOTO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const plain = value => String(value ?? '').trim();
const searchText = value => plain(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.readAsDataURL(file);
  });
}

export function mountClientCompanyPhoto({
  documentRef = document, request, getSession, isActive,
  getHeaders = () => ({}), resourceUrl = path => path, fetchImpl = fetch,
  readFile = readImage, objectUrls = URL, onBusyChange,
} = {}) {
  const $ = id => documentRef.getElementById(id);
  const trigger = $('clientUploadPhoto'), input = $('clientPhotoFile'), remove = $('clientRemovePhoto');
  const pictures = [$('clientProfilePhoto'), $('clientCompanyPhoto')];
  const initials = [$('clientProfileInitials'), $('clientCompanyInitials')];
  let revision = 0, imageUrl = null, busy = false, stopped = false, loading = null, lastBusy = null;
  const current = id => !stopped && isActive() && getSession()?.client?.id === id;
  const editable = () => !stopped && isActive() && Boolean(getSession()?.client) && !getSession()?.assisted && !getSession()?.mustChangePassword;
  function status(message) { $('clientPhotoStatus').textContent = message; $('clientPhotoStatus').hidden = !message; }
  function sync() {
    const canEdit = editable();
    for (const item of initials) item.textContent = clientProfileInitials(getSession()?.client?.name);
    trigger.disabled = busy || !canEdit;
    trigger.setAttribute('aria-busy', String(busy));
    trigger.setAttribute('aria-label', canEdit ? 'Alterar foto da empresa' : 'Foto da empresa');
    trigger.title = canEdit ? 'Alterar foto da empresa' : 'Foto da empresa';
    input.disabled = busy || !canEdit;
    remove.disabled = busy || !canEdit;
    remove.hidden = !imageUrl || !canEdit;
    $('clientPhotoActions').hidden = !canEdit;
    if (lastBusy !== busy) { lastBusy = busy; onBusyChange?.(busy); }
  }
  function reset() {
    revision++; loading?.abort(); loading = null;
    status('');
    if (imageUrl) objectUrls.revokeObjectURL(imageUrl);
    imageUrl = null;
    for (const picture of pictures) { picture.hidden = true; picture.removeAttribute('src'); }
    for (const item of initials) item.hidden = false;
    sync();
  }
  async function load() {
    reset();
    const companyId = getSession()?.client?.id, generation = revision;
    if (!current(companyId) || !companyId || getSession()?.mustChangePassword) return;
    const controller = new AbortController(); loading = controller;
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetchImpl(resourceUrl('/v1/client/avatar'), {
        method:'GET', credentials:'same-origin', redirect:'error', cache:'no-store',
        headers:getHeaders(), signal:controller.signal,
      });
      if (!response.ok || !PHOTO_TYPES.has(response.headers.get('content-type')?.split(';')[0].trim())) return;
      const blob = await response.blob();
      if (generation !== revision || !current(companyId)) return;
      imageUrl = objectUrls.createObjectURL(blob);
      for (const picture of pictures) { picture.src = imageUrl; picture.hidden = false; }
      for (const item of initials) item.hidden = true;
      sync();
    } catch { /* A foto nunca bloqueia o carregamento independente do aplicativo. */ }
    finally { clearTimeout(timer); if (loading === controller) loading = null; }
  }
  function restoreFocus(companyId) {
    if (current(companyId) && !$('clientProfileMenu').hidden) trigger.focus();
  }
  function choose() { if (editable() && !busy) input.click(); }
  async function upload(event) {
    const file = event.currentTarget.files?.[0];
    if (!file || !editable() || busy) return;
    if (!PHOTO_TYPES.has(file.type) || file.size === 0 || file.size > 512 * 1024) {
      status('Escolha uma imagem PNG, JPG ou WebP de até 512 KB.'); input.value = ''; return;
    }
    const companyId = getSession().client.id;
    busy = true; sync(); status('Salvando foto da empresa…');
    try {
      const base64 = await readFile(file);
      if (!current(companyId) || !editable()) return;
      await request('avatar', { mimeType:file.type, base64 });
      if (!current(companyId)) return;
      await load();
      if (current(companyId)) status('Foto atualizada com sucesso.');
    } catch (error) { if (current(companyId)) status(error.message || 'Não foi possível salvar a foto.'); }
    finally { busy = false; input.value = ''; sync(); restoreFocus(companyId); }
  }
  async function removePhoto() {
    if (!editable() || busy || !imageUrl) return;
    const companyId = getSession().client.id;
    busy = true; sync(); status('Removendo foto…');
    try {
      await request('avatar', undefined, 'DELETE');
      if (!current(companyId)) return;
      reset(); status('Foto removida. As iniciais da empresa serão exibidas.');
    } catch (error) { if (current(companyId)) status(error.message || 'Não foi possível remover a foto.'); }
    finally { busy = false; sync(); restoreFocus(companyId); }
  }
  trigger.addEventListener('click', choose);
  input.addEventListener('change', upload);
  remove.addEventListener('click', removePhoto);
  sync();
  return { sync, load, reset, isBusy:() => busy, dispose() {
    stopped = true; reset(); trigger.removeEventListener('click', choose);
    input.removeEventListener('change', upload); remove.removeEventListener('click', removePhoto);
  } };
}

export function authorizedClientCompanies(data, expectedCompanyId) {
  if (!COMPANY_ID.test(data?.principal?.id || '') || !Array.isArray(data?.companies)
    || data.currentCompanyId !== expectedCompanyId) throw new Error('Não foi possível validar as empresas disponíveis. Atualize a lista.');
  const seen = new Set();
  const companies = data.companies.map(item => {
    if (!COMPANY_ID.test(item?.id || '') || seen.has(item.id) || !['principal','branch'].includes(item.relationship)) {
      throw new Error('A lista de empresas está inconsistente. Atualize para continuar.');
    }
    seen.add(item.id);
    return { id:item.id, name:plain(item.name) || 'Empresa', code:plain(item.code), document:plain(item.document), relationship:item.relationship, current:item.id === expectedCompanyId };
  });
  if (!seen.has(expectedCompanyId) || !seen.has(data.principal.id)) throw new Error('A empresa atual não está disponível nesta lista.');
  return { principal:{ id:data.principal.id, name:plain(data.principal.name) || 'Empresa' }, companies };
}

export function clientCompanyDestination(data, targetId, { administrative = false, principalId } = {}) {
  if (!COMPANY_ID.test(targetId || '') || data?.client?.id !== targetId || data?.assisted === true
    || data?.mustChangePassword === true || typeof data?.csrfToken !== 'string' || !data.csrfToken) {
    throw new Error('Não foi possível confirmar o acesso à empresa selecionada.');
  }
  if (administrative) {
    const expected = '/cliente?admin=1&empresa=' + targetId;
    if (data.administrative !== true || data.portalUrl !== expected) throw new Error('O contexto administrativo recebido não corresponde à empresa selecionada.');
    return expected;
  }
  if (data.administrative === true || data.companyContext?.principalId !== principalId) throw new Error('O acesso recebido não pertence ao vínculo autorizado.');
  return targetId === principalId ? '/cliente#inicio' : '/cliente?empresa=' + targetId + '#inicio';
}

export function mountClientBranches({
  documentRef = document, request, getSession, isActive, isBlocked = () => false,
  beforeOpen, onError, navigate = url => window.location.assign(url),
} = {}) {
  const $ = id => documentRef.getElementById(id);
  const dialog = $('clientBranchesDialog'), list = $('clientBranchesList'), search = $('clientBranchesSearch');
  const closeButton = $('clientBranchesClose'), retry = $('clientBranchesRetry'), status = $('clientBranchesStatus');
  let revision = 0, switching = false, records = null;
  const current = version => version === revision && dialog.open && isActive();
  // A lista recém-validada reflete vínculos adicionados ou removidos depois do login.
  const canSwitch = () => isActive() && !getSession()?.assisted && records?.companies.length > 1;
  const node = (tag, text, className) => { const item = documentRef.createElement(tag); item.textContent = text || ''; item.className = className || ''; return item; };
  function message(value) { status.textContent = value; status.hidden = !value; }
  function controls() {
    closeButton.disabled = switching; search.disabled = switching; retry.disabled = switching;
    dialog.setAttribute('aria-busy', String(switching));
    for (const button of list.querySelectorAll('button')) button.disabled = switching || button.dataset.current === 'true' || !canSwitch();
  }
  async function select(company, version) {
    if (!current(version) || switching || !canSwitch() || company.current || isBlocked()) return;
    switching = true; controls(); message('Abrindo ' + company.name + '…');
    const principalId = records.principal.id, administrative = getSession()?.administrative === true;
    try {
      const reply = await request('companies/context', { companyId:company.id });
      if (!current(version)) return;
      const destination = clientCompanyDestination(reply, company.id, { administrative, principalId });
      navigate(destination);
    } catch (error) {
      if (!current(version)) return;
      switching = false; controls(); message(error.message || 'Não foi possível trocar de empresa. Tente novamente.');
      onError?.(error);
    }
  }
  function render() {
    if (!records) return;
    const version = revision, query = searchText(search.value);
    const matches = records.companies.filter(company => searchText([company.name,company.code,company.document].join(' ')).includes(query));
    list.replaceChildren();
    for (const company of matches) {
      const button = node('button', '', 'client-branch-option'); button.type = 'button';
      button.dataset.current = String(company.current);
      button.setAttribute('aria-label', (company.current ? 'Empresa atual: ' : 'Acessar ' + (company.relationship === 'principal' ? 'matriz: ' : 'filial: ')) + company.name);
      if (company.current) button.setAttribute('aria-current', 'true');
      const mark = node('span', '', 'client-branch-symbol'), glyph = node('i', '', 'bi bi-buildings'); glyph.setAttribute('aria-hidden', 'true'); mark.append(glyph);
      const copy = node('span', '', 'client-branch-copy');
      copy.append(node('strong', company.name), node('small', [company.code && 'Código ' + company.code,company.document].filter(Boolean).join(' · ')));
      const badge = node('span', company.current ? 'Atual' : company.relationship === 'principal' ? 'Matriz' : 'Filial', 'client-branch-badge');
      copy.append(node('small', company.relationship === 'principal' ? 'Matriz / empresa principal' : 'Filial autorizada'));
      button.append(mark,copy,badge); button.addEventListener('click', () => select(company, version)); list.append(button);
    }
    if (!matches.length) list.append(node('p', 'Nenhuma empresa encontrada para esta busca.', 'client-branches-empty'));
    controls();
  }
  async function load() {
    if (switching || !isActive()) return;
    const version = ++revision, companyId = getSession()?.client?.id;
    records = null; search.value = ''; retry.hidden = true; list.replaceChildren();
    $('clientBranchesSearchField').hidden = true; message('Consultando empresas autorizadas…');
    try {
      const data = await request('companies');
      if (!current(version) || getSession()?.client?.id !== companyId) return;
      records = authorizedClientCompanies(data, companyId);
      $('clientBranchesSearchField').hidden = records.companies.length < 5;
      $('clientBranchesDescription').textContent = getSession()?.assisted
        ? 'O acesso assistido permite consultar somente a empresa atual.'
        : 'Selecione uma empresa autorizada. O aplicativo exibe uma empresa por vez.';
      render();
      message(records.companies.length === 1 ? 'Nenhuma filial está vinculada a este acesso.' : 'Os serviços e documentos acompanham a empresa selecionada.');
    } catch (error) {
      if (!current(version)) return;
      message(error.message || 'Não foi possível consultar as empresas.'); retry.hidden = false; onError?.(error);
    }
  }
  async function open() {
    if (!isActive() || switching || isBlocked()) return;
    beforeOpen?.(); if (!dialog.open) dialog.showModal(); await load();
  }
  function close() { if (!switching && dialog.open) dialog.close(); }
  closeButton.addEventListener('click', close);
  retry.addEventListener('click', load);
  search.addEventListener('input', render);
  dialog.addEventListener('cancel', event => { if (switching) event.preventDefault(); });
  dialog.addEventListener('close', () => { revision++; records = null; switching = false; controls(); if (isActive()) $('clientProfileTrigger').focus(); });
  return { open, isBusy:() => switching, reset() { revision++; switching = false; records = null; if (dialog.open) dialog.close(); controls(); } };
}
