import assert from 'node:assert/strict';
import test from 'node:test';
import { CrmCentralService } from '../src/marketing/crm-central.mjs';
import { createMarketingCrmRouter } from '../src/marketing/crm-routes.mjs';

const KEY = Buffer.alloc(32, 67).toString('base64');
const MAIL_ENV = {
  CRM_INTEGRATIONS_KEY: KEY, CRM_PUBLIC_URL: 'https://crm.example.com/',
};
const GOOGLE_ENV = {
  ...MAIL_ENV, GOOGLE_MARKETING_CLIENT_ID: 'example.apps.googleusercontent.com',
  GOOGLE_MARKETING_CLIENT_SECRET: 'not-a-real-secret',
  GOOGLE_MARKETING_REDIRECT_URI: 'https://crm.example.com/v1/platform/marketing/crm/google/callback',
};
const baseRow = () => ({
  id: 1, sender_name: '', sender_email: '', reply_to: '', resend_key_cipher: null,
  google_email: '', google_refresh_cipher: null, ga4_property: '', search_site: '',
});
function fakeStore() {
  const row = baseRow();
  const effects = [];
  let testTime = null;
  const execute = async (sql, params = []) => {
    effects.push({ sql, params });
    if (/^SELECT \* FROM platform_crm_central_settings/.test(sql)) return [[{ ...row }], []];
    if (/^UPDATE platform_crm_central_settings SET sender_name=\?/.test(sql)) {
      [row.sender_name, row.sender_email, row.reply_to, row.resend_key_cipher] = params;
      return [{ affectedRows: 1 }];
    }
    if (/^UPDATE platform_crm_central_settings SET sender_name=''/i.test(sql)) {
      Object.assign(row, { sender_name: '', sender_email: '', reply_to: '', resend_key_cipher: null });
      return [{ affectedRows: 1 }];
    }
    if (/^UPDATE platform_crm_central_settings SET google_email=''/i.test(sql)) {
      Object.assign(row, { google_email: '', google_refresh_cipher: null, ga4_property: '', search_site: '' });
      return [{ affectedRows: 1 }];
    }
    if (/^UPDATE platform_crm_central_settings SET last_test_at/.test(sql)) {
      if (!testTime || testTime < params[1]) { testTime = params[0]; return [{ affectedRows: 1 }]; }
      return [{ affectedRows: 0 }];
    }
    return [[], []];
  };
  return {
    row, effects,
    store: {
      pool: { execute, query: async () => [[], []] },
      transaction: async callback => callback({ execute }),
      insertAudit: async () => {},
      audit: async () => {},
    },
  };
}

test('CRM não apresenta métricas Google quando não autorizado nem simula provedor conectado', async () => {
  const db = fakeStore();
  const central = new CrmCentralService(db.store, { env: MAIL_ENV });
  const state = await central.status();
  assert.equal(state.email.connected, false);
  assert.equal(state.email.readyToConfigure, true);
  assert.equal(state.google.connected, false);
  assert.equal(state.google.readyToConnect, false);
  await assert.rejects(central.googleOptions(), { status: 409 });
  await assert.rejects(central.analytics({ from: '2026-12-11', to: '2026-09-01' }), { status: 400 });
});

test('CRM exige uma chave válida e criptografa segredos do remetente no banco', async () => {
  const db = fakeStore();
  const central = new CrmCentralService(db.store, { env: MAIL_ENV });
  const input = { name: 'Maximum Contábil', email: 'comunicacao@example.com', apiKey: 're_abcdefghijklmnopqrstuvwxyz' };
  await assert.rejects(central.saveEmail({ ...input, apiKey: 'not-a-resend-key' }, 'admin'), { status: 400 });
  await assert.rejects(central.saveEmail({ ...input, email: 'contato@example.com\nBcc:evil@example.com' }, 'admin'), { status: 400 });
  const result = await central.saveEmail(input, 'admin');
  assert.equal(result.email.connected, true);
  assert.equal(result.email.source, 'painel');
  assert.equal(result.email.from, input.email);
  assert.match(db.row.resend_key_cipher, /^v1\./);
  assert.ok(!db.row.resend_key_cipher.includes(input.apiKey));
  assert.ok(!JSON.stringify(result).includes(input.apiKey));
  assert.equal((await central.emailConfig()).apiKey, input.apiKey);
  await central.saveEmail({ name: 'Maximum', email: input.email, apiKey: '', replyTo: 'suporte@example.com' }, 'admin');
  assert.equal((await central.emailConfig()).replyTo, 'suporte@example.com');
  await central.removeEmail('admin');
  assert.equal((await central.status()).email.connected, false);
});

test('CRM com chave perdida não bloqueia o servidor e mantém credenciais inutilizáveis até reconexão', async () => {
  const db = fakeStore();
  db.row.resend_key_cipher = 'v1.invalido';
  db.row.sender_email = 'sender@example.com';
  const central = new CrmCentralService(db.store, { env: { CRM_PUBLIC_URL: 'https://crm.example.com/' } });
  assert.equal(await central.emailConfig(), null);
  const state = await central.status();
  assert.equal(state.email.connected, false);
});

test('CRM gera autorização Google com estado temporário vinculado à sessão, sem expor segredo', async () => {
  const db = fakeStore();
  const central = new CrmCentralService(db.store, { env: GOOGLE_ENV });
  const user = { _id: '11111111-1111-4111-8111-111111111111' };
  const session = { _id: 'session-secret', userId: user._id };
  const result = await central.connectGoogle(user, session);
  const url = new URL(result.authorizationUrl);
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.pathname, '/o/oauth2/v2/auth');
  assert.ok(url.searchParams.get('scope').includes('analytics.readonly'));
  assert.ok(url.searchParams.get('scope').includes('webmasters.readonly'));
  assert.equal(url.searchParams.get('redirect_uri'), GOOGLE_ENV.GOOGLE_MARKETING_REDIRECT_URI);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('state')?.length, 43);
  assert.equal(db.effects.some(entry => /^INSERT INTO platform_crm_google_oauth_states/.test(entry.sql)), true);
  assert.ok(!JSON.stringify(result).includes(GOOGLE_ENV.GOOGLE_MARKETING_CLIENT_SECRET));
  await assert.rejects(central.connectGoogle(user, { _id: 'session-secret', userId: 'other' }), { status: 409 });
});

test('CRM protege integrações contra usuários sem permissão de gerenciamento', async () => {
  const accesses = [];
  const central = { handle: async ({ path, canManage }) => {
    accesses.push({ path, canManage });
    if (!canManage && path !== '/integrations/status') {
      const error = new Error('Sem acesso'); error.status = 403; throw error;
    }
    return { path, canManage };
  } };
  const router = createMarketingCrmRouter({ list: async () => ({}) }, central);
  const manager = { _id: 'manager', active: true, role: 'member', moduleGrants: { marketing: 'edit' } };
  const readOnly = { ...manager, moduleGrants: { marketing: { level: 'edit', blockedActions: ['marketingCrmManage'] } } };
  const denied = { ...manager, moduleGrants: { marketing: { level: 'edit', blockedActions: ['marketingCrmRead'] } } };
  const ask = (user, method, path) => router.handleHttp({
    req: { method, url: '/v1/platform/marketing/crm' + path },
    res: {}, route: '/marketing/crm' + path, user, session: { _id: 'session' },
    send: (_, status, value) => ({ status, value }), readBody: async () => ({}),
  });
  const readerStatus = await ask(readOnly, 'GET', '/integrations/status');
  assert.equal(readerStatus.canManage, false);
  await assert.rejects(ask(readOnly, 'PUT', '/integrations/email'), { status: 403 });
  await assert.rejects(ask(denied, 'GET', '/integrations/status'), { status: 403 });
  assert.equal((await ask(manager, 'PUT', '/integrations/email')).canManage, true);
  assert.deepEqual(accesses.map(entry => entry.path), ['/integrations/status', '/integrations/email', '/integrations/email']);
});
