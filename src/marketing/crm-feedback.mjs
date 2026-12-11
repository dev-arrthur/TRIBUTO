import { createHmac, createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';

const TOKEN = /^[a-f0-9]{64}$/;
const BLOCK = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SHA = /^[a-f0-9]{64}$/;
export const TRACKING_GIF = Buffer.from('R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=', 'base64');
const TABLES = [
  ['CREATE TABLE IF NOT EXISTS platform_crm_email_interactions (',
   'id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,',
   'job_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
   'kind VARCHAR(12) NOT NULL, block_id VARCHAR(64) NOT NULL, label VARCHAR(160) NOT NULL,',
   'target_url VARCHAR(2000) NOT NULL, created_at DATETIME(3) NOT NULL,',
   'KEY idx_email_interactions_job (job_id,kind,created_at),',
   'KEY idx_email_interactions_kind (kind,created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'].join(' '),
  ['CREATE TABLE IF NOT EXISTS platform_crm_email_feedback (',
   'job_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
   'campaign_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
   'subscriber_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
   'block_id VARCHAR(64) NOT NULL, kind VARCHAR(12) NOT NULL,',
   'question VARCHAR(200) NOT NULL, answer VARCHAR(120) NOT NULL,',
   'created_at DATETIME(3) NOT NULL, updated_at DATETIME(3) NOT NULL,',
   'PRIMARY KEY (job_id,block_id), KEY idx_email_feedback_campaign (campaign_id,updated_at),',
   'KEY idx_email_feedback_contact (subscriber_id,updated_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'].join(' '),
];

function unavailable() { throw new ApiError(404, 'CRM_FEEDBACK_INVALID', 'Esta interação não está disponível.'); }
function checked(value) {
  try {
    if (typeof value !== 'string' || value.length > 1800) return null;
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
}
function same(a,b) {
  return typeof a === 'string' && typeof b === 'string' && SHA.test(a) && SHA.test(b)
    && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
function options(block) {
  if (block?.type === 'rating') return ['0','1','2','3','4','5'];
  if (block?.type === 'poll') {
    const list = String(block.text || '').split(/\r?\n/).map(v => v.trim()).filter(Boolean);
    return list.length >= 2 && list.length <= 8 && list.every(v => v.length <= 120)
      ? [...new Set(list)] : [];
  }
  return [];
}
function decoded(value) {
  try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; }
}
export class CrmEmailFeedbackStore {
  constructor(platformStore, { key = process.env.CRM_INTEGRATIONS_KEY } = {}) {
    this.store = platformStore;
    const bytes = Buffer.from(key || '', 'base64');
    this.key = bytes.length === 32 && bytes.toString('base64') === key
      ? createHash('sha256').update('maximum-crm-feedback-v1:').update(bytes).digest() : null;
  }
  get configured() { return Boolean(this.key); }
  async initialize() { for (const sql of TABLES) await this.store.pool.query(sql); }
  signature(parts) { return this.key ? createHmac('sha256', this.key).update(parts.join('\n')).digest('hex') : null; }
  verify(parts,sig) { return same(this.signature(parts), sig); }
  clickUrl(origin,token,target,index=0) {
    const url = checked(target);
    if (!this.key || !url || !TOKEN.test(token || '') || !Number.isSafeInteger(index) || index < 0 || index > 100) return null;
    const id = String(index);
    return origin + '/crm/clique/' + token + '?link=' + encodeURIComponent(url) + '&id=' + id
      + '&sig=' + this.signature(['click',token,id,url]);
  }
  surveyUrl(origin,token,blockId,answer) {
    if (!this.key || !TOKEN.test(token || '') || !BLOCK.test(blockId || '') || typeof answer !== 'string' || answer.length > 120) return null;
    return origin + '/crm/avaliar/' + token + '/' + blockId + '?resposta=' + encodeURIComponent(answer)
      + '&sig=' + this.signature(['answer',token,blockId,answer]);
  }
  verifyClick(token,target,id,sig) {
    const url = checked(target);
    return TOKEN.test(token || '') && url && /^\d{1,3}$/.test(id || '') && Number(id) <= 100
      && this.verify(['click',token,id,url],sig) ? url : null;
  }
  verifyAnswer(token,blockId,answer,sig) {
    return TOKEN.test(token || '') && BLOCK.test(blockId || '') && typeof answer === 'string' && answer.length <= 120
      && this.verify(['answer',token,blockId,answer],sig);
  }
  async job(token) {
    if (!TOKEN.test(token || '')) unavailable();
    const [rows] = await this.store.pool.execute([
      'SELECT job.id,job.campaign_id,job.subscriber_id,job.status,job.kind,person.email,person.name,',
      'design.publication_json FROM platform_crm_delivery_jobs job',
      'JOIN platform_marketing_subscribers person ON person.id=job.subscriber_id',
      'LEFT JOIN platform_crm_campaign_email_designs design ON design.campaign_id=job.campaign_id',
      'WHERE job.tracking_token=? LIMIT 1',
    ].join(' '), [token]);
    const job = rows[0];
    if (!job || job.status !== 'sent' || job.kind !== 'campaign') unavailable();
    return job;
  }
  async question(token,blockId,answer) {
    const row = await this.job(token);
    const publication = decoded(row.publication_json);
    const block = Array.isArray(publication?.blocks)
      ? publication.blocks.find(item => item.id === blockId) : null;
    if (!block || !options(block).includes(answer)) unavailable();
    return { row, block, answer, title: block.title || 'Sua opinião', choices: options(block) };
  }
  async submitAnswer(token,blockId,answer,sig) {
    if (!this.verifyAnswer(token,blockId,answer,sig)) unavailable();
    const {row,block} = await this.question(token,blockId,answer);
    await this.store.transaction(async connection => {
      const now = new Date();
      await connection.execute([
        'INSERT INTO platform_crm_email_feedback',
        '(job_id,campaign_id,subscriber_id,block_id,kind,question,answer,created_at,updated_at)',
        'VALUES (?,?,?,?,?,?,?,?,?)',
        'ON DUPLICATE KEY UPDATE answer=VALUES(answer),updated_at=VALUES(updated_at)',
      ].join(' '), [row.id,row.campaign_id,row.subscriber_id,blockId,block.type,
        (block.title || 'Sua opinião').slice(0,200),answer,now,now]);
    });
    return {ok:true};
  }
  async recordOpen(token) {
    if (!this.key || !TOKEN.test(token || '')) return;
    const [result] = await this.store.pool.execute([
      "UPDATE platform_crm_delivery_jobs SET opened_at=? WHERE tracking_token=?",
      "AND status='sent' AND kind='campaign' AND opened_at IS NULL",
    ].join(' '), [new Date(),token]);
    if (result.affectedRows) {
      const [rows] = await this.store.pool.execute('SELECT id FROM platform_crm_delivery_jobs WHERE tracking_token=?',[token]);
      if (rows[0]) await this.store.pool.execute([
        'INSERT INTO platform_crm_email_interactions',
        '(id,job_id,kind,block_id,label,target_url,created_at) VALUES (?,?,?,?,?,?,?)',
      ].join(' '), [randomUUID(),rows[0].id,'open','','Abertura estimada','',new Date()]);
    }
  }
  async recordClick(token,url,index) {
    const job = await this.job(token);
    const [stats] = await this.store.pool.execute([
      "SELECT COUNT(*) AS total FROM platform_crm_email_interactions",
      "WHERE job_id=? AND kind='click'",
    ].join(' '), [job.id]);
    if (Number(stats[0]?.total || 0) >= 500) return;
    await this.store.pool.execute('UPDATE platform_crm_delivery_jobs SET clicked_at=COALESCE(clicked_at,?) WHERE id=?',
      [new Date(),job.id]);
    await this.store.pool.execute([
      'INSERT INTO platform_crm_email_interactions',
      '(id,job_id,kind,block_id,label,target_url,created_at) VALUES (?,?,?,?,?,?,?)',
    ].join(' '), [randomUUID(),job.id,'click','link-'+index,'Link '+(Number(index)+1),url,new Date()]);
  }
  async pageReport(pageId) {
    if (typeof pageId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(pageId)) unavailable();
    const [totals, replies, links, campaigns] = await Promise.all([
      this.store.pool.execute([
        'SELECT COUNT(job.id) AS attempts, COUNT(job.sent_at) AS accepted,',
        'COUNT(job.opened_at) AS opened,COUNT(job.clicked_at) AS clicked',
        'FROM platform_crm_campaign_attributes attrs',
        'JOIN platform_crm_delivery_jobs job ON job.campaign_id=attrs.id',
        "WHERE attrs.landing_id=? AND job.kind='campaign'",
      ].join(' '),[pageId]),
      this.store.pool.execute([
        'SELECT f.block_id,f.kind,f.question,f.answer,f.updated_at AS answered_at,',
        'person.name,person.email,campaign.name AS campaign',
        'FROM platform_crm_email_feedback f',
        'JOIN platform_crm_campaign_attributes attrs ON attrs.id=f.campaign_id',
        'JOIN platform_marketing_subscribers person ON person.id=f.subscriber_id',
        'JOIN platform_marketing_campaigns campaign ON campaign.id=f.campaign_id',
        'WHERE attrs.landing_id=? ORDER BY f.updated_at DESC LIMIT 100',
      ].join(' '),[pageId]),
      this.store.pool.execute([
        'SELECT event.block_id,event.target_url,COUNT(*) AS clicks',
        'FROM platform_crm_email_interactions event',
        'JOIN platform_crm_delivery_jobs job ON job.id=event.job_id',
        'JOIN platform_crm_campaign_attributes attrs ON attrs.id=job.campaign_id',
        "WHERE attrs.landing_id=? AND event.kind='click'",
        'GROUP BY event.block_id,event.target_url ORDER BY clicks DESC LIMIT 20',
      ].join(' '),[pageId]),
      this.store.pool.execute([
        'SELECT campaign.id,campaign.name,campaign.status,campaign.sent_at',
        'FROM platform_marketing_campaigns campaign',
        'JOIN platform_crm_campaign_attributes attrs ON attrs.id=campaign.id',
        'WHERE attrs.landing_id=? ORDER BY campaign.updated_at DESC LIMIT 30',
      ].join(' '),[pageId]),
    ]);
    const vals=totals[0][0]||{};
    return {
      pageId, source:'email-html',
      totals:{ attempts:Number(vals.attempts||0), accepted:Number(vals.accepted||0),
        opensEstimated:Number(vals.opened||0), clicksUnique:Number(vals.clicked||0),
        answers:replies[0].length },
      answers:replies[0].map(row=>({ ...row, answered_at:row.answered_at instanceof Date
        ? row.answered_at.toISOString() : String(row.answered_at) })),
      topLinks:links[0].map(row=>({blockId:row.block_id,url:row.target_url,clicks:Number(row.clicks||0)})),
      campaigns:campaigns[0],
      note:'O tempo de leitura do HTML na caixa de entrada não é mensurável. Aberturas por pixel e cliques por redirecionamento são aproximações.',
    };
  }

  async report() {
    const [summary,answers,links] = await Promise.all([
      this.store.pool.execute('SELECT COUNT(*) AS responses,COUNT(DISTINCT subscriber_id) AS respondents,COUNT(DISTINCT campaign_id) AS campaigns FROM platform_crm_email_feedback'),
      this.store.pool.execute([
        'SELECT f.campaign_id,c.name AS campaign,f.subscriber_id,p.name,p.email,f.block_id,f.kind,f.question,f.answer,',
        'f.updated_at AS answered_at FROM platform_crm_email_feedback f',
        'JOIN platform_marketing_subscribers p ON p.id=f.subscriber_id',
        'JOIN platform_marketing_campaigns c ON c.id=f.campaign_id ORDER BY f.updated_at DESC LIMIT 500',
      ].join(' ')),
      this.store.pool.execute([
        "SELECT block_id,target_url,COUNT(*) AS clicks FROM platform_crm_email_interactions WHERE kind='click'",
        'GROUP BY block_id,target_url ORDER BY clicks DESC LIMIT 30',
      ].join(' ')),
    ]);
    return {
      totals: { answers:Number(summary[0][0]?.responses||0), respondents:Number(summary[0][0]?.respondents||0),
        campaigns:Number(summary[0][0]?.campaigns||0) },
      answers: answers[0].map(row => ({...row, answered_at:row.answered_at instanceof Date
        ? row.answered_at.toISOString() : String(row.answered_at)})),
      topLinks: links[0].map(row=>({blockId:row.block_id,targetUrl:row.target_url,clicks:Number(row.clicks)})),
      trackingConfigured:this.configured,
      note:'Aberturas por pixel são estimativas. O tempo de leitura dentro do e-mail não é mensurável; métricas de tempo só existem em páginas web com consentimento.',
    };
  }
}
