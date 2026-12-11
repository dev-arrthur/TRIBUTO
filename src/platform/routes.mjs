import { visibleIdentity } from '../clients/visibility.mjs';
import { companyScope as permittedCompanyScope } from './policy.mjs';
import { randomUUID } from 'node:crypto';
import { CONSULTATION_CATEGORIES, ApiError, sha256 } from '../api/validation.mjs';
import { hashPassword, verifyPassword, newSecret, safeEqualHex } from './auth.mjs';
import { lookupCep } from './cep.mjs';
import { saoPauloDate } from './employment.mjs';
import { validCpf, validNumericCnpj as validCnpj } from './brazilian-documents.mjs';
import { parseTaskFiles, TASK_BODY_LIMIT } from '../marketing/task-files.mjs';
import { attachmentMime, sendAttachment } from '../api/file-types.mjs';
import { handleMarketingMetrics, socialMetricsFields } from '../marketing/metrics-routes.mjs';
import { handleMarketingCalendar } from '../marketing/calendar-routes.mjs';
import { marketingPublicationFields, publicPublicationFields } from '../marketing/publication-fields.mjs';
import { INTERNAL_WORK_ITEM_MODULES, MODULES, LEVELS, FINANCE_OPT_IN_ACTIONS, capabilitiesFor, permissionsFor, resourcePermissionsFor, canAccess, canAccessCompany, canAccessWorkItemCompany, canPerform, hasLoginCredentials, publicUser } from './policy.mjs';

const COOKIE = 'tributo_session';
const SESSION_MS = 12 * 60 * 60_000;
const REMEMBERED_SESSION_MS = 30 * 24 * 60 * 60_000;
const SETUP_PASSWORD_MIN_LENGTH = 10;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME = /^[a-z0-9]{1,35}\.[a-z0-9]{1,38}$/;
const NSU = /^(0|[1-9]\d{0,14})$/;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const WORK_ITEM_STATUSES = ['open', 'in_progress', 'done'];
const TASK_BOARD_PAGE_SIZE = 100;
const COMMENTS_PAGE_SIZE = 30;
const CALENDAR_DAY_PAGE_SIZE = 50;
const PREVIEW_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

function validWorkItemStatus(module, status) {
  return WORK_ITEM_STATUSES.includes(status) || (module === 'marketing' && status === 'archived');
}

function fail(status, code, message) { throw new ApiError(status, code, message); }
function check(condition, field) { if (!condition) fail(400, 'INVALID_INPUT', `Campo inválido: ${field}`); }
function send(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(value));
  return true;
}
async function body(req, limit = 128_000, allowLarge) {
  if (!/^application\/json(?:\s*;|\s*$)/i.test(req.headers['content-type'] || '')) fail(415, 'CONTENT_TYPE', 'Use application/json');
  const parts = []; let length = 0;
  for await (const part of req) {
    length += part.length;
    if (length > limit) fail(413, 'BODY_TOO_LARGE', `Corpo acima de ${limit / 1000} kB`);
    parts.push(part);
  }
  try {
    const data = JSON.parse(Buffer.concat(parts).toString('utf8'));
    check(data && typeof data === 'object' && !Array.isArray(data), 'body');
    if (allowLarge && length > 128_000 && !allowLarge(data)) fail(413, 'BODY_TOO_LARGE', 'Corpo acima de 128 kB');
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    fail(400, 'INVALID_JSON', 'JSON inválido');
  }
}
function field(value, name, min = 1, max = 200) {
  check(typeof value === 'string' && value.trim().length >= min && value.trim().length <= max, name);
  return value.trim();
}
function optional(value, normalize = candidate => candidate) {
  return value == null || (typeof value === 'string' && !value.trim()) ? null : normalize(value);
}
function optionalField(value, name, min, max) {
  return optional(value, candidate => field(candidate, name, min, max));
}
function email(value) {
  const normalized = field(value, 'email', 4, 254).toLowerCase();
  check(EMAIL.test(normalized), 'email');
  return normalized;
}
function loginIdentifier(value) {
  const normalized = field(value, 'e-mail ou usuário', 3, 254).toLowerCase();
  if (normalized.includes('@')) return email(normalized);
  check(USERNAME.test(normalized), 'usuário');
  return normalized;
}
function dateField(value, name) {
  const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  check(parsed && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value, name);
  return value;
}
function cpfNumber(value) {
  const cpf = field(value, 'CPF', 11, 20).replace(/[.\s-]/g, '');
  check(validCpf(cpf), 'CPF');
  return cpf;
}
function dateOfBirth(value) {
  const birthDate = dateField(value, 'nascimento');
  check(birthDate >= '1900-01-01' && birthDate < saoPauloDate(), 'nascimento');
  return birthDate;
}
function hireDate(value) {
  const admissionDate = dateField(value, 'admissão');
  check(admissionDate >= '1900-01-01' && admissionDate <= saoPauloDate(), 'admissão');
  return admissionDate;
}
function phoneNumber(value) {
  const phone = field(value, 'telefone', 10, 24).replace(/[().\s-]/g, '');
  check(/^(?:\+?55)?[1-9]\d{9,10}$/.test(phone), 'telefone');
  return phone.replace(/^\+/, '');
}
function postalCode(value) {
  const cep = field(value, 'CEP', 8, 12).replace(/[\s-]/g, '');
  check(/^\d{8}$/.test(cep), 'CEP');
  return cep;
}
function addressFor(address) {
  check(address && typeof address === 'object' && !Array.isArray(address), 'endereço');
  return { cep: optional(address.cep, postalCode), street: optionalField(address.street, 'logradouro', 2, 160),
    neighborhood: optionalField(address.neighborhood, 'bairro', 1, 100), number: optionalField(address.number, 'número', 1, 30) };
}
function profileFor(input) {
  check(input && typeof input === 'object' && !Array.isArray(input), 'dados pessoais');
  const hasChildren = optional(input.hasChildren);
  check(hasChildren === null || typeof hasChildren === 'boolean', 'possui filhos');
  const childrenCount = optional(input.childrenCount) ?? (hasChildren === false ? 0 : null);
  check(childrenCount === null || (Number.isInteger(childrenCount)
    && (hasChildren === false ? childrenCount === 0 : childrenCount >= 1 && childrenCount <= 99)), 'quantidade de filhos');
  return { firstName: optionalField(input.firstName, 'nome', 1, 50), lastName: optionalField(input.lastName, 'sobrenome', 1, 50),
    cpf: optional(input.cpf, cpfNumber), birthDate: optional(input.birthDate, dateOfBirth), email: optional(input.email, email),
    phone: optional(input.phone, phoneNumber), hasChildren, childrenCount, address: optional(input.address, addressFor),
    ...(input.admissionDate !== undefined ? { admissionDate: optional(input.admissionDate, hireDate) } : {}) };
}
function usernameFor({ firstName, lastName } = {}) {
  const normalize = (value) => (value || '').normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 35);
  const username = `${normalize(firstName)}.${normalize(lastName)}`;
  return USERNAME.test(username) ? username : null;
}
function accessPassword(value) {
  check(typeof value === 'string' && value.length >= 12 && value.length <= 128, 'senha de 12 a 128 caracteres');
  return value;
}
function cnpj(value) { check(validCnpj(value), 'cnpj'); return value; }
function companyView({ cnpj, name, active, createdAt }) { return { cnpj, name, active, createdAt }; }
function month(value, name) {
  if (value === null) return null;
  check(MONTH.test(value), name);
  return value;
}
function pageNumber(query, key, defaultValue, maximum) {
  const raw = query.get(key);
  if (raw === null) return defaultValue;
  check(/^[1-9]\d*$/.test(raw), key);
  const parsed = Number(raw);
  check(Number.isSafeInteger(parsed) && parsed <= maximum, key);
  return parsed;
}
function cookieValue(req) {
  const match = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(`${COOKIE}=`));
  const value = match?.slice(COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(value || '') ? value : null;
}
function cookieHeader(token, secure, maxAgeMs) {
  const maxAge = maxAgeMs == null ? '' : `; Max-Age=${maxAgeMs / 1000}`;
  // Meta returns through a top-level GET. Mutations still require the session CSRF token.
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${maxAge}${secure ? '; Secure' : ''}`;
}
export async function authenticatePlatformRequest(store, req) {
  const token = cookieValue(req);
  if (!token) return null;
  const session = await store.findSession(sha256(token));
  if (!session) return null;
  const user = await store.findUserById(session.userId);
  return user?.active ? { user: store.scopeUser ? await store.scopeUser(user) : user, session } : null;
}
function requireAdmin(user) { if (user.role !== 'admin') fail(403, 'FORBIDDEN', 'Acesso restrito a administradores'); }
export function matchesPlatformCsrf(session, value) {
  return typeof value === 'string' && value.length <= 128 && safeEqualHex(sha256(value), sha256(session.csrfToken));
}
function requireCsrf(req, session) {
  if (!matchesPlatformCsrf(session, req.headers['x-csrf-token'])) fail(403, 'CSRF', 'Token de proteção inválido');
}
function managedUser(user, viewer) {
  const profile = publicUser(user);
  return { ...profile, companyCnpjs: profile.companyCnpjs.filter(cnpj => canAccessCompany(viewer, cnpj)), admissionDate: user.admissionDate ?? null };
}
function validateCompanySelection(companies) {
  check(Array.isArray(companies) && companies.length <= 1000 && companies.every(validCnpj)
    && new Set(companies).size === companies.length, 'companyCnpjs');
}
function validateCompanyAccessMode(value) {
  check(value === 'selected' || value === 'all', 'companyAccessMode');
  return value;
}
function expectedCompanyAccess(value, changes) {
  check(Object.hasOwn(changes, 'companyCnpjs') || Object.hasOwn(changes, 'companyAccessMode'), 'expectedCompanyAccess');
  check(value && typeof value === 'object' && !Array.isArray(value), 'expectedCompanyAccess');
  validateCompanyAccessMode(value.companyAccessMode);
  validateCompanySelection(value.companyCnpjs);
  return { companyAccessMode: value.companyAccessMode, companyCnpjs: value.companyCnpjs };
}
async function validateCompanyGrants(store, companies, viewer) {
  validateCompanySelection(companies);
  for (const cnpj of companies) if (!canAccessCompany(viewer, cnpj) || !await store.companyExists(cnpj)) fail(400, 'UNKNOWN_COMPANY', 'Empresa não cadastrada');
  return companies;
}
function validateResourceGrants(value) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'resourceGrants');
  for (const [resource, settings] of Object.entries(value)) {
    check(['clients', 'dossiers'].includes(resource) && settings && typeof settings === 'object' && !Array.isArray(settings), 'resourceGrants');
    check(Object.entries(settings).every(([action, enabled]) => ['read', 'create', 'edit', 'delete'].includes(action)
      && typeof enabled === 'boolean'), 'resourceGrants.' + resource);
  }
  return value;
}

function validateModuleGrants(grants) {
  check(grants && typeof grants === 'object' && !Array.isArray(grants), 'moduleGrants');
  const entries = Object.entries(grants).map(([id, grant]) => {
    const module = MODULES.find(entry => entry.id === id);
    const name = `moduleGrants.${id}`;
    check(module, name);
    if (LEVELS.includes(grant)) return [id, grant];
    check(grant && typeof grant === 'object' && !Array.isArray(grant) && LEVELS.includes(grant.level), name);
    const allowed = id === 'sucesso-do-cliente' ? [...module.actions, 'dossierFees'] : module.actions;
    const blocked = grant.blockedActions;
    check(Array.isArray(blocked) && blocked.length <= allowed.length && blocked.every(action => allowed.includes(action)) && new Set(blocked).size === blocked.length, `${name}.blockedActions`);
    const applicable = blocked.filter(action => module.actions.includes(action));
    if (id === 'financeiro') {
      const enabled = grant.enabledActions ?? [];
      check(Array.isArray(enabled) && enabled.length <= FINANCE_OPT_IN_ACTIONS.length
        && enabled.every(action => FINANCE_OPT_IN_ACTIONS.includes(action))
        && new Set(enabled).size === enabled.length, `${name}.enabledActions`);
      return [id, { level: grant.level, blockedActions: applicable, enabledActions: enabled }];
    }
    return [id, applicable.length ? { level: grant.level, blockedActions: applicable } : grant.level];
  });
  return Object.fromEntries(entries);
}
const campaignTaskModules = new Set(['marketing', 'sucesso-do-cliente']);
const MARKETING_POST_FIELDS = Object.freeze({
  views: 'visualizações',
  likes: 'curtidas',
  postComments: 'comentários da publicação',
  shares: 'compartilhamentos',
  saves: 'salvamentos',
  profileVisits: 'visitas ao perfil',
  reposts: 'reposts',
});
const MAX_POST_METRIC = 999_999_999;
function marketingPostMetrics(input) {
  const values = {};
  for (const [name, label] of Object.entries(MARKETING_POST_FIELDS)) {
    if (input[name] === undefined) continue;
    const value = input[name];
    check(value === null || (Number.isSafeInteger(value) && value >= 0 && value <= MAX_POST_METRIC), label);
    values[name] = value;
  }
  return values;
}
function taskParticipantIds(item) {
  const ids = [item.assigneeId, ...(Array.isArray(item.memberIds) ? item.memberIds : [])];
  return [...new Set(ids.filter(id => typeof id === 'string' && id).map(id => id.toLowerCase()))];
}
async function withTaskParticipants(store, items) {
  const ids = [...new Set(items.flatMap(taskParticipantIds))];
  const people = ids.length ? await store.taskPeopleById(ids) : [];
  const names = new Map(people.map(person => [person.id.toLowerCase(), person.name]));
  return items.map(item => {
    const assigneeIds = taskParticipantIds(item);
    const responsiblePeople = assigneeIds.map(id => ({ id, name: names.get(id) || 'Colaborador indisponível' }));
    return { ...item, assigneeIds, responsiblePeople };
  });
}
async function publicWorkItems(store, items) {
  return (await withTaskParticipants(store, items)).map(publicWorkItem);
}
function publicWorkItem(item) {
  return { id: item._id, module: item.module, companyCnpj: item.companyCnpj, title: item.title,
    description: item.description || '', status: item.status, dueAt: item.dueAt || null,
    assigneeId: item.assigneeId || null, memberIds: item.memberIds || [], assigneeIds: item.assigneeIds, responsiblePeople: item.responsiblePeople,
    createdBy: item.createdBy, createdAt: item.createdAt, updatedAt: item.updatedAt,
    priority: item.priority || 'normal', tags: item.tags || [], checklist: item.checklist || [],
    referenceUrl: item.referenceUrl || '', completedAt: item.completedAt || null,
    ...(item.module === 'marketing' ? {
      ...publicPublicationFields(item),
      ...Object.fromEntries(Object.keys(MARKETING_POST_FIELDS).map(name => [name, item[name] ?? null])),
      mentionIds: item.mentionIds || [],
      attachments: (item.attachments || []).map(({ id, name, size, mimeType, createdBy, createdAt }) => ({
        id, name, size, mimeType, createdBy, createdAt, downloadUrl: `/v1/platform/work-items/${item._id}/attachments/${id}`,
        ...(PREVIEW_IMAGE_TYPES.has(mimeType) ? { previewUrl: `/v1/platform/work-items/${item._id}/attachments/${id}?preview=1` } : {}),
      })) } : {}),
    ...(item.module === 'sucesso-do-cliente' ? { prospectName: item.prospectName || '' } : {}),
    ...(campaignTaskModules.has(item.module) ? { campaign: item.campaign || '', socialChannel: item.socialChannel || '',
      desiredReach: item.desiredReach ?? null, estimatedReach: item.estimatedReach ?? null } : {}) };
}

function taskAssignments(input) {
  if (input.assigneeIds === undefined) return input;
  check(Array.isArray(input.assigneeIds) && input.assigneeIds.length <= 31 &&
    input.assigneeIds.every(id => typeof id === 'string' && UUID.test(id)), 'responsáveis');
  const ids = [...new Set(input.assigneeIds.map(id => id.toLowerCase()))];
  if (input.assigneeId !== undefined || input.memberIds !== undefined) {
    const legacy = taskParticipantIds(input);
    check(legacy.length === ids.length && legacy.every((id, index) => id === ids[index]), 'listas de responsáveis divergentes');
    return input;
  }
  return { ...input, assigneeId: ids[0] || null, memberIds: ids.slice(1) };
}
function taskAttributes(input, module, current) {
  if (module === 'marketing') return { ...marketingAttributes(input), ...marketingPostMetrics(input), ...marketingPublicationFields(input, current) };
  if (campaignTaskModules.has(module)) return marketingAttributes(input);
  const { priority, tags, checklist, referenceUrl } = input;
  return marketingAttributes({ priority, tags, checklist, referenceUrl });
}

function dueAt(value) {
  if (value === null || value === '') return null;
  return dateField(value, 'dueAt');
}

function workItemCompany(module, company) {
  return INTERNAL_WORK_ITEM_MODULES.includes(module) && (company == null || company === '') ? null : cnpj(company);
}

function marketingAttributes(input) {
  const fields = socialMetricsFields(input);
  if (input.priority !== undefined) {
    check(['low', 'normal', 'high', 'urgent'].includes(input.priority), 'prioridade');
    fields.priority = input.priority;
  }
  if (input.campaign !== undefined) fields.campaign = field(input.campaign, 'campanha', 0, 120);
  if (input.tags !== undefined) {
    check(Array.isArray(input.tags) && input.tags.length <= 12, 'tags');
    fields.tags = input.tags.map(value => field(value, 'tag', 1, 32));
    check(new Set(fields.tags.map(value => value.normalize('NFC').toLocaleLowerCase('pt-BR'))).size === fields.tags.length, 'tags duplicadas');
  }
  if (input.checklist !== undefined) {
    check(Array.isArray(input.checklist) && input.checklist.length <= 30, 'checklist');
    fields.checklist = input.checklist.map(entry => {
      check(entry && typeof entry === 'object' && !Array.isArray(entry) && typeof entry.done === 'boolean', 'item do checklist');
      check(entry.id === undefined || (typeof entry.id === 'string' && UUID.test(entry.id)), 'id do item do checklist');
      return { id: entry.id?.toLowerCase() || randomUUID(), title: field(entry.title, 'item do checklist', 1, 140), done: entry.done };
    });
    check(new Set(fields.checklist.map(entry => entry.id)).size === fields.checklist.length, 'itens repetidos no checklist');
  }
  if (input.referenceUrl !== undefined) {
    const value = field(input.referenceUrl, 'link de referência', 0, 1000);
    const url = URL.canParse(value) ? new URL(value) : null;
    check(!value || (url?.protocol === 'https:' && !url.username && !url.password && url.href.length <= 1000), 'link de referência HTTPS');
    fields.referenceUrl = url ? url.href : '';
  }
  return fields;
}

function marketingMetricMetadata(input, { partial = false } = {}) {
  const { priority, checklist, referenceUrl, socialChannel, desiredReach, estimatedReach } = input;
  const fields = marketingAttributes({ priority, checklist, referenceUrl, socialChannel, desiredReach, estimatedReach });
  if (!partial || input.title !== undefined) fields.title = field(input.title, 'título', 3, 200);
  if (input.description !== undefined) fields.description = field(input.description, 'descrição', 0, 2000);
  if (input.status !== undefined) {
    check(WORK_ITEM_STATUSES.includes(input.status), 'status');
    fields.status = input.status;
  }
  if (input.dueAt !== undefined) fields.dueAt = dueAt(input.dueAt);
  return fields;
}

function successFields(input, company) {
  const result = {};
  if (input.prospectName !== undefined) {
    result.prospectName = field(input.prospectName, 'empresa ainda não cadastrada', 0, 160);
    check(!company || !result.prospectName, 'vínculo da empresa');
  }
  return result;
}

async function taskPeople(store, module, input, current, companyChanged, companyCnpj) {
  const result = {};
  const toValidate = new Set();
  for (const key of module === 'marketing' ? ['memberIds', 'mentionIds'] : ['memberIds']) {
    const existing = current?.[key] || [];
    if (input[key] !== undefined) {
      check(Array.isArray(input[key]) && input[key].length <= 30
        && input[key].every(id => typeof id === 'string' && UUID.test(id)), key);
      result[key] = [...new Set(input[key].map(id => id.toLowerCase()))];
    }
    for (const id of result[key] ?? existing) {
      if (companyChanged || !existing.includes(id)) toValidate.add(id);
    }
  }
  if (toValidate.size) {
    const users = await store.listUsers({ companyCnpj });
    const eligible = new Set(users.filter(person => canPerform(person, module, 'workItemRead')
      && canAccessWorkItemCompany(person, module, companyCnpj)).map(person => person._id));
    if ([...toValidate].some(id => !eligible.has(id))) fail(400, 'UNKNOWN_TASK_MEMBER', 'Participante ou pessoa mencionada sem acesso à tarefa.');
  }
  return result;
}

async function validateTaskAssignee(store, assigneeId, module, companyCnpj) {
  check(typeof assigneeId === 'string' && UUID.test(assigneeId), 'responsável');
  const person = await store.findUserById(assigneeId);
  const assignee = person && companyCnpj && store.scopeUser ? await store.scopeUser(person) : person;
  if (!canPerform(assignee, module, 'workItemRead') || !canAccessWorkItemCompany(assignee, module, companyCnpj)) {
    fail(400, 'UNKNOWN_ASSIGNEE', 'Responsável sem acesso à empresa e módulo');
  }
}

export function createPlatformRouter({ store, agentPackages, agentManagement, agentMonitoring, chat, whatsapp, club, crm, marketingStories, marketingInstagram, finance, people, maxhubCore, maxhubFeed, maxhubObjectives, maxhubAssessments, clientAdmin, fiscalReader, gob, questor, dossierRouter, smtpNotifications, support, bootstrapTokenSha256, secureCookies = true, logger = console }) {
  async function sessionView(user, session, setupRequired = false) {
    const person = publicUser(user);
    if (person) await store.attachNameBadges?.([person]);
    return { user: person, permissions: permissionsFor(user), capabilities: capabilitiesFor(user), resourcePermissions: resourcePermissionsFor(user), csrfToken: session?.csrfToken ?? null, setupRequired };
  }
  function loginKey(req, address) { return sha256(`${req.socket.remoteAddress || 'unknown'}:${address}`); }
  async function startSession(res, user, rememberMe = false) {
    const token = newSecret();
    const createdAt = new Date();
    const lifetime = rememberMe ? REMEMBERED_SESSION_MS : SESSION_MS;
    const session = { _id: sha256(token), userId: user._id, csrfToken: newSecret(), expiresAt: new Date(createdAt.getTime() + lifetime), createdAt };
    await store.createSession(session);
    res.setHeader('set-cookie', cookieHeader(token, secureCookies, rememberMe ? lifetime : undefined));
    return sessionView(store.scopeUser ? await store.scopeUser(user) : user, session);
  }
  return async function handlePlatform(req, res, pathname) {
    if (pathname !== '/v1/platform' && !pathname.startsWith('/v1/platform/')) return false;
    try {
      const route = pathname.slice('/v1/platform'.length);
      if (req.method === 'GET' && route === '/session') {
        const auth = await authenticatePlatformRequest(store, req);
        const setupRequired = !auth && Boolean(bootstrapTokenSha256 && await store.countUsers() === 0);
        return send(res, 200, await sessionView(auth?.user, auth?.session, setupRequired));
      }
      if (req.method === 'POST' && route === '/setup') {
        if (!bootstrapTokenSha256 || await store.countUsers() !== 0) fail(409, 'SETUP_COMPLETE', 'Configuração inicial indisponível');
        const input = await body(req);
        if (typeof input.setupToken !== 'string' || input.setupToken.length < 32 || !safeEqualHex(sha256(input.setupToken), bootstrapTokenSha256)) fail(403, 'INVALID_SETUP_TOKEN', 'Código de configuração inválido');
        if (typeof input.password !== 'string' || input.password.length < SETUP_PASSWORD_MIN_LENGTH || input.password.length > 128) {
          fail(400, 'INVALID_INPUT', `Senha deve ter entre ${SETUP_PASSWORD_MIN_LENGTH} e 128 caracteres`);
        }
        const user = { _id: randomUUID(), name: field(input.name, 'name', 2, 100), email: email(input.email), passwordHash: await hashPassword(input.password, SETUP_PASSWORD_MIN_LENGTH), role: 'admin', active: true, companyCnpjs: [], moduleGrants: {}, createdAt: new Date() };
        await store.createFirstAdmin(user);
        await store.audit('admin.bootstrap', user._id, user._id);
        return send(res, 201, await startSession(res, user));
      }
      if (req.method === 'POST' && route === '/login') {
        const input = await body(req);
        const identifier = loginIdentifier(input.identifier ?? input.email);
        check(typeof input.password === 'string' && input.password.length > 0 && input.password.length <= 256, 'password');
        check(input.rememberMe === undefined || typeof input.rememberMe === 'boolean', 'rememberMe');
        const user = identifier.includes('@') ? await store.findUserByEmail(identifier) : await store.findUserByUsername(identifier);
        const key = loginKey(req, user?.email || identifier);
        if (await store.reserveLoginAttempt(key) > 5) fail(429, 'TOO_MANY_ATTEMPTS', 'Aguarde antes de tentar novamente');
        if (!user || !user.active || !await verifyPassword(input.password, user.passwordHash)) {
          fail(401, 'INVALID_CREDENTIALS', 'Usuário, e-mail ou senha incorretos');
        }
        await store.clearLoginFailures(key);
        await store.audit('auth.login', user._id, user._id);
        return send(res, 200, await startSession(res, user, input.rememberMe));
      }

      const auth = await authenticatePlatformRequest(store, req);
      if (!auth && crm && req.method === 'GET' && route === '/marketing/crm/google/callback') {
        res.writeHead(302, { location: '/setor/marketing?painel=crm&crm=integracoes&google=error',
          'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
        res.end();
        return true;
      }
      if (!auth && marketingInstagram && req.method === 'GET' && route === '/marketing/instagram/oauth/callback') {
        res.writeHead(302, { location: '/setor/marketing?painel=instagram&instagram=error&erro=session_expired',
          'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
        res.end();
        return true;
      }
      if (!auth) fail(401, 'UNAUTHORIZED', 'Entre para continuar');
      const { user, session } = auth;
      if (req.method !== 'GET' && req.method !== 'HEAD') requireCsrf(req, session);
      if (finance && (route === '/financeiro' || route.startsWith('/financeiro/'))) {
        return await finance.handleHttp({ req, res, route, user, send, readBody: body });
      }
      if (route === '/technology/agents' || route.startsWith('/technology/agents/')) {
        const context = { req, res, route, user, send, readBody: body };
        if (agentMonitoring && req.method === 'GET' && ['/technology/agents', '/technology/agents/monitor', '/technology/agents/monitor/history'].includes(route)) {
          return await agentMonitoring(context);
        }
        if (agentPackages && req.method === 'POST' && /^\/technology\/agents\/[0-9a-f-]{36}\/package$/i.test(route)) {
          return await agentPackages.handlePlatform(context);
        }
        if (agentManagement && await agentManagement(context)) return true;
        fail(404, 'NOT_FOUND', 'Recurso de agentes indisponível.');
      }
      if (req.method === 'GET' && route === '/cep') {
        requireAdmin(user);
        const cep = new URL(req.url, 'http://localhost').searchParams.get('cep');
        return send(res, 200, await lookupCep(cep));
      }
      if (support && (route === '/support-tickets' || route.startsWith('/support-tickets/'))) {
        return await support.handleHttp({ req, res, route, user, send, readBody: body });
      }
      if (dossierRouter && (route === '/dossiers' || route.startsWith('/dossiers/'))) {
        return await dossierRouter.handleHttp({ req, res, route, user, send, readBody: body, logger });
      }
      if (smtpNotifications && (route === '/notifications/smtp' || route === '/notifications/smtp/verify')) {
        return await smtpNotifications.handleHttp({ req, res, route, user, send, readBody: body, logger });
      }
      if (gob && route.startsWith('/fiscal/gob/')) {
        return await gob({ req, res, route, user, send, readBody: body });
      }
      if (questor && route.startsWith('/fiscal/questor/')) {
        if (await questor({ req, res, route, user, send, readBody: body })) return;
        throw new ApiError(404, 'NOT_FOUND', 'Consulta Questor inexistente.');
      }
      if (fiscalReader && (route === '/fiscal/portfolio' || route.startsWith('/fiscal/companies/'))) {
        return await fiscalReader({ req, res, route, user, send, readBody: body });
      }
      if (clientAdmin && (route === '/clients' || route.startsWith('/clients/'))) {
        return await clientAdmin.handleHttp({ req, res, route, user, send, readBody: body, requireAdmin, logger });
      }
      if (chat && (route === '/chat' || route.startsWith('/chat/'))) {
        return await chat.handleHttp({ req, res, route, user, send, readBody: body });
      }
      if (whatsapp && (route === '/whatsapp' || route.startsWith('/whatsapp/'))) {
        return await whatsapp.handleHttp({ req, res, route, user, send, readBody: body });
      }
      if (club && (route === '/club' || route.startsWith('/club/'))) {
        return await club.handleHttp({ req, res, route, user, send, readBody: body, requireAdmin, logger });
      }
      if (people && (route === '/people' || route.startsWith('/people/'))) {
        return await people.handleHttp({ req, res, route, user, send, readBody: body, requireAdmin, logger });
      }
      if (route.startsWith('/maxhub/')) {
        const context = { req, res, route, user, send, readBody: body, requireAdmin, logger };
        if (maxhubObjectives && (route === '/maxhub/objectives' || route.startsWith('/maxhub/objectives/'))) return await maxhubObjectives.handleHttp(context);
        if (maxhubAssessments && (route === '/maxhub/assessments' || route.startsWith('/maxhub/assessments/'))) return await maxhubAssessments.handleHttp(context);
        if (maxhubCore && await maxhubCore.handleHttp(context) !== false) return;
        if (maxhubFeed && await maxhubFeed.handleHttp(context) !== false) return;
      }
      if (route === '/marketing/metrics' || route.startsWith('/marketing/metrics/')) {
        return await handleMarketingMetrics({ req, res, route, user, send, readBody: body, store: store.marketingMetrics,
          parseMetadata: marketingMetricMetadata, pageNumber });
      }
      if (marketingStories && (route === '/marketing/stories' || route.startsWith('/marketing/stories/'))) {
        return await marketingStories.handleHttp({ req,res,route,user,send,readBody:body });
      }
      if (marketingInstagram && (route === '/marketing/instagram' || route.startsWith('/marketing/instagram/'))) {
        if (req.method === 'POST' && route === '/marketing/instagram/connect') {
          // Upgrade sessions created before the OAuth integration without extending their lifetime.
          const persistent = new Date(session.expiresAt) - new Date(session.createdAt) > SESSION_MS;
          const remaining = Math.max(0, Math.floor((new Date(session.expiresAt) - Date.now()) / 1000)) * 1000;
          res.setHeader('set-cookie', cookieHeader(cookieValue(req), secureCookies, persistent ? remaining : undefined));
        }
        return await marketingInstagram.handleHttp({ req, res, route, user, session, send, readBody: body });
      }
      if (crm && (route === '/marketing/crm' || route.startsWith('/marketing/crm/'))) {
        const readBody = route === '/marketing/crm/contacts/import' ? request => body(request, 256_000) : body;
        return await crm.handleHttp({ req, res, route, user, session, send, readBody });
      }
      if (req.method === 'POST' && route === '/logout') {
        await store.deleteSession(session._id);
        chat?.disconnectSession(session._id);
        res.setHeader('set-cookie', cookieHeader('', secureCookies, 0));
        return send(res, 200, { ok: true });
      }
      if (req.method === 'POST' && route === '/change-password') {
        const input = await body(req);
        check(typeof input.currentPassword === 'string', 'currentPassword');
        if (!await verifyPassword(input.currentPassword, user.passwordHash)) fail(401, 'INVALID_CREDENTIALS', 'Senha atual incorreta');
        check(input.newPassword !== input.currentPassword, 'newPassword');
        const newHash = await hashPassword(input.newPassword);
        await store.changePassword(user._id, newHash, session._id);
        return send(res, 200, { ok: true });
      }
      if (req.method === 'GET' && route === '/sucesso-do-cliente/crescimento') {
        if (!canAccess(user, 'sucesso-do-cliente')) fail(403, 'FORBIDDEN', 'Sem acesso ao módulo');
        return send(res, 200, { months: await store.companyRegistrationsByMonth(user) });
      }
      if (req.method === 'GET' && route === '/modules') return send(res, 200, { modules: MODULES.filter(x => canAccess(user, x.id)) });
      if (req.method === 'GET' && route === '/dashboard') {
        return send(res, 200, { metrics: await store.dashboard(user), modules: MODULES.filter(x => canAccess(user, x.id)) });
      }
      if (req.method === 'GET' && route === '/storage') {
        requireAdmin(user);
        return send(res, 200, await store.getStorageUsage());
      }
      const nfsePath = /^\/companies\/(\d{14})\/nfse(?:\/(summary|coverage))?$/.exec(route);
      if (req.method === 'GET' && nfsePath) {
        const companyCnpj = cnpj(nfsePath[1]);
        if (!visibleIdentity(user, companyCnpj)) fail(404, 'NOT_FOUND', 'Empresa não encontrada');
        if (!canPerform(user, 'fiscal', 'fiscalDocumentsRead') || !canAccessCompany(user, companyCnpj)) fail(403, 'FORBIDDEN', 'Sem acesso ao Fiscal desta empresa');
        if (!await store.companyExists(companyCnpj)) fail(404, 'NOT_FOUND', 'Empresa não encontrada');
        const query = new URL(req.url, 'http://localhost').searchParams;
        if (nfsePath[2] === 'coverage') return send(res, 200, await store.getCompanyNfseCoverage(companyCnpj));
        if (nfsePath[2] === 'summary') {
          const from = month(query.get('from'), 'from');
          const to = month(query.get('to'), 'to');
          check(!from || !to || from <= to, 'from/to');
          return send(res, 200, await store.getCompanyNfseSummary(companyCnpj, { from, to }));
        }
        const requestedMonth = month(query.get('month'), 'month');
        const role = query.get('role');
        const status = query.get('status');
        check(role === null || ['issued', 'received', 'intermediary'].includes(role), 'role');
        check(status === null || ['active', 'cancelled', 'substituted', 'unknown'].includes(status), 'status');
        const page = pageNumber(query, 'page', 1, 1_000_000);
        const limit = pageNumber(query, 'limit', 50, 100);
        return send(res, 200, await store.listCompanyNfse(companyCnpj, { month: requestedMonth, role, status, page, limit }));
      }
      if (req.method === 'GET' && route === '/fiscal/documents') {
        if (!canPerform(user, 'fiscal', 'fiscalDocumentsRead')) fail(403, 'FORBIDDEN', 'Sem acesso aos documentos fiscais');
        const query = new URL(req.url, 'http://localhost').searchParams;
        const companyCnpj = query.get('companyCnpj');
        if (companyCnpj && !visibleIdentity(user, companyCnpj)) fail(404, 'NOT_FOUND', 'Empresa não encontrada');
        if (companyCnpj && !canAccessCompany(user, companyCnpj)) fail(403, 'FORBIDDEN', 'Sem acesso à empresa');
        const page = pageNumber(query, 'page', 1, 1_000_000);
        const limit = pageNumber(query, 'limit', 50, 100);
        const source = query.get('source');
        check(source === null || ['NFE', 'NFCE', 'CTE', 'NFSE'].includes(source), 'source');
        const search = (query.get('q') || '').trim();
        check(search.length <= 160, 'q');
        return send(res, 200, await store.listFiscalDocuments(permittedCompanyScope(user), companyCnpj, page, limit, { source, search, includeEventOnly: true }));
      }
      if (req.method === 'GET' && route === '/companies') {
        const companies = await store.listCompanies(permittedCompanyScope(user));
        return send(res, 200, { companies: companies.map(companyView) });
      }
      if (req.method === 'POST' && route === '/companies') {
        requireAdmin(user);
        if (!resourcePermissionsFor(user).clients.create) fail(403, 'FORBIDDEN', 'Sem permissão para criar empresas.');
        const input = await body(req);
        const company = { _id: randomUUID(), cnpj: cnpj(input.cnpj), name: field(input.name, 'name', 2, 160), active: true, createdAt: new Date() };
        await store.createCompany(company, user._id);
        return send(res, 201, { company: companyView(company) });
      }
      const managedCompany = /^\/companies\/(\d{14})$/.exec(route);
      if (managedCompany && ['GET', 'PATCH'].includes(req.method)) {
        requireAdmin(user);
        const clientPermissions = resourcePermissionsFor(user).clients;
        if (!clientPermissions.read) fail(403, 'FORBIDDEN', 'Sem acesso ao cadastro da empresa.');
        const key = cnpj(managedCompany[1]);
        if (!visibleIdentity(user, key)) fail(404, 'NOT_FOUND', 'Empresa não cadastrada');
        if (req.method === 'GET') {
          const company = await store.getCompany(key);
          if (!company) fail(404, 'NOT_FOUND', 'Empresa não cadastrada');
          const members = (await store.listUsers({ companyCnpj: key, includeNameBadges: true })).filter(person => person.role === 'member').map(person => ({
            id: person._id, name: person.name, email: person.email, active: person.active, tenureYears: person.tenureYears ?? 0,
            nameBadges: person.nameBadges ?? [],
            hasAccess: canAccessCompany(person, key), hasExplicitAccess: person.companyCnpjs?.includes(key) ?? false,
            companyAccessMode: person.companyAccessMode ?? 'selected',
          }));
          return send(res, 200, { company: companyView(company), members });
        }
        const input = await body(req);
        const changes = {};
        if (input.name !== undefined) {
          if (!clientPermissions.edit) fail(403, 'FORBIDDEN', 'Sem permissão para editar empresas.');
          changes.name = field(input.name, 'name', 2, 160);
        }
        if (input.active !== undefined) {
          if (!clientPermissions.delete) fail(403, 'FORBIDDEN', 'Sem permissão para alterar a situação da empresa.');
          check(typeof input.active === 'boolean', 'active');
          changes.active = input.active;
        }
        check(Object.keys(changes).length > 0, 'changes');
        const company = await store.updateCompany(key, changes, user._id, {
          onDisabled: clientAdmin ? (connection, id) => clientAdmin.disableAccess(connection, id, user._id) : undefined,
        });
        if (!company) fail(404, 'NOT_FOUND', 'Empresa não cadastrada');
        return send(res, 200, { company: companyView(company) });
      }
      const companyAccess = /^\/companies\/(\d{14})\/access\/([a-f0-9-]{36})$/.exec(route);
      if (companyAccess && req.method === 'PATCH') {
        requireAdmin(user);
        if (!resourcePermissionsFor(user).clients.edit) fail(403, 'FORBIDDEN', 'Sem permissão para alterar acessos pelo cadastro da empresa.');
        const key = cnpj(companyAccess[1]);
        if (!visibleIdentity(user, key)) fail(404, 'NOT_FOUND', 'Empresa não cadastrada');
        const input = await body(req);
        check(typeof input.hasAccess === 'boolean', 'hasAccess');
        if (!await store.companyExists(key)) fail(404, 'NOT_FOUND', 'Empresa não cadastrada');
        const result = await store.setCompanyAccess(key, companyAccess[2], input.hasAccess, user._id);
        if (result === 'not_found') fail(404, 'NOT_FOUND', 'Usuário não encontrado');
        if (result === 'admin') fail(409, 'ADMIN_COMPANY_ACCESS', 'Administradores têm acesso a todas as empresas');
        if (result === 'all') fail(409, 'COMPANY_ACCESS_INHERITED', 'A carteira deste usuário inclui todas as empresas permitidas. Altere o modo na gestão de usuários.');
        if (result === 'restricted') fail(409, 'COMPANY_ACCESS_RESTRICTED', 'A regra de visibilidade da empresa impede esta alteração.');
        if (result === 'inactive') fail(409, 'USER_INACTIVE', 'Ative o usuário antes de conceder acesso');
        if (result === 'limit') fail(409, 'PORTFOLIO_LIMIT', 'A carteira deste usuário atingiu o limite de empresas');
        return send(res, 200, { hasAccess: result });
      }
      if (req.method === 'GET' && route === '/users') {
        requireAdmin(user);
        return send(res, 200, { users: (await store.listUsers({ includeNameBadges: true })).map(person => managedUser(person, user)) });
      }
      if (req.method === 'POST' && route === '/users') {
        requireAdmin(user);
        const input = await body(req);
        const role = optional(input.role) ?? 'member';
        check(['admin', 'member'].includes(role), 'role');
        const profile = optional(input.profile, profileFor);
        const personalName = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ');
        const name = personalName ? [...personalName].slice(0, 100).join('') : (optionalField(input.name, 'nome completo', 1, 100) ?? 'Usuário sem nome');
        const username = profile ? usernameFor(profile) : null;
        const address = optional(input.email, email);
        const moduleGrants = validateModuleGrants(optional(input.moduleGrants) ?? {});
        const resourceGrants = validateResourceGrants(input.resourceGrants ?? {});
        const companyAccessMode = input.companyAccessMode === undefined ? 'selected' : validateCompanyAccessMode(input.companyAccessMode);
        const companyCnpjs = await validateCompanyGrants(store, optional(input.companyCnpjs) ?? [], user);
        const password = optional(input.password, accessPassword);
        const passwordHash = password === null ? null : await hashPassword(password);
        const member = { _id: randomUUID(), name, email: address, username, profile, moduleGrants, resourceGrants, companyCnpjs, companyAccessMode,
          passwordHash, role, active: hasLoginCredentials({ email: address, username, passwordHash }), createdAt: new Date() };
        const savedUsername = await store.createUser(member, user._id);
        const created = managedUser({ ...member, username: savedUsername, admissionDate: profile?.admissionDate }, user);
        await store.attachNameBadges?.([created]);
        return send(res, 201, { user: created });
      }
      const userMatch = /^\/users\/([a-f0-9-]{36})$/.exec(route);
      if (req.method === 'GET' && userMatch) {
        requireAdmin(user);
        const target = await store.findUserById(userMatch[1]);
        if (!target) fail(404, 'NOT_FOUND', 'Usuário não encontrado');
        await store.attachNameBadges?.([target]);
        return send(res, 200, { user: managedUser(target, user), profile: await store.getUserProfile(target._id) });
      }
      if (req.method === 'PATCH' && userMatch) {
        requireAdmin(user);
        const input = await body(req);
        const target = await store.findUserById(userMatch[1]);
        if (!target) fail(404, 'NOT_FOUND', 'Usuário não encontrado');
        const changes = {};
        if (input.name !== undefined) changes.name = field(input.name, 'name', 1, 100);
        if (input.active !== undefined) { check(typeof input.active === 'boolean', 'active'); changes.active = input.active; }
        if (input.role !== undefined) { check(['admin', 'member'].includes(input.role), 'role'); changes.role = input.role; }
        if (input.companyAccessMode !== undefined) changes.companyAccessMode = validateCompanyAccessMode(input.companyAccessMode);
        if (input.companyCnpjs !== undefined) changes.companyCnpjs = await validateCompanyGrants(store, input.companyCnpjs, user);
        if (input.resourceGrants !== undefined) changes.resourceGrants = validateResourceGrants(input.resourceGrants);
        if (input.moduleGrants !== undefined) changes.moduleGrants = validateModuleGrants(input.moduleGrants);
        if (input.admissionDate !== undefined) changes.admissionDate = optional(input.admissionDate, hireDate);
        const address = optional(input.email, email);
        const password = optional(input.password, accessPassword);
        const emailChanged = address !== null && address !== target.email;
        if ((emailChanged || password !== null) && hasLoginCredentials(target)) {
          fail(409, 'USER_ACCESS_ALREADY_READY', 'Este usuário já possui dados de acesso. Reabra a edição para ver o cadastro atualizado.');
        }
        if (emailChanged) changes.email = address;
        if (password !== null) changes.passwordHash = await hashPassword(password);
        check(Object.keys(changes).length > 0, 'changes');
        if (changes.active === true && !hasLoginCredentials({ ...target, ...changes })) {
          fail(409, 'USER_ACCESS_PENDING', 'Informe uma senha e um e-mail ou usuário antes de ativar o acesso.');
        }
        if (target._id === user._id && (changes.role && changes.role !== 'admin' || changes.active === false)) fail(409, 'SELF_LOCKOUT', 'Não é possível retirar o próprio acesso de administrador');
        const expected = input.expectedCompanyAccess === undefined ? undefined : expectedCompanyAccess(input.expectedCompanyAccess, changes);
        const updated = await store.updateUser(target._id, changes, user, { expectedCompanyAccess: expected });
        if (!updated) fail(404, 'NOT_FOUND', 'Usuário não encontrado');
        await store.audit('user.update', user._id, target._id, { fields: Object.keys(changes) });
        await store.attachNameBadges?.([updated]);
        return send(res, 200, {
          user: managedUser(updated, user),
          ...(target._id === user._id ? { permissions: permissionsFor(updated), capabilities: capabilitiesFor(updated), resourcePermissions: resourcePermissionsFor(updated) } : {}),
        });
      }
      if (req.method === 'GET' && route === '/agents') {
        requireAdmin(user);
        const agents = (await store.listAgents()).filter(agent => agent.assignments.every(item => canAccessCompany(user, item.companyCnpj)));
        return send(res, 200, { agents });
      }
      if (req.method === 'POST' && route === '/agents') {
        requireAdmin(user);
        const input = await body(req);
        check(Array.isArray(input.assignments) && input.assignments.length >= 1 && input.assignments.length <= 1000, 'assignments');
        const assignments = [];
        const seen = new Set();
        for (const entry of input.assignments) {
          const companyCnpj = cnpj(entry?.companyCnpj);
          check(['NFE', 'NFSE', 'NFCE', 'CTE'].includes(entry?.source) || Object.hasOwn(CONSULTATION_CATEGORIES, entry?.source), 'assignments.source');
          check(NSU.test(entry?.startNsu), 'assignments.startNsu');
          if (!canAccessCompany(user, companyCnpj) || !await store.companyExists(companyCnpj)) fail(400, 'UNKNOWN_COMPANY', 'Empresa não cadastrada');
          const key = `${companyCnpj}:${entry.source}`;
          check(!seen.has(key), 'assignments duplicados'); seen.add(key);
          assignments.push({ companyCnpj, source: entry.source, startNsu: entry.startNsu });
        }
        const token = newSecret();
        const agent = { _id: randomUUID(), name: field(input.name, 'name', 2, 100), active: true, tokenSha256: sha256(token), assignments, createdAt: new Date() };
        await store.createAgent(agent, user._id);
        return send(res, 201, { agent: { id: agent._id, name: agent.name, active: true, assignments }, token });
      }
      const agentMatch = /^\/agents\/([a-f0-9-]{36})\/revoke$/.exec(route);
      if (req.method === 'POST' && agentMatch) {
        requireAdmin(user);
        if (agentManagement && await agentManagement({ req: { method: 'DELETE' }, res, user, send,
          route: '/technology/agents/' + agentMatch[1], readBody: body })) return;
        if (user.hiddenCompanyCnpjs?.length) {
          const target = await store.findAgentById(agentMatch[1]);
          if (!target || !target.assignments.every(item => canAccessCompany(user, item.companyCnpj))) fail(404, 'NOT_FOUND', 'Agente não encontrado ou já revogado');
        }
        const agent = await store.revokeAgent(agentMatch[1]);
        if (!agent) fail(404, 'NOT_FOUND', 'Agente não encontrado ou já revogado');
        await store.audit('agent.revoke', user._id, agentMatch[1]);
        return send(res, 200, { ok: true });
      }
      if (req.method === 'GET' && route === '/work-items/calendar') {
        const query = new URL(req.url, 'http://localhost').searchParams;
        const module = query.get('module');
        const permitted = MODULES.filter(entry => canPerform(user, entry.id, 'workItemRead')).map(entry => entry.id);
        if (module !== null && !permitted.includes(module)) fail(403, 'FORBIDDEN', 'Sem acesso às tarefas do módulo');
        const companyCnpj = query.has('companyCnpj') ? cnpj(query.get('companyCnpj')) : null;
        if (companyCnpj && !canAccessCompany(user, companyCnpj)) fail(403, 'FORBIDDEN', 'Sem acesso à empresa');
        const access = { modules: module === null ? permitted : [module],
          companyCnpjs: permittedCompanyScope(user), companyCnpj };
        check(query.has('month') !== query.has('date'), 'mês ou dia');
        if (query.has('month')) {
          const selected = month(query.get('month'), 'month');
          const from = selected + '-01';
          const last = new Date(from + 'T00:00:00Z');
          last.setUTCMonth(last.getUTCMonth() + 1, 0);
          const days = await store.countWorkItemDeadlines(access, from, last.toISOString().slice(0, 10));
          return send(res, 200, { month: selected, days });
        }
        const date = dateField(query.get('date'), 'date');
        const page = pageNumber(query, 'page', 1, 1_000_000);
        const rows = await store.listWorkItemDeadlines(access, date, CALENDAR_DAY_PAGE_SIZE + 1, (page - 1) * CALENDAR_DAY_PAGE_SIZE);
        return send(res, 200, { date, items: await withTaskParticipants(store, rows.slice(0, CALENDAR_DAY_PAGE_SIZE)), page, hasMore: rows.length > CALENDAR_DAY_PAGE_SIZE });
      }
      if (route === '/marketing/calendar') {
        return await handleMarketingCalendar({ req, res, user, store, send, publicItems: items => publicWorkItems(store, items) });
      }
      if (req.method === 'GET' && route === '/work-items') {
        const url = new URL(req.url, 'http://localhost');
        const module = url.searchParams.get('module');
        const companyCnpj = url.searchParams.get('companyCnpj');
        if (module && !canPerform(user, module, 'workItemRead')) fail(403, 'FORBIDDEN', 'Sem acesso às tarefas do módulo');
        if (companyCnpj && !canAccessCompany(user, companyCnpj)) fail(403, 'FORBIDDEN', 'Sem acesso à empresa');
        const modules = MODULES.filter(x => canPerform(user, x.id, 'workItemRead')).map(x => x.id);
        const scope = { modules, companyCnpjs: permittedCompanyScope(user), module, companyCnpj };
        const board = url.searchParams.get('board') === '1';
        if (board) check(module && MODULES.some(entry => entry.id === module), 'módulo');
        if (!board && module === 'fiscal' && (url.searchParams.has('lista') || url.searchParams.has('page'))) {
          const list = url.searchParams.get('lista');
          check(list === null || ['obrigacoes', 'entregas'].includes(list), 'lista');
          const statuses = list === 'entregas' ? ['done'] : list === 'obrigacoes' ? ['open', 'in_progress'] : undefined;
          const page = pageNumber(url.searchParams, 'page', 1, 10_000);
          const pageSize = 50;
          const items = await store.listWorkItems({ ...scope, statuses, limit: pageSize + 1, offset: (page - 1) * pageSize });
          return send(res, 200, { items: await publicWorkItems(store, items.slice(0, pageSize)), page, hasMore: items.length > pageSize });
        }
        if (campaignTaskModules.has(module) || board) {
          const page = pageNumber(url.searchParams, 'page', 1, 10_000);
          const [items, people] = await Promise.all([
            store.listWorkItems({ ...scope, limit: TASK_BOARD_PAGE_SIZE + 1, offset: (page - 1) * TASK_BOARD_PAGE_SIZE }),
            page === 1 ? store.listUsers({ includeAvatars: module === 'marketing', includeNameBadges: true, companyCnpj }) : [],
          ]);
          const assignees = people.filter(person => canPerform(person, module, 'workItemRead')
            && (!companyCnpj || canAccessCompany(person, companyCnpj))).map(({ _id: id, name, tenureYears = 0, nameBadges, hasAvatar }) =>
              ({ id, name, tenureYears, nameBadges: nameBadges ?? [], ...(module === 'marketing' && hasAvatar ? { avatarUrl: `/v1/platform/maxhub/avatar/${id}` } : {}) }));
          return send(res, 200, { items: await publicWorkItems(store, items.slice(0, TASK_BOARD_PAGE_SIZE)),
            ...(page === 1 ? { assignees } : {}), page, hasMore: items.length > TASK_BOARD_PAGE_SIZE });
        }
        const items = await store.listWorkItems(scope);
        return send(res, 200, { items: await publicWorkItems(store, items) });
      }
      if (req.method === 'POST' && route === '/work-items') {
        const input = taskAssignments(await body(req, TASK_BODY_LIMIT, data => data.module === 'marketing'));
        check(MODULES.some(x => x.id === input.module), 'module');
        const companyCnpj = workItemCompany(input.module, input.companyCnpj);
        if (!canPerform(user, input.module, 'workItemCreate') || !canAccessWorkItemCompany(user, input.module, companyCnpj)) fail(403, 'FORBIDDEN', 'Sem permissão para criar tarefas nesta empresa e módulo');
        if (companyCnpj && !await store.companyExists(companyCnpj)) fail(400, 'UNKNOWN_COMPANY', 'Empresa não cadastrada');
        const now = new Date();
        const status = input.status === undefined ? 'open' : input.status;
        check(validWorkItemStatus(input.module, status), 'status');
        const item = { _id: randomUUID(), module: input.module, companyCnpj, title: field(input.title, 'title', 3, 200), description: input.description === undefined ? '' : field(input.description, 'description', 0, 2000), status, dueAt: input.dueAt === undefined ? null : dueAt(input.dueAt), assigneeId: input.assigneeId ?? null, createdBy: user._id, createdAt: now, updatedAt: now,
          ...taskAttributes(input, input.module), completedAt: status === 'done' ? now : null };
        if (item.assigneeId) {
          await validateTaskAssignee(store, item.assigneeId, item.module, item.companyCnpj);
        } else {
          check(item.assigneeId === null, 'responsável');
          item.assigneeId = null;
        }
        Object.assign(item, await taskPeople(store, item.module, input, null, false, companyCnpj));
        if (item.module === 'sucesso-do-cliente') Object.assign(item, successFields(input, companyCnpj));
        let files;
        if (item.module === 'marketing') {
          files = parseTaskFiles(input, [], user._id);
          if (files) item.attachments = files.attachments;
        }
        await store.createWorkItem(item, files);
        const [created] = await publicWorkItems(store, [item]);
        return send(res, 201, { item: created });
      }
      const itemMatch = /^\/work-items\/([a-f0-9-]{36})$/.exec(route);
      const commentMatch = /^\/work-items\/([a-f0-9-]{36})\/comments$/.exec(route);
      if (commentMatch && ['GET', 'POST'].includes(req.method)) {
        const item = await store.getWorkItem(commentMatch[1]);
        if (!item || item.module !== 'marketing' || !canPerform(user, 'marketing', 'workItemRead')
          || !canAccessWorkItemCompany(user, 'marketing', item.companyCnpj)) fail(404, 'NOT_FOUND', 'Tarefa não encontrada');
        if (req.method === 'GET') {
          const before = new URL(req.url, 'http://localhost').searchParams.get('before');
          check(before === null || (/^[1-9]\d{0,19}$/.test(before) && BigInt(before) <= 18446744073709551615n), 'cursor');
          const rows = await store.listMarketingComments(item, before, COMMENTS_PAGE_SIZE + 1);
          const comments = rows.slice(0, COMMENTS_PAGE_SIZE);
          return send(res, 200, { comments, nextBefore: rows.length > COMMENTS_PAGE_SIZE ? comments.at(-1).id : null });
        }
        if (!canPerform(user, 'marketing', 'workItemUpdate')) fail(403, 'FORBIDDEN', 'Sem permissão para comentar nesta tarefa.');
        const input = await body(req, 24_000);
        check(typeof input.requestId === 'string' && UUID.test(input.requestId), 'identificador do envio');
        const result = await store.addMarketingComment(item, user, { requestId: input.requestId.toLowerCase(), text: field(input.text, 'comentário', 1, 2000) });
        if (!result) fail(404, 'NOT_FOUND', 'Tarefa não encontrada');
        return send(res, result.created ? 201 : 200, { comment: result.comment });
      }
      const fileMatch = /^\/work-items\/([a-f0-9-]{36})\/attachments\/([a-f0-9-]{36})$/.exec(route);
      if ((req.method === 'GET' || req.method === 'HEAD') && fileMatch) {
        const item = await store.getWorkItem(fileMatch[1]);
        if (!item || item.module !== 'marketing' || !canPerform(user, 'marketing', 'workItemRead')
          || !canAccessWorkItemCompany(user, 'marketing', item.companyCnpj)) fail(404, 'NOT_FOUND', 'Anexo não encontrado');
        const file = await store.readMarketingFile(item, fileMatch[2]);
        if (!file) fail(404, 'NOT_FOUND', 'Anexo não encontrado');
        if (new URL(req.url, 'http://localhost').searchParams.get('preview') === '1') {
          const mimeType = attachmentMime(file.name, file.data);
          if (!PREVIEW_IMAGE_TYPES.has(mimeType) || mimeType !== file.mimeType) fail(415, 'PREVIEW_UNSUPPORTED', 'A prévia está disponível para imagens PNG, JPEG, GIF e WebP.');
          res.writeHead(200, {
            'content-type': mimeType, 'content-length': file.data.length, 'content-disposition': 'inline',
            'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
            'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "default-src 'none'; sandbox",
          });
          res.end(req.method === 'HEAD' ? undefined : file.data);
          return true;
        }
        return sendAttachment(res, file, req.method === 'HEAD');
      }
      if (req.method === 'DELETE' && itemMatch) {
        const item = await store.getWorkItem(itemMatch[1]);
        if (!item || item.module !== 'marketing' || !canAccessWorkItemCompany(user, 'marketing', item.companyCnpj)
          || !canPerform(user, 'marketing', 'workItemRead')) fail(404, 'NOT_FOUND', 'Tarefa não encontrada');
        if (!canPerform(user, 'marketing', 'workItemUpdate')) fail(403, 'FORBIDDEN', 'Sem permissão para excluir esta tarefa.');
        const input = await body(req);
        if (typeof input.expectedUpdatedAt !== 'string' || Date.parse(input.expectedUpdatedAt) !== new Date(item.updatedAt).getTime()
          || !await store.deleteMarketingTask(item, user._id)) fail(409, 'TASK_UPDATED', 'A tarefa foi alterada. Reabra os detalhes para conferir a versão atual.');
        return send(res, 200, { deleted: true });
      }
      if (req.method === 'GET' && itemMatch) {
        const item = await store.getWorkItem(itemMatch[1]);
        if (!item || !canPerform(user, item.module, 'workItemRead') || !canAccessWorkItemCompany(user, item.module, item.companyCnpj)) {
          fail(404, 'NOT_FOUND', 'Tarefa não encontrada');
        }
        const [records, history] = await Promise.all([publicWorkItems(store, [item]), store.listWorkItemHistory(item._id)]);
        return send(res, 200, { item: records[0], history });
      }
      if (req.method === 'PATCH' && itemMatch) {
        const item = await store.getWorkItem(itemMatch[1]);
        if (!item) fail(404, 'NOT_FOUND', 'Tarefa não encontrada');
        if (!canPerform(user, item.module, 'workItemUpdate') || !canAccessWorkItemCompany(user, item.module, item.companyCnpj)) fail(403, 'FORBIDDEN', 'Sem permissão para editar tarefas nesta empresa e módulo');
        const input = taskAssignments(await body(req, item.module === 'marketing' ? TASK_BODY_LIMIT : 128_000));
        const changes = taskAttributes(input, item.module, item);
        if (input.companyCnpj !== undefined) {
          const destination = workItemCompany(item.module, input.companyCnpj);
          if (destination !== item.companyCnpj) {
            requireAdmin(user);
            if (destination && (!canAccessCompany(user, destination) || !await store.companyExists(destination))) fail(400, 'UNKNOWN_COMPANY', 'Empresa não cadastrada');
            changes.companyCnpj = destination;
          }
        }
        if (input.title !== undefined) changes.title = field(input.title, 'title', 3, 200);
        if (input.description !== undefined) changes.description = field(input.description, 'description', 0, 2000);
        if (input.status !== undefined) { check(validWorkItemStatus(item.module, input.status), 'status'); changes.status = input.status; }
        if (input.dueAt !== undefined) changes.dueAt = dueAt(input.dueAt);
        if (input.assigneeId !== undefined) changes.assigneeId = input.assigneeId;
        const companyChanged = Object.hasOwn(changes, 'companyCnpj') && changes.companyCnpj !== item.companyCnpj;
        const assigneeChanged = Object.hasOwn(changes, 'assigneeId') && changes.assigneeId !== item.assigneeId;
        if (companyChanged || assigneeChanged) {
          const assigneeId = Object.hasOwn(changes, 'assigneeId') ? changes.assigneeId : item.assigneeId;
          const companyCnpj = companyChanged ? changes.companyCnpj : item.companyCnpj;
          if (assigneeId !== null) await validateTaskAssignee(store, assigneeId, item.module, companyCnpj);
        }
        const destination = companyChanged ? changes.companyCnpj : item.companyCnpj;
        Object.assign(changes, await taskPeople(store, item.module, input, item, companyChanged, destination));
        if (item.module === 'sucesso-do-cliente') Object.assign(changes, successFields(input, destination));
        let files;
        if (item.module === 'marketing') {
          files = parseTaskFiles(input, item.attachments, user._id);
          if (files) changes.attachments = files.attachments;
        }
        check(Object.keys(changes).length > 0, 'changes');
        if (input.expectedUpdatedAt !== undefined && (typeof input.expectedUpdatedAt !== 'string'
          || Date.parse(input.expectedUpdatedAt) !== new Date(item.updatedAt).getTime())) {
          fail(409, 'TASK_UPDATED', 'A tarefa foi alterada. Reabra os detalhes para conferir a versão atual.');
        }
        const expected = { updatedAt: item.updatedAt, companyCnpj: item.companyCnpj, assigneeId: item.assigneeId };
        const updated = await store.updateWorkItem(item._id, changes, { expected, actorId: user._id, files });
        if (!updated) fail(409, 'TASK_UPDATED', 'A tarefa foi alterada. Reabra os detalhes para conferir a versão atual.');
        const [record] = await publicWorkItems(store, [updated]);
        return send(res, 200, { item: record });
      }
      return send(res, 404, { error: 'NOT_FOUND', message: 'Rota inexistente' });
    } catch (error) {
      if (error instanceof ApiError) return send(res, error.status, { error: error.code, message: error.message });
      if (error?.message === 'SETUP_COMPLETE') return send(res, 409, { error: 'SETUP_COMPLETE', message: 'Configuração inicial já concluída' });
      if (error?.code === 'DUPLICATE_USER_EMAIL') return send(res, 409, { error: error.code, message: 'E-mail de acesso já cadastrado' });
      if (error?.code === 'DUPLICATE_USER_CPF') return send(res, 409, { error: error.code, message: 'CPF já cadastrado' });
      if (error?.code === 'USER_ACCESS_PENDING') return send(res, 409, { error: error.code, message: 'Informe uma senha e um e-mail ou usuário antes de ativar o acesso.' });
      if (error?.code === 'USER_ACCESS_ALREADY_READY') return send(res, 409, { error: error.code, message: 'Este usuário já possui dados de acesso. Reabra a edição para ver o cadastro atualizado.' });
      if (error?.code === 'USERNAME_UNAVAILABLE') return send(res, 409, { error: error.code, message: 'Não foi possível gerar um nome de usuário disponível' });
      if (error?.code === 11000) return send(res, 409, { error: 'DUPLICATE', message: 'Registro já existente' });
      logger.error('Platform API failure', { code: /^[A-Z][A-Z0-9_]{0,63}$/.test(error?.code || '') ? error.code : 'UNEXPECTED' });
      return send(res, 500, { error: 'INTERNAL_ERROR', message: 'Falha interna' });
    }
  };
}
