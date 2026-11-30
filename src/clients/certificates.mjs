import { companyBinding, objectIdFor, openCredentials, sealField } from './a1-envelope.mjs';
import { PassThrough } from 'node:stream';
import { createSecureContext, TLSSocket } from 'node:tls';
import { ApiError } from '../api/validation.mjs';

const MAX_PFX_BYTES = 512 * 1024;
const MAX_BASE64_LENGTH = Math.ceil(MAX_PFX_BYTES / 3) * 4;
const FILE_NAME = /^[^/\\\u0000-\u001f\u007f]{1,160}\.(?:pfx|p12)$/iu;
const SCHEMA = `CREATE TABLE IF NOT EXISTS platform_client_certificates (
  client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  file_name VARCHAR(180) NOT NULL,
  encrypted MEDIUMBLOB NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const OBJECT_SCHEMA = `CREATE TABLE IF NOT EXISTS platform_client_a1_secrets (
  object_id BINARY(32) NOT NULL PRIMARY KEY,
  sealed_pfx MEDIUMBLOB NOT NULL,
  sealed_password BLOB NOT NULL
) ENGINE=InnoDB`;
const WRITE_LOCK_SCHEMA = `CREATE TABLE IF NOT EXISTS platform_client_a1_write_lock (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY
) ENGINE=InnoDB`;
const LINK_SCHEMA = `CREATE TABLE IF NOT EXISTS platform_client_a1_links (
  client_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  object_id BINARY(32) NOT NULL,
  INDEX idx_a1_object_client (object_id,client_id),
  FOREIGN KEY (object_id) REFERENCES platform_client_a1_secrets(object_id)
) ENGINE=InnoDB`;

function toIso(value) {
  return value instanceof Date ? value.toISOString() : value.replace(' ', 'T') + 'Z';
}

function certificateValidity(pfx, passphrase) {
  let socket;
  let certificate;
  try {
    const secureContext = createSecureContext({ pfx, passphrase });
    socket = new TLSSocket(new PassThrough(), { secureContext, isServer: true });
    // A local, unconnected socket provides the standard X.509 accessor.
    certificate = socket.getX509Certificate();
  } catch (error) {
    if (error.message === 'mac verify failure') {
      throw new ApiError(400, 'CLIENT_CERTIFICATE_INVALID', 'A senha não abriu este certificado. Confira a senha e o arquivo.');
    }
  } finally {
    socket?.destroy();
  }
  const validFrom = new Date(certificate?.validFrom);
  const expiresAt = new Date(certificate?.validTo);
  if (!Number.isFinite(validFrom.getTime()) || !(expiresAt.getUTCFullYear() >= 1000 && expiresAt.getUTCFullYear() <= 9999)) {
    throw new ApiError(400, 'CLIENT_CERTIFICATE_INVALID', 'Não foi possível abrir o certificado A1. Confira o arquivo .pfx ou .p12, a chave privada e a senha.');
  }
  const now = Date.now();
  if (expiresAt.getTime() <= now) {
    throw new ApiError(400, 'CLIENT_CERTIFICATE_EXPIRED', 'A senha abriu o certificado, mas ele está vencido. Selecione um certificado vigente.');
  }
  if (validFrom.getTime() > now) {
    throw new ApiError(400, 'CLIENT_CERTIFICATE_NOT_YET_VALID', 'A senha abriu o certificado, mas a validade ainda não começou.');
  }
  const usages = certificate.keyUsage;
  if (usages?.length && !usages.includes('1.3.6.1.5.5.7.3.2') && !usages.includes('2.5.29.37.0')) {
    throw new ApiError(400, 'CLIENT_CERTIFICATE_USAGE', 'Selecione um certificado que permita autenticação de cliente.');
  }
  return { validFrom, expiresAt, certificateDer: certificate.raw };
}

function withCertificateFile(input, use) {
  const { fileName, data, password } = input ?? {};
  const name = typeof fileName === 'string' ? fileName.trim().normalize('NFC') : '';
  if (!FILE_NAME.test(name) || typeof data !== 'string' || !data.length || data.length > MAX_BASE64_LENGTH) {
    throw new ApiError(400, 'CLIENT_CERTIFICATE_FILE', 'Selecione um arquivo .pfx ou .p12 de até 512 KB.');
  }
  if (typeof password !== 'string' || !password.length || password.length > 256 || password.includes('\0')) {
    throw new ApiError(400, 'CLIENT_CERTIFICATE_PASSWORD', 'Informe a senha do certificado A1 com até 256 caracteres.');
  }
  const pfx = Buffer.from(data, 'base64');
  try {
    if (pfx.length > MAX_PFX_BYTES || pfx.toString('base64') !== data) {
      throw new ApiError(400, 'CLIENT_CERTIFICATE_FILE', 'Selecione um arquivo .pfx ou .p12 de até 512 KB.');
    }
    return use({ fileName: name, pfx, password, ...certificateValidity(pfx, password) });
  } finally {
    pfx.fill(0);
  }
}

function prepareCredential(master, clientId, fileName, pfx, passphrase, expiresAt, certificateDer) {
  const objectId = objectIdFor(master, certificateDer);
  return {
    fileName, expiresAt, objectId, encrypted: companyBinding(master, clientId, objectId),
    sealedPassword: sealField(master, objectId, 'password', passphrase),
    sealedPfx: sealField(master, objectId, 'archive', pfx),
  };
}

export class ClientCertificateStore {
  #key;

  constructor(pool, { encryptionKey = process.env.CLIENT_CERT_ENCRYPTION_KEY } = {}) {
    this.pool = pool;
    this.#key = typeof encryptionKey === 'string' && /^[0-9a-f]{64}$/i.test(encryptionKey)
      ? Buffer.from(encryptionKey, 'hex') : null;
  }

  get configured() { return this.#key !== null; }

  async initialize() {
    for (const schema of [SCHEMA, OBJECT_SCHEMA, LINK_SCHEMA, WRITE_LOCK_SCHEMA]) await this.pool.query(schema);
  }

  verify(input) {
    return withCertificateFile(input, ({ validFrom, expiresAt }) => ({
      validFrom: validFrom.toISOString(),
      expiresAt: expiresAt.toISOString(),
    }));
  }

  prepare(input, clientId) {
    if (input === undefined || input === null) return input;
    if (!this.#key) {
      throw new ApiError(503, 'CLIENT_CERTIFICATE_UNAVAILABLE', 'O armazenamento de certificados A1 precisa ser configurado no servidor.');
    }
    return withCertificateFile(input, ({ fileName, pfx, password, expiresAt, certificateDer }) => {
      const secret = Buffer.from(password, 'utf8');
      try {
        return prepareCredential(this.#key, clientId, fileName, pfx, secret, expiresAt, certificateDer);
      } finally {
        secret.fill(0);
      }
    });
  }

  async #lockWrites(connection) {
    // Only installations, removals and one-time upgrades take this transaction lock.
    // A shared certificate can be rotated/unlinked by several clients at once.
    // Serializing those short mutations makes reference cleanup atomic even when
    // two companies exchange their certificates. Normal worker reads do not lock.
    await connection.execute('INSERT INTO platform_client_a1_write_lock (id) VALUES (1) ON DUPLICATE KEY UPDATE id=1');
  }

  async save(connection, clientId, prepared, { preserveDate = false } = {}) {
    if (prepared === undefined) return;
    await this.#lockWrites(connection);
    const [[previous]] = await connection.execute(
      'SELECT object_id FROM platform_client_a1_links WHERE client_id = ? FOR UPDATE', [clientId]);
    if (prepared === null) {
      await connection.execute('DELETE FROM platform_client_a1_links WHERE client_id = ?', [clientId]);
      await connection.execute('DELETE FROM platform_client_certificates WHERE client_id = ?', [clientId]);
    } else {
      const { fileName, expiresAt, encrypted, objectId, sealedPfx, sealedPassword } = prepared;
      await connection.execute(`INSERT INTO platform_client_a1_secrets (object_id,sealed_pfx,sealed_password) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE object_id=VALUES(object_id)`,
        [objectId, sealedPfx, sealedPassword]);
      await connection.execute(`INSERT INTO platform_client_a1_links (client_id,object_id) VALUES (?,?)
        ON DUPLICATE KEY UPDATE object_id=VALUES(object_id)`, [clientId, objectId]);
      await connection.execute(`INSERT INTO platform_client_certificates
        (client_id,file_name,encrypted,expires_at,created_at) VALUES (?,?,?,?,UTC_TIMESTAMP(3))
        ON DUPLICATE KEY UPDATE file_name=VALUES(file_name), encrypted=VALUES(encrypted),
          expires_at=VALUES(expires_at)` + (preserveDate ? '' : ', created_at=VALUES(created_at)'),
        [clientId, fileName, encrypted, expiresAt]);
    }
    if (previous?.object_id && !previous.object_id.equals(prepared?.objectId ?? Buffer.alloc(0))) {
      await connection.execute(`DELETE FROM platform_client_a1_secrets WHERE object_id = ? AND NOT EXISTS
        (SELECT 1 FROM platform_client_a1_links WHERE object_id = ?)`, [previous.object_id, previous.object_id]);
    }
  }

  async #upgradeLegacy(clientId, row, pfx, password, passphrase) {
    const { expiresAt, certificateDer } = certificateValidity(pfx, passphrase);
    const prepared = prepareCredential(this.#key, clientId, row.file_name, pfx, password, expiresAt, certificateDer);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await this.#lockWrites(connection);
      const [[current]] = await connection.execute(
        'SELECT encrypted FROM platform_client_certificates WHERE client_id = ? FOR UPDATE', [clientId]);
      // A concurrent administrator may have replaced or revoked the certificate.
      if (current?.encrypted.equals(row.encrypted)) {
        await this.save(connection, clientId, prepared, { preserveDate: true });
      } else if (!current?.encrypted.equals(prepared.encrypted)) {
        throw new ApiError(409, 'CLIENT_CERTIFICATE_CHANGED', 'O certificado foi alterado. Repita a consulta.');
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  // Internal worker only. No HTTP handler or Windows agent receives this material.
  async withCredentials(clientId, use) {
    if (!this.#key) throw new ApiError(503, 'CLIENT_CERTIFICATE_UNAVAILABLE', 'Configure o cofre A1 no servidor.');
    const [[row]] = await this.pool.execute(`SELECT c.encrypted,c.expires_at,c.file_name,l.object_id,s.sealed_password,s.sealed_pfx
      FROM platform_client_certificates c LEFT JOIN platform_client_a1_links l ON l.client_id=c.client_id
      LEFT JOIN platform_client_a1_secrets s ON s.object_id=l.object_id WHERE c.client_id=?`, [clientId]);
    if (!row) throw new ApiError(409, 'CLIENT_CERTIFICATE_MISSING', 'Cadastre o certificado A1 da empresa.');
    if (!(Date.parse(toIso(row.expires_at)) > Date.now())) throw new ApiError(409, 'CLIENT_CERTIFICATE_EXPIRED', 'O certificado A1 está vencido.');
    let credential;
    try {
      credential = openCredentials(this.#key, clientId, row);
    } catch {
      throw new ApiError(503, 'CLIENT_CERTIFICATE_UNREADABLE', 'O servidor não conseguiu abrir o cofre A1 da empresa.');
    }
    try {
      const passphrase = credential.password.toString('utf8');
      if (row.encrypted[0] === 1) await this.#upgradeLegacy(clientId, row, credential.pfx, credential.password, passphrase);
      return await use({ pfxBuffer: credential.pfx, passphrase });
    } finally {
      credential.password.fill(0);
      credential.pfx.fill(0);
    }
  }

  async status(clientId, executor = this.pool) {
    const [rows] = await executor.execute(
      'SELECT file_name, expires_at, created_at FROM platform_client_certificates WHERE client_id = ?', [clientId]
    );
    const row = rows[0];
    if (!row) return null;
    return { fileName: row.file_name, expiresAt: toIso(row.expires_at), createdAt: toIso(row.created_at) };
  }
}
