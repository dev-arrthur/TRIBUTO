const resources = { dossiers: 'Dossiês', clients: 'Empresas e Clientes' };
const actions = { read: 'Visualizar', create: 'Criar', edit: 'Editar', delete: 'Excluir' };
const dossierActions = { read: 'dossierRead', create: 'dossierCreate', edit: 'dossierCreate', delete: 'dossierCreate' };
const sectors = ['sucesso-do-cliente', 'diretoria'];

export function resourceAllowed(session, resource, action = 'read', sector) {
  if (!session?.user || session.user.active === false) return false;
  const explicit = session.user.resourceGrants?.[resource] || {};
  const allowed = session.resourcePermissions?.[resource];
  const legacy = op => resource === 'clients' ? session.user.role === 'admin'
    : sectors.some(id => session.capabilities?.[id]?.[dossierActions[op]]);
  const effective = op => allowed?.[op] ?? explicit[op] ?? legacy(op);
  if (!effective('read') || !effective(action)) return false;
  if (!sector || resource !== 'dossiers') return true;
  const local = op => explicit[op] ?? session.capabilities?.[sector]?.[dossierActions[op]];
  return Boolean(local('read') && local(action));
}

export function renderResourceGrants(host, initial = {}) {
  host.replaceChildren();
  for (const [key, title] of Object.entries(resources)) {
    const group = document.createElement('fieldset');
    group.className = 'grant-module';
    const legend = document.createElement('legend');
    legend.textContent = title;
    group.append(legend);
    for (const [action, label] of Object.entries(actions)) {
      const row = document.createElement('label');
      row.className = 'grant-level';
      const caption = action === 'delete' ? (key === 'dossiers' ? 'Excluir (arquivar ou restaurar)' : 'Excluir (desativar ou reativar)') : label;
      const select = document.createElement('select');
      select.dataset.resource = key;
      select.dataset.operation = action;
      select.setAttribute('aria-label', caption + ' · ' + title);
      select.append(new Option('Usar padrão do perfil', ''), new Option('Permitir', 'allow'), new Option('Bloquear', 'deny'));
      select.value = initial[key]?.[action] === true ? 'allow' : initial[key]?.[action] === false ? 'deny' : '';
      row.append(document.createTextNode(caption), select);
      group.append(row);
    }
    host.append(group);
  }
}

export function readResourceGrants(host) {
  const grants = {};
  for (const select of host.querySelectorAll('select[data-resource]')) {
    if (!select.value) continue;
    const resource = (grants[select.dataset.resource] ||= {});
    resource[select.dataset.operation] = select.value === 'allow';
  }
  return grants;
}
