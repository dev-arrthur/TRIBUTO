import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ApiError, sha256 } from '../api/validation.mjs';
import { canAccessCompany, canPerform } from '../platform/policy.mjs';
import { isAgentProfile, supportsAgentSource } from './agent-profiles.mjs';
import { zipAgentFiles } from './agent-packages-zip.mjs';

export const QUESTOR_AGENT_ID = '32700659-a4a2-4663-bdb8-2fdca587d482';
export const ZEN_AGENT_ID = 'adb1ac62-070a-480d-a72c-ec59aa386dc3';
export const ZEN_LEGACY_AGENT_ID = 'f1a8f301-923a-4a17-8434-71ee4b70c9ed';
const DEFAULT_ORIGIN = 'https://authentic-lightcyan-wallaby-50.hostingersite.com';
const ZEN_LEGACY_NAME = 'Questor ZEN Antigo · Cadastro e notas fiscais';
const SEEDS = [
  { id: QUESTOR_AGENT_ID, marker: 'questor-agent-v1', name: 'Questor Desktop · Servidor local', profile: 'desktop' },
  { id: ZEN_AGENT_ID, marker: 'questor-zen-v1', name: 'Questor ZEN · Cadastro de empresas', profile: 'zen' },
  { id: ZEN_LEGACY_AGENT_ID, marker: 'zen-legacy-v1', name: ZEN_LEGACY_NAME, profile: 'zen_legacy' },
];
const TICKET_MS = 20 * 60 * 1000;
const credential = () => randomBytes(32).toString('base64url');
const PACKAGE_ROUTE = /^\/technology\/agents\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/package$/i;
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const SECRET = /^[A-Za-z0-9_-]{43}$/;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS platform_agent_profiles (
    agent_id CHAR(36) NOT NULL PRIMARY KEY, profile VARCHAR(16) NOT NULL,
    FOREIGN KEY (agent_id) REFERENCES platform_agents(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_agent_activations (
    ticket_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY, agent_id CHAR(36) NOT NULL,
    issued_by CHAR(36) NOT NULL, expires_at DATETIME(3) NOT NULL,
    consumed_at DATETIME(3) NULL, credential_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    KEY idx_agent_activation (agent_id,consumed_at), KEY idx_agent_activation_expiry (expires_at),
    UNIQUE KEY uq_agent_installation_credential (credential_hash),
    FOREIGN KEY (agent_id) REFERENCES platform_agents(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

const ARTIFACTS = [
  ...[
    'agente.py', 'windows_agent.py', 'questor_desktop.py', 'questor_runner.py', 'zen.py', 'zen_legacy.py',
    'zen_fiscal.py', 'zen_fiscal_docs.py', 'zen_fiscal_review.py', 'zen_fiscal_archive.py',
    'local_panel.py', 'painel_config.py', 'zen_panel_test.py', 'panel.html', 'panel.css', 'panel.js',
    'Iniciar.cmd', 'LEIA-ME.txt',
  ].map(name => [name, '../agent/python/' + name]),
  ['Guia-de-instalacao.html', '../../web/guia-agentes-questor.html'],
  ['guia-agentes-questor.css', '../../web/guia-agentes-questor.css'],
  ['questor.json', '../../config/questor.example.json'],
];

function denied() { throw new ApiError(401, 'AGENT_ACTIVATION_DENIED', 'Ativação indisponível. Confira o pacote ou solicite um novo.'); }
function missing() { throw new ApiError(404, 'AGENT_NOT_FOUND', 'Agente indisponível.'); }
function parseAssignments(value) {
  const list = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(list)) throw new Error('Vínculos de agente inválidos');
  return list;
}
function milliseconds(date) {
  if (date instanceof Date) return date.getTime();
  return Date.parse(String(date).replace(' ', 'T') + 'Z');
}
export function agentPublicOrigin(value) {
  const url = new URL(value || DEFAULT_ORIGIN);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('AGENT_PUBLIC_URL deve ser a origem HTTPS da Central.');
  }
  return url.origin;
}

async function loadAssets() {
  return Promise.all(ARTIFACTS.map(async ([name, source]) => {
    const bytes = await readFile(new URL(source, import.meta.url));
    const content = name.endsWith('.cmd') ? bytes.toString('utf8').replace(/\r?\n/g, '\r\n') : bytes;
    return { name, content };
  }));
}

export class AgentPackages {
  constructor(platformStore, { clock = () => new Date(), publicUrl = process.env.AGENT_PUBLIC_URL } = {}) {
    this.platform = platformStore;
    this.clock = clock;
    this.publicOrigin = agentPublicOrigin(publicUrl);
  }

  async initialize() {
    for (const sql of SCHEMA) await this.platform.pool.query(sql);
    await this.platform.transaction(async db => {
      // Keep the marker after an administrator deletes the agent. A deployment must not restore it.
      for (const seed of SEEDS) {
        const [marker] = await db.execute('INSERT IGNORE INTO platform_setup (id,created_at) VALUES (?,?)', [seed.marker, this.clock()]);
        if (!marker.affectedRows) continue;
        await db.execute(`INSERT INTO platform_agents (id,name,active,token_sha256,assignments,created_at)
          VALUES (?,?,1,?,'[]',?) ON DUPLICATE KEY UPDATE id=platform_agents.id`,
        [seed.id, seed.name, sha256(credential()), this.clock()]);
        await db.execute('INSERT IGNORE INTO platform_agent_profiles (agent_id,profile) VALUES (?,?)', [seed.id, seed.profile]);
      }
      await db.execute(`UPDATE platform_agents a JOIN platform_agent_profiles p ON p.agent_id=a.id
        SET a.name=? WHERE a.id=? AND p.profile='zen_legacy' AND a.active=1 AND BINARY a.name=BINARY ?`,
      [ZEN_LEGACY_NAME, ZEN_LEGACY_AGENT_ID, 'Questor ZEN Antigo · Cadastro de empresas']);
    });
    await this.platform.pool.execute('DELETE FROM platform_agent_activations WHERE consumed_at IS NULL AND expires_at < ?', [this.clock()]);
  }

  async issue(user, id) {
    if (!canPerform(user, 'tecnologia', 'agentManage')) throw new ApiError(403, 'AGENT_MANAGE_DENIED', 'Sem permissão para baixar o pacote deste agente.');
    return this.platform.transaction(async db => {
      const [[agent]] = await db.execute(`SELECT a.id,a.name,a.active,a.assignments,COALESCE(p.profile,'desktop') AS profile
        FROM platform_agents a LEFT JOIN platform_agent_profiles p ON p.agent_id=a.id WHERE a.id=? FOR UPDATE`, [id]);
      if (!agent || !Number(agent.active)) missing();
      const assignments = parseAssignments(agent.assignments);
      if (!assignments.every(a => canAccessCompany(user, a.companyCnpj))) missing();
      // Earlier Desktop enrollments can contain additional non-fiscal consultation sources.
      const compatible = item => agent.profile === 'desktop' ? item.source !== 'ZEN_EMPRESA' : supportsAgentSource(agent.profile, item.source);
      if (!isAgentProfile(agent.profile) || !assignments.every(compatible)) {
        throw new ApiError(409, 'AGENT_PROFILE_SCOPE', 'Revise as fontes selecionadas para o tipo deste agente.');
      }
      const ticket = credential(), expires = new Date(this.clock().getTime() + TICKET_MS);
      // Multiple downloads leave running installations intact. Only the most recent unused ticket can enroll.
      await db.execute('DELETE FROM platform_agent_activations WHERE agent_id=? AND consumed_at IS NULL', [id]);
      await db.execute('INSERT INTO platform_agent_activations (ticket_hash,agent_id,issued_by,expires_at) VALUES (?,?,?,?)',
        [sha256(ticket), id, user._id, expires]);
      await this.platform.insertAudit(db, 'agent.package.download', user._id, id);
      return { schemaVersion: 1, agentId: id, name: agent.name, profile: agent.profile, apiBaseUrl: this.publicOrigin,
        activationTicket: ticket, expiresAt: expires.toISOString() };
    });
  }

  async handlePlatform({ req, res, route, user }) {
    const match = PACKAGE_ROUTE.exec(route);
    if (req.method !== 'POST' || !route.startsWith('/technology/agents/') || !route.endsWith('/package')) return false;
    if (!match) missing();
    const id = match[1].toLowerCase();
    if (!canPerform(user, 'tecnologia', 'agentManage')) throw new ApiError(403, 'AGENT_MANAGE_DENIED', 'Sem permissão para baixar o pacote deste agente.');
    const files = await loadAssets();
    const settings = await this.issue(user, id);
    const zip = zipAgentFiles([...files, { name: 'agent-package.json', content: JSON.stringify(settings, null, 2) }]);
    res.writeHead(200, { 'content-type': 'application/zip', 'content-length': zip.length,
      'content-disposition': 'attachment; filename="TRIBUTO-Agente-' + id + '.zip"', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
    res.end(zip);
    return true;
  }

  activate(input) {
    if (typeof input?.agentId !== 'string' || !UUID.test(input.agentId) || typeof input.ticket !== 'string' || !SECRET.test(input.ticket) ||
        typeof input.token !== 'string' || !SECRET.test(input.token) || input.ticket === input.token) denied();
    const id = input.agentId.toLowerCase(), ticketHash = sha256(input.ticket), requestedHash = sha256(input.token);
    return this.platform.transaction(async db => {
      const [[agent]] = await db.execute('SELECT id,active FROM platform_agents WHERE id=? FOR UPDATE', [id]);
      if (!agent || !Number(agent.active)) denied();
      const [[ticket]] = await db.execute(`SELECT credential_hash,consumed_at,expires_at,issued_by FROM platform_agent_activations
        WHERE ticket_hash=? AND agent_id=? FOR UPDATE`, [ticketHash, id]);
      if (!ticket) denied();
      if (ticket.consumed_at) {
        // A lost HTTP response is recoverable only with the credential already persisted on this installation.
        if (ticket.credential_hash !== requestedHash) denied();
      } else {
        const now = this.clock();
        if (!(milliseconds(ticket.expires_at) > now.getTime())) denied();
        const [[legacy]] = await db.execute('SELECT id FROM platform_agents WHERE token_sha256=?', [requestedHash]);
        if (legacy) denied();
        try {
          await db.execute('UPDATE platform_agent_activations SET credential_hash=?,consumed_at=? WHERE ticket_hash=?', [requestedHash, now, ticketHash]);
        } catch (error) {
          if (error.code === 'ER_DUP_ENTRY') denied();
          throw error;
        }
        await this.platform.insertAudit(db, 'agent.activate', ticket.issued_by, id);
      }
      return { ok: true, agentId: id };
    });
  }

  async findByInstallationHash(hash) {
    const row = await this.platform.one(`SELECT a.id,a.name,a.active,a.assignments,COALESCE(p.profile,'desktop') AS profile FROM platform_agent_activations i
      INNER JOIN platform_agents a ON a.id=i.agent_id AND a.active=1
      LEFT JOIN platform_agent_profiles p ON p.agent_id=a.id
      WHERE i.credential_hash=? AND i.consumed_at IS NOT NULL`, [hash]);
    return row ? { _id: row.id, name: row.name, active: true, installationProfile: row.profile || 'desktop', assignments: parseAssignments(row.assignments) } : null;
  }
}
