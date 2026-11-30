// One authenticated distribution page and one atomic receipt. The legacy NFSE
// cursor may refer to exported files, so it cannot identify the next ADN NSU.
import { batchFromAdn, queryAdnDfe } from './adn-connector.mjs';
import { validateBatch } from '../api/validation.mjs';

export async function collectCertificatePage({ certificates, store, clientId, companyCnpj, query = queryAdnDfe }) {
  const nsu = String(await store.getCheckpoint(companyCnpj, 'ADN') ?? '0');
  const result = await certificates.withCredentials(clientId, ({ pfxBuffer, passphrase }) =>
    query({ environment: 'production', companyCnpj, nsu, pfxBuffer, passphrase, reviewEvents: true }));
  if (result?.kind === 'no_document') {
    await store.confirmAdnEmpty(companyCnpj, clientId, nsu);
    return { done: true, lastNsu: nsu, count: 0 };
  }

  const batch = validateBatch(batchFromAdn(companyCnpj, String(BigInt(nsu) + 1n), result, { reviewEvents: true }), { centralAdn: true });
  const { existed } = await store.commitBatch('tributo-servidor', batch, '0', { adnClientId: clientId });
  return { done: false, lastNsu: batch.lastNsu, count: existed ? 0 : batch.documents.length };
}
