import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { MIN_NO_DOCUMENT_RETRY_MS } from '../agent/adn-connector.mjs';
import { assertVisibilityMember } from './visibility.mjs';
import { saoPauloDate } from '../platform/employment.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const localClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' });
const schema = `CREATE TABLE IF NOT EXISTS platform_adn_collections (
  client_id CHAR(36) NOT NULL PRIMARY KEY,
  state VARCHAR(12) NOT NULL,
  last_slot DATE NULL,
  available_at DATETIME(3) NOT NULL,
  lease_token CHAR(36) NULL,
  completed_at DATETIME(3) NULL,
  failures SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  last_error VARCHAR(200) NULL,
  KEY idx_adn_ready (state,available_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

// Convert the chosen local calendar date to the instant at 22:00, including
// historical daylight-saving rules. At this time São Paulo is away from a transition.
function atTen(day) {
  const evening = new Date(day + 'T22:00:00Z');
  evening.setUTCHours(22 + (22 - Number(localClock.format(evening))));
  return evening;
}

export function collectionSlots(now) {
  const day = saoPauloDate(now);
  const today = atTen(day);
  const adjacent = new Date(Date.parse(day) + (now < today ? -DAY : DAY)).toISOString().slice(0, 10);
  return now < today
    ? { day: adjacent, previous: atTen(adjacent), next: today }
    : { day, previous: today, next: atTen(adjacent) };
}

function iso(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value.replace(' ', 'T') + 'Z').toISOString();
}

const eligible = `FROM platform_companies c JOIN platform_client_certificates cert ON cert.client_id=c.id
  LEFT JOIN platform_client_profiles qp ON qp.fiscal_cnpj=c.cnpj`;
const active = "c.active=1 AND cert.expires_at>UTC_TIMESTAMP(3) AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(qp.detail_json,'$.notesProvider')),'legacy')<>'questor'";

function failureMessage(error) {
  const sourceCode = /\((E\d{3,6}|HTTP_\d{3})\)/.exec(error?.message || '')?.[1];
  if (sourceCode) return 'O ADN não concluiu a consulta (' + sourceCode + ').';
  if (error?.name === 'AdnFormatError') return 'O ADN retornou uma resposta que não pôde ser confirmada.';
  if (/^CLIENT_CERTIFICATE_/.test(error?.code)) return 'Verifique a validade e o cadastro do certificado A1.';
  if (['ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'].includes(error?.code)) return 'Conexão com o ADN indisponível.';
  return 'Falha ao concluir a consulta. O agente retomará a partir do último NSU confirmado.';
}

export class AdnCollectionService {
  constructor({ platformStore, transport, certificates, collectPage, clock = () => new Date() }) {
    this.platform = platformStore;
    this.pool = platformStore.pool;
    this.transport = transport;
    this.certificates = certificates;
    this.collectPage = collectPage;
    this.clock = clock;
  }

  initialize() { return this.pool.query(schema); }

  async centralCompanies(cnpjs) {
    if (!this.certificates.configured || !cnpjs.length) return new Set();
    const [rows] = await this.pool.execute('SELECT c.cnpj ' + eligible + ' WHERE ' + active +
      ' AND c.cnpj IN (' + cnpjs.map(() => '?').join(',') + ')', cnpjs);
    return new Set(rows.map(row => row.cnpj));
  }

  async status(client, admin) {
    const now = this.clock();
    const [rows, lastNsu] = await Promise.all([
      this.pool.execute(`SELECT q.*,cert.expires_at FROM platform_companies c
        LEFT JOIN platform_client_certificates cert ON cert.client_id=c.id
        LEFT JOIN platform_adn_collections q ON q.client_id=c.id WHERE c.id=? AND c.cnpj=?`, [client.id, client.cnpj ?? '']),
      client.cnpj ? this.transport.getCheckpoint(client.cnpj, 'ADN') : null,
    ]);
    const row = rows[0][0];
    const configured = client.notesProvider !== 'questor' && this.certificates.configured && client.active && new Date(iso(row?.expires_at)).getTime() > now.getTime();
    const status = configured ? row?.state || 'idle' : 'not_configured';
    const availableAt = iso(row?.available_at);
    const cooling = availableAt && new Date(availableAt) > now;
    return { status, lastNsu: lastNsu == null ? null : String(lastNsu), lastCompletedAt: iso(row?.completed_at),
      nextRunAt: collectionSlots(now).next.toISOString(),
      retryAt: configured && status !== 'running' && cooling ? availableAt : null,
      lastError: configured ? row?.last_error ?? null : null,
      manualAllowed: Boolean(admin && configured && !cooling && !['running', 'queued'].includes(status)),
    };
  }

  async request(client, actorId, { requireSchedule = false } = {}) {
    if (!this.certificates.configured) throw new ApiError(503, 'CLIENT_CERTIFICATE_UNAVAILABLE', 'Configure a chave do cofre no servidor.');
    return this.platform.transaction(async connection => {
      const [[company]] = await connection.execute(`SELECT c.id, JSON_UNQUOTE(JSON_EXTRACT(qp.detail_json,'$.serviceInvoiceSchedule.period')) AS service_period
        ${eligible} WHERE c.id=? AND c.cnpj=? AND ${active} FOR UPDATE`, [client.id, client.cnpj ?? '']);
      if (!company) throw new ApiError(409, 'ADN_NOT_CONFIGURED', 'A coleta exige empresa ativa com CNPJ e certificado A1 vigente.');
      await assertVisibilityMember(connection, client.id, actorId);
      if (requireSchedule && !['day', 'night'].includes(company.service_period)) {
        throw new ApiError(409, 'ADN_SCHEDULE_DISABLED', 'Ative a programação de NFS-e no cadastro da empresa.');
      }
      await connection.execute(`INSERT INTO platform_adn_collections (client_id,state,available_at)
        VALUES (?,'idle',UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE client_id=VALUES(client_id)`, [client.id]);
      const [[job]] = await connection.execute(`SELECT state,available_at>UTC_TIMESTAMP(3) AS cooling
        FROM platform_adn_collections WHERE client_id=? FOR UPDATE`, [client.id]);
      if (['queued', 'running'].includes(job.state)) return { queued: false };
      if (job.cooling) throw new ApiError(429, 'ADN_COOLDOWN', 'Aguarde o intervalo entre consultas exibido no painel.');
      await connection.execute(`UPDATE platform_adn_collections SET state='queued',available_at=UTC_TIMESTAMP(3),last_error=NULL WHERE client_id=?`, [client.id]);
      await this.platform.insertAudit(connection, 'fiscal.adn.request', actorId, client.id);
      return { queued: true };
    });
  }

  async schedule() {
    if (!this.certificates.configured) return;
    const slot = collectionSlots(this.clock());
    // A credential added after the latest 22:00 slot starts on the next night.
    // Downtime needs a single catch-up run because the persisted cursor covers every missed day.
    await this.pool.execute(`INSERT INTO platform_adn_collections (client_id,state,last_slot,available_at)
      SELECT c.id,'queued',?,UTC_TIMESTAMP(3) ${eligible}
      LEFT JOIN platform_adn_collections q ON q.client_id=c.id WHERE ${active}
        AND cert.created_at<=? AND (q.last_slot IS NULL OR q.last_slot<?)
      ON DUPLICATE KEY UPDATE
        state=IF((platform_adn_collections.last_slot IS NULL OR platform_adn_collections.last_slot<VALUES(last_slot))
          AND platform_adn_collections.state IN ('idle','completed'),'queued',platform_adn_collections.state),
        last_slot=COALESCE(GREATEST(platform_adn_collections.last_slot,VALUES(last_slot)),VALUES(last_slot))`,
    [slot.day, slot.previous, slot.day]);
  }

  async claim() {
    if (!this.certificates.configured) return null;
    return this.platform.transaction(async connection => {
      const [[job]] = await connection.execute(`SELECT q.client_id,c.cnpj,q.failures ${eligible}
        JOIN platform_adn_collections q ON q.client_id=c.id WHERE ${active}
        AND q.state IN ('queued','waiting','failed','running') AND q.available_at<=UTC_TIMESTAMP(3)
        ORDER BY q.available_at,q.client_id LIMIT 1 FOR UPDATE`);
      if (!job) return null;
      const token = randomUUID();
      // Reserve the minimum cooldown before a request goes out. Even a server crash
      // between a remote response and its ACK cannot immediately repeat that request.
      await connection.execute(`UPDATE platform_adn_collections SET state='running',lease_token=?,
        available_at=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)) WHERE client_id=?`,
      [token, MIN_NO_DOCUMENT_RETRY_MS / 1000, job.client_id]);
      return { token, clientId: job.client_id, companyCnpj: job.cnpj, failures: Number(job.failures) };
    });
  }

  async processOne() {
    const job = await this.claim();
    if (!job) return false;
    let state, delayMs, errorText = null, failures = 0;
    try {
      const result = await this.collectPage({ certificates: this.certificates, store: this.transport, clientId: job.clientId, companyCnpj: job.companyCnpj });
      state = result.done ? 'completed' : 'waiting';
      delayMs = result.done ? MIN_NO_DOCUMENT_RETRY_MS : 60_000;
    } catch (error) {
      state = 'failed';
      failures = Math.min(job.failures + 1, 6);
      // Preserve longer Retry-After deadlines explicitly indicated by the source.
      delayMs = Math.max(Math.min(24, 2 ** (failures - 1)) * HOUR, Number(error?.retryAfterMs) || 0);
      errorText = failureMessage(error);
    }
    await this.pool.execute(`UPDATE platform_adn_collections SET state=?,lease_token=NULL,failures=?,last_error=?,
      available_at=TIMESTAMPADD(SECOND,?,UTC_TIMESTAMP(3)),completed_at=IF(?='completed',UTC_TIMESTAMP(3),completed_at)
      WHERE client_id=? AND lease_token=?`, [state, failures, errorText, Math.ceil(delayMs / 1000), state, job.clientId, job.token]);
    return true;
  }
}

export function startAdnCollection(service, logger = console) {
  let stopped = false, timer, inFlight, lastSchedule = 0;
  async function tick() {
    let delay = 15_000;
    try {
      if (Date.now() - lastSchedule >= 60_000) {
        await service.schedule();
        lastSchedule = Date.now();
      }
      if (!stopped && await service.processOne()) delay = 200;
    } catch { logger.error('Falha ao acessar a fila de coleta de NFS-e.'); }
    if (!stopped) timer = setTimeout(start, delay).unref();
  }
  function start() { inFlight = tick(); }
  start();
  return async () => { stopped = true; clearTimeout(timer); await inFlight; };
}
