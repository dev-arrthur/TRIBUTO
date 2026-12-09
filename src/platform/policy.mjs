import { completedTenureYears } from './employment.mjs';

const MODULE_ACTIONS = Object.freeze({
  workItemRead: 'view',
  workItemCreate: 'edit',
  workItemUpdate: 'edit',
  sectorTalkRead: 'view',
  sectorTalkSend: 'view',
  whatsappRead: 'view',
  whatsappReply: 'edit',
  whatsappTicketUpdate: 'edit'
});
const FISCAL_ACTIONS = Object.freeze({ ...MODULE_ACTIONS, fiscalDocumentsRead: 'view' });
const MARKETING_ACTIONS = Object.freeze({ ...MODULE_ACTIONS, marketingCrmRead: 'edit', marketingCrmManage: 'edit',
  marketingStoryRead: 'view', marketingStoryManage: 'edit',
  marketingInstagramRead: 'view', marketingInstagramManage: 'edit' });
const RH_ACTIONS = Object.freeze({ ...MODULE_ACTIONS, clubMoodRead: 'manage' });
const TECHNOLOGY_ACTIONS = Object.freeze({ ...MODULE_ACTIONS, smtpManage: 'manage', clientAppManage: 'manage', agentRead: 'view', agentManage: 'manage' });
const FINANCE_ACTIONS = Object.freeze({ ...MODULE_ACTIONS,
  financeRead: 'view', financeSync: 'edit',
  financeReceivableCreate: 'edit', financeReceivableEdit: 'edit', financeReceivableCancel: 'manage',
  financeBoletoGenerate: 'edit', financeBoletoEdit: 'edit', financeBoletoCancel: 'manage',
  financeServiceOrderCreate: 'edit', financeServiceOrderEdit: 'edit', financeServiceOrderCancel: 'manage',
  financeNfseIssue: 'manage', financeNfseCancel: 'manage', financeConnectionsManage: 'manage',
});
export const FINANCE_OPT_IN_ACTIONS = Object.freeze(Object.keys(FINANCE_ACTIONS)
  .filter(action => action.startsWith('finance') && action !== 'financeRead'));
const DOSSIER_MODULES = Object.freeze(['sucesso-do-cliente', 'diretoria']);
const DOSSIER_ACTIONS = Object.freeze({
  dossierRead: 'view', dossierCreate: 'edit', dossierLink: 'edit',
});
const DOSSIER_FEES_ACTIONS = Object.freeze({
  dossierFeesRead: 'view', dossierFees: 'edit',
});
const SUCCESS_ACTIONS = Object.freeze({clientDocumentRead:'view',clientDocumentCreate:'edit',clientDocumentManage:'edit'});
const DOSSIER_MODULE_ACTIONS = Object.freeze({ ...MODULE_ACTIONS, ...DOSSIER_ACTIONS, ...SUCCESS_ACTIONS });
const DIRECTOR_MODULE_ACTIONS = Object.freeze({ ...DOSSIER_MODULE_ACTIONS, ...DOSSIER_FEES_ACTIONS });
const ACTION_PREREQUISITES = new Map([
  ['workItemCreate', 'workItemRead'],
  ['workItemUpdate', 'workItemRead'],
  ['sectorTalkSend', 'sectorTalkRead'],
  ['whatsappReply', 'whatsappRead'],
  ['whatsappTicketUpdate', 'whatsappRead'],
  ['marketingCrmManage', 'marketingCrmRead'],
  ['marketingStoryManage', 'marketingStoryRead'],
  ['marketingInstagramManage', 'marketingInstagramRead'],
  ['agentManage', 'agentRead'],
  ['dossierCreate', 'dossierRead'],
  ['dossierLink', 'dossierRead'],
  ['clientDocumentCreate','clientDocumentRead'],
  ['clientDocumentManage','clientDocumentRead'],
  ...FINANCE_OPT_IN_ACTIONS.map(action => [action, 'financeRead'])
]);

export const MODULES = Object.freeze([
  { id: 'dp', label: 'Departamento Pessoal', description: 'Rotinas trabalhistas e acompanhamento das empresas' },
  { id: 'rh', label: 'Recursos Humanos', description: 'Pessoas, talentos e desenvolvimento da equipe' },
  { id: 'tecnologia', label: 'Tecnologia', description: 'Demandas internas, suporte e evolução dos sistemas' },
  { id: 'marketing', label: 'Marketing', description: 'Campanhas, comunicação e presença digital' },
  { id: 'sucesso-do-cliente', label: 'Sucesso do Cliente', description: 'Acompanhamento da carteira, integração e relacionamento com clientes' },
  { id: 'societario', label: 'Societário', description: 'Aberturas, alterações e regularização de empresas' },
  { id: 'contabil', label: 'Contábil', description: 'Rotinas contábeis e acompanhamento das empresas' },
  { id: 'fiscal', label: 'Fiscal', description: 'Notas, eventos e acompanhamento tributário' },
  { id: 'diretoria', label: 'Diretoria', description: 'Gestão e acompanhamento da operação' },
  { id: 'financeiro', label: 'Financeiro', description: 'Cobranças, boletos, ordens de serviço e NFS-e pela Omie' },
  { id: 'gestao', label: 'Gestão', description: 'Tarefas e acompanhamento da carteira', legacy: true }
].map((entry) => Object.freeze({ ...entry, available: true, actions: Object.freeze(Object.keys(actionLevels(entry.id))) })));
export const LEVELS = Object.freeze(['view', 'edit', 'manage']);

function actionLevels(module) {
  if (module === 'fiscal') return FISCAL_ACTIONS;
  if (module === 'marketing') return MARKETING_ACTIONS;
  if (module === 'rh') return RH_ACTIONS;
  if (module === 'tecnologia') return TECHNOLOGY_ACTIONS;
  if (module === 'financeiro') return FINANCE_ACTIONS;
  if (module === 'diretoria') return DIRECTOR_MODULE_ACTIONS;
  if (module === 'sucesso-do-cliente') return DOSSIER_MODULE_ACTIONS;
  return MODULE_ACTIONS;
}

export function grantLevel(grant) {
  return typeof grant === 'string' ? grant : grant?.level;
}

export function permissionsFor(user) {
  if (!user?.active) return {};
  if (user.role === 'admin') return Object.fromEntries(MODULES.map(item => [item.id, 'manage']));
  const grants = Object.entries(user.moduleGrants || {}).map(([module, grant]) => [module, grantLevel(grant)]);
  return Object.fromEntries(grants.filter(([module, level]) => MODULES.some(x => x.id === module) && LEVELS.includes(level)));
}

export function canAccess(user, module, level = 'view') {
  const granted = permissionsFor(user)[module];
  return LEVELS.includes(granted) && LEVELS.includes(level) && LEVELS.indexOf(granted) >= LEVELS.indexOf(level);
}

export function canPerform(user, module, action) {
  const rules = actionLevels(module);
  if (!Object.hasOwn(rules, action) || !canAccess(user, module, rules[action])) return false;
  if (Object.hasOwn(DOSSIER_FEES_ACTIONS, action)) {
    const grant = user.moduleGrants?.diretoria;
    const level = grantLevel(grant);
    if (LEVELS.indexOf(level) < LEVELS.indexOf(rules[action])) return false;
    const blocked = grant?.blockedActions;
    // The existing fee block historically protected both viewing and editing.
    return !Array.isArray(blocked) || !['dossierRead', 'dossierFeesRead', 'dossierFees'].some(key => blocked.includes(key));
  }
  if (user.role === 'admin') return true;
  const blocked = user.moduleGrants[module]?.blockedActions;
  if (module === 'financeiro' && FINANCE_OPT_IN_ACTIONS.includes(action)) {
    if (action === 'financeConnectionsManage') return false;
    const enabled = user.moduleGrants[module]?.enabledActions;
    if (!Array.isArray(enabled) || !enabled.includes(action)) return false;
  }
  if (!Array.isArray(blocked)) return true;
  return !blocked.includes(action) && !blocked.includes(ACTION_PREREQUISITES.get(action));
}

const resourceActions = ['read', 'create', 'edit', 'delete'];

function inheritedDossierAction(user, action) {
  return DOSSIER_MODULES.some(module => canPerform(user, module, action));
}

export function resourcePermissionsFor(user) {
  function resolve(resource, action) {
    if (!user?.active) return false;
    const explicit = user.resourceGrants?.[resource]?.[action];
    if (typeof explicit === 'boolean') return explicit;
    if (resource === 'clients') return user.role === 'admin';
    return inheritedDossierAction(user, action === 'read' ? 'dossierRead' : 'dossierCreate');
  }
  return Object.fromEntries(['clients', 'dossiers'].map(resource => {
    const read = resolve(resource, 'read');
    return [resource, Object.fromEntries(resourceActions.map(action => [action, read && resolve(resource, action)]))];
  }));
}

export function canPerformDossier(user, action) {
  const allowed = resourcePermissionsFor(user).dossiers;
  const basic = { dossierRead: 'read', dossierCreate: 'create', dossierEdit: 'edit', dossierDelete: 'delete' };
  if (Object.hasOwn(basic, action)) return allowed[basic[action]];
  if (action === 'dossierLink') return allowed.read && inheritedDossierAction(user, action)
    && user?.resourceGrants?.dossiers?.create !== false;
  if (Object.hasOwn(DOSSIER_FEES_ACTIONS, action)) {
    return allowed.read && (action !== 'dossierFees' || user?.resourceGrants?.dossiers?.edit !== false)
      && canPerform(user, 'diretoria', action);
  }
  return false;
}

export function capabilitiesFor(user) {
  return Object.fromEntries(MODULES.filter(module => canAccess(user, module.id)).map(({ id, actions }) =>
    [id, Object.fromEntries(actions.map(action => [action, canPerform(user, id, action)]))]));
}

export function hasAllCompanyAccess(user) {
  return Boolean(user?.active && (user.role === 'admin' || user.companyAccessMode === 'all'));
}

export function companyScope(user) {
  if (!user?.active) return [];
  if (user.role === 'admin') return user.visibleCompanyCnpjs ?? null;
  const allowed = user.companyAccessMode === 'all' ? user.visibleCompanyCnpjs : user.companyCnpjs;
  return (allowed ?? []).filter(cnpj => !user.hiddenCompanyCnpjs?.includes(cnpj));
}

export function canAccessCompany(user, cnpj) {
  if (!user?.active || user.hiddenCompanyCnpjs?.includes(cnpj)) return false;
  if (user.role === 'admin') return true;
  const allowed = user.companyAccessMode === 'all' ? user.visibleCompanyCnpjs : user.companyCnpjs;
  return Boolean(cnpj && allowed?.includes(cnpj));
}

export const INTERNAL_WORK_ITEM_MODULES = Object.freeze(MODULES.map(module => module.id));

export function canAccessWorkItemCompany(user, module, cnpj) {
  if (cnpj === null) return Boolean(user?.active && INTERNAL_WORK_ITEM_MODULES.includes(module));
  return canAccessCompany(user, cnpj);
}

export function hasLoginCredentials(user) {
  return Boolean(user?.passwordHash && (user.email || user.username));
}

export function publicUser(user) {
  if (!user) return null;
  const { _id, name, username, email, role, active, companyCnpjs, moduleGrants, createdAt } = user;
  return { id: _id, name, ...(username ? { username } : {}), email, role, active, accessPending: user.accessPending ?? !hasLoginCredentials(user),
    companyAccessMode: user.companyAccessMode === 'all' ? 'all' : 'selected',
    companyCnpjs: companyCnpjs || [], moduleGrants: moduleGrants || {}, resourceGrants: user.resourceGrants || {}, createdAt,
    tenureYears: user.tenureYears ?? completedTenureYears(user.admissionDate),
    ...(user.nameBadges ? { nameBadges: user.nameBadges } : {}) };
}
