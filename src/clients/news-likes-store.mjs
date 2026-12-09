import { createHash } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';

const ALLOWED_SOURCES = new Set(['www.gov.br', 'agenciabrasil.ebc.com.br']);
export function normalizeStoryUrl(value) {
  if (typeof value !== 'string' || value.length > 700) {
    throw new ApiError(400, 'STORY_URL_INVALID', 'O link da notícia é inválido.');
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !ALLOWED_SOURCES.has(url.hostname)
      || url.username || url.password || url.port || !url.pathname || url.pathname === '/') {
      throw new Error('Fonte inválida');
    }
    url.hash = '';
    return url.href;
  } catch {
    throw new ApiError(400, 'STORY_URL_INVALID', 'A notícia deve ser de uma fonte oficial autorizada.');
  }
}

export class ClientNewsLikesStore {
  constructor(platformStore) { this.platformStore = platformStore; this.pool = platformStore.pool; }

  async initialize() {
    await this.pool.query([
      'CREATE TABLE IF NOT EXISTS platform_client_news_likes (',
      'client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'article_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
      'article_url VARCHAR(700) NOT NULL, created_at DATETIME(3) NOT NULL,',
      'PRIMARY KEY (client_id, article_hash)',
      ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
    ].join(' '));
  }

  async list(clientId) {
    const [rows] = await this.pool.execute(
      'SELECT article_url FROM platform_client_news_likes WHERE client_id=? ORDER BY created_at DESC LIMIT 300',
      [clientId],
    );
    return rows.map(row => row.article_url);
  }

  async set(clientId, rawUrl, liked, administrative = null) {
    if (typeof liked !== 'boolean') throw new ApiError(400, 'STORY_LIKE_INVALID', 'Informe se deseja curtir a notícia.');
    const url = normalizeStoryUrl(rawUrl);
    const hash = createHash('sha256').update(url).digest('hex');
    const write = async connection => {
      if (liked) {
        await connection.execute(
          'INSERT INTO platform_client_news_likes (client_id,article_hash,article_url,created_at)'
            + ' VALUES (?,?,?,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE created_at=created_at',
          [clientId, hash, url],
        );
      } else {
        await connection.execute(
          'DELETE FROM platform_client_news_likes WHERE client_id=? AND article_hash=?',
          [clientId, hash],
        );
      }
      return { url, liked };
    };
    if (!administrative) return write(this.pool);
    return this.platformStore.transaction(async connection => {
      await administrative.verifyScope(connection);
      const result = await write(connection);
      await this.platformStore.insertAudit(connection, 'client.admin.news.like', administrative.actorId, clientId, { url, liked });
      return result;
    });
  }
}
