import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';

export const STORY_WIDTH = 1080;
export const STORY_HEIGHT = 1920;
export const STORY_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const STORY_MAX_BODY_BYTES = 3_100_000;
export const STORY_LIFETIME_MS = 48 * 60 * 60 * 1000;
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const THEMES = new Set(['wine', 'ocean', 'gold', 'violet']);
const ACTION_STYLES = new Set(['primary', 'secondary']);
const STATUSES = new Set(['draft', 'published', 'archived']);
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function fail(message, code = 'STORY_INVALID') { throw new ApiError(400, code, message); }
function limited(value, size, name, required = false) {
  if (value == null || value === '') {
    if (required) fail('Informe ' + name + '.');
    return '';
  }
  if (typeof value !== 'string' || value.trim().length > size
    || /[\u0000-\u001f\u007f<>]/.test(value)) fail('Não use HTML ou caracteres inválidos em ' + name + '.');
  const result = value.trim();
  if (!result && required) fail('Informe ' + name + '.');
  return result;
}
export function validateStoryLink(raw, { optional = true } = {}) {
  if (!raw && optional) return '';
  if (typeof raw !== 'string' || raw.length > 1000) fail('Informe um link HTTPS válido.');
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')
      || /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(url.hostname)
      || /\.local$/.test(url.hostname)) throw Error('unsafe');
    url.hash = url.hash.slice(0, 160);
    return url.href;
  } catch { fail('O link deve ser HTTPS público, sem usuário ou senha.'); }
}
function timeValue(value, name) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?Z$/.test(value)) fail('Revise ' + name + '.');
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) fail('Revise ' + name + '.');
  return new Date(ms).toISOString().replace('T', ' ').replace('Z', '');
}
function imageDimensions(bytes, mimeType) {
  if (mimeType === 'image/png') {
    if (bytes.length < 24 || !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
      || bytes.toString('ascii',12,16)!=='IHDR') return null;
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (mimeType === 'image/jpeg') {
    if (bytes.length < 30 || bytes[0] !== 255 || bytes[1] !== 216) return null;
    let offset = 2;
    while (offset < bytes.length - 10) {
      if (bytes[offset] !== 255) return null;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 216 || marker === 1 || (marker >= 208 && marker <= 215)) continue;
      if (marker === 217 || marker === 218 || offset + 2 > bytes.length) break;
      const size = bytes.readUInt16BE(offset);
      if (size < 2 || offset + size > bytes.length) return null;
      if ([192,193,194,195,198,199,201,202,203,205,206,207].includes(marker)) {
        if (size < 7 || offset + 7 > bytes.length) return null;
        return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) };
      }
      offset += size;
    }
    return null;
  }
  if (mimeType === 'image/webp') {
    if (bytes.length < 30 || bytes.toString('ascii',0,4)!=='RIFF'
      || bytes.toString('ascii',8,12)!=='WEBP') return null;
    const kind = bytes.toString('ascii',12,16);
    if (kind === 'VP8X') {
      const w = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
      const h = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
      return { width:w, height:h };
    }
    if (kind === 'VP8 ') {
      return { width:bytes.readUInt16LE(26)&0x3fff, height:bytes.readUInt16LE(28)&0x3fff };
    }
    if (kind === 'VP8L' && bytes[20] === 0x2f) {
      const d = bytes.readUInt32LE(21);
      return { width:1+(d&0x3fff), height:1+((d>>14)&0x3fff) };
    }
  }
  return null;
}
export function validateStoryImage(input) {
  if (!input || typeof input !== 'object' || !TYPES.has(input.mimeType)
    || typeof input.base64 !== 'string' || !input.base64
    || input.base64.length > Math.ceil(STORY_MAX_IMAGE_BYTES/3)*4+4
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.base64)) {
    fail('Envie uma imagem PNG, JPEG ou WebP com até 2 MB.', 'STORY_IMAGE_INVALID');
  }
  const bytes = Buffer.from(input.base64,'base64');
  if (!bytes.length || bytes.length > STORY_MAX_IMAGE_BYTES || bytes.toString('base64')!==input.base64) {
    fail('A imagem está vazia ou ultrapassou o limite de 2 MB.', 'STORY_IMAGE_INVALID');
  }
  const size = imageDimensions(bytes,input.mimeType);
  if (!size || size.width < 540 || size.width > 2160 || size.height < 960 || size.height > 3840
    || size.width/size.height < .48 || size.width/size.height > .65) {
    fail('A arte deve ser vertical 9:16. Use 1080 × 1920 px (mínimo 540 × 960).', 'STORY_IMAGE_DIMENSIONS');
  }
  return { bytes,mimeType:input.mimeType,...size };
}

export function validateMarketingStory(input, { existing = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Revise os dados do story.');
  const title = limited(input.title,120,'o título',true);
  const description = limited(input.description,350,'o resumo');
  const category = limited(input.category || 'Notícias',40,'a categoria',true);
  const source = limited(input.source || 'Maximum Informa',60,'a assinatura',true);
  const articleUrl = validateStoryLink(input.articleUrl);
  const theme = input.theme || 'wine';
  if (!THEMES.has(theme)) fail('Escolha uma cor de story válida.');
  const status = input.status || 'draft';
  if (!STATUSES.has(status)) fail('Selecione a situação do story.');
  const startAt = timeValue(input.startAt,'a data de publicação');
  const endAt = timeValue(input.endAt,'a data de encerramento');
  if (startAt && endAt && endAt <= startAt) fail('O encerramento deve ocorrer depois da publicação.');
  if (!Array.isArray(input.buttons || []) || input.buttons?.length > 3) fail('Cadastre no máximo três botões.');
  const buttons = (input.buttons || []).map((action,index)=>{
    if (!action || typeof action !== 'object') fail('Revise os botões.');
    const label = limited(action.label,28,'o texto do botão '+(index+1),true);
    const url = validateStoryLink(action.url,{optional:false});
    const style = action.style || 'primary';
    if (!ACTION_STYLES.has(style)) fail('Escolha uma aparência de botão válida.');
    return { label,url,style };
  });
  let image = null;
  if (input.image !== undefined && input.image !== null) image = validateStoryImage(input.image);
  if (input.removeImage !== undefined && typeof input.removeImage !== 'boolean') fail('Revise a opção de remover imagem.');
  if (input.removeImage && image) fail('Não é possível enviar e remover a imagem ao mesmo tempo.');
  const priority = input.priority === undefined ? 0 : Number(input.priority);
  if (!Number.isSafeInteger(priority) || priority < 0 || priority > 99) fail('A prioridade deve ficar entre 0 e 99.');
  return { title,description,category,source,articleUrl,theme,status,startAt,endAt,buttons,priority,
    image,removeImage:Boolean(input.removeImage) };
}

function iso(value) {
  if (!value) return null;
  const text = String(value).replace(' ','T');
  const parsed = value instanceof Date ? value : new Date(text.endsWith('Z') ? text : text+'Z');
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}
function storyWindow(row) {
  const published = Date.parse(iso(row.published_at) || iso(row.created_at));
  const scheduled = row.starts_at ? Date.parse(iso(row.starts_at)) : published;
  const starts = Math.max(published,scheduled);
  const end = row.ends_at ? Date.parse(iso(row.ends_at)) : Infinity;
  return { starts,expires:Math.min(starts+STORY_LIFETIME_MS,end) };
}
function isLive(row, now) {
  if (!row || row.status!=='published') return false;
  const {starts,expires}=storyWindow(row);
  return starts<=now && expires>now;
}
// A publicação agendada ganha sua janela ao entrar no ar. Um encerramento
// anterior pode encurtá-la; edição e prioridade não alteram a duração.
function publicationTime(alias='') {
  const p=alias ? alias+'.' : '';
  return 'GREATEST(COALESCE('+p+'published_at,'+p+'created_at),'
    +'COALESCE('+p+'starts_at,'+p+'published_at,'+p+'created_at))';
}
function publishedWhere(alias='') {
  const p=alias ? alias+'.' : '';
  const start=publicationTime(alias);
  return p+'status=? AND '+start+'<=UTC_TIMESTAMP(3)'
    +' AND DATE_ADD('+start+',INTERVAL 48 HOUR)>UTC_TIMESTAMP(3)'
    +' AND ('+p+'ends_at IS NULL OR '+p+'ends_at>UTC_TIMESTAMP(3))';
}
function formatStory(row, urlPrefix) {
  let buttons = [];
  try { const found = JSON.parse(row.buttons_json||'[]'); if (Array.isArray(found)) buttons = found; } catch {}
  const {expires}=storyWindow(row);
  return {
    id:row.id, title:row.title, description:row.description || '',
    category:row.category || 'Notícias',source:row.source || 'Maximum Informa',
    articleUrl:row.article_url || '',buttons,theme:row.theme || 'wine',
    status:row.status,priority:row.priority||0,startAt:iso(row.starts_at),
    endAt:iso(row.ends_at),publishedAt:iso(row.published_at)||iso(row.created_at),
    expiresAt:Number.isFinite(expires) ? new Date(expires).toISOString() : null,
    updatedAt:iso(row.updated_at),hasImage:Boolean(row.image_mime),
    imageUrl:row.image_mime ? urlPrefix+row.id+'/image' : null,
  };
}
const COLS='id,title,description,category,source,article_url,buttons_json,theme,status,priority,starts_at,ends_at,published_at,created_at,updated_at,image_mime';

export class MarketingStoriesStore {
  constructor(platformStore, {now=Date.now}={}) {
    this.platformStore=platformStore;this.pool=platformStore.pool;this.now=now;
  }

  async initialize() {
    await this.pool.query([
      'CREATE TABLE IF NOT EXISTS platform_marketing_stories (',
      'id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,',
      'title VARCHAR(120) NOT NULL, description VARCHAR(350) NULL,category VARCHAR(40) NOT NULL,',
      'source VARCHAR(60) NOT NULL, article_url VARCHAR(1000) NULL, buttons_json TEXT NOT NULL,',
      'theme VARCHAR(16) NOT NULL, status VARCHAR(16) NOT NULL, priority TINYINT UNSIGNED NOT NULL DEFAULT 0,',
      'starts_at DATETIME(3) NULL, ends_at DATETIME(3) NULL,published_at DATETIME(3) NULL,',
      'image_mime VARCHAR(20) NULL,image_bytes MEDIUMBLOB NULL,image_width SMALLINT UNSIGNED NULL,image_height SMALLINT UNSIGNED NULL,',
      'created_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'updated_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'created_at DATETIME(3) NOT NULL,updated_at DATETIME(3) NOT NULL,',
      'KEY idx_public_stories (status,starts_at,ends_at,priority)',
      ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
    ].join(' '));
    await this.pool.query([
      'CREATE TABLE IF NOT EXISTS platform_marketing_story_likes (',
      'client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'story_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'created_at DATETIME(3) NOT NULL, PRIMARY KEY (client_id,story_id)',
      ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
    ].join(' '));
  }
  async listStaff() {
    const [rows] = await this.pool.execute('SELECT '+COLS+' FROM platform_marketing_stories ORDER BY updated_at DESC,id DESC LIMIT 120');
    return rows.map(row=>formatStory(row,'/v1/platform/marketing/stories/'));
  }
  async get(id) {
    if (!UUID.test(id||'')) return null;
    const [[row]]=await this.pool.execute('SELECT '+COLS+' FROM platform_marketing_stories WHERE id=?',[id]);
    return row?formatStory(row,'/v1/platform/marketing/stories/'):null;
  }
  async listPublished() {
    const [rows]=await this.pool.execute('SELECT '+COLS+' FROM platform_marketing_stories'
      +' WHERE '+publishedWhere()
      +' ORDER BY priority DESC, '+publicationTime()+' DESC,id DESC LIMIT 30',['published']);
    const now=this.now();
    return rows.filter(row=>isLive(row,now)).map(row=>formatStory(row,'/v1/client/stories/'));
  }
  async publicById(id) {
    if (!UUID.test(id||'')) return null;
    const [[row]]=await this.pool.execute('SELECT '+COLS+' FROM platform_marketing_stories'
      +' WHERE id=? AND '+publishedWhere(),[id,'published']);
    return isLive(row,this.now()) ? formatStory(row,'/v1/client/stories/') : null;
  }
  async image(id, { publishedOnly = false } = {}) {
    if (!UUID.test(id||'')) return null;
    const sql='SELECT image_mime,image_bytes,status,starts_at,ends_at,published_at,created_at'
      +' FROM platform_marketing_stories WHERE id=?'+(publishedOnly?' AND '+publishedWhere():'');
    const [[row]]=await this.pool.execute(sql,publishedOnly?[id,'published']:[id]);
    if (publishedOnly && !isLive(row,this.now())) return null;
    return row?.image_mime&&row?.image_bytes?{mimeType:row.image_mime,bytes:Buffer.from(row.image_bytes)}:null;
  }
  async save(id,input,actorId) {
    const values=validateMarketingStory(input,{existing:Boolean(id)});
    if (id && !UUID.test(id)) fail('Story não encontrado.','STORY_NOT_FOUND');
    const key=id||randomUUID();
    return this.platformStore.transaction(async connection=>{
      let existing;
      if (id) {
        [[existing]]=await connection.execute('SELECT id,status FROM platform_marketing_stories WHERE id=? FOR UPDATE',[id]);
        if (!existing) throw new ApiError(404,'STORY_NOT_FOUND','Story não encontrado.');
      }
      const fields=[values.title,values.description||null,values.category,values.source,
        values.articleUrl||null,JSON.stringify(values.buttons),values.theme,values.status,
        values.priority,values.startAt,values.endAt,actorId];
      if (id) {
        await connection.execute('UPDATE platform_marketing_stories SET title=?,description=?,category=?,source=?,'
          +'article_url=?,buttons_json=?,theme=?,status=?,priority=?,starts_at=?,ends_at=?,updated_by=?,'
          +'published_at=IF(?,UTC_TIMESTAMP(3),published_at),updated_at=UTC_TIMESTAMP(3)'
          +' WHERE id=?',[...fields,values.status==='published' && existing.status!=='published',id]);
      } else {
        await connection.execute('INSERT INTO platform_marketing_stories '
          +'(id,title,description,category,source,article_url,buttons_json,theme,status,priority,starts_at,ends_at,'
          +'created_by,updated_by,created_at,updated_at,published_at) '
          +'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(3),UTC_TIMESTAMP(3),'
          +'IF(?=?,UTC_TIMESTAMP(3),NULL))',
          [key,...fields.slice(0,11),actorId,actorId,values.status,'published']);
      }
      if (values.image || values.removeImage) {
        await connection.execute('UPDATE platform_marketing_stories SET image_mime=?,image_bytes=?,image_width=?,image_height=? WHERE id=?',
          [values.image?.mimeType||null,values.image?.bytes||null,values.image?.width||null,values.image?.height||null,key]);
      }
      await this.platformStore.insertAudit(connection,id?'marketing.story.update':'marketing.story.create',actorId,key,
        {storyId:key,status:values.status,hasImage:Boolean(values.image)});
      return {id:key};
    });
  }
  async updateStatus(id,status,actorId) {
    if (!UUID.test(id||'')) throw new ApiError(404,'STORY_NOT_FOUND','Story não encontrado.');
    if (!STATUSES.has(status)) fail('Selecione a situação do story.');
    return this.platformStore.transaction(async connection=>{
      const [[old]]=await connection.execute('SELECT id,status FROM platform_marketing_stories WHERE id=? FOR UPDATE',[id]);
      if (!old) throw new ApiError(404,'STORY_NOT_FOUND','Story não encontrado.');
      await connection.execute('UPDATE platform_marketing_stories SET status=?,updated_by=?,updated_at=UTC_TIMESTAMP(3),'
        +'published_at=IF(?,UTC_TIMESTAMP(3),published_at) WHERE id=?',
        [status,actorId,status==='published' && old.status!=='published',id]);
      await this.platformStore.insertAudit(connection,'marketing.story.status',actorId,id,{storyId:id,status});
      return {id,status};
    });
  }
  async likes(clientId) {
    const [rows]=await this.pool.execute('SELECT likes.story_id,stories.status,stories.starts_at,stories.ends_at,'
      +'stories.published_at,stories.created_at FROM platform_marketing_story_likes likes'
      +' INNER JOIN platform_marketing_stories stories ON stories.id=likes.story_id'
      +' WHERE likes.client_id=? AND '+publishedWhere('stories')+' LIMIT 300',[clientId,'published']);
    const now=this.now();
    return rows.filter(row=>isLive(row,now)).map(row=>row.story_id);
  }
  async setLike(clientId,storyId,liked,administrative=null) {
    if (!UUID.test(storyId||'')||typeof liked!=='boolean') fail('Revise a notícia ou curtida.');
    return this.platformStore.transaction(async connection=>{
      if(administrative)await administrative.verifyScope(connection);
      const [[row]]=await connection.execute('SELECT '+COLS+' FROM platform_marketing_stories'
        +' WHERE id=? AND '+publishedWhere()+' LOCK IN SHARE MODE',[storyId,'published']);
      const verifyPublication=()=>{
        if(!isLive(row,this.now()))throw new ApiError(404,'STORY_NOT_FOUND','A notícia não está disponível.');
      };
      verifyPublication();
      if (liked) {
        await connection.execute('INSERT IGNORE INTO platform_marketing_story_likes (client_id,story_id,created_at)'
          +' VALUES (?,?,UTC_TIMESTAMP(3))',[clientId,storyId]);
      } else {
        await connection.execute('DELETE FROM platform_marketing_story_likes WHERE client_id=? AND story_id=?',[clientId,storyId]);
      }
      if(administrative)await this.platformStore.insertAudit(connection,'client.admin.story.like',administrative.actorId,clientId,{storyId,liked});
      // Uma escrita que atravessar o vencimento deve ser revertida pela transação.
      verifyPublication();
      return {storyId,liked};
    });
  }
}
