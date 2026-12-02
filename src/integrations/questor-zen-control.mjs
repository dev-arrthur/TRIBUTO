import { assertVisibilityMember } from '../clients/visibility.mjs';
import { ApiError } from '../api/validation.mjs';
import { scheduleAgentJob } from '../clients/agent-schedule.mjs';
import { QUESTOR_MODELS } from './questor-validation.mjs';

const requestTables = { zen_legacy: 'platform_questor_zen_sync_requests', desktop: 'platform_questor_desktop_sync_requests' };

export const manualSyncSchemas = Object.values(requestTables).map(table => `CREATE TABLE IF NOT EXISTS ${table} (
  client_id CHAR(36) NOT NULL,
  company_cnpj CHAR(14) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source VARCHAR(4) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  requested_at DATETIME(3) NOT NULL, requested_by CHAR(36) NOT NULL, prior_sequence BIGINT UNSIGNED NOT NULL,
  window_minutes TINYINT UNSIGNED NOT NULL DEFAULT 5,
  PRIMARY KEY (company_cnpj,client_id,source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);

function iso(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(String(value).replace(' ', 'T').replace(/Z?$/, 'Z')).toISOString();
}

function supportsVersion(version, minor, patch = 0) {
  const match = /^python-(\d+)\.(\d+)(?:\.(\d+))?$/.exec(version || '');
  if (!match) return false;
  const majorVersion = Number(match[1]), minorVersion = Number(match[2]);
  if (majorVersion !== 1) return majorVersion > 1;
  if (minorVersion !== minor) return minorVersion > minor;
  return Number(match[3] || 0) >= patch;
}

async function assignedAgents(db, cnpj, provider = 'zen_legacy') {
  const [rows] = await db.execute(`SELECT a.id,a.assignments,h.server_time,h.version
    FROM platform_agents a LEFT JOIN platform_agent_profiles p ON p.agent_id=a.id
    LEFT JOIN agents_health h ON h.agent_id=a.id
    WHERE a.active=1 AND COALESCE(p.profile,'desktop')=? AND JSON_SEARCH(a.assignments,'one',?,NULL,'$[*].companyCnpj') IS NOT NULL`, [provider, cnpj]);
  return rows.map(row => ({
    id: row.id, seen: iso(row.server_time), version: row.version,
    sources: (typeof row.assignments === 'string' ? JSON.parse(row.assignments) : row.assignments || [])
      .filter(a => a.companyCnpj === cnpj && a.enabled !== false).map(a => a.source),
  }));
}

const STANDARD_WINDOW_MINUTES = 5;
const EXTENDED_WINDOW_MINUTES = 60;

function onlineAt(agent, now) {
  return agent.seen && now.getTime() - Date.parse(agent.seen) <= 60_000;
}

function supportsManual(version, initial) {
  return supportsVersion(version, initial ? 3 : 4);
}

function requestTimes(requestedAt, minutes = STANDARD_WINDOW_MINUTES) {
  const timestamp = iso(requestedAt);
  return { requestedAt: timestamp, expiresAt: new Date(Date.parse(timestamp) + minutes * 60_000).toISOString() };
}

function canReplaceRequest(manual, now) {
  if (!manual || now >= new Date(manual.expiresAt)) return true;
  return manual.state === 'completed' && now.getTime() - Date.parse(manual.requestedAt) >= STANDARD_WINDOW_MINUTES * 60_000;
}

// Only receipts for this installation-independent stream and sequence may close its one-off window.
// Replaying an ACK never increments the sequence. The date range also bounds the receipt index scan.
export async function manualRequests(db, cnpjs, now, agentId, provider = 'zen_legacy') {
  if (!cnpjs.length) return [];
  const [rows] = await db.execute(`SELECT r.company_cnpj,r.client_id,r.source,r.requested_at,r.prior_sequence,r.window_minutes,
      COALESCE(MIN(CASE WHEN b.complete=1 THEN b.sequence_number END)-r.prior_sequence,COUNT(b.batch_id)) AS pages,COALESCE(MAX(b.complete),0) AS finished
      ${agentId ? ',(SELECT version FROM agents_health WHERE agent_id=?) AS agent_version' : ''}
    FROM ${requestTables[provider]} r LEFT JOIN platform_questor_receipts b
      ON b.company_cnpj=r.company_cnpj AND b.provider=? AND b.source=r.source AND b.client_id=r.client_id
      AND b.sequence_number>r.prior_sequence AND b.received_at>=r.requested_at
      AND b.received_at<DATE_ADD(r.requested_at,INTERVAL r.window_minutes MINUTE)
    WHERE r.company_cnpj IN (${cnpjs.map(() => '?').join(',')}) ${agentId ? 'AND r.requested_at>?' : ''}
    GROUP BY r.company_cnpj,r.client_id,r.source,r.requested_at,r.prior_sequence,r.window_minutes`,
  [...(agentId ? [agentId] : []), provider, ...cnpjs, ...(agentId ? [new Date(now.getTime() - EXTENDED_WINDOW_MINUTES * 60_000)] : [])]);
  return rows.map(row => {
    const times = requestTimes(row.requested_at, row.window_minutes);
    const pages = Number(row.pages);
    const state = Number(row.finished) ? 'completed' : now >= new Date(times.expiresAt) ? 'expired' : pages ? 'reading' : 'waiting';
    const eligibleVersion = provider === 'desktop' ? supportsVersion(row.agent_version, 4, 3)
      : Number(row.window_minutes) === EXTENDED_WINDOW_MINUTES ? supportsVersion(row.agent_version, 4, 2)
        : supportsManual(row.agent_version, String(row.prior_sequence) === '0');
    return { cnpj: row.company_cnpj, clientId: row.client_id, source: row.source, ...times, pages, state,
      eligibleAgent: agentId && eligibleVersion };
  });
}

async function recentError(db, cnpj, source, assigned, completed) {
  if (!assigned.length) return null;
  const ids = assigned.map(agent => agent.id);
  const [[event]] = await db.execute(`SELECT e.error_code,e.observed_at FROM platform_agent_query_events e
    WHERE e.agent_id IN (${ids.map(() => '?').join(',')}) AND e.company_cnpj=? AND e.source=?
      AND e.provider='zen_legacy' AND e.outcome='error'` + (completed ? ' AND e.observed_at>?' : '') +
    ' ORDER BY e.observed_at DESC,e.event_id DESC LIMIT 1',
  [...ids,cnpj,source,...(completed ? [new Date(completed)] : [])]);
  return event ? { code: event.error_code || 'QUESTOR_SYNC_FAILED', at: iso(event.observed_at) } : null;
}

export async function zenReadiness(db, client, streams, now) {
  const cnpj = client.cnpj || client.document;
  const [agents, requests] = await Promise.all([assignedAgents(db, cnpj), manualRequests(db, [cnpj], now)]);
  const selected = client.active !== false && client.notesProvider === 'questor';
  const models = await Promise.all([...QUESTOR_MODELS].map(async source => {
    const { schedule, inCollectionWindow } = scheduleAgentJob({source}, client, now);
    const assigned = agents.filter(agent => agent.sources.includes(source));
    const supported = assigned.filter(agent => supportsVersion(agent.version, 3));
    const online = supported.filter(agent => onlineAt(agent, now));
    const stream = streams.find(item => item.provider === 'zen_legacy' && item.source === source);
    const error = await recentError(db, cnpj, source, assigned, stream?.lastCompletedAt);
    const last = requests.find(row => row.clientId === client.id && row.source === source);
    const manual = last && { state:last.state, requestedAt:last.requestedAt, expiresAt:last.expiresAt, pages:last.pages };
    const initial = !stream?.lastReceivedAt && !stream?.lastObservedAt && String(stream?.receivedBatches || 0) === '0';
    const scheduled = Boolean(schedule && schedule.period !== 'disabled');
    let state;
    if (!selected) state = 'not_selected';
    else if (!assigned.length) state = 'not_assigned';
    else if (!scheduled) state = 'schedule_disabled';
    else if (!assigned.some(agent => agent.seen)) state = 'never_connected';
    else if (!supported.length) state = 'update_required';
    else if (!online.length) state = 'offline';
    else if (manual?.state === 'waiting') state = 'queued';
    else if (manual?.state === 'reading') state = 'collecting';
    else if (!inCollectionWindow) state = 'outside_window';
    else if (error && (!stream?.lastObservedAt || Date.parse(error.at) >= Date.parse(stream.lastObservedAt))) state = 'error';
    else if (stream?.complete) state = stream.totalDocuments ? 'received' : 'empty';
    else state = stream ? 'collecting' : 'awaiting_first_page';
    const lastSignal = assigned.filter(agent => agent.seen).sort((a,b) => b.seen.localeCompare(a.seen))[0];
    return { source, state, schedule: schedule || null, manual: manual || null,
      lastSignalAt: lastSignal?.seen || null, version: lastSignal?.version || null, lastError: error,
      manualUpdateRequired: selected && scheduled && !initial && online.length > 0 && !online.some(agent => supportsVersion(agent.version, 4)),
      canRequest: selected && scheduled && canReplaceRequest(manual, now) && online.some(agent => supportsManual(agent.version, initial)) };
  }));
  return { models, hasAssignment: agents.some(agent => agent.sources.length > 0) };
}

export async function requestZenSync(store, client, source, user, { reportState = false, allowDesktop = false } = {}) {
  if (!QUESTOR_MODELS.has(source)) throw new ApiError(400, 'QUESTOR_INVALID_SOURCE', 'Escolha um modelo fiscal.');
  const cnpj = client.cnpj || client.document;
  return store.platform.transaction(async db => {
    const current = await store.current(db, cnpj);
    if (!current || current.id !== client.id || current.active === false || current.notesProvider !== 'questor') {
      throw new ApiError(409, 'QUESTOR_COMPANY_DISABLED', 'Confira a origem Questor no cadastro desta empresa.');
    }
    await assertVisibilityMember(db, current.id, user._id);
    const now = store.clock();
    const { schedule } = scheduleAgentJob({source}, current, now);
    if (!schedule || schedule.period === 'disabled') throw new ApiError(409, 'QUESTOR_SCHEDULE_DISABLED', 'Ative a programação deste modelo no cadastro da empresa.');
    let provider = 'zen_legacy';
    let agents = (await assignedAgents(db, cnpj, provider)).filter(agent => agent.sources.includes(source));
    if (!agents.length && allowDesktop) {
      provider = 'desktop';
      agents = (await assignedAgents(db, cnpj, provider)).filter(agent => agent.sources.includes(source));
    }
    if (!agents.length) throw new ApiError(409, 'QUESTOR_NOT_ASSIGNED', allowDesktop
      ? 'Vincule este CNPJ e modelo a uma instalação Questor Desktop ou ZEN antigo.'
      : 'Vincule esse modelo e CNPJ ao agente ZEN antigo.');
    const origin = allowDesktop ? {provider} : {};
    const [[cursor]] = await db.execute(`SELECT sequence_number,cursor_value,received_at FROM platform_questor_cursors
      WHERE company_cnpj=? AND client_id=? AND source=? AND provider=? FOR UPDATE`, [cnpj,client.id,source,provider]);
    const [[prior]] = await db.execute(`SELECT requested_at,prior_sequence,window_minutes FROM ${requestTables[provider]}
      WHERE company_cnpj=? AND client_id=? AND source=? FOR UPDATE`, [cnpj,client.id,source]);
    const sequence = String(cursor?.sequence_number || 0);
    if (prior) {
      const times = requestTimes(prior.requested_at, prior.window_minutes);
      if (now < new Date(times.expiresAt)) {
        if (!reportState && now < new Date(requestTimes(prior.requested_at).expiresAt)) return times;
        const requests = await manualRequests(db, [cnpj], now, null, provider);
        const active = requests.find(item => item.clientId === current.id && item.source === source);
        if (!active || !canReplaceRequest(active, now)) {
          return reportState ? { ...times, ...origin, state: active?.state === 'completed' ? 'completed' : 'in_progress' } : times;
        }
      }
    }
    const online = agents.filter(agent => onlineAt(agent, now));
    if (!online.length) throw new ApiError(409, 'QUESTOR_AGENT_OFFLINE', 'Conecte o agente no Windows para iniciar uma consulta avulsa.');
    const initial = sequence === '0' && !cursor?.cursor_value && !cursor?.received_at;
    if (provider === 'desktop' && !online.some(agent => supportsVersion(agent.version, 4, 3))) {
      throw new ApiError(409, 'QUESTOR_AGENT_UPDATE', 'Conecte o agente Questor Desktop 1.4.3 ou superior para a consulta avulsa.');
    }
    if (!online.some(agent => supportsManual(agent.version, initial))) {
      throw new ApiError(409, 'QUESTOR_AGENT_UPDATE', initial ? 'Conecte o agente 1.3 ou superior para a primeira consulta.' : 'Conecte o agente 1.4 ou superior para consultar novamente.');
    }
    const minutes = online.some(agent => supportsVersion(agent.version, 4, 2)) ? EXTENDED_WINDOW_MINUTES : STANDARD_WINDOW_MINUTES;
    await db.execute(`INSERT INTO ${requestTables[provider]}
      (company_cnpj,client_id,source,requested_at,requested_by,prior_sequence,window_minutes) VALUES (?,?,?,?,?,?,?)
      ON DUPLICATE KEY UPDATE requested_at=VALUES(requested_at),requested_by=VALUES(requested_by),prior_sequence=VALUES(prior_sequence),window_minutes=VALUES(window_minutes)`,
    [cnpj,client.id,source,now,user._id,sequence,minutes]);
    await store.platform.insertAudit(db, provider === 'desktop' ? 'questor.desktop.sync' : 'questor.zen.sync', user._id, cnpj, {source});
    const times = requestTimes(now, minutes);
    return reportState ? { ...times, ...origin, state: 'requested' } : times;
  });
}
