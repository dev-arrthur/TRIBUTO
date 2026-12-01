import { createHash } from 'node:crypto';
import { lockedAgentProfile } from '../api/agent-scope.mjs';
import { isAgentProfile, isZenProfile } from './agent-profiles.mjs';
import { QUESTOR_AGENT_ID, ZEN_AGENT_ID, ZEN_LEGACY_AGENT_ID } from './agent-packages.mjs';
import { ApiError } from '../api/validation.mjs';
import { canAccessCompany, canPerform, companyScope } from '../platform/policy.mjs';

const ASCII = 'CHARACTER SET ascii COLLATE ascii_bin';
const tables = [
  `CREATE TABLE IF NOT EXISTS platform_agent_presence (
    agent_id VARCHAR(64) ${ASCII} NOT NULL, first_seen DATETIME(3) NOT NULL,
    valid_until DATETIME(3) NOT NULL, process_seconds BIGINT UNSIGNED NULL,
    PRIMARY KEY(agent_id,first_seen), KEY presence_period (agent_id,valid_until)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_agent_query_events (
    agent_id VARCHAR(64) ${ASCII} NOT NULL, event_id VARCHAR(80) ${ASCII} NOT NULL,
    company_cnpj CHAR(14) ${ASCII} NOT NULL, source VARCHAR(16) ${ASCII} NOT NULL,
    provider VARCHAR(16) ${ASCII} NOT NULL, outcome VARCHAR(8) ${ASCII} NOT NULL,
    observed_at DATETIME(3) NOT NULL, document_count INT UNSIGNED NULL, duration_ms INT UNSIGNED NULL,
    error_code VARCHAR(64) ${ASCII} NULL, batch_id VARCHAR(80) ${ASCII} NULL, digest CHAR(64) ${ASCII} NOT NULL,
    PRIMARY KEY(agent_id,event_id), UNIQUE KEY agent_query_batch (agent_id,batch_id),
    KEY agent_query_time (agent_id,observed_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS platform_agent_consultation_log (
    agent_id VARCHAR(64) ${ASCII} NOT NULL, digest CHAR(64) ${ASCII} NOT NULL,
    company_cnpj CHAR(14) ${ASCII} NOT NULL, category VARCHAR(24) ${ASCII} NOT NULL,
    observed_at DATETIME(3) NOT NULL, item_count INT UNSIGNED NOT NULL,
    PRIMARY KEY(agent_id,digest), KEY agent_consultation_time (agent_id,observed_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];
const DAY = 86_400_000;
const agentPattern = /^[a-zA-Z0-9_-]{2,64}$/;
const eventPattern = /^[a-zA-Z0-9_-]{1,80}$/;
const sources = new Set(['NFSE', 'NFE', 'NFCE', 'CTE','ZEN_EMPRESA']);
const bad = message => { throw new ApiError(400, 'INVALID_AGENT_MONITOR', message); };
const denied = () => { throw new ApiError(403, 'FORBIDDEN', 'Acesso não autorizado para este agente ou vínculo.'); };
const missing = () => { throw new ApiError(404, 'AGENT_NOT_FOUND', 'Agente não encontrado.'); };
const dateMs = value => value instanceof Date ? value.getTime() : Date.parse(String(value).replace(' ', 'T').replace(/Z?$/, 'Z'));
const iso = value => value ? new Date(dateMs(value)).toISOString() : null;
const marks = values => values.map(() => '?').join(',');
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const nullableInt = (n, max) => n == null || (Number.isSafeInteger(n) && n >= 0 && n <= max);
const assignments = raw => Array.isArray(raw) ? raw : JSON.parse(raw || '[]');

// Heartbeats are emitted every 20 seconds in managed mode. Older agents report once per collection cycle.
const heartbeatGrace = processSeconds => processSeconds == null ? 180_000 : 60_000;

export function readMonitorEvents(input, now = new Date()) {
  if (!object(input) || Object.keys(input).length !== 1 || !Array.isArray(input.events) || !input.events.length || input.events.length > 100) {
    bad('Envie de 1 a 100 eventos de consulta.');
  }
  const keys = new Set(['id','companyCnpj','source','provider','status','observedAt','documents','durationMs','batchId','code']);
  return input.events.map(e => {
    if (!object(e) || Object.keys(e).some(k => !keys.has(k)) || !eventPattern.test(typeof e.id === 'string' ? e.id : '') ||
        typeof e.companyCnpj !== 'string' || !/^\d{14}$/.test(e.companyCnpj) || !sources.has(e.source) ||
        !isAgentProfile(e.provider) || !['success','error'].includes(e.status)) bad('Confira o identificador, a empresa, a origem e o resultado.');
    const observed = typeof e.observedAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(e.observedAt)
      ? Date.parse(e.observedAt) : NaN;
    if ((e.source === 'ZEN_EMPRESA') !== isZenProfile(e.provider) || (isZenProfile(e.provider) && e.batchId != null) || !Number.isFinite(observed) ||
        new Date(observed).toISOString().slice(0,19) !== e.observedAt.slice(0,19) || observed > now.getTime() + 300_000 ||
        !nullableInt(e.documents, 1_000_000) || !nullableInt(e.durationMs, 0xffffffff) ||
        (e.batchId != null && (typeof e.batchId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(e.batchId) || e.status !== 'success')) ||
        (e.code != null && (typeof e.code !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(e.code) ||
          (e.status === 'success' && !(e.source === 'ZEN_EMPRESA' && e.code === 'ZEN_COMPANY_VERIFIED'))))) {
      bad('Confira os metadados da consulta.');
    }
    return { id: e.id, companyCnpj: e.companyCnpj, source: e.source, provider: e.provider, status: e.status,
      observedAt: new Date(observed).toISOString(), documents: e.documents ?? null, durationMs: e.durationMs ?? null,
      batchId: e.batchId ?? null, code: e.code ?? null };
  });
}

export function presenceStats(spans, firstSeen, from, until) {
  const start = firstSeen ? Math.max(from, dateMs(firstSeen)) : until;
  const observed = Math.max(0, until - start);
  let online = 0, covered = start;
  for (const span of spans) {
    const left = Math.max(covered, start, dateMs(span.first_seen));
    const right = Math.min(until, dateMs(span.valid_until));
    if (right > left) { online += right - left; covered = right; }
  }
  return { onlineSeconds: Math.floor(online / 1000), observedSeconds: Math.floor(observed / 1000),
    uptimePercent: observed ? Math.round(10000 * online / observed) / 100 : null };
}

// Unify provider calls, acknowledged pages from older agents, exported consultation snapshots and batch transfers.
// A page stays one query even if the durable local event arrives later than its server-side receipt.
function activityQuery(ids, companies, since, hiddenCompanies) {
  const args = [];
  function where(alias, time) {
    args.push(...ids);
    let s = `${alias}.agent_id IN (${marks(ids)})`;
    if (companies !== null) {
      if (!companies.length) return s + ' AND 1=0';
      s += ` AND ${alias}.company_cnpj IN (${marks(companies)})`;
      args.push(...companies);
    } else if (hiddenCompanies.length) {
      s += ` AND ${alias}.company_cnpj NOT IN (${marks(hiddenCompanies)})`;
      args.push(...hiddenCompanies);
    }
    if (since) { s += ' AND ' + alias + '.' + time + '>=?'; args.push(since); }
    return s;
  }
  const sql = `SELECT CONCAT('q:',e.event_id) AS id,e.agent_id,e.company_cnpj,e.source,e.provider,e.outcome AS status,
      e.observed_at,e.document_count AS documents,e.error_code AS code,e.duration_ms,'query' AS kind
    FROM platform_agent_query_events e WHERE ${where('e','observed_at')}
    UNION ALL SELECT CONCAT('r:',r.batch_id),r.agent_id,r.company_cnpj,r.source,r.provider,'success',r.observed_at,
      r.document_count,NULL,NULL,'query' FROM platform_questor_receipts r WHERE ${where('r','observed_at')}
      AND NOT EXISTS (SELECT 1 FROM platform_agent_query_events e WHERE e.agent_id=r.agent_id AND e.batch_id=r.batch_id
        AND e.company_cnpj=r.company_cnpj AND e.source=r.source AND e.provider=r.provider)
    UNION ALL SELECT CONCAT('s:',s.digest),s.agent_id,s.company_cnpj,s.category,'export','success',s.observed_at,
      s.item_count,NULL,NULL,'snapshot' FROM platform_agent_consultation_log s WHERE ${where('s','observed_at')}
    UNION ALL SELECT CONCAT('b:',b.id),b.agent_id,b.company_cnpj,b.source,'fiscal','success',b.received_at,
      b.document_count,NULL,NULL,'batch' FROM batches b WHERE ${where('b','received_at')}`;
  return { sql, args };
}

export class AgentMonitorStore {
  constructor(platformStore, { clock = () => new Date() } = {}) { this.platform = platformStore; this.clock = clock; }
  async initialize() {
    for (const sql of tables) await this.platform.pool.query(sql);
    const [[column]] = await this.platform.pool.execute(`SELECT CHARACTER_MAXIMUM_LENGTH AS capacity FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='platform_agent_query_events' AND COLUMN_NAME='provider'`);
    if (Number(column?.capacity) < 16) {
      await this.platform.pool.query(`ALTER TABLE platform_agent_query_events MODIFY provider VARCHAR(16) ${ASCII} NOT NULL`);
    }
    // Only the most recently stored snapshot per company/category exists before this version.
    await this.platform.pool.execute(`INSERT IGNORE INTO platform_agent_consultation_log
      (agent_id,digest,company_cnpj,category,observed_at,item_count)
      SELECT agent_id,digest,company_cnpj,category,observed_at,JSON_LENGTH(items_json) FROM platform_client_collected_consultations`);
    // Older health contains just the last contact. Begin measurement there, without inventing previous online time.
    await this.platform.pool.execute(`INSERT IGNORE INTO platform_agent_presence(agent_id,first_seen,valid_until)
      SELECT h.agent_id,h.server_time,DATE_ADD(h.server_time,INTERVAL 180 SECOND) FROM agents_health h
      WHERE NOT EXISTS (SELECT 1 FROM platform_agent_presence p WHERE p.agent_id=h.agent_id)`);
  }

  heartbeat(agentId, hb) {
    return this.platform.transaction(async db => {
      const [[account]] = await db.execute('SELECT active FROM platform_agents WHERE id=? FOR UPDATE', [agentId]);
      if (account && !Number(account.active)) throw new ApiError(401, 'UNAUTHORIZED', 'Credencial do agente inválida.');
      const now = this.clock(), expires = new Date(now.getTime() + heartbeatGrace(hb.processUptimeSeconds));
      // The health row serializes concurrent heartbeats, including the first receipt for a new installation.
      await db.execute(`INSERT INTO agents_health (agent_id,hostname,version,queued_batches,server_time) VALUES (?,?,?,?,?)
        ON DUPLICATE KEY UPDATE hostname=VALUES(hostname),version=VALUES(version),queued_batches=VALUES(queued_batches),
          server_time=GREATEST(server_time,VALUES(server_time))`, [agentId, hb.hostname, hb.version, hb.queuedBatches, now]);
      const [[open]] = await db.execute(`SELECT first_seen,valid_until FROM platform_agent_presence WHERE agent_id=?
        ORDER BY first_seen DESC LIMIT 1 FOR UPDATE`, [agentId]);
      if (open && dateMs(open.valid_until) >= now.getTime()) {
        await db.execute(`UPDATE platform_agent_presence SET valid_until=GREATEST(valid_until,?),process_seconds=?
          WHERE agent_id=? AND first_seen=?`, [expires, hb.processUptimeSeconds ?? null, agentId, open.first_seen]);
      } else {
        await db.execute('INSERT INTO platform_agent_presence (agent_id,first_seen,valid_until,process_seconds) VALUES (?,?,?,?)',
          [agentId, now, expires, hb.processUptimeSeconds ?? null]);
      }
    });
  }

  recordConsultation(connection, agentId, digest, snapshot) {
    return connection.execute(`INSERT IGNORE INTO platform_agent_consultation_log
      (agent_id,digest,company_cnpj,category,observed_at,item_count) VALUES (?,?,?,?,?,?)`,
    [agentId, digest, snapshot.companyCnpj, snapshot.category, new Date(snapshot.collectedAt), snapshot.items.length]);
  }

  async recordEvents(agent, input) {
    const events = readMonitorEvents(input, this.clock());
    return this.platform.transaction(async db => {
      // Re-read the enrollment under lock so a stale credential lookup cannot add telemetry after revocation or reassignment.
      let permitted;
      if (Array.isArray(agent.assignments)) {
        const live = await lockedAgentProfile(db, agent.id);
        const credentialProfile = agent.installationProfile ?? 'desktop';
        if (credentialProfile !== live.profile) denied();
        permitted = e => e.provider === live.profile &&
          live.assignments.some(j => j.companyCnpj === e.companyCnpj && j.source === e.source && j.enabled !== false);
      } else {
        permitted = e => e.provider === 'desktop' && agent.companies?.includes(e.companyCnpj) && agent.sources?.includes(e.source);
      }
      for (const e of events) {
        if (!permitted(e)) denied();
        const digest = createHash('sha256').update(JSON.stringify(e)).digest('hex');
        try {
          await db.execute(`INSERT INTO platform_agent_query_events (agent_id,event_id,company_cnpj,source,provider,outcome,
            observed_at,document_count,duration_ms,error_code,batch_id,digest) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [agent.id,e.id,e.companyCnpj,e.source,e.provider,e.status,new Date(e.observedAt),e.documents,e.durationMs,e.code,e.batchId,digest]);
        } catch (error) {
          if (error.code !== 'ER_DUP_ENTRY') throw error;
          const [[existing]] = await db.execute('SELECT digest FROM platform_agent_query_events WHERE agent_id=? AND event_id=? FOR UPDATE', [agent.id,e.id]);
          if (existing?.digest !== digest) throw new ApiError(409, 'AGENT_EVENT_CONFLICT', 'O identificador já está associado a outra consulta.');
        }
      }
      return events.length;
    });
  }

  async inventory(user) {
    const registered = await this.platform.rows(`SELECT a.id,a.name,a.active,a.created_at,a.revoked_at,a.assignments,
      h.hostname,h.version,h.queued_batches,h.server_time,p.profile FROM platform_agents a LEFT JOIN agents_health h ON h.agent_id=a.id
      LEFT JOIN platform_agent_profiles p ON p.agent_id=a.id`);
    const visible = registered.map(a => ({ ...a, managed: true, assignments: assignments(a.assignments) }))
      .filter(a => a.assignments.every(j => canAccessCompany(user,j.companyCnpj)));
    // Legacy records have no attributable portfolio, so only unrestricted administrators see host and process metadata.
    if (user.role === 'admin' && companyScope(user) === null && !user.hiddenCompanyCnpjs?.length && !user.hiddenCompanyDocuments?.length) {
      const legacy = await this.platform.rows(`SELECT h.agent_id AS id,h.hostname AS name,h.hostname,h.version,h.queued_batches,h.server_time
        FROM agents_health h WHERE NOT EXISTS (SELECT 1 FROM platform_agents a WHERE a.id=h.agent_id)`);
      visible.push(...legacy.map(a => ({ ...a, managed: false, active: 0, assignments: [] })));
    }
    return visible.sort((a,b) => a.name.localeCompare(b.name,'pt-BR') || a.id.localeCompare(b.id));
  }

  async get(user, { agentId, days, history, limit, page }) {
    const inventory = await this.inventory(user);
    // Revoked registrations remain addressable in the history. Fleet indicators follow the current inventory.
    const selected = inventory.filter(agent => agentId ? agent.id === agentId : history || !agent.managed || Number(agent.active));
    if (agentId && !selected.length) missing();
    const ids = selected.map(r => r.id);
    const names = new Map(selected.map(r => [r.id,r.name]));
    const now = this.clock();
    const from = days === 'all' && history ? null : new Date(now.getTime() - days * DAY);
    const hidden = [...new Set([...(user.hiddenCompanyCnpjs || []), ...(user.hiddenCompanyDocuments || [])]
      .filter(cnpj => /^\d{14}$/.test(cnpj)))];
    const scope = companyScope(user);
    const companies = scope === null ? null : scope.filter(cnpj => !hidden.includes(cnpj));
    const period = activityQuery(ids, companies, from, hidden);
    if (history) {
      if (!ids.length) return { items: [], limit, page, total: 0, hasMore: false };
      const [totalRow, rows] = await Promise.all([
        this.platform.one('SELECT COUNT(*) AS n FROM (' + period.sql + ') results', period.args),
        this.platform.rows('SELECT * FROM (' + period.sql + ') results ORDER BY observed_at DESC,agent_id,id LIMIT ? OFFSET ?',
          [...period.args,limit,(page-1)*limit]),
      ]);
      return { items: rows.map(r => ({ id: r.id, agentId: r.agent_id, agentName: names.get(r.agent_id), companyCnpj: r.company_cnpj,
        source: r.source, provider: r.provider, status: r.status, observedAt: iso(r.observed_at), documents: r.documents == null ? null : Number(r.documents),
        code: r.code, durationMs: r.duration_ms == null ? null : Number(r.duration_ms), kind: r.kind })),
        page,limit,total:Number(totalRow.n),hasMore:page*limit < Number(totalRow.n) };
    }
    const allQueries = activityQuery(ids, companies, null, hidden);
    const [ranges, bases, latest, metrics] = ids.length ? await Promise.all([
      this.platform.rows(`SELECT agent_id,first_seen,valid_until,process_seconds FROM platform_agent_presence
        WHERE agent_id IN (${marks(ids)}) AND valid_until>=? ORDER BY agent_id,first_seen`, [...ids,from]),
      this.platform.rows(`SELECT agent_id,MIN(first_seen) AS first_seen FROM platform_agent_presence
        WHERE agent_id IN (${marks(ids)}) GROUP BY agent_id`,ids),
      this.platform.rows(`SELECT agent_id,MAX(observed_at) AS last_query FROM (${allQueries.sql}) activity
        WHERE kind <> 'batch' GROUP BY agent_id`,allQueries.args),
      this.platform.rows(`SELECT agent_id,COUNT(*) AS queries,SUM(status='success') AS successes,SUM(status='error') AS errors
        FROM (${period.sql}) activity WHERE kind <> 'batch' GROUP BY agent_id`,period.args),
    ]) : [[],[],[],[]];
    const byId = rows => new Map(rows.map(r => [r.agent_id,r]));
    const starts=byId(bases),last=byId(latest),counts=byId(metrics),slices=new Map();
    for (const span of ranges) {
      if (!slices.has(span.agent_id)) slices.set(span.agent_id,[]);
      slices.get(span.agent_id).push(span);
    }
    const rows = selected.map(a => {
      const active = Boolean(Number(a.active)), spans = slices.get(a.id) || [];
      const recent = spans.at(-1);
      const until = a.revoked_at ? Math.min(now.getTime(),dateMs(a.revoked_at)) : now.getTime();
      const online = (!a.managed || active) && !!recent && dateMs(recent.valid_until) > now.getTime();
      const stats = presenceStats(spans,starts.get(a.id)?.first_seen,from.getTime(),until);
      const n = counts.get(a.id);
      return { id:a.id,name:a.name,active,managed:a.managed,assignments:a.assignments,online,hostname:a.hostname || null,
        profile:a.profile ?? 'desktop',seeded:[QUESTOR_AGENT_ID,ZEN_AGENT_ID,ZEN_LEGACY_AGENT_ID].includes(a.id),
        version:a.version || null,createdAt:iso(a.created_at),lastSeenAt:iso(a.server_time),lastQueryAt:iso(last.get(a.id)?.last_query),
        queuedBatches:a.queued_batches == null ? null : Number(a.queued_batches),
        processUptimeSeconds:recent?.process_seconds == null ? null : Number(recent.process_seconds),
        queries:Number(n?.queries || 0),successes:Number(n?.successes || 0),errors:Number(n?.errors || 0),...stats };
    });
    const agents = rows.filter(a => !a.managed || a.active);
    const sum = (list,key) => list.reduce((n,a) => n+a[key],0);
    const onlineSeconds = sum(rows,'onlineSeconds'), observedSeconds=sum(rows,'observedSeconds');
    const lastQueryAt = rows.reduce((last,a) => !last || a.lastQueryAt > last ? a.lastQueryAt : last,null);
    const observedAgents = agents.filter(agent => agent.uptimePercent !== null);
    const averageUptimePercent = observedAgents.length
      ? Math.round(sum(observedAgents,'uptimePercent') * 100 / observedAgents.length) / 100 : null;
    return { agents,days,generatedAt:now.toISOString(),summary:{ online:agents.filter(a => a.online).length,total:agents.length,
      averageUptimePercent, observedAgents:observedAgents.length,
      averageOnlineSeconds:observedAgents.length ? Math.round(sum(observedAgents,'onlineSeconds') / observedAgents.length) : null,
      queries:sum(rows,'queries'),successes:sum(rows,'successes'),errors:sum(rows,'errors'),lastQueryAt,
      uptimePercent:observedSeconds ? Math.round(10000*onlineSeconds/observedSeconds)/100 : null,onlineSeconds,observedSeconds } };
  }
}

export function createAgentMonitorRouter(store) {
  return async function monitor({ req,res,route,user,send }) {
    const base='/technology/agents', history=route===base+'/monitor/history';
    if (req.method !== 'GET' || (![base,base+'/monitor'].includes(route) && !history)) return false;
    if (!canPerform(user,'tecnologia','agentRead')) denied();
    const q = new URL(req.url,'http://localhost').searchParams;
    const allowed = history ? ['agentId','days','page','limit'] : ['agentId','days'];
    if ([...q.keys()].some(k => !allowed.includes(k) || q.getAll(k).length > 1)) bad('Filtro de monitoramento inválido.');
    const days = q.get('days') || '7', agentId=q.get('agentId');
    const page = q.get('page') || '1', limit=q.get('limit') || '30';
    const periods = history ? ['1','7','30','all'] : ['1','7','30'];
    if (!periods.includes(days) || (agentId !== null && !agentPattern.test(agentId)) ||
      !/^[1-9]\d{0,6}$/.test(page) || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit)>100) bad('Confira o período e a página.');
    send(res,200,await store.get(user,{ agentId,days:days === 'all' ? 'all' : Number(days),history,page:Number(page),limit:Number(limit) }));
    return true;
  };
}
