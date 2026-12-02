const byId = id => document.getElementById(id);
const accessKey = 'tributo.localPanelAccess';
let access = '';
const supplied = new URLSearchParams(location.hash.slice(1)).get('access');
if (location.hash) history.replaceState(null, '', location.pathname);
try {
  access = supplied ?? sessionStorage.getItem(accessKey) ?? '';
  if (supplied && /^[\w-]{43}$/.test(supplied)) sessionStorage.setItem(accessKey, supplied);
} catch {
  access = supplied || '';
}

let config;
let refreshPending = false;
let actionPending = false;
let formVersion = 0;
let lastRead;
const formatDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const formatClock = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function dateText(raw) {
  const time = typeof raw === 'string' ? Date.parse(raw) : NaN;
  return Number.isFinite(time) ? formatDate.format(time) : 'Aguardando confirmação';
}

function connectionNotice(message, retry = false) {
  byId('connectionNotice').hidden = !message;
  byId('connectionMessage').textContent = message;
  byId('retry').hidden = !retry;
}

function requireLauncher() {
  access = '';
  try { sessionStorage.removeItem(accessKey); } catch {}
  config = undefined;
  clearXmlSearch();
  byId('workspace').hidden = true;
  byId('centralLink').hidden = true;
  byId('token').value = '';
  byId('identity').textContent = 'Acesso local ao agente';
  connectionNotice('Abra Iniciar.cmd na pasta deste agente para acessar o painel desta instalação.');
}

async function request(path, body, signal, asXml = false) {
  let response;
  try {
    response = await fetch('/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + access, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
    });
  } catch {
    throw new Error('O agente local não respondeu. Confira se ele continua em execução neste computador.');
  }
  if (response.status === 401) {
    requireLauncher();
    throw new Error('O acesso ao painel expirou. Abra Iniciar.cmd novamente.');
  }
  if (asXml && response.ok) {
    if (!/^application\/xml(?:;|$)/i.test(response.headers.get('Content-Type') || '')) {
      throw new Error('O arquivo recebido tem um formato inesperado.');
    }
    return response.blob();
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || typeof data !== 'object') {
    throw new Error(typeof data?.error === 'string' ? data.error : 'O agente não conseguiu concluir a operação.');
  }
  return data;
}

function centralLinks(raw) {
  let target;
  try {
    target = new URL(raw);
    const localHttp = target.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
    if (!(target.protocol === 'https:' || localHttp) || target.username || target.password) target = undefined;
  } catch { target = undefined; }
  for (const id of ['centralLink', 'manageLink']) {
    const anchor = byId(id);
    anchor.hidden = !target;
    if (target) anchor.href = id === 'centralLink' ? target.href : new URL('/setor/tecnologia?painel=agentes-gerenciar', target.origin).href;
    else anchor.removeAttribute('href');
  }
}

function sameOrigin() {
  try { return new URL(byId('origin').value.trim()).origin === new URL(config.origin).origin; }
  catch { return false; }
}

function updateTokenField() {
  const token = byId('token');
  const disabled = config.profile === 'desktop' && byId('withoutToken').checked;
  token.disabled = disabled || config.tokenLocked;
  if (token.disabled) token.value = '';
  const retained = config.hasToken && sameOrigin();
  token.required = !token.disabled && !retained;
  token.placeholder = retained && !disabled ? 'Credencial já configurada' : '';
  byId('tokenHelp').textContent = disabled ? 'A conexão local está configurada sem TokenApi.'
    : config.tokenLocked ? 'O agente usa a credencial definida no ambiente desta conta.'
    : retained ? 'Deixe em branco para manter a credencial salva neste endereço. Para atualizá-la, digite a nova.'
    : 'Informe a credencial de acesso deste endereço.';
}

const profiles = {
  desktop: {
    name: 'Desktop · nWeb', description: 'Conecte o agente ao nWeb para a coleta de documentos fiscais.',
    originLabel: 'Endereço do nWeb', originHelp: 'Use o endereço e a porta do nWeb desta instalação.', tokenLabel: 'TokenApi do Questor',
  },
  zen: {
    name: 'Novo ZEN', description: 'Conecte o agente à API do Novo ZEN para conferir o cadastro das empresas.',
    originLabel: 'Origem da API do Novo ZEN', originHelp: 'Use a origem HTTPS da API, sem o caminho /empresa/inicio.', tokenLabel: 'Token de acesso (JWT)',
  },
  zen_legacy: {
    name: 'Questor ZEN antigo', description: 'Confira cadastros no CRM e colete as notas fiscais dos modelos vinculados no Q-Drive do escritório.',
    originLabel: 'Endereço HTTPS do escritório', originHelp: 'Informe a origem do ZEN antigo, até o domínio e sem o caminho /empresa/inicio.', tokenLabel: 'Token API Questor Zen',
  },
};

function fillConfig(data) {
  if (!Object.prototype.hasOwnProperty.call(profiles, data.profile)) throw new Error('Perfil do agente desconhecido. Confira o pacote baixado no TRIBUTO.');
  const profile = profiles[data.profile];
  const desktop = data.profile === 'desktop';
  config = { profile: data.profile, origin: data.origin || '', hasToken: data.hasToken === true, tokenLocked: data.tokenLocked === true };
  byId('identity').textContent = [data.name || 'Agente ' + profile.name, data.version].filter(Boolean).join(' · ');
  byId('profile').textContent = profile.name;
  byId('sourceDescription').textContent = profile.description;
  byId('originLabel').textContent = profile.originLabel;
  byId('origin').value = config.origin;
  byId('origin').placeholder = desktop ? 'http://127.0.0.1:8080' : 'https://…';
  byId('origin').readOnly = data.originLocked === true;
  byId('originHelp').textContent = data.originLocked ? 'O endereço foi definido no ambiente desta conta.' : profile.originHelp;
  byId('tokenLabel').textContent = profile.tokenLabel;
  byId('legacyTokenHint').hidden = data.profile !== 'zen_legacy';
  byId('testConnection').textContent = data.profile === 'zen_legacy' ? 'Testar cadastro por CNPJ' : 'Testar conexão';
  byId('cnpjHelp').textContent = data.profile === 'zen_legacy'
    ? 'O teste consulta o cadastro no CRM. A leitura das notas do Q-Drive segue os horários definidos no TRIBUTO.'
    : 'Informe uma empresa autorizada para testar a consulta cadastral no ' + profile.name + '.';
  byId('token').value = '';
  byId('token').maxLength = data.profile === 'zen' ? 16384 : 2048;
  byId('desktopAdvanced').hidden = !desktop;
  byId('zenTestField').hidden = desktop;
  if (desktop) {
    byId('queries').value = JSON.stringify(data.queries || [], null, 2);
    byId('withoutToken').checked = data.tokenRequired === false;
    byId('withoutToken').disabled = data.authModeLocked ?? config.tokenLocked;
    byId('allowPrivateHttp').checked = data.allowPrivateHttp === true;
  }
  updateTokenField();
  centralLinks(data.centralUrl);
  byId('workspace').hidden = false;
}

const centralStates = {
  connecting: ['Conectando', 'warn', 'Aguardando a primeira confirmação da Central.'],
  online: ['Online', 'ok', 'A Central confirmou a comunicação do agente.'],
  offline: ['Sem conexão', 'warn', 'Aguardando uma nova confirmação do TRIBUTO.'],
  revoked: ['Acesso revogado', 'error', 'A Central revogou o acesso desta instalação.'],
  activation_error: ['Falha na ativação', 'error', 'Confira a validade do pacote em Tecnologia → Agentes.'],
};

function showStatus(label, tone, detail) {
  byId('centralStatus').textContent = label;
  byId('centralStatus').dataset.tone = tone;
  byId('centralDetail').textContent = detail;
}

function updateMonitor(data) {
  const state = Object.prototype.hasOwnProperty.call(centralStates, data.centralStatus) ? centralStates[data.centralStatus] : ['Aguardando', 'neutral', 'Situação ainda não confirmada.'];
  const terminal = ['revoked', 'activation_error'].includes(data.centralStatus);
  const recovery = terminal ? ' Para usar um novo pacote, encerre o agente com Ctrl+C na janela onde ele iniciou ou encerre sua tarefa Maximum TRIBUTO no Agendador do Windows. Depois, abra Iniciar.cmd no novo pacote.' : '';
  showStatus(state[0], state[1], state[2] + recovery);
  byId('lastHeartbeat').textContent = dateText(data.lastHeartbeat);
  byId('lastQuery').textContent = dateText(data.lastQuery);
  const result = data.lastQuery && ({ success: 'Consulta concluída', error: 'Consulta com erro' })[data.lastQueryStatus];
  byId('queryResult').hidden = !result;
  byId('queryResult').textContent = result || '';
  const count = data.authorizedJobs;
  byId('jobs').textContent = Number.isInteger(count) && count >= 0 ? count + (count === 1 ? ' vínculo autorizado' : ' vínculos autorizados') : 'Aguardando sincronização';
  byId('jobsHelp').hidden = count !== 0;
  const legacy = data.profile === 'zen_legacy';
  byId('fiscalLastMetric').hidden = byId('fiscalJobs').hidden = !legacy;
  byId('xmlArchive').hidden = !legacy || !data.xmlArchivePath;
  byId('xmlBrowser').hidden = byId('xmlArchive').hidden || terminal;
  if (byId('xmlBrowser').hidden && xmlOperation) clearXmlSearch();
  byId('fiscalJobsHelp').hidden = !legacy || data.authorizedFiscalJobs !== 0;
  if (legacy) {
    const fiscal = data.authorizedFiscalJobs;
    const registrations = data.authorizedRegistrationJobs;
    const modelCount = Number.isInteger(fiscal) ? fiscal + (fiscal === 1 ? ' vínculo fiscal' : ' vínculos fiscais') : 'Aguardando vínculos fiscais';
    const registrationCount = Number.isInteger(registrations) ? registrations + (registrations === 1 ? ' cadastro' : ' cadastros') : 'aguardando cadastros';
    byId('fiscalJobs').textContent = modelCount + ' · ' + registrationCount;
    byId('fiscalLast').textContent = dateText(data.lastFiscalQuery);
    const fiscalResult = data.lastFiscalQuery && ({ success: 'Consulta fiscal concluída', error: 'Consulta fiscal com erro' })[data.lastFiscalQueryStatus];
    byId('fiscalResult').textContent = fiscalResult || '';
    byId('fiscalResult').hidden = !fiscalResult;
    const archive = byId('xmlArchivePath');
    if (archive.value !== (data.xmlArchivePath || '')) archive.value = data.xmlArchivePath || '';
  }
  lastRead = Date.now();
  byId('updatedAt').textContent = 'Atualizado às ' + formatClock.format(lastRead);
}

async function refresh(reloadForm = false) {
  if (!access || refreshPending) return;
  const version = formVersion;
  refreshPending = true;
  byId('refresh').disabled = byId('retry').disabled = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const data = await request('state', undefined, controller.signal);
    if (version !== formVersion) return;
    if (!config || reloadForm) fillConfig(data);
    updateMonitor(data);
    connectionNotice('');
  } catch (error) {
    if (!access || version !== formVersion) return;
    showStatus('Sem atualização', 'warn', 'O painel perdeu contato com o agente local. Os horários exibidos correspondem à última leitura.');
    if (lastRead) byId('updatedAt').textContent = 'Última leitura às ' + formatClock.format(lastRead);
    else byId('identity').textContent = 'Aguardando o agente deste computador';
    connectionNotice(error.message, true);
  } finally {
    clearTimeout(timer);
    refreshPending = false;
    byId('refresh').disabled = byId('retry').disabled = false;
  }
}

function feedback(message, tone) {
  byId('feedback').hidden = !message;
  byId('feedback').textContent = message;
  byId('feedback').dataset.tone = tone;
}

function reportField(field, message) {
  field.closest('#desktopAdvanced')?.setAttribute('open', '');
  field.setCustomValidity(message);
  field.reportValidity();
  field.focus();
  throw new Error(message);
}

function payload(test) {
  const originField = byId('origin');
  const origin = originField.value.trim();
  let addr;
  try { addr = new URL(origin); } catch {}
  if (!addr || !['https:', 'http:'].includes(addr.protocol) || addr.username || addr.password ||
      !['/', ''].includes(addr.pathname) || addr.search || addr.hash) {
    reportField(originField, 'Informe apenas o endereço da origem e a porta, sem caminho, parâmetros ou credenciais.');
  }
  if (config.profile !== 'desktop' && addr.protocol !== 'https:') {
    reportField(originField, 'Informe o endereço HTTPS da instalação do ' + profiles[config.profile].name + '.');
  }
  const data = { origin };
  if (!byId('token').disabled && byId('token').value.trim()) data.token = byId('token').value.trim();
  if (config.profile === 'desktop') {
    const queries = byId('queries');
    try { data.queries = JSON.parse(queries.value.trim() || '[]'); } catch {}
    if (!Array.isArray(data.queries)) reportField(queries, 'Informe uma lista JSON válida de consultas. Use [] para começar sem mapeamentos.');
    data.allowPrivateHttp = byId('allowPrivateHttp').checked;
    data.tokenRequired = !byId('withoutToken').checked;
  } else if (test) {
    const cnpj = byId('testCnpj');
    const value = cnpj.value.trim();
    if (!/^(\d{14}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/.test(value)) {
      reportField(cnpj, 'Para testar a consulta, informe os 14 dígitos de um CNPJ autorizado.');
    }
    data.cnpj = value.replace(/\D/g, '');
  }
  return data;
}

function showCatalog(result) {
  const list = byId('catalogItems');
  list.textContent = '';
  const entries = Array.isArray(result.actions) ? result.actions : [];
  byId('catalog').open = false;
  byId('catalog').hidden = !entries.length;
  if (!entries.length) return;
  byId('catalogTitle').textContent = 'Rotinas disponíveis no nWeb (' + entries.length + ')';
  for (const entry of entries) {
    const item = document.createElement('li');
    item.textContent = entry.label && entry.label !== entry.name ? entry.name + ' — ' + entry.label : entry.name;
    list.append(item);
  }
}

async function perform(test) {
  if (!access || !config || actionPending) return;
  byId('testCnpj').setCustomValidity('');
  if (!byId('configForm').reportValidity()) return;
  let body;
  try { body = payload(test); } catch (error) { feedback(error.message, 'error'); return; }
  formVersion++;
  actionPending = true;
  byId('editor').disabled = true;
  byId('configForm').setAttribute('aria-busy', 'true');
  byId('catalog').hidden = true;
  feedback(test ? 'Testando a conexão com o Questor…' : 'Salvando a configuração neste computador…', 'neutral');
  try {
    const result = await request(test ? 'test' : 'save', body);
    if (test) {
      if (config.profile === 'desktop') showCatalog(result);
    } else {
      byId('token').value = '';
      clearXmlSearch();
      config.origin = body.origin;
      config.hasToken = body.tokenRequired !== false;
      updateTokenField();
      try {
        const data = await request('state');
        fillConfig(data);
        updateMonitor(data);
        connectionNotice('');
      } catch (error) {
        if (!access) return;
        showStatus('Sem atualização', 'warn', 'Aguardando uma nova leitura da situação do agente.');
        connectionNotice(error.message, true);
      }
    }
    feedback(result.message || (test ? 'Teste concluído.' : 'Configuração salva.'), 'ok');
  } catch (error) {
    feedback(error.message, 'error');
  } finally {
    actionPending = false;
    byId('editor').disabled = false;
    byId('configForm').removeAttribute('aria-busy');
  }
}

let xmlOperation;
let xmlScope;
let xmlPage = 1;

function clearXmlSearch() {
  xmlOperation?.abort();
  xmlOperation = undefined;
  xmlScope = undefined;
  byId('xmlFiles').textContent = '';
  byId('xmlStatus').textContent = '';
  byId('xmlPager').hidden = true;
  if (byId('xmlView').open) byId('xmlView').close();
  byId('xmlText').textContent = '';
}

function archiveRow(item, scope) {
  const row = document.createElement('li');
  const info = document.createElement('div');
  info.className = 'xml-identity';
  info.textContent = item.number ? 'Nota nº ' + item.number : 'Arquivo XML';
  const detail = document.createElement('small');
  detail.textContent = item.documentKey || item.fileName;
  info.append(detail);
  row.append(info);
  for (const preview of [true, false]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = preview ? 'Ver XML' : 'Baixar XML';
    button.addEventListener('click', () => void openXml(scope, item, preview, button));
    row.append(button);
  }
  return row;
}

async function searchXml(scope, page) {
  clearXmlSearch();
  const controller = xmlOperation = new AbortController();
  const status = byId('xmlStatus');
  status.textContent = 'Consultando o acervo…';
  try {
    const result = await request('xml/list', { ...scope, page }, controller.signal);
    if (controller.signal.aborted) return;
    const rows = result.documents;
    xmlScope = scope;
    xmlPage = page;
    for (const item of rows) byId('xmlFiles').append(archiveRow(item, scope));
    status.textContent = rows.length ? (rows.length === 1 ? '1 arquivo disponível.' : rows.length + ' arquivos nesta página.')
      : 'Nenhum XML disponível nesta página para os filtros escolhidos.';
    if (result.unavailable > 0) status.textContent += ' O agente não conseguiu conferir ' + result.unavailable + (result.unavailable === 1 ? ' arquivo.' : ' arquivos.');
    byId('xmlPager').hidden = page === 1 && !result.hasMore;
    byId('xmlPage').textContent = 'Página ' + page;
    byId('xmlPrevious').disabled = page === 1;
    byId('xmlNext').disabled = !result.hasMore;
  } catch (error) {
    if (!controller.signal.aborted) status.textContent = error.message;
  }
}

async function xmlSnippet(blob) {
  const limit = 128 * 1024;
  const bytes = new Uint8Array(await blob.slice(0, limit).arrayBuffer());
  const prefix = new TextDecoder('latin1').decode(bytes.subarray(0, 256));
  let encoding = /^<\?xml\s[^?]*encoding=["']([a-z0-9._-]+)["']/i.exec(prefix)?.[1] || 'utf-8';
  if ((bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 60 && bytes[1] === 0)) encoding = 'utf-16le';
  if ((bytes[0] === 254 && bytes[1] === 255) || (bytes[0] === 0 && bytes[1] === 60)) encoding = 'utf-16be';
  let text;
  try { text = new TextDecoder(encoding).decode(bytes, { stream: blob.size > limit }); }
  catch { throw new Error('Codificação indisponível para visualização. Use Baixar XML para obter o original.'); }
  return blob.size > limit ? text + '\n\nPrévia parcial. Use Baixar XML para obter o arquivo completo.' : text;
}

async function openXml(scope, item, preview, button) {
  xmlOperation?.abort();
  const controller = xmlOperation = new AbortController();
  button.disabled = true;
  const status = byId('xmlStatus');
  status.textContent = 'Lendo o arquivo…';
  try {
    const blob = await request('xml/download', { ...scope, id: item.id }, controller.signal, true);
    if (controller.signal.aborted) return;
    if (preview) {
      const text = await xmlSnippet(blob);
      if (controller.signal.aborted) return;
      byId('xmlText').textContent = text;
      byId('xmlViewTitle').textContent = item.number ? 'XML da nota nº ' + item.number : 'XML da nota';
      byId('xmlView').showModal();
      status.textContent = '';
    } else {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = item.fileName || 'nota-fiscal.xml';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      status.textContent = 'Download do XML iniciado.';
    }
  } catch (error) {
    if (!controller.signal.aborted) status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

byId('xmlSearch').addEventListener('input', () => {
  byId('xmlCompany').setCustomValidity('');
  clearXmlSearch();
});
byId('xmlSearch').addEventListener('submit', event => {
  event.preventDefault();
  const field = byId('xmlCompany');
  if (!/^(?:\d{14}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/.test(field.value.trim())) {
    field.setCustomValidity('Informe um CNPJ com 14 dígitos.');
    field.reportValidity();
    return;
  }
  void searchXml({companyCnpj: field.value.replace(/\D/g, ''), source: byId('xmlSource').value, competence: byId('xmlMonth').value}, 1);
});
byId('xmlPrevious').addEventListener('click', () => { if (xmlScope && xmlPage > 1) void searchXml(xmlScope, xmlPage - 1); });
byId('xmlNext').addEventListener('click', () => { if (xmlScope) void searchXml(xmlScope, xmlPage + 1); });
byId('xmlClose').addEventListener('click', () => byId('xmlView').close());
byId('xmlView').addEventListener('close', () => { byId('xmlText').textContent = ''; });
const currentMonth = new Date();
byId('xmlMonth').value = currentMonth.getFullYear() + '-' + String(currentMonth.getMonth() + 1).padStart(2, '0');

byId('origin').addEventListener('input', () => {
  byId('origin').setCustomValidity('');
  if (config) updateTokenField();
});
for (const id of ['queries', 'testCnpj']) byId(id).addEventListener('input', () => byId(id).setCustomValidity(''));
byId('withoutToken').addEventListener('change', updateTokenField);
byId('configForm').addEventListener('submit', event => { event.preventDefault(); void perform(false); });
byId('testConnection').addEventListener('click', () => { void perform(true); });
byId('refresh').addEventListener('click', () => { void refresh(); });
byId('retry').addEventListener('click', () => { void refresh(); });
if (access) {
  void refresh();
  setInterval(() => { if (!document.hidden) void refresh(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
} else requireLauncher();
