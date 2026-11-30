import { randomBytes } from 'node:crypto';

const paths = new Map([
  ['/v1/legacy/fiscal/certificate/key', 'key'],
  ['/v1/legacy/fiscal/certificate/password', 'password'],
]);

// These values are isolated from the vault, database, users and agent tokens.
export function createCertificateDecoys(logger, now = Date.now) {
  const values = new Map([...paths.values()].map(field => [field, randomBytes(32).toString('base64url')]));
  const peers = new Map();
  let windowEnd = 0;
  let total = 0;
  return (req, res, pathname, send) => {
    const field = paths.get(pathname);
    if (!field) return false;
    const time = now();
    if (time >= windowEnd) {
      peers.clear();
      total = 0;
      windowEnd = time + 60_000;
    }
    const peer = req.socket.remoteAddress || 'local';
    const count = peers.get(peer) || 0;
    if (total >= 120 || count >= 4) {
      res.setHeader('retry-after', String(Math.max(1, Math.ceil((windowEnd - time) / 1000))));
      send(res, 429, { error: 'RATE_LIMITED' });
      return true;
    }
    total++;
    peers.set(peer, count + 1);
    if (!count) logger.warn?.('Acesso a uma rota-isca do certificado fiscal', { field });
    if (req.method === 'GET') send(res, 200, { [field]: values.get(field) });
    else send(res, 404, { error: 'NOT_FOUND' });
    return true;
  };
}
