import { isAgentProfile, isZenProfile } from './agent-profiles.mjs';
import { randomUUID } from 'node:crypto';
import { ApiError, CONSULTATION_CATEGORIES, sha256 } from '../api/validation.mjs';
import { newSecret } from '../platform/auth.mjs';
import { validNumericCnpj } from '../platform/brazilian-documents.mjs';
import { canAccessCompany, canPerform } from '../platform/policy.mjs';

const desktopSources = new Set(['NFE', 'NFCE', 'CTE', 'NFSE']);
const entryPath = /^\/technology\/agents\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
const fail = (status, code, message) => { throw new ApiError(status, code, message); };
const key = entry => entry.companyCnpj + ':' + entry.source;
const assignmentsFrom = row => typeof row.assignments === 'string' ? JSON.parse(row.assignments) : row.assignments;
const missing = () => fail(404, 'AGENT_NOT_FOUND', 'Agente indisponível.');

function validName(name) {
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
    fail(400, 'AGENT_NAME', 'Informe um nome de 2 a 100 caracteres.');
  }
  return name.trim();
}

function reviewAssignments(user, entries, profile, original = []) {
  if (!Array.isArray(entries) || entries.length > 1000) fail(400, 'AGENT_ASSIGNMENTS', 'Selecione até mil vínculos.');
  const previous = new Map(original.map(item => [key(item), item]));
  const seen = new Set();
  return entries.map(entry => {
    if (!entry || !validNumericCnpj(entry.companyCnpj) || !canAccessCompany(user, entry.companyCnpj)) {
      fail(400, 'AGENT_COMPANY', 'Selecione uma empresa disponível na sua carteira.');
    }
    const id = key(entry), prior = previous.get(id);
    const compatible = isZenProfile(profile) ? entry.source === 'ZEN_EMPRESA' : desktopSources.has(entry.source);
    if (!compatible && !(prior && profile === 'desktop' && Object.hasOwn(CONSULTATION_CATEGORIES, entry.source))) {
      fail(400, 'AGENT_SOURCE', 'A fonte selecionada pertence a outro tipo de agente.');
    }
    if (seen.has(id)) fail(400, 'AGENT_DUPLICATE', 'Este vínculo de empresa e fonte foi selecionado mais de uma vez.');
    seen.add(id);
    const startNsu = entry.startNsu ?? prior?.startNsu ?? '0';
    if (typeof startNsu !== 'string' || !/^(0|[1-9]\d{0,14})$/.test(startNsu)) fail(400, 'AGENT_NSU', 'NSU inicial inválido.');
    return { ...prior, companyCnpj: entry.companyCnpj, source: entry.source, startNsu };
  });
}

async function validateCompanies(connection, entries, previous) {
  const retained = new Set(previous.map(entry => entry.companyCnpj));
  const ids = [...new Set(entries.map(entry => entry.companyCnpj))].filter(id => !retained.has(id));
  if (!ids.length) return;
  const [rows] = await connection.execute('SELECT cnpj FROM platform_companies WHERE active=1 AND cnpj IN (' +
    ids.map(() => '?').join(',') + ')', ids);
  if (rows.length !== ids.length) fail(400, 'AGENT_COMPANY', 'Uma das empresas selecionadas está indisponível.');
}

function signature(entries) {
  return Array.isArray(entries) ? entries.map(e => e && [e.companyCnpj, e.source, e.startNsu ?? '0'].join(':')).sort().join('|') : null;
}

export function createAgentManagementRouter(store) {
  return async ({ req, res, route, user, readBody, send }) => {
    const target = entryPath.exec(route);
    const creating = route === '/technology/agents' && req.method === 'POST';
    if (!creating && !(target && ['PATCH', 'DELETE'].includes(req.method))) return false;
    if (!canPerform(user, 'tecnologia', 'agentManage')) fail(403, 'FORBIDDEN', 'Sem permissão para gerenciar agentes em Tecnologia.');
    const deleting = req.method === 'DELETE';
    const data = deleting ? {} : await readBody(req);
    const id = creating ? randomUUID() : target[1].toLowerCase();
    const agent = await store.transaction(async connection => {
      let previous = [], name, profile;
      if (creating) {
        profile = data.profile ?? 'desktop';
        if (!isAgentProfile(profile)) fail(400, 'AGENT_PROFILE', 'Selecione o tipo do agente.');
      } else {
        const [[row]] = await connection.execute(`SELECT a.name,a.active,a.assignments,p.profile FROM platform_agents a
          LEFT JOIN platform_agent_profiles p ON p.agent_id=a.id WHERE a.id=? FOR UPDATE`, [id]);
        if (!row || !Number(row.active)) missing();
        previous = assignmentsFrom(row);
        if (!previous.every(entry => canAccessCompany(user, entry.companyCnpj))) missing();
        if (deleting) {
          await connection.execute('UPDATE platform_agents SET active=0,revoked_at=UTC_TIMESTAMP(3) WHERE id=?', [id]);
          await store.insertAudit(connection, 'agent.revoke', user._id, id);
          return;
        }
        name = row.name;
        profile = row.profile || 'desktop';
        if (data.profile !== undefined && data.profile !== profile) fail(400, 'AGENT_PROFILE', 'O tipo pertence à instalação deste agente.');
        if (data.expected && (data.expected.name !== name || signature(data.expected.assignments) !== signature(previous))) {
          fail(409, 'AGENT_CHANGED', 'Outra pessoa atualizou este agente. Reabra o cadastro para conferir os vínculos.');
        }
      }
      if (creating || data.name !== undefined) name = validName(data.name);
      const entries = creating || data.assignments !== undefined ? reviewAssignments(user, data.assignments, profile, previous) : previous;
      if (creating && !entries.length) fail(400, 'AGENT_ASSIGNMENTS', 'Selecione pelo menos uma empresa e uma fonte.');
      if (!creating && data.name === undefined && data.assignments === undefined) fail(400, 'AGENT_INPUT', 'Informe o nome ou os vínculos.');
      await validateCompanies(connection, entries, previous);
      if (creating) {
        // Python installations authenticate with the separate one-time activation flow.
        await connection.execute(`INSERT INTO platform_agents (id,name,active,token_sha256,assignments,created_at)
          VALUES (?,?,1,?,?,UTC_TIMESTAMP(3))`, [id, name, sha256(newSecret()), JSON.stringify(entries)]);
        await connection.execute('INSERT INTO platform_agent_profiles (agent_id,profile) VALUES (?,?)', [id, profile]);
      } else {
        await connection.execute('UPDATE platform_agents SET name=?,assignments=? WHERE id=?', [name, JSON.stringify(entries), id]);
        if (signature(entries) !== signature(previous)) {
          await connection.execute('DELETE FROM platform_agent_activations WHERE agent_id=? AND consumed_at IS NULL', [id]);
        }
      }
      await store.insertAudit(connection, creating ? 'agent.create' : 'agent.update', user._id, id, { profile, assignments: entries.map(key) });
      return { id, name, profile, active: true, assignments: entries };
    });
    send(res, creating ? 201 : 200, deleting ? { ok: true } : { agent });
    return true;
  };
}
