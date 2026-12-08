import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export const INSTAGRAM_CALLBACK_PATH = '/v1/platform/marketing/instagram/oauth/callback';
export const INSTAGRAM_REQUIRED_ENV = Object.freeze([
  'INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET', 'INSTAGRAM_CONFIG_ID',
  'INSTAGRAM_REDIRECT_URI', 'INSTAGRAM_TOKEN_ENCRYPTION_KEY',
]);
export const INSTAGRAM_PERMISSIONS = Object.freeze(['instagram_basic', 'instagram_manage_insights']);

export class InstagramConfigurationError extends Error {
  constructor(fields) {
    super('Configuração inválida do Instagram: ' + fields.join(', ') + '. Confira os nomes e formatos documentados.');
    this.name = 'InstagramConfigurationError';
    this.code = 'INSTAGRAM_CONFIG_INVALID';
    this.fields = [...fields];
  }
}

/** Missing credentials disable only this integration; malformed provided values fail safely. */
export function readInstagramConfig(env = process.env) {
  const value = name => typeof env[name] === 'string' ? env[name].trim() : '';
  const missing = INSTAGRAM_REQUIRED_ENV.filter(name => !value(name));
  const invalid = [];
  const appId = value('INSTAGRAM_APP_ID');
  const appSecret = value('INSTAGRAM_APP_SECRET');
  const configId = value('INSTAGRAM_CONFIG_ID');
  const redirectUri = value('INSTAGRAM_REDIRECT_URI');
  const keyText = value('INSTAGRAM_TOKEN_ENCRYPTION_KEY');
  const apiVersion = value('INSTAGRAM_API_VERSION') || 'v27.0';
  if (appId && !/^\d{1,32}$/.test(appId)) invalid.push('INSTAGRAM_APP_ID');
  if (appSecret && !/^[a-f\d]{32}$/i.test(appSecret)) invalid.push('INSTAGRAM_APP_SECRET');
  if (configId && !/^\d{1,32}$/.test(configId)) invalid.push('INSTAGRAM_CONFIG_ID');
  if (!/^v[1-9]\d{0,2}\.0$/.test(apiVersion)) invalid.push('INSTAGRAM_API_VERSION');
  if (redirectUri) {
    try {
      const url = new URL(redirectUri);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash
        || url.pathname !== INSTAGRAM_CALLBACK_PATH || redirectUri.length > 2000) {
        invalid.push('INSTAGRAM_REDIRECT_URI');
      }
    } catch { invalid.push('INSTAGRAM_REDIRECT_URI'); }
  }
  let encryptionKey = null;
  if (keyText) {
    const bytes = Buffer.from(keyText, 'base64');
    if (!/^[A-Za-z\d+/]{43}=$/.test(keyText) || bytes.length !== 32 || bytes.toString('base64') !== keyText) {
      invalid.push('INSTAGRAM_TOKEN_ENCRYPTION_KEY');
    } else encryptionKey = bytes;
  }
  if (invalid.length) throw new InstagramConfigurationError(invalid);
  return Object.freeze({ configured: missing.length === 0, missing: Object.freeze(missing),
    appId, appSecret, configId, redirectUri, apiVersion, encryptionKey, loginMode: 'unified' });
}

export function createInstagramTokenCipher(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new InstagramConfigurationError(['INSTAGRAM_TOKEN_ENCRYPTION_KEY']);
  const secret = Buffer.from(key);
  const fail = () => { const error = new Error('Credencial do Instagram indisponível. Reconecte a conta.');
    error.code = 'INSTAGRAM_CREDENTIALS_UNAVAILABLE'; throw error; };
  const associated = account => {
    if (typeof account !== 'string' || !/^\d{1,64}$/.test(account)) fail();
    return Buffer.from('maximum.instagram.token.v1:' + account);
  };
  return Object.freeze({
    encrypt(token, instagramId) {
      if (typeof token !== 'string' || !token || token.length > 16_000) fail();
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', secret, iv);
      cipher.setAAD(associated(instagramId));
      const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
      return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
    },
    decrypt(envelope, instagramId) {
      try {
        if (typeof envelope !== 'string' || envelope.length > 23_000) return fail();
        const parts = envelope.split('.');
        if (parts.length !== 4 || parts[0] !== 'v1' || !parts.slice(1).every(part => /^[A-Za-z\d_-]+$/.test(part))) return fail();
        const [iv, tag, encrypted] = parts.slice(1).map(part => Buffer.from(part, 'base64url'));
        if (iv.length !== 12 || tag.length !== 16 || !encrypted.length) return fail();
        const decipher = createDecipheriv('aes-256-gcm', secret, iv);
        decipher.setAAD(associated(instagramId));
        decipher.setAuthTag(tag);
        const token = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
        if (!token || token.length > 16_000) return fail();
        return token;
      } catch { return fail(); }
    },
  });
}
