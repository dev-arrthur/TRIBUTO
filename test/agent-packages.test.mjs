import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { sha256 } from '../src/api/validation.mjs';
import { AgentPackages, agentPublicOrigin, QUESTOR_AGENT_ID, ZEN_AGENT_ID, ZEN_LEGACY_AGENT_ID } from '../src/integrations/agent-packages.mjs';
import { zipAgentFiles } from '../src/integrations/agent-packages-zip.mjs';

const actor = { _id: 'a693fa12-d022-4cad-b10d-7c8acb56a5d6', active: true, role: 'admin', moduleGrants: {} };
const cnpj = '23456789000144';
const token = () => randomBytes(32).toString('base64url');

function fixture() {
  const agents = new Map(), tickets = new Map(), markers = new Set(), profiles = new Map(), audit = [];
  let now = Date.UTC(2026, 11, 1);
  const db = { async execute(sql, args) {
    if (sql.startsWith('INSERT IGNORE INTO platform_setup')) {
      const affectedRows = Number(!markers.has(args[0]));
      markers.add(args[0]); return [{ affectedRows }];
    }
    if (sql.startsWith('INSERT INTO platform_agents')) {
      const [id, name, token_sha256] = args;
      if (!agents.has(id)) agents.set(id, { id, name, token_sha256, active: 1, assignments: '[]' });
    } else if (sql.startsWith('INSERT IGNORE INTO platform_agent_profiles')) {
      if (!profiles.has(args[0])) profiles.set(args[0], args[1]);
    } else if (sql.startsWith('UPDATE platform_agents a JOIN platform_agent_profiles')) {
      const [name,id,prior] = args, agent = agents.get(id);
      if (agent?.active && agent.name === prior && profiles.get(id) === 'zen_legacy') agent.name = name;
    } else if (sql.startsWith('SELECT a.id,a.name,a.active,a.assignments')) {
      const agent = agents.get(args[0]); return [agent ? [{ ...agent, profile: profiles.get(args[0]) || 'desktop' }] : []];
    } else if (sql.startsWith('SELECT id,active')) {
      return [[agents.get(args[0])].filter(Boolean)];
    } else if (sql.startsWith('DELETE FROM platform_agent_activations')) {
      for (const [hash, ticket] of tickets) {
        if (!ticket.consumed_at && (sql.includes('WHERE agent_id') ? ticket.agent_id === args[0] : ticket.expires_at < args[0])) tickets.delete(hash);
      }
    } else if (sql.startsWith('INSERT INTO platform_agent_activations')) {
      const [hash, agent_id, issued_by, expires_at] = args;
      tickets.set(hash, { agent_id, issued_by, expires_at });
    } else if (sql.startsWith('SELECT credential_hash')) {
      const ticket = tickets.get(args[0]);
      return [ticket?.agent_id === args[1] ? [ticket] : []];
    } else if (sql.startsWith('SELECT id FROM platform_agents WHERE token_sha256')) {
      return [[...agents.values()].filter(a => a.token_sha256 === args[0])];
    } else if (sql.startsWith('UPDATE platform_agent_activations')) {
      const [credential_hash, consumed_at, hash] = args;
      if ([...tickets.values()].some(i => i.credential_hash === credential_hash)) throw Object.assign(Error('duplicate'), { code: 'ER_DUP_ENTRY' });
      Object.assign(tickets.get(hash), { credential_hash, consumed_at });
    } else assert.fail('Unexpected SQL ' + sql);
    return [{ affectedRows: 1 }];
  } };
  const platform = { pool: { query: async () => {}, execute: db.execute }, transaction: work => work(db),
    insertAudit: async (_db, action, who, id) => audit.push({ action, who, id }),
    async one(sql, [hash]) {
      assert.match(sql, /a\.active=1/);
      const ticket = [...tickets.values()].find(i => i.credential_hash === hash && i.consumed_at);
      const agent = agents.get(ticket?.agent_id);
      return agent?.active ? { ...agent, profile: profiles.get(agent.id) || 'desktop' } : null;
    } };
  return { packages: new AgentPackages(platform, { clock: () => new Date(now) }), agents, tickets, audit,
    advance: ms => { now += ms; } };
}

test('o cadastro inicial permanece vazio e a inicialização preserva edições, revogação e exclusão', async () => {
  const f = fixture();
  await f.packages.initialize();
  const agent = f.agents.get(QUESTOR_AGENT_ID);
  assert.equal(agent.assignments, '[]');
  agent.assignments = JSON.stringify([{ companyCnpj: cnpj, source: 'NFE' }]); agent.active = 0;
  const hash = agent.token_sha256;
  await f.packages.initialize();
  assert.equal(f.agents.get(QUESTOR_AGENT_ID).active, 0);
  assert.equal(agent.token_sha256, hash);
  assert.equal(JSON.parse(agent.assignments)[0].companyCnpj, cnpj);
  f.agents.delete(QUESTOR_AGENT_ID);
  await f.packages.initialize();
  assert.equal(f.agents.size, 2);
  assert.equal((await f.packages.issue(actor, ZEN_LEGACY_AGENT_ID)).profile, 'zen_legacy');
  const legacy = f.agents.get(ZEN_LEGACY_AGENT_ID);
  const customHash = legacy.token_sha256;
  legacy.name = 'Questor ZEN Antigo · Cadastro de empresas';
  await f.packages.initialize();
  assert.equal(legacy.name,'Questor ZEN Antigo · Cadastro e notas fiscais');
  assert.equal(legacy.token_sha256,customHash);
  legacy.name = 'ZEN da unidade';
  await f.packages.initialize();
  assert.equal(legacy.name,'ZEN da unidade');
  f.agents.get(ZEN_LEGACY_AGENT_ID).active = 0;
  await f.packages.initialize();
  await assert.rejects(f.packages.issue(actor, ZEN_LEGACY_AGENT_ID), {code:'AGENT_NOT_FOUND'});
  assert.ok(f.agents.get(ZEN_AGENT_ID));
  assert.equal((await f.packages.issue(actor, ZEN_AGENT_ID)).profile, 'zen');
});

test('ticket é temporário, de uso único, repetível somente com a mesma credencial e vinculado ao agente', async () => {
  const f = fixture();
  await f.packages.initialize();
  const id = QUESTOR_AGENT_ID, agent = f.agents.get(id);
  const originalHash = agent.token_sha256;
  const legacy = 'c13c21f3-239a-417b-8909-6defcf18189e';
  f.agents.set(legacy, { ...agent, id: legacy, name: 'Agente legado', token_sha256: sha256(token()) });
  const manifest = await f.packages.issue(actor, id);
  const input = { ticket: manifest.activationTicket, agentId: id, token: token() };
  assert.equal(f.tickets.has(input.ticket), false);
  await assert.rejects(f.packages.activate({ ...input, agentId: legacy }), { code: 'AGENT_ACTIVATION_DENIED' });
  assert.deepEqual(await f.packages.activate(input), { agentId: id, ok: true });
  const result = await f.packages.findByInstallationHash(sha256(input.token));
  assert.equal(result._id, id);
  const second = await f.packages.issue(actor, id);
  assert.equal((await f.packages.findByInstallationHash(sha256(input.token)))._id, id);
  assert.equal((await f.packages.activate(input)).ok, true);
  await assert.rejects(f.packages.activate({ ...input, token: token() }), { code: 'AGENT_ACTIVATION_DENIED' });
  const third = await f.packages.issue(actor, id);
  await assert.rejects(f.packages.activate({ ...input, ticket: second.activationTicket }), { code: 'AGENT_ACTIVATION_DENIED' });
  f.advance(21 * 60 * 1000);
  await assert.rejects(f.packages.activate({ ...input, token: token(), ticket: third.activationTicket }), { code: 'AGENT_ACTIVATION_DENIED' });
  assert.equal((await f.packages.activate(input)).ok, true);
  assert.equal(agent.token_sha256, originalHash);
  assert.equal(f.audit.filter(a => a.action === 'agent.activate').length, 1);
  assert.ok(!JSON.stringify([...f.tickets.values()]).includes(input.token));
  const legacyManifest = await f.packages.issue(actor, legacy);
  assert.equal((await f.packages.activate({ agentId: legacy, ticket: legacyManifest.activationTicket, token: token() })).ok, true);
  agent.active = 0;
  assert.equal(await f.packages.findByInstallationHash(sha256(input.token)), null);
  await assert.rejects(f.packages.activate(input), { code: 'AGENT_ACTIVATION_DENIED' });
});

test('download valida capacidade e escopo de todas as empresas e não usa o Host como origem', async () => {
  const f = fixture();
  await f.packages.initialize();
  f.agents.get(QUESTOR_AGENT_ID).assignments = JSON.stringify([{ companyCnpj: cnpj }]);
  const viewer = { ...actor, role: 'user', moduleGrants: { tecnologia: 'view' }, companyCnpjs: [cnpj] };
  await assert.rejects(f.packages.issue(viewer, QUESTOR_AGENT_ID), { code: 'AGENT_MANAGE_DENIED' });
  await assert.rejects(f.packages.issue({ ...actor, hiddenCompanyCnpjs: [cnpj] }, QUESTOR_AGENT_ID), { code: 'AGENT_NOT_FOUND' });
  assert.equal(f.tickets.size, 0);
  const manager = { ...viewer, moduleGrants: { tecnologia: 'manage' } };
  assert.equal((await f.packages.issue(manager, QUESTOR_AGENT_ID)).apiBaseUrl, agentPublicOrigin());
  for (const invalid of ['http://central.test', 'https://central.test/path', 'https://name:pass@central.test']) assert.throws(() => agentPublicOrigin(invalid));
});

function unpack(zip) {
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  const entries = new Map(), count = zip.readUInt16LE(end + 10);
  let cursor = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(cursor), 0x02014b50);
    const local = zip.readUInt32LE(cursor + 42), length = zip.readUInt32LE(cursor + 20), nameLength = zip.readUInt16LE(cursor + 28);
    const name = zip.subarray(cursor + 46, cursor + 46 + nameLength).toString();
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    const dataAt = local + 30 + nameLength;
    const bytes = inflateRawSync(zip.subarray(dataAt, dataAt + length));
    assert.equal(bytes.length, zip.readUInt32LE(cursor + 24));
    entries.set(name, bytes.toString());
    cursor += 46 + nameLength;
  }
  assert.equal(cursor, end);
  return entries;
}

test('os perfis Desktop e ZEN aceitam somente seus vínculos específicos', async () => {
  const f = fixture();
  await f.packages.initialize();
  f.agents.get(ZEN_AGENT_ID).assignments = JSON.stringify([{ companyCnpj: cnpj, source: 'NFE' }]);
  await assert.rejects(f.packages.issue(actor, ZEN_AGENT_ID), { code: 'AGENT_PROFILE_SCOPE' });
  f.agents.get(QUESTOR_AGENT_ID).assignments = JSON.stringify([{ companyCnpj: cnpj, source: 'ZEN_EMPRESA' }]);
  await assert.rejects(f.packages.issue(actor, QUESTOR_AGENT_ID), { code: 'AGENT_PROFILE_SCOPE' });
  f.agents.get(ZEN_AGENT_ID).assignments = JSON.stringify([{ companyCnpj: cnpj, source: 'ZEN_EMPRESA' }]);
  assert.equal((await f.packages.issue(actor, ZEN_AGENT_ID)).profile, 'zen');
  f.agents.get(ZEN_LEGACY_AGENT_ID).assignments = JSON.stringify([{companyCnpj:cnpj,source:'ZEN_EMPRESA'}]);
  const legacy = await f.packages.issue(actor, ZEN_LEGACY_AGENT_ID);
  const secret = token();
  await f.packages.activate({ agentId:legacy.agentId, ticket:legacy.activationTicket, token:secret });
  assert.equal((await f.packages.findByInstallationHash(sha256(secret))).installationProfile,'zen_legacy');
  f.agents.get(ZEN_LEGACY_AGENT_ID).assignments = JSON.stringify([{companyCnpj:cnpj,source:'NFSE'}]);
  assert.equal((await f.packages.issue(actor,ZEN_LEGACY_AGENT_ID)).profile,'zen_legacy');
  f.agents.get(ZEN_LEGACY_AGENT_ID).assignments = JSON.stringify([{companyCnpj:cnpj,source:'CND'}]);
  await assert.rejects(f.packages.issue(actor,ZEN_LEGACY_AGENT_ID), {code:'AGENT_PROFILE_SCOPE'});
  await assert.rejects(f.packages.handlePlatform({ req: { method: 'POST' }, route: '/technology/agents/' + '-'.repeat(36) + '/package', user: actor }), { code: 'AGENT_NOT_FOUND' });
});

test('pacote contém somente instalador, conector e manifesto com ativação efêmera', async () => {
  const f = fixture();
  await f.packages.initialize();
  const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
  assert.equal(await f.packages.handlePlatform({ req: { method: 'POST', headers: { host: 'other.invalid' } }, res, user: actor,
    route: '/technology/agents/' + QUESTOR_AGENT_ID + '/package' }), true);
  assert.equal(res.headers['content-type'], 'application/zip');
  assert.match(res.headers['cache-control'], /no-store/);
  const entries = unpack(res.body);
  assert.deepEqual([...entries.keys()].sort(), [
    'agente.py', 'windows_agent.py', 'questor_desktop.py', 'questor_runner.py', 'zen.py', 'zen_legacy.py', 'zen_fiscal.py', 'zen_fiscal_docs.py', 'zen_fiscal_review.py', 'zen_fiscal_archive.py',
    'local_panel.py', 'painel_config.py', 'zen_panel_test.py', 'panel.html', 'panel.css', 'panel.js',
    'Iniciar.cmd', 'LEIA-ME.txt', 'Guia-de-instalacao.html', 'guia-agentes-questor.css', 'questor.json', 'agent-package.json',
  ].sort());
  const manifest = JSON.parse(entries.get('agent-package.json'));
  assert.deepEqual(Object.keys(manifest).sort(), ['schemaVersion','agentId','name','profile','apiBaseUrl','activationTicket','expiresAt'].sort());
  assert.equal(manifest.apiBaseUrl, agentPublicOrigin());
  assert.equal(manifest.profile, 'desktop');
  assert.ok(f.tickets.has(sha256(manifest.activationTicket)));
  for (const [id, profile] of [[ZEN_AGENT_ID,'zen'],[ZEN_LEGACY_AGENT_ID,'zen_legacy']]) {
    await f.packages.handlePlatform({ req:{method:'POST'},res,user:actor,route:'/technology/agents/' + id + '/package' });
    const zenEntries = unpack(res.body);
    assert.deepEqual([...zenEntries.keys()].sort(), [...entries.keys()].sort());
    assert.match(zenEntries.get('agente.py'), /^VERSION = "python-1\.4\.1"$/m);
    assert.match(zenEntries.get('Guia-de-instalacao.html'), /python-1\.4\.1/);
    assert.equal(JSON.parse(zenEntries.get('agent-package.json')).profile, profile);
    assert.match(zenEntries.get('Guia-de-instalacao.html'), /href=["'](?:\.\/)?guia-agentes-questor\.css["']/);
    assert.ok(zenEntries.get('guia-agentes-questor.css').trim().length > 0);
  }
  assert.throws(() => zipAgentFiles([{ name: '../private', content: '' }]));
});
