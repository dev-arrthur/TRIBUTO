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
  byId('workspace').hidden = true;
  byId('centralLink').hidden = true;
  byId('token').value = '';
  byId('identity').textContent = 'Acesso local ao agente';
  connectionNotice('Abra Iniciar.cmd na pasta deste agente para acessar o painel desta instalação.');
}

async function request(path, body, signal) {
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
  const value = byId('origin').value.trim().replace(/\/$/, '');
  return config.profile === 'zen' ? value.toLowerCase() === config.origin.toLowerCase() : value === config.origin;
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

function fillConfig(data) {
  const desktop = data.profile === 'desktop';
  if (!desktop && data.profile !== 'zen') throw new Error('Perfil do agente desconhecido. Confira o pacote baixado no TRIBUTO.');
  config = { profile: data.profile, origin: data.origin || '', hasToken: data.hasToken === true, tokenLocked: data.tokenLocked === true };
  byId('identity').textContent = data.name || 'Agente ' + (desktop ? 'Questor Desktop' : 'Novo ZEN');
  byId('profile').textContent = desktop ? 'Desktop · nWeb' : 'Novo ZEN';
  byId('sourceDescription').textContent = desktop ? 'Conecte o agente ao nWeb para a coleta de documentos fiscais.' : 'Conecte o agente à API do Novo ZEN para conferir o cadastro das empresas.';
  byId('originLabel').textContent = desktop ? 'Endereço do nWeb' : 'Origem da API do Novo ZEN';
  byId('origin').value = config.origin;
  byId('origin').placeholder = desktop ? 'http://127.0.0.1:8080' : 'https://api.exemplo.com.br';
  byId('origin').readOnly = data.originLocked === true;
  byId('originHelp').textContent = data.originLocked ? 'O endereço foi definido no ambiente desta conta.'
    : desktop ? 'Use o endereço e a porta do nWeb desta instalação.' : 'Use a origem HTTPS da API, sem o caminho /empresa/inicio.';
  byId('tokenLabel').textContent = desktop ? 'TokenApi do Questor' : 'Token de acesso (JWT)';
  byId('token').value = '';
  byId('token').maxLength = desktop ? 2048 : 16384;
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
