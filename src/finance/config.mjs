import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';

export const FINANCE_KEY_ENV = 'OMIE_CREDENTIALS_ENCRYPTION_KEY';

/** An absent or malformed integration key must never stop the main application. */
export function readFinanceConfig(env = process.env) {
  const text = typeof env[FINANCE_KEY_ENV] === 'string' ? env[FINANCE_KEY_ENV].trim() : '';
  const bytes = Buffer.from(text, 'base64');
  const valid = /^[A-Za-z\d+/]{43}=$/.test(text) && bytes.length === 32 && bytes.toString('base64') === text;
  return Object.freeze({ configured: valid, encryptionKey: valid ? bytes : null,
    missing: Object.freeze(valid ? [] : [FINANCE_KEY_ENV]), invalid: Boolean(text && !valid) });
}

export function createFinanceCipher(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new ApiError(503, 'FINANCE_NOT_CONFIGURED', 'A chave segura da integração Omie ainda não foi configurada.');
  const secret = Buffer.from(key);
  const invalid = () => new ApiError(503, 'FINANCE_CREDENTIALS_UNAVAILABLE', 'As credenciais desta conexão estão indisponíveis. Atualize a conexão Omie.');
  const aad = id => {
    if (typeof id !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) throw invalid();
    return Buffer.from('maximum.finance.omie.v1:' + id.toLowerCase());
  };
  return Object.freeze({
    encrypt(credentials, id) {
      if (!credentials || !['appKey', 'appSecret'].every(k => typeof credentials[k] === 'string' && /^[A-Za-z0-9_-]{8,256}$/.test(credentials[k]))) throw invalid();
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', secret, iv);
      cipher.setAAD(aad(id));
      const body = Buffer.concat([cipher.update(JSON.stringify({ appKey: credentials.appKey, appSecret: credentials.appSecret }), 'utf8'), cipher.final()]);
      return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
    },
    decrypt(envelope, id) {
      try {
        if (typeof envelope !== 'string' || envelope.length > 2048) throw invalid();
        const parts = envelope.split('.');
        if (parts.length !== 4 || parts[0] !== 'v1' || !parts.slice(1).every(x => /^[A-Za-z0-9_-]+$/.test(x))) throw invalid();
        const [iv, tag, body] = parts.slice(1).map(x => Buffer.from(x, 'base64url'));
        if (iv.length !== 12 || tag.length !== 16 || !body.length) throw invalid();
        const decipher = createDecipheriv('aes-256-gcm', secret, iv);
        decipher.setAAD(aad(id)); decipher.setAuthTag(tag);
        const value = JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8'));
        if (!['appKey', 'appSecret'].every(k => typeof value[k] === 'string' && /^[A-Za-z0-9_-]{8,256}$/.test(value[k]))) throw invalid();
        return { appKey: value.appKey, appSecret: value.appSecret };
      } catch { throw invalid(); }
    },
  });
}
