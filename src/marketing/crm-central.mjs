import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { sendCrmEmail } from './delivery.mjs';
import { verifyWorkspace } from './workspace-mail.mjs';

const EMAIL = /^[^\s@<>]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const DATE = /^\d{4}-\d\d-\d\d$/;
const ORIGIN = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_SCOPES = [
  'openid', 'email', 'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/webmasters.readonly',
].join(' ');
const CALLBACK = '/v1/platform/marketing/crm/google/callback';
const TABLES = [
  [
    'CREATE TABLE IF NOT EXISTS platform_crm_central_settings (',
    'id TINYINT UNSIGNED NOT NULL PRIMARY KEY,',
    'sender_name VARCHAR(120) NOT NULL DEFAULT \'\',',
    'sender_email VARCHAR(254) NOT NULL DEFAULT \'\',',
    'reply_to VARCHAR(254) NOT NULL DEFAULT \'\',',
    'resend_key_cipher TEXT NULL,',
    'workspace_user VARCHAR(254) NOT NULL DEFAULT \'\',',
    'workspace_password_cipher TEXT NULL,',
    'google_client_id VARCHAR(250) NOT NULL DEFAULT \'\',',
    'google_client_cipher TEXT NULL,',
    'google_email VARCHAR(254) NOT NULL DEFAULT \'\',',
    'google_refresh_cipher TEXT NULL,',
    'ga4_property VARCHAR(32) NOT NULL DEFAULT \'\',',
    'search_site VARCHAR(255) NOT NULL DEFAULT \'\',',
    'last_test_at DATETIME(3) NULL,',
    'updated_at DATETIME(3) NOT NULL',
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
  ].join(' '),
  [
    'CREATE TABLE IF NOT EXISTS platform_crm_google_oauth_states (',
    'state_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,',
    'user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
    'session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,',
    'created_at DATETIME(3) NOT NULL, expires_at DATETIME(3) NOT NULL,',
    'KEY idx_crm_google_expiry (expires_at)',
    ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4',
  ].join(' '),
];

function invalid(message) { throw new ApiError(400, 'CRM_INTEGRATION_INVALID', message); }
function unavailable(message) { throw new ApiError(409, 'CRM_INTEGRATION_UNAVAILABLE', message); }
function hash(value) { return createHash('sha256').update(value).digest('hex'); }
function plain(value, max) {
  if (typeof value !== 'string' || value.length > max || /[\x00-\x1f\x7f]/.test(value)) invalid('Confira os dados informados.');
  return value.trim();
}
function address(value, optional = false) {
  if (optional && (value == null || value === '')) return '';
  const result = plain(value, 254).toLowerCase();
  if (!EMAIL.test(result) || result.includes('..')) invalid('Informe um e-mail válido.');
  return result;
}
function keyFrom(env) {
  const encoded = env.CRM_INTEGRATIONS_KEY || '';
  const bytes = Buffer.from(encoded, 'base64');
  return /^[A-Za-z0-9+/]{43}=$/.test(encoded) && bytes.length === 32 && bytes.toString('base64') === encoded
    ? bytes : null;
}
function secureOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password)
      return url.origin;
  } catch { /* configuration is incomplete */ }
  return null;
}
function validateGoogleConfig(env) {
  const id = String(env.GOOGLE_MARKETING_CLIENT_ID || '');
  const secret = String(env.GOOGLE_MARKETING_CLIENT_SECRET || '');
  const redirect = String(env.GOOGLE_MARKETING_REDIRECT_URI || '');
  let valid = false;
  try {
    const url = new URL(redirect);
    valid = url.protocol === 'https:' && url.pathname === CALLBACK && !url.search && !url.hash
      && !url.username && !url.password;
  } catch { /* incomplete */ }
  return { ready: Boolean(id && secret && valid), id, secret, redirect };
}
function accountBinding(user, session) {
  if (!user?._id || !session?._id || (session.userId && session.userId !== user._id)) unavailable('Sua sessão expirou. Entre novamente.');
  return { userId: user._id, sessionHash: hash(session._id) };
}
function makeCipher(key) {
  return {
    encrypt(value, purpose) {
      if (!key || typeof value !== 'string' || !value || value.length > 8192) unavailable('Configure CRM_INTEGRATIONS_KEY no servidor.');
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(Buffer.from('maximum.crm.central.v1:' + purpose));
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return ['v1', nonce.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
    },
    decrypt(envelope, purpose) {
      try {
        if (!key || typeof envelope !== 'string' || envelope.length > 15000) throw new Error();
        const parts = envelope.split('.');
        if (parts.length !== 4 || parts[0] !== 'v1' || parts.slice(1).some(v => !/^[A-Za-z0-9_-]+$/.test(v))) throw new Error();
        const [iv, tag, data] = parts.slice(1).map(v => Buffer.from(v, 'base64url'));
        if (iv.length !== 12 || tag.length !== 16 || !data.length) throw new Error();
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(Buffer.from('maximum.crm.central.v1:' + purpose));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      } catch { unavailable('Credencial criptografada indisponível. Reconecte esta integração.'); }
    },
  };
}
async function providerJson(url, { method = 'GET', token, form, body } = {}) {
  try {
    const response = await fetch(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(form ? { body: new URLSearchParams(form).toString() } : {}),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error('provider_status_' + response.status);
    return data;
  } catch {
    throw new ApiError(502, 'CRM_GOOGLE_PROVIDER_ERROR', 'O Google não respondeu à solicitação. Confira a autorização ou tente novamente.');
  }
}
function parseDates(from, to) {
  if (!DATE.test(from || '') || !DATE.test(to || '')) invalid('Selecione duas datas válidas.');
  const start = Date.parse(from + 'T00:00:00Z'), end = Date.parse(to + 'T00:00:00Z');
  if (!Number.isFinite(start) || !Number.isFinite(end) || new Date(start).toISOString().slice(0, 10) !== from
    || new Date(end).toISOString().slice(0, 10) !== to || end < start || (end - start) / 86400000 > 90
    || end > Date.now() + 86400000) invalid('Escolha um período de até 90 dias, sem datas futuras.');
  return { from, to };
}
function metricRows(data) {
  return (data.rows || []).map(row => ({
    dimension: String(row.dimensionValues?.[0]?.value || ''),
    values: (row.metricValues || []).map(value => Number(value.value || 0)),
  }));
}

export class CrmCentralService {
  constructor(platformStore, { envMail = null, env = process.env } = {}) {
    this.store = platformStore;
    this.envMail = envMail;
    const secret = /^whsec_([A-Za-z0-9+/]+=*)$/.exec(String(env.CRM_RESEND_WEBHOOK_SECRET || '').trim());
    this.webhookKey = secret ? Buffer.from(secret[1], 'base64') : envMail?.webhookKey || null;
    this.env = env;
    this.cipher = makeCipher(keyFrom(env));
    this.keyReady = Boolean(keyFrom(env));
    this.googleConfig = validateGoogleConfig(env);
    this.origin = secureOrigin(env.CRM_PUBLIC_URL);
    this.mailCache = null;
    this.crmStore = null;
  }

  async initialize() {
    for (const statement of TABLES) await this.store.pool.query(statement);
    // Tables from older releases already exist; add the new encrypted columns without dropping data.
    for (const column of [
      "workspace_user VARCHAR(254) NOT NULL DEFAULT ''",
      'workspace_password_cipher TEXT NULL',
      "google_client_id VARCHAR(250) NOT NULL DEFAULT ''",
      'google_client_cipher TEXT NULL',
    ]) {
      try { await this.store.pool.query('ALTER TABLE platform_crm_central_settings ADD COLUMN ' + column); }
      catch (error) { if (error?.code !== 'ER_DUP_FIELDNAME' && error?.errno !== 1060) throw error; }
    }
    await this.store.pool.execute('INSERT IGNORE INTO platform_crm_central_settings (id,updated_at) VALUES (1,?)', [new Date()]);
  }

  attachCrmStore(crmStore) { this.crmStore = crmStore; }
  attachFeedbackStore(feedbackStore) { this.feedbackStore = feedbackStore; this.mailCache = null; }

  async settings() {
    const [rows] = await this.store.pool.execute('SELECT * FROM platform_crm_central_settings WHERE id = 1');
    return rows[0] || {};
  }

  async googleClientConfig() {
    const row = await this.settings();
    if (row.google_client_cipher && row.google_client_id && this.keyReady && this.origin) {
      return { ready: true, id: row.google_client_id, secret: this.cipher.decrypt(row.google_client_cipher, 'google-oauth-client'),
        redirect: this.origin + CALLBACK, source: 'painel' };
    }
    return { ...this.googleConfig, source: this.googleConfig.ready ? 'servidor' : null };
  }

  async emailConfig() {
    if (this.mailCache && this.mailCache.until > Date.now()) return this.mailCache.value;
    const row = await this.settings();
    let result = this.envMail;
    if (row.workspace_password_cipher && row.workspace_user && this.origin && this.keyReady) {
      result = { provider: 'workspace', host: 'smtp.gmail.com', port: 465,
        user: row.workspace_user,
        password: this.cipher.decrypt(row.workspace_password_cipher, 'workspace-app-password'),
        from: 'Maximum Contábil <no-reply@maximumcontabil.com.br>',
        origin: this.origin, replyTo: row.reply_to || undefined,
        webhookKey: null };
    } else if (row.resend_key_cipher && row.sender_email && this.origin && this.keyReady) {
      const apiKey = this.cipher.decrypt(row.resend_key_cipher, 'resend');
      result = {
        provider: 'resend', apiKey, from: (row.sender_name ? row.sender_name + ' ' : '') + '<' + row.sender_email + '>',
        replyTo: row.reply_to || undefined, origin: this.origin, webhookKey: this.webhookKey,
      };
    }
    if (result && this.feedbackStore) result = { ...result, feedbackStore: this.feedbackStore };
    this.mailCache = { value: result, until: Date.now() + 10_000 };
    return result;
  }

  async refreshFlags() {
    this.mailCache = null;
    const mail = await this.emailConfig();
    if (this.crmStore) {
      this.crmStore.deliveryConfigured = Boolean(mail);
      this.crmStore.deliveryReceiptsConfigured = Boolean(mail?.webhookKey?.length);
      this.crmStore.analyticsConfigured = Boolean(mail?.webhookKey?.length
        || (mail?.provider === 'workspace' && this.feedbackStore?.configured));
    }
    return mail;
  }

  async status() {
    const row = await this.settings();
    const mail = await this.emailConfig();
    const googleClient = await this.googleClientConfig();
    return {
      email: {
        connected: Boolean(mail), provider: mail?.provider || (mail ? 'resend' : null),
        source: row.workspace_password_cipher ? 'painel' : row.resend_key_cipher ? 'painel' : mail ? 'servidor' : null,
        user: row.workspace_user || null,
        workspaceConfigured: Boolean(row.workspace_password_cipher),
        from: row.workspace_password_cipher ? 'no-reply@maximumcontabil.com.br'
          : row.resend_key_cipher ? row.sender_email : this.envMail?.from || null,
        replyTo: row.resend_key_cipher ? row.reply_to || null : null,
        readyToConfigure: this.keyReady && Boolean(this.origin),
        publicUrlReady: Boolean(this.origin),
        webhookReady: Boolean(mail?.webhookKey?.length),
      },
      google: {
        connected: Boolean(row.google_refresh_cipher),
        email: row.google_email || null,
        propertyId: row.ga4_property || null, siteUrl: row.search_site || null,
        readyToConnect: this.keyReady && googleClient.ready,
        clientConfigured: Boolean(googleClient.ready),
        clientSource: googleClient.source,
        clientId: googleClient.source === 'painel' ? googleClient.id : null,
        redirectUri: this.origin ? this.origin + CALLBACK : null,
      },
    };
  }

  async saveWorkspace(input, actorId) {
    if (!this.keyReady || !this.origin) unavailable('Configure CRM_INTEGRATIONS_KEY e CRM_PUBLIC_URL no servidor para proteger as credenciais.');
    const user = address(input?.user).toLowerCase();
    if (!user.endsWith('@maximumcontabil.com.br')) invalid('Use uma conta Google Workspace do domínio maximumcontabil.com.br.');
    const replyTo = address(input?.replyTo || '', true);
    const supplied = typeof input?.appPassword === 'string' ? input.appPassword.replace(/\s/g, '') : '';
    if (supplied && !/^[a-z]{16}$/i.test(supplied)) invalid('Use somente uma senha de app Google de 16 letras, nunca sua senha normal.');
    const previous = await this.settings();
    if (!supplied && (!previous.workspace_password_cipher || previous.workspace_user !== user)) {
      invalid('Informe uma senha de app da conta Workspace selecionada.');
    }
    const ciphertext = supplied ? this.cipher.encrypt(supplied, 'workspace-app-password') : previous.workspace_password_cipher;
    await this.store.transaction(async connection => {
      await connection.execute('UPDATE platform_crm_central_settings SET workspace_user=?,workspace_password_cipher=?,reply_to=?,updated_at=? WHERE id=1',
        [user, ciphertext, replyTo, new Date()]);
      await this.store.insertAudit(connection, 'marketing.crm.workspace.configure', actorId, 'workspace', { user });
    });
    await this.refreshFlags();
    return this.status();
  }

  async removeWorkspace(actorId) {
    await this.store.transaction(async connection => {
      await connection.execute("UPDATE platform_crm_central_settings SET workspace_user='',workspace_password_cipher=NULL,updated_at=? WHERE id=1", [new Date()]);
      await this.store.insertAudit(connection, 'marketing.crm.workspace.disconnect', actorId, 'workspace');
    });
    await this.refreshFlags();
    return this.status();
  }

  async verifyWorkspaceAccount() {
    const config = await this.emailConfig();
    if (config?.provider !== 'workspace') unavailable('Configure primeiro a conta Google Workspace.');
    try { await verifyWorkspace(config); } catch {
      throw new ApiError(502, 'CRM_WORKSPACE_CONNECT_FAILED',
        'Não foi possível autenticar no Workspace. Confira a senha de app e a política da conta.');
    }
    return { ok: true, message: 'Autenticação SMTP validada no Google Workspace.' };
  }

  async saveGoogleClient(input, actorId) {
    if (!this.keyReady || !this.origin) unavailable('Configure CRM_INTEGRATIONS_KEY e CRM_PUBLIC_URL antes de salvar o cliente OAuth.');
    const id = plain(input?.clientId || '', 250);
    if (!/^[a-zA-Z0-9._-]{10,200}\.apps\.googleusercontent\.com$/.test(id)) invalid('Informe o Client ID de um aplicativo OAuth Web do Google Cloud.');
    const secret = typeof input?.clientSecret === 'string' ? input.clientSecret.trim() : '';
    if (secret && (!/^[A-Za-z0-9_-]{12,250}$/.test(secret))) invalid('Informe um Client Secret válido do Google Cloud.');
    const current = await this.settings();
    if (!secret && (!current.google_client_cipher || current.google_client_id !== id)) invalid('Informe o Client Secret do aplicativo Google.');
    const encrypted = secret ? this.cipher.encrypt(secret, 'google-oauth-client') : current.google_client_cipher;
    await this.store.transaction(async connection => {
      await connection.execute('UPDATE platform_crm_central_settings SET google_client_id=?,google_client_cipher=?,updated_at=? WHERE id=1',
        [id, encrypted, new Date()]);
      await this.store.insertAudit(connection, 'marketing.crm.google.client.configure', actorId, 'google-oauth');
    });
    return this.status();
  }

  async saveEmail(input, actorId) {
    if (!this.keyReady || !this.origin) unavailable('Configure CRM_INTEGRATIONS_KEY e CRM_PUBLIC_URL antes de conectar um remetente.');
    const name = plain(input?.name || '', 120);
    if (!name || /[<>"\\]/.test(name)) invalid('Informe um nome de remetente sem caracteres especiais.');
    const email = address(input?.email);
    const replyTo = address(input?.replyTo || '', true);
    const apiKey = typeof input?.apiKey === 'string' ? input.apiKey.trim() : '';
    if (apiKey && (!/^re_[A-Za-z0-9_-]{10,200}$/.test(apiKey))) invalid('Informe uma chave de API válida do Resend.');
    const current = await this.settings();
    if (!apiKey && !current.resend_key_cipher) invalid('Informe a chave de API do serviço de envio.');
    const ciphertext = apiKey ? this.cipher.encrypt(apiKey, 'resend') : current.resend_key_cipher;
    await this.store.transaction(async connection => {
      await connection.execute([
        'UPDATE platform_crm_central_settings SET sender_name=?,sender_email=?,reply_to=?,',
        'resend_key_cipher=?,updated_at=? WHERE id=1',
      ].join(' '), [name, email, replyTo, ciphertext, new Date()]);
      await this.store.insertAudit(connection, 'marketing.crm.integrations.email.save', actorId, 'resend', { email });
    });
    await this.refreshFlags();
    return this.status();
  }

  async removeEmail(actorId) {
    await this.store.transaction(async connection => {
      await connection.execute('UPDATE platform_crm_central_settings SET sender_name=\'\',sender_email=\'\',reply_to=\'\',resend_key_cipher=NULL,updated_at=? WHERE id=1', [new Date()]);
      await this.store.insertAudit(connection, 'marketing.crm.integrations.email.remove', actorId, 'resend');
    });
    await this.refreshFlags();
    return this.status();
  }

  async sendTest(input, actorId) {
    const to = address(input?.to);
    const mail = await this.emailConfig();
    if (!mail) unavailable('Conecte o remetente antes de testar.');
    const now = new Date();
    const [claim] = await this.store.pool.execute(
      'UPDATE platform_crm_central_settings SET last_test_at=? WHERE id=1 AND (last_test_at IS NULL OR last_test_at < ?)',
      [now, new Date(now.getTime() - 60_000)]);
    if (!claim.affectedRows) unavailable('Aguarde um minuto para realizar outro teste de envio.');
    try {
      await sendCrmEmail(mail, {
        id: randomUUID(), kind: 'test', email: to, subject: 'Teste do Maximum CRM',
        content: 'Esta mensagem confirma que o remetente de Marketing está configurado para enviar e-mails.',
      });
    } catch { throw new ApiError(502, 'CRM_MAIL_TEST_FAILED', 'O provedor recusou o teste. Confirme a chave, o domínio verificado e o remetente.'); }
    await this.store.audit('marketing.crm.integrations.email.test', actorId, mail?.provider || 'resend', { to });
    return { message: 'Mensagem aceita pelo servidor de envio. Confira a caixa de entrada (a entrega final não é garantida).' };
  }

  async connectGoogle(user, session) {
    const googleConfig = await this.googleClientConfig();
    if (!this.keyReady || !googleConfig.ready) unavailable('Configure a chave de criptografia e o aplicativo OAuth do Google no servidor.');
    const owner = accountBinding(user, session);
    const state = randomBytes(32).toString('base64url');
    const now = new Date();
    await this.store.transaction(async connection => {
      await connection.execute('DELETE FROM platform_crm_google_oauth_states WHERE expires_at < ?', [now]);
      await connection.execute('INSERT INTO platform_crm_google_oauth_states (state_hash,user_id,session_hash,created_at,expires_at) VALUES (?,?,?,?,?)',
        [hash(state), owner.userId, owner.sessionHash, now, new Date(now.getTime() + 10 * 60_000)]);
    });
    const url = new URL(ORIGIN);
    url.search = new URLSearchParams({
      client_id: googleConfig.id, redirect_uri: googleConfig.redirect,
      response_type: 'code', access_type: 'offline', prompt: 'consent',
      include_granted_scopes: 'false', scope: GOOGLE_SCOPES, state,
    }).toString();
    return { authorizationUrl: url.toString() };
  }

  async completeGoogle(user, session, { state, code, error }) {
    const owner = accountBinding(user, session);
    if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state)) invalid('A autorização do Google expirou.');
    const valid = await this.store.transaction(async connection => {
      const [rows] = await connection.execute('SELECT state_hash FROM platform_crm_google_oauth_states WHERE state_hash=? AND user_id=? AND session_hash=? AND expires_at>? FOR UPDATE',
        [hash(state), owner.userId, owner.sessionHash, new Date()]);
      if (!rows.length) return false;
      await connection.execute('DELETE FROM platform_crm_google_oauth_states WHERE state_hash=?', [hash(state)]);
      return true;
    });
    if (!valid) invalid('Esta autorização já foi utilizada ou expirou.');
    if (error || typeof code !== 'string' || code.length > 4000 || !code.length) invalid('Autorização cancelada ou não concluída.');
    const googleConfig = await this.googleClientConfig();
    if (!this.keyReady || !googleConfig.ready) unavailable('A integração do Google não está configurada.');
    const token = await providerJson('https://oauth2.googleapis.com/token', {
      method: 'POST',
      form: {
        code, client_id: googleConfig.id, client_secret: googleConfig.secret,
        redirect_uri: googleConfig.redirect, grant_type: 'authorization_code',
      },
    });
    if (!token.access_token || !token.refresh_token) unavailable('O Google não retornou acesso permanente. Reconecte a conta.');
    const profile = await providerJson('https://openidconnect.googleapis.com/v1/userinfo', { token: token.access_token });
    if (profile.email_verified !== true || typeof profile.email !== 'string') unavailable('É necessária uma conta Google com e-mail confirmado.');
    await this.store.transaction(async connection => {
      await connection.execute([
        'UPDATE platform_crm_central_settings SET google_email=?,google_refresh_cipher=?,',
        'ga4_property=\'\',search_site=\'\',updated_at=? WHERE id=1',
      ].join(' '), [address(profile.email), this.cipher.encrypt(token.refresh_token, 'google'), new Date()]);
      await this.store.insertAudit(connection, 'marketing.crm.integrations.google.connect', user._id, 'google');
    });
    // Autodetect when the account has exactly one authorized property and site.
    // Multiple accessible properties require an explicit, informed selection.
    try {
      const available = await this.googleOptions();
      const property = available.properties.length === 1 ? available.properties[0].id : '';
      const site = available.sites.length === 1 ? available.sites[0].url : '';
      if (property || site) {
        await this.store.pool.execute('UPDATE platform_crm_central_settings SET ga4_property=?,search_site=?,updated_at=? WHERE id=1',
          [property,site,new Date()]);
      }
    } catch { /* OAuth success remains valid when analytics APIs are unavailable. */ }
    return { ok: true };
  }

  async disconnectGoogle(actorId) {
    await this.store.transaction(async connection => {
      await connection.execute('UPDATE platform_crm_central_settings SET google_email=\'\',google_refresh_cipher=NULL,ga4_property=\'\',search_site=\'\',updated_at=? WHERE id=1', [new Date()]);
      await this.store.insertAudit(connection, 'marketing.crm.integrations.google.remove', actorId, 'google');
    });
    return this.status();
  }

  async googleToken() {
    const current = await this.settings();
    if (!current.google_refresh_cipher) unavailable('Conecte uma conta Google para acessar os relatórios.');
    const googleConfig = await this.googleClientConfig();
    if (!this.keyReady || !googleConfig.ready) unavailable('Configuração OAuth indisponível no painel.');
    const token = await providerJson('https://oauth2.googleapis.com/token', {
      method: 'POST', form: {
        client_id: googleConfig.id, client_secret: googleConfig.secret,
        refresh_token: this.cipher.decrypt(current.google_refresh_cipher, 'google'), grant_type: 'refresh_token',
      },
    });
    if (typeof token.access_token !== 'string') unavailable('É necessário reconectar sua conta Google.');
    return token.access_token;
  }

  async googleOptions() {
    const token = await this.googleToken();
    const [analytics, search] = await Promise.allSettled([
      providerJson('https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200', { token }),
      providerJson('https://www.googleapis.com/webmasters/v3/sites', { token }),
    ]);
    const properties = analytics.status === 'fulfilled'
      ? (analytics.value.accountSummaries || []).flatMap(account => (account.propertySummaries || []).map(item => ({
        id: String(item.property || '').replace(/^properties\//, ''),
        name: String(item.displayName || item.property || ''),
        account: String(account.displayName || ''),
      }))).filter(item => /^\d{1,32}$/.test(item.id)) : [];
    const sites = search.status === 'fulfilled'
      ? (search.value.siteEntry || []).map(site => ({ url: site.siteUrl, permission: site.permissionLevel }))
        .filter(site => typeof site.url === 'string' && site.url.length < 255) : [];
    return { properties, sites, analyticsAvailable: analytics.status === 'fulfilled', searchAvailable: search.status === 'fulfilled' };
  }

  async selectGoogle(input, actorId) {
    const property = input?.propertyId === '' ? '' : String(input?.propertyId || '');
    const site = input?.siteUrl === '' ? '' : String(input?.siteUrl || '');
    if ((property && !/^\d{1,32}$/.test(property)) || site.length > 255) invalid('Propriedade ou site inválido.');
    const options = await this.googleOptions();
    if (property && !options.properties.some(item => item.id === property)) invalid('Escolha uma propriedade GA4 autorizada.');
    if (site && !options.sites.some(item => item.url === site)) invalid('Escolha um site autorizado no Search Console.');
    await this.store.transaction(async connection => {
      await connection.execute('UPDATE platform_crm_central_settings SET ga4_property=?,search_site=?,updated_at=? WHERE id=1', [property, site, new Date()]);
      await this.store.insertAudit(connection, 'marketing.crm.integrations.google.select', actorId, 'google', { property, site });
    });
    return this.status();
  }

  async analytics({ from, to }) {
    parseDates(from, to);
    const row = await this.settings();
    const token = await this.googleToken();
    const reports = { range: { from, to }, ga4: null, searchConsole: null, warnings: [] };
    const attempts = [];
    if (row.ga4_property) {
      const path = 'https://analyticsdata.googleapis.com/v1beta/properties/' + row.ga4_property + ':runReport';
      const period = [{ startDate: from, endDate: to }];
      const request = body => providerJson(path, { method: 'POST', token, body: { dateRanges: period, ...body } });
      attempts.push((async () => {
        const [summary, daily, channels] = await Promise.all([
          request({ metrics: ['totalUsers', 'sessions', 'engagedSessions', 'screenPageViews', 'eventCount'].map(name => ({ name })) }),
          request({ dimensions: [{ name: 'date' }], metrics: [{ name: 'sessions' }, { name: 'totalUsers' }], orderBys: [{ dimension: { dimensionName: 'date' } }], limit: 100 }),
          request({ dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }], orderBys: [{ metric: { metricName: 'sessions' }, desc: true }], limit: 8 }),
        ]);
        reports.ga4 = {
          totals: Object.fromEntries((summary.metricHeaders || []).map((m, i) => [m.name, Number(summary.rows?.[0]?.metricValues?.[i]?.value || 0)])),
          daily: metricRows(daily).map(item => ({ date: item.dimension, sessions: item.values[0] || 0, users: item.values[1] || 0 })),
          channels: metricRows(channels).map(item => ({ name: item.dimension, sessions: item.values[0] || 0 })),
        };
      })().catch(() => reports.warnings.push('Relatório do GA4 indisponível. Revise as permissões da propriedade.')));
    }
    if (row.search_site) {
      attempts.push(providerJson('https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(row.search_site) + '/searchAnalytics/query', {
        method: 'POST', token, body: { startDate: from, endDate: to, dimensions: ['query'], rowLimit: 10 },
      }).then(report => {
        const rows = report.rows || [];
        reports.searchConsole = {
          clicks: rows.reduce((sum, item) => sum + Number(item.clicks || 0), 0),
          impressions: rows.reduce((sum, item) => sum + Number(item.impressions || 0), 0),
          topQueries: rows.map(item => ({
            query: String(item.keys?.[0] || ''), clicks: Number(item.clicks || 0),
            impressions: Number(item.impressions || 0), ctr: Number(item.ctr || 0), position: Number(item.position || 0),
          })),
          totalsScope: 'topQueriesOnly',
        };
      }).catch(() => reports.warnings.push('Search Console indisponível. Revise as permissões do site.')));
    }
    await Promise.all(attempts);
    return reports;
  }

  redirectGoogle(res, outcome) {
    const query = new URLSearchParams({ painel: 'crm', crm: 'integracoes', google: outcome });
    res.writeHead(302, { location: '/setor/marketing?' + query.toString(), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
    res.end();
  }

  async handle({ req, res, path, user, session, send, readBody, canManage }) {
    if (path === '/google/callback' && req.method === 'GET') {
      try {
        if (!canManage) throw new Error();
        const params = new URL(req.url, 'http://localhost').searchParams;
        if (['state', 'code', 'error'].some(name => params.getAll(name).length > 1)) throw new Error();
        await this.completeGoogle(user, session, { state: params.get('state'), code: params.get('code'), error: params.get('error') });
        return this.redirectGoogle(res, 'connected');
      } catch { return this.redirectGoogle(res, 'error'); }
    }
    if (path === '/integrations/status' && req.method === 'GET') return send(res, 200, await this.status());
    if (path === '/google/options' && req.method === 'GET') return send(res, 200, await this.googleOptions());
    if (path === '/analytics' && req.method === 'GET') {
      const query = new URL(req.url, 'http://localhost').searchParams;
      if (query.getAll('from').length !== 1 || query.getAll('to').length !== 1) invalid('Período inválido.');
      return send(res, 200, await this.analytics({ from: query.get('from'), to: query.get('to') }));
    }
    if (!canManage) throw new ApiError(403, 'CRM_FORBIDDEN', 'Você não tem permissão para conectar ou alterar integrações.');
    if (path === '/integrations/workspace' && req.method === 'PUT') return send(res, 200, await this.saveWorkspace(await readBody(req), user._id));
    if (path === '/integrations/workspace' && req.method === 'DELETE') return send(res, 200, await this.removeWorkspace(user._id));
    if (path === '/integrations/workspace/verify' && req.method === 'POST') return send(res, 200, await this.verifyWorkspaceAccount());
    if (path === '/integrations/google-client' && req.method === 'PUT') return send(res, 200, await this.saveGoogleClient(await readBody(req), user._id));
    if (path === '/integrations/email' && req.method === 'PUT') return send(res, 200, await this.saveEmail(await readBody(req), user._id));
    if (path === '/integrations/email' && req.method === 'DELETE') return send(res, 200, await this.removeEmail(user._id));
    if (path === '/integrations/email/test' && req.method === 'POST') return send(res, 200, await this.sendTest(await readBody(req), user._id));
    if (path === '/google/connect' && req.method === 'POST') return send(res, 200, await this.connectGoogle(user, session));
    if (path === '/google/disconnect' && req.method === 'POST') return send(res, 200, await this.disconnectGoogle(user._id));
    if (path === '/google/selection' && req.method === 'PUT') return send(res, 200, await this.selectGoogle(await readBody(req), user._id));
    throw new ApiError(404, 'CRM_NOT_FOUND', 'Recurso não encontrado.');
  }
}
