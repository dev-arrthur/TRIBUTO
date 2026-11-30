import { readProviderExport, MAX_EXPORT_BYTES } from './provider-export.mjs';
import path from 'node:path';
import { CONSULTATION_CATEGORIES, sha256, validateConsultationSnapshot } from '../api/validation.mjs';

// Each export is the producer's latest complete snapshot. Leave the originals under its ownership.
export async function collectConsultations({ directory, jobs, receipts, post, onFailure }) {
  if (!directory) return 0;
  if (!path.isAbsolute(directory)) throw new Error('AGENT_CONSULTATION_DIR exige caminho absoluto.');
  let failures = 0;
  for (const job of jobs) {
    const category = CONSULTATION_CATEGORIES[job.source];
    if (!Object.hasOwn(CONSULTATION_CATEGORIES, job.source) || !job.enabled || job.inCollectionWindow === false ||
        typeof job.companyCnpj !== 'string' || !/^\d{14}$/.test(job.companyCnpj)) continue;
    const key = job.companyCnpj + '-' + category;
    try {
      const snapshot = validateConsultationSnapshot(await readProviderExport(path.join(directory, key + '.json')));
      if (snapshot.companyCnpj !== job.companyCnpj || snapshot.category !== category) throw new Error('CNPJ ou categoria diverge do nome do arquivo.');
      const canonical = JSON.stringify(snapshot);
      if (Buffer.byteLength(canonical) > MAX_EXPORT_BYTES) throw new Error('Consulta normalizada acima de 1 MB.');
      const digest = sha256(canonical);
      const receipt = receipts.get(key);
      if (receipt?.digest === digest && Date.now() - receipt.at < 3_600_000) continue;
      const ack = await post(snapshot);
      if (!ack?.ok || ack.digest !== digest || !['unchanged','stored','superseded'].includes(ack.result)) {
        throw new Error('A API não confirmou a exportação.');
      }
      receipts.set(key, { digest, at: Date.now() });
    } catch (error) {
      failures++;
      onFailure(key, error.code === 'ENOENT' ? 'Exportação da fonte ainda indisponível.' : error.message);

    }
  }
  return failures;
}
