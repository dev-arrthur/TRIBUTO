import http from 'node:http';
import https from 'node:https';
import { createHash, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { validateQuestorDocument } from '../integrations/questor-validation.mjs';

// nWeb documents GET requests with a JSON Filter body. Node fetch deliberately
// rejects GET bodies, so this adapter uses the native HTTP client instead.
const paths = Object.freeze({ menus: '/TnWebDMMenus/Pegar', schema: '/TnWebDMDadosObjetos/Pegar', query: '/TnWebDMConsulta/Pegar' });
const models = new Set(['NFE', 'NFCE', 'CTE', 'NFSE']);
const envName = /^[A-Z_][A-Z0-9_]{0,79}$/;
const actionName = /^[A-Za-z][A-Za-z0-9_.]{0,159}$/;
const columnName = /^[A-Za-z_][A-Za-z0-9_.]{0,127}$/;
const hash = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = code => Object.assign(new Error('Não foi possível confirmar a consulta Questor Desktop. Confira a configuração local.'), { code });
const assert = (condition, code = 'QUESTOR_DESKTOP_CONFIGURATION') => { if (!condition) throw fail(code); };
const privateIp = hostname => isIP(hostname) === 4 && /^(?:10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(hostname);
const isLoopback = hostname => ['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname);

function configuration(input, env) {
  assert(object(input));
  let url;
  try { url = new URL(input.baseUrl); } catch { throw fail('QUESTOR_DESKTOP_CONFIGURATION'); }
  assert(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/');
  assert(url.protocol === 'https:' || isLoopback(url.hostname) || (input.allowPrivateHttp === true && privateIp(url.hostname)));
  const tokenVariable = input.tokenEnv === null ? null : input.tokenEnv ?? 'QUESTOR_DESKTOP_TOKEN';
  assert(tokenVariable === null ? isLoopback(url.hostname) : typeof tokenVariable === 'string' && envName.test(tokenVariable));
  const token = tokenVariable === null ? null : env[tokenVariable];
  assert(token === null || (typeof token === 'string' && token.length > 0 && token.length <= 2048 && !/[\r\n\u0000]/.test(token)), 'QUESTOR_DESKTOP_NOT_CONFIGURED');
  const pageSize = input.pageSize ?? 100;
  const timeoutMs = input.timeoutMs ?? 20_000;
  assert(Number.isSafeInteger(pageSize) && pageSize >= 1 && pageSize <= 100);
  assert(Number.isSafeInteger(timeoutMs) && timeoutMs >= 100 && timeoutMs <= 60_000);
  assert(Array.isArray(input.queries ?? []) && (input.queries ?? []).length <= 16);
  const queries = (input.queries ?? []).map(query => {
    assert(object(query) && models.has(query.source) && actionName.test(query.action || '') && columnName.test(query.companyFilter || ''));
    assert(object(query.fields) && columnName.test(query.fields.providerCnpj || '') && columnName.test(query.fields.number || '') && columnName.test(query.fields.issuedAt || ''));
    assert(columnName.test(query.fields.documentKey || '') || (query.source === 'NFSE' && columnName.test(query.fields.providerDocumentId || '') && columnName.test(query.fields.municipalityCode || '')));
    assert(columnName.test(query.fields.amountCents || '') || columnName.test(query.fields.amount || ''));
    const allowedFields = new Set(['integrationRecordId', 'documentKey', 'providerDocumentId', 'number', 'issuedAt', 'competence', 'providerCnpj', 'recipientCnpj', 'intermediaryCnpj', 'amount', 'amountCents', 'status', 'municipalityCode']);
    assert(Object.entries(query.fields).every(([key, value]) => allowedFields.has(key) && columnName.test(value)));
    const filters = query.filters ?? {};
    assert(object(filters) && Object.entries(filters).every(([key, value]) => columnName.test(key) && ['string', 'number', 'boolean'].includes(typeof value) && String(value).length <= 512));
    assert(!Object.hasOwn(filters, query.companyFilter));
    assert(['iso', 'br-date', 'br-datetime'].includes(query.issuedAtFormat ?? 'iso'));
    assert([',', '.'].includes(query.decimalSeparator ?? ','));
    assert(query.orderBy === undefined || (Number.isSafeInteger(query.orderBy) && query.orderBy >= 1 && query.orderBy <= 1000));
    const statusValues = query.statusValues ?? {};
    assert(object(statusValues) && Object.entries(statusValues).every(([key, values]) => ['active', 'cancelled', 'substituted', 'unknown'].includes(key)
      && Array.isArray(values) && values.length <= 30 && values.every(value => ['string', 'number', 'boolean'].includes(typeof value))));
    const statuses = Object.entries(statusValues).flatMap(([status, values]) => values.map(value => [String(value).trim(), status]));
    assert(new Set(statuses.map(([value]) => value)).size === statuses.length);
    return { ...query, filters, issuedAtFormat: query.issuedAtFormat ?? 'iso', decimalSeparator: query.decimalSeparator ?? ',', statuses: new Map(statuses) };
  });
  assert(new Set(queries.map(query => query.source)).size === queries.length);
  return { url, token, pageSize, timeoutMs, queries };
}

function nativeJson(url, body, { timeoutMs, signal, maxBytes = 8_000_000 }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(fail('QUESTOR_DESKTOP_ABORTED'));
    const bytes = Buffer.from(JSON.stringify(body));
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      method: 'GET', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Content-Length': bytes.length },
    }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        return reject(fail(response.statusCode === 401 || response.statusCode === 403 ? 'QUESTOR_DESKTOP_ACCESS_DENIED' : response.statusCode === 429 ? 'QUESTOR_DESKTOP_RATE_LIMITED' : 'QUESTOR_DESKTOP_UNAVAILABLE'));
      }
      if (!/^application\/json(?:;|$)/i.test(response.headers['content-type'] || '')) { response.resume(); return reject(fail('QUESTOR_DESKTOP_INVALID_RESPONSE')); }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) { response.destroy(); reject(fail('QUESTOR_DESKTOP_RESPONSE_TOO_LARGE')); }
        else chunks.push(chunk);
      });
      response.on('error', () => reject(fail('QUESTOR_DESKTOP_UNAVAILABLE')));
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''))); }
        catch { reject(fail('QUESTOR_DESKTOP_INVALID_RESPONSE')); }
      });
    });
    const abort = () => request.destroy(fail('QUESTOR_DESKTOP_ABORTED'));
    const timer = setTimeout(() => request.destroy(fail('QUESTOR_DESKTOP_TIMEOUT')), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    request.on('error', error => reject(fail(/^QUESTOR_DESKTOP_/.test(error.code || '') ? error.code : 'QUESTOR_DESKTOP_UNAVAILABLE')));
    request.on('close', () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); });
    request.end(bytes);
  });
}

function extractNames(result) {
  // Only names returned by the read-only menu endpoints can be executed.
  assert(Array.isArray(result) || object(result), 'QUESTOR_DESKTOP_INVALID_DISCOVERY');
  const names = [];
  let visited = 0;
  function walk(item, depth = 0) {
    assert(object(item) && depth <= 24 && ++visited <= 50_000, 'QUESTOR_DESKTOP_INVALID_DISCOVERY');
    if (item.Name !== undefined && item.Name !== '') {
      assert(actionName.test(item.Name), 'QUESTOR_DESKTOP_INVALID_DISCOVERY');
      const label = typeof item.Text === 'string' ? item.Text : typeof item.Caption === 'string' ? item.Caption : item.Name;
      names.push({ name: item.Name, label: label.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 240) });
    }
    if (item.Childs !== undefined) {
      assert(Array.isArray(item.Childs), 'QUESTOR_DESKTOP_INVALID_DISCOVERY');
      for (const child of item.Childs) walk(child, depth + 1);
    }
  }
  for (const item of Array.isArray(result) ? result : [result]) walk(item);
  return names;
}

function schemaDescription(result) {
  // Discovery may be shared with support. Publish field names/requirements,
  // never default values, example rows, credentials or the upstream payload.
  const fields = new Map();
  let visited = 0;
  function walk(value, depth = 0) {
    if (!value || depth > 8 || ++visited > 5000) return;
    if (Array.isArray(value)) { for (const item of value.slice(0, 1000)) walk(item, depth + 1); return; }
    if (!object(value)) return;
    if (columnName.test(value.Name || '')) fields.set(value.Name, { name: value.Name,
      ...(typeof value.Required === 'boolean' ? { required: value.Required } : {}) });
    for (const [key, item] of Object.entries(value)) if (!['Value', 'Default', 'DefaultValue', 'aaData', 'Rows'].includes(key)) walk(item, depth + 1);
  }
  // Fields is the documented nWeb parameter list. The root Name is the action
  // itself and must not appear as a required Filter parameter.
  walk(Array.isArray(result) ? result : result?.Fields);
  return [...fields.values()];
}

function stamp(value, format) {
  assert(typeof value === 'string', 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
  if (format !== 'iso') {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2}):(\d{2}))?$/.exec(value.trim());
    assert(match && (format === 'br-date' ? !match[4] : match[4]), 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
    const [, day, month, year, hour = '00', minute = '00', second = '00'] = match;
    value = `${year}-${month}-${day}T${hour}:${minute}:${second}-03:00`;
  }
  assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)), 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
  const date = value.slice(0, 10);
  assert(new Date(date + 'T00:00:00Z').toISOString().startsWith(date + 'T'), 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
  return value;
}

function cents(value, decimalSeparator, alreadyCents = false) {
  if (alreadyCents) {
    assert((typeof value === 'number' || typeof value === 'string') && /^\d+$/.test(String(value)), 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
    const result = Number(value);
    assert(Number.isSafeInteger(result), 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
    return result;
  }
  if (typeof value === 'number') { assert(Number.isFinite(value) && value >= 0, 'QUESTOR_DESKTOP_INVALID_DOCUMENT'); value = String(value); decimalSeparator = '.'; }
  assert(typeof value === 'string', 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
  let normalized = value.trim().replace(/^R\$\s*/, '');
  if (decimalSeparator === ',') {
    assert(/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(normalized), 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else assert(/^\d+(?:\.\d{1,2})?$/.test(normalized), 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
  const [whole, fraction = ''] = normalized.split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  assert(result <= BigInt(Number.MAX_SAFE_INTEGER), 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
  return Number(result);
}

function mapDocument(row, columns, query, job) {
  const get = name => query.fields[name] ? row[columns.indexOf(query.fields[name])] : null;
  const text = name => get(name) == null || get(name) === '' ? null : String(get(name)).trim();
  const documentKey = text('documentKey');
  if (documentKey) {
    assert((job.source === 'NFSE' ? /^\d{50}$/ : /^\d{44}$/).test(documentKey), 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
    if (job.source !== 'NFSE') assert(documentKey.slice(20, 22) === { NFE: '55', NFCE: '65', CTE: '57' }[job.source], 'QUESTOR_DESKTOP_INVALID_DOCUMENT');
  }
  const document = {
    integrationRecordId: text('integrationRecordId') || documentKey || text('providerDocumentId'), documentKey,
    ...(text('providerDocumentId') ? { providerDocumentId: text('providerDocumentId') } : {}),
    number: text('number'), issuedAt: stamp(text('issuedAt'), query.issuedAtFormat),
    competence: text('competence'), providerCnpj: text('providerCnpj')?.replace(/[.\/-]/g, '') ?? null,
    recipientCnpj: text('recipientCnpj')?.replace(/[.\/-]/g, '') ?? null,
    amountCents: cents(get(query.fields.amountCents ? 'amountCents' : 'amount'), query.decimalSeparator, Boolean(query.fields.amountCents)),
    status: query.fields.status && text('status') !== null ? query.statuses.get(text('status')) || 'unknown' : 'unknown',
    municipalityCode: text('municipalityCode'), eventType: 'issued',
    ...(text('intermediaryCnpj') ? { intermediaryCnpj: text('intermediaryCnpj').replace(/[.\/-]/g, '') } : {}),
  };
  document.competence ??= document.issuedAt.slice(0, 7);
  if (documentKey && job.source !== 'NFSE') {
    assert(document.providerCnpj && documentKey.slice(6, 20) === document.providerCnpj.padStart(14, '0'), 'QUESTOR_DESKTOP_SCOPE_UNVERIFIED');
  }
  // Even a correctly filtered consultation is not proof of ownership. The
  // parties in every invoice must match the exact requested establishment.
  assert([document.providerCnpj, document.recipientCnpj, document.intermediaryCnpj].includes(job.companyCnpj), 'QUESTOR_DESKTOP_SCOPE_UNVERIFIED');
  return validateQuestorDocument(document, { companyCnpj: job.companyCnpj, source: job.source, provider: 'desktop' });
}

function cursor(input, queryHash) {
  if (input === null || input === undefined) return { offset: 0 };
  assert(typeof input === 'string' && input.length <= 2048 && /^[A-Za-z0-9_-]+$/.test(input), 'QUESTOR_DESKTOP_INVALID_CURSOR');
  let value;
  try { value = JSON.parse(Buffer.from(input, 'base64url').toString('utf8')); } catch { throw fail('QUESTOR_DESKTOP_INVALID_CURSOR'); }
  assert(object(value) && value.v === 1 && /^[a-f\d]{64}$/.test(value.query || '') && Number.isSafeInteger(value.offset) && value.offset >= 0, 'QUESTOR_DESKTOP_INVALID_CURSOR');
  if (value.query !== queryHash || value.complete === true) return { offset: 0 };
  assert(Number.isSafeInteger(value.total) && value.total >= 0 && /^[a-f\d]{64}$/.test(value.last || ''), 'QUESTOR_DESKTOP_INVALID_CURSOR');
  assert(typeof value.scanId === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(value.scanId), 'QUESTOR_DESKTOP_INVALID_CURSOR');
  return value;
}

export function createQuestorDesktop(input, { env = process.env, requestJson = nativeJson, clock = () => new Date() } = {}) {
  const config = configuration(input, env);
  let discovered, discoveryAt = 0;
  const request = (kind, parameters, body = { Filter: {} }, signal) => {
    const url = new URL(paths[kind], config.url);
    for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, String(value));
    if (config.token) url.searchParams.set('TokenApi', config.token);
    return requestJson(url, body, { timeoutMs: config.timeoutMs, signal }).catch(error => { throw fail(/^QUESTOR_DESKTOP_[A-Z_]+$/.test(error?.code || '') ? error.code : 'QUESTOR_DESKTOP_UNAVAILABLE'); });
  };
  async function discover({ signal, actions: inspectActions = input.inspectActions ?? [] } = {}) {
    assert(Array.isArray(inspectActions) && inspectActions.length <= 16 && inspectActions.every(name => actionName.test(name)), 'QUESTOR_DESKTOP_CONFIGURATION');
    const actions = [];
    for (const type of [2, 6]) {
      const result = await request('menus', { _ATipo: type }, { Filter: {} }, signal);
      actions.push(...extractNames(result).map(action => ({ ...action, type })));
    }
    discovered = new Set(actions.map(action => action.name));
    discoveryAt = clock().getTime();
    const queries = [];
    const descriptions = new Map(config.queries.map(query => [query.action, query.source]));
    for (const name of inspectActions) if (!descriptions.has(name)) descriptions.set(name, null);
    for (const [name, source] of descriptions) {
      assert(discovered.has(name), 'QUESTOR_DESKTOP_ACTION_NOT_FOUND');
      const schema = await request('schema', { _AActionName: name }, { Filter: {} }, signal);
      assert(schema?.TipoObjeto !== 'ntoProcesso', 'QUESTOR_DESKTOP_ACTION_NOT_READ_ONLY');
      queries.push({ ...(source ? { source } : {}), action: name, parameters: schemaDescription(schema) });
    }
    return { provider: 'desktop', actions, queries };
  }
  async function readPage(job, { signal } = {}) {
    assert(object(job) && /^\d{14}$/.test(job.companyCnpj || '') && models.has(job.source), 'QUESTOR_DESKTOP_SCOPE_UNVERIFIED');
    const query = config.queries.find(item => item.source === job.source);
    assert(query, 'QUESTOR_DESKTOP_QUERY_NOT_CONFIGURED');
    if (!discovered || clock().getTime() - discoveryAt > 300_000) await discover({ signal });
    assert(discovered.has(query.action), 'QUESTOR_DESKTOP_ACTION_NOT_FOUND');
    const filters = { ...query.filters, [query.companyFilter]: job.companyCnpj };
    const queryHash = hash({ action: query.action, filters, fields: query.fields, statusValues: query.statusValues,
      issuedAtFormat: query.issuedAtFormat, decimalSeparator: query.decimalSeparator, orderBy: query.orderBy ?? 1 });
    const position = cursor(job.cursor, queryHash);
    const overlap = position.offset > 0 ? 1 : 0;
    const result = await request('query', { _AActionName: query.action, _AiDisplayStart: position.offset - overlap,
      _AiDisplayLength: config.pageSize + overlap, _AOrderBy: query.orderBy ?? 1, _AsEcho: 'Desc' }, { Filter: filters }, signal);
    assert(object(result) && Array.isArray(result.aoColumns) && Array.isArray(result.aaData) && (!result.Message || result.Message === ''), 'QUESTOR_DESKTOP_INVALID_RESPONSE');
    const columns = result.aoColumns;
    assert(columns.every(column => typeof column === 'string') && new Set(columns).size === columns.length
      && Object.values(query.fields).every(field => columns.includes(field)), 'QUESTOR_DESKTOP_COLUMNS_CHANGED');
    const total = result.iTotalDisplayRecords;
    assert(Number.isSafeInteger(total) && total >= 0 && (result.RecordCount === undefined || Number.isSafeInteger(result.RecordCount)), 'QUESTOR_DESKTOP_INVALID_RESPONSE');
    // A changing fiscal book invalidates offsets. Restart from its first page
    // instead of stranding a persisted cursor or skipping new invoices. The
    // caller still acknowledges against its original server cursor, and prior
    // documents are safely replayed through their stable fiscal identities.
    if (position.total !== undefined && position.total !== total) return readPage({ ...job, cursor: null }, { signal });
    assert(result.aaData.length <= config.pageSize + overlap && result.aaData.every(row => Array.isArray(row) && row.length === columns.length), 'QUESTOR_DESKTOP_INVALID_RESPONSE');
    assert(position.offset - overlap + result.aaData.length <= total && (position.offset >= total || result.aaData.length > overlap), 'QUESTOR_DESKTOP_INCOMPLETE_PAGE');
    const mapped = result.aaData.map(row => mapDocument(row, columns, query, job));
    const allIdentities = mapped.map(document => hash([document.integrationRecordId, document.documentKey, document.providerDocumentId]));
    assert(new Set(allIdentities).size === allIdentities.length, 'QUESTOR_DESKTOP_SOURCE_CHANGED');
    if (overlap && allIdentities[0] !== position.last) return readPage({ ...job, cursor: null }, { signal });
    const documents = mapped.slice(overlap);
    const identities = allIdentities.slice(overlap);
    const complete = position.offset + documents.length === total;
    const observedAt = clock().toISOString();
    const next = { v: 1, query: queryHash, offset: complete ? 0 : position.offset + documents.length, total,
      scanId: position.scanId || randomUUID(), observedAt, complete, ...(identities.length ? { last: identities.at(-1) } : {}) };
    return { documents, cursorAfter: Buffer.from(JSON.stringify(next)).toString('base64url'), complete, observedAt, total, hasMore: !complete };
  }
  return Object.freeze({ discover, readPage });
}

export const discoverQuestorDesktop = (configuration, options) => createQuestorDesktop(configuration, options).discover(options);
export const readQuestorDesktopPage = (configuration, job, options) => createQuestorDesktop(configuration, options).readPage(job, options);
