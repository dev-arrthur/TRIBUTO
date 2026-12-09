import { ApiError } from '../api/validation.mjs';

export const CLIENT_AVATAR_MAX_BYTES = 512 * 1024;
export const CLIENT_AVATAR_MIME_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);

const CREATE_TABLE = [
  'CREATE TABLE IF NOT EXISTS platform_client_portal_avatars (',
  'client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,',
  'mime_type VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
  'image_data MEDIUMBLOB NOT NULL,',
  'updated_at DATETIME(3) NOT NULL)',
  'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
].join(' ');

function invalid(message) {
  throw new ApiError(400, 'CLIENT_AVATAR_INVALID', message);
}

export function validateClientAvatar(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.keys(payload).some(key => !['mimeType', 'base64'].includes(key))) {
    invalid('Selecione uma imagem PNG, JPEG ou WebP válida.');
  }
  const { mimeType, base64 } = payload;
  if (!CLIENT_AVATAR_MIME_TYPES.includes(mimeType) || typeof base64 !== 'string'
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)
    || base64.length > Math.ceil(CLIENT_AVATAR_MAX_BYTES / 3) * 4 + 4) {
    invalid('Formato de imagem inválido. Use PNG, JPEG ou WebP com até 512 KB.');
  }
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length < 24 || bytes.length > CLIENT_AVATAR_MAX_BYTES
    || bytes.toString('base64') !== base64) {
    invalid('A foto precisa ter até 512 KB e conter dados válidos.');
  }
  const isPng = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    && bytes.toString('ascii', 12, 16) === 'IHDR';
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp = bytes.toString('ascii', 0, 4) === 'RIFF'
    && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!(mimeType === 'image/png' && isPng || mimeType === 'image/jpeg' && isJpeg
    || mimeType === 'image/webp' && isWebp)) {
    invalid('O conteúdo da foto não corresponde ao formato informado.');
  }
  return { mimeType, bytes };
}

export class ClientAvatarStore {
  constructor(platformStore) {
    this.platformStore = platformStore;
    this.pool = platformStore.pool;
  }

  async initialize() {
    await this.pool.query(CREATE_TABLE);
    // A company avatar belongs to its registered company, including companies
    // whose external login has not been activated. Never create an account or
    // replace credentials as a side effect of an administrator changing a photo.
    const [[legacy]] = await this.pool.execute("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='platform_client_portal_avatars' AND CONSTRAINT_NAME='fk_portal_avatar_account' AND CONSTRAINT_TYPE='FOREIGN KEY'");
    if (legacy) await this.pool.query('ALTER TABLE platform_client_portal_avatars DROP FOREIGN KEY fk_portal_avatar_account');
  }

  async get(clientId) {
    const [[row]] = await this.pool.execute(
      'SELECT mime_type, image_data FROM platform_client_portal_avatars WHERE client_id = ?',
      [clientId],
    );
    return row ? { mimeType: row.mime_type, bytes: Buffer.from(row.image_data) } : null;
  }

  async write(clientId, administrative, action, callback) {
    if (!administrative) return callback(this.pool);
    return this.platformStore.transaction(async connection => {
      await administrative.verifyScope(connection);
      await callback(connection);
      await this.platformStore.insertAudit(connection, action, administrative.actorId, clientId);
    });
  }

  async save(clientId, { mimeType, bytes }, administrative = null) {
    await this.write(clientId, administrative, 'client.admin.avatar.save', connection => connection.execute([
      'INSERT INTO platform_client_portal_avatars (client_id, mime_type, image_data, updated_at)',
      'VALUES (?, ?, ?, UTC_TIMESTAMP(3))',
      'ON DUPLICATE KEY UPDATE mime_type = VALUES(mime_type), image_data = VALUES(image_data),',
      'updated_at = UTC_TIMESTAMP(3)',
    ].join(' '), [clientId, mimeType, bytes]));
  }

  async remove(clientId, administrative = null) {
    await this.write(clientId, administrative, 'client.admin.avatar.remove', connection =>
      connection.execute('DELETE FROM platform_client_portal_avatars WHERE client_id = ?', [clientId]));
  }
}
