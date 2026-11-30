import { isIP } from 'node:net';
import { ApiError, sha256 } from '../api/validation.mjs';

function connectionDetails(req) {
  const normalize = value => String(value ?? '').trim().toLowerCase().replace(/^::ffff:/, '');
  const peer = normalize(req.socket.remoteAddress);
  const loopback = peer === '::1' || (isIP(peer) === 4 && peer.startsWith('127.'));
  const proxyPeers = (process.env.CLIENT_CERT_TRUSTED_PROXY_IPS || '').split(',').map(normalize);
  const trusted = loopback || (isIP(peer) && proxyPeers.includes(peer));
  const forwarded = normalize(req.headers['x-forwarded-for']?.split(',').at(-1));
  const secure = req.socket.encrypted || (trusted && req.headers['x-forwarded-proto'] === 'https');
  const localDev = process.env.NODE_ENV !== 'production' && loopback &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || '') && !req.headers['x-forwarded-proto'];
  return { allowed: secure || localDev, address: trusted && isIP(forwarded) ? forwarded : peer };
}

export function certificateRequests(clients, certificates) {
  async function reserve({ req, res, user, requireAdmin }) {
    requireAdmin(user);
    // The managed Web App listens behind Hostinger's HTTPS reverse proxy.
    // Only the proxy should be able to reach the backend port in production.
    const { allowed, address } = connectionDetails(req);
    if (!allowed) {
      throw new ApiError(403, 'CLIENT_CERTIFICATE_HTTPS', 'Abra o painel usando HTTPS para enviar um certificado.');
    }
    const store = clients.platformStore;
    const [byAccount, byAddress] = await Promise.all([
      store.reserveLoginAttempt(sha256('a1:admin:' + user._id)),
      store.reserveLoginAttempt(sha256('a1:address:' + address)),
    ]);
    if (byAccount > 12 || byAddress > 120) {
      res.setHeader('Retry-After', '300');
      throw new ApiError(429, 'CLIENT_CERTIFICATE_RATE_LIMIT', 'Limite de tentativas atingido. Aguarde cinco minutos.');
    }
  }

  async function validate(context, input, clientId) {
    try {
      return clientId ? certificates.prepare(input, clientId) : certificates.verify(input);
    } catch (error) {
      if (error instanceof ApiError) {
        await clients.platformStore.audit('client.a1.rejected', context.user._id, clientId ?? 'verify', { reason: error.code });
      }
      throw error;
    }
  }

  async function save(connection, id, prepared, user) {
    if (prepared === undefined) return;
    await certificates.save(connection, id, prepared);
    await clients.platformStore.insertAudit(connection, prepared === null ? 'client.a1.remove' : 'client.a1.install', user._id, id);
  }

  async function profileChange(context, input, id) {
    if (input === undefined) return undefined;
    await reserve(context);
    return validate(context, input, id);
  }

  async function verify(context) {
    await reserve(context);
    const certificate = await validate(context, await context.readBody(context.req, 710_000));
    await clients.platformStore.audit('client.a1.verify', context.user._id, 'verify');
    return context.send(context.res, 200, { certificate });
  }

  async function company(context, id) {
    const { req, res, send, user, readBody, requireAdmin } = context;
    requireAdmin(user);
    const method = req.method;
    if (method !== 'PUT' && method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
    let prepared;
    if (method === 'PUT') {
      await reserve(context);
      const input = await readBody(req, 710_000);
      // Removing a certificate is a separate explicit action in the existing admin form.
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'CLIENT_CERTIFICATE_FILE', 'Selecione o arquivo A1.');
      prepared = await validate(context, input, id);
    }
    const certificate = await clients.platformStore.transaction(async connection => {
      await clients.assertVisible(id, user, connection);
      await save(connection, id, prepared, user);
      return certificates.status(id, connection);
    });
    return send(res, 200, { certificate, certificateUploadConfigured: certificates.configured });
  }

  return { profileChange, verify, company, save };
}
