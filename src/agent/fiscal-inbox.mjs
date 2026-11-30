import { stat } from 'node:fs/promises';
import path from 'node:path';
import { readProviderExport } from './provider-export.mjs';

const fiscalSources = new Set(['NFE', 'NFCE', 'CTE', 'NFSE']);
const fields = new Set(['batchId', 'companyCnpj', 'source', 'firstNsu', 'lastNsu', 'documents']);
const nsu = /^(0|[1-9]\d{0,14})$/;
const maxNsu = 999999999999999n;

// The candidate cursor only locates consecutive input files. The delivery ACK owns the committed cursor.
export async function collectFiscalExports({ directory, jobs, pending, enqueueBatch, onFailure }) {
  let added = 0, failures = 0;
  if (!directory) return { added, failures };
  try {
    if (!path.isAbsolute(directory) || !(await stat(directory)).isDirectory()) throw new Error();
  } catch {
    onFailure('pasta', 'AGENT_FISCAL_INBOX deve apontar para uma pasta absoluta disponível.');
    return { added, failures: 1 };
  }
  const byScope = new Map();
  for (const entry of pending) {
    const key = entry.companyCnpj + '-' + entry.source;
    if (!byScope.has(key)) byScope.set(key, []);
    byScope.get(key).push(entry);
  }
  for (const job of jobs) {
    if (!job.enabled || job.inCollectionWindow === false || !fiscalSources.has(job.source) ||
        typeof job.companyCnpj !== 'string' || !/^\d{14}$/.test(job.companyCnpj)) continue;
    const key = job.companyCnpj + '-' + job.source;
    try {
      if (!nsu.test(String(job.lastCommittedNsu))) throw new Error('Checkpoint fiscal da API inválido.');
      let candidate = BigInt(job.lastCommittedNsu) + 1n;
      const queued = byScope.get(key) || [];
      for (let i = 0; i < 4 && candidate <= maxNsu; i++) {
        if (queued.some(item => item.firstNsu <= candidate && item.lastNsu >= candidate)) break;
        let input;
        try { input = await readProviderExport(path.join(directory, key + '-' + candidate + '.json')); }
        catch (error) { if (error.code === 'ENOENT') break; throw error; }
        if (input?.companyCnpj !== job.companyCnpj || input.source !== job.source || input.firstNsu !== String(candidate) ||
            typeof input.lastNsu !== 'string' || !nsu.test(input.lastNsu) || !Object.keys(input).every(field => fields.has(field))) {
          throw new Error('O lote deve conter somente metadados e corresponder ao CNPJ, fonte e NSU do nome do arquivo.');
        }
        const last = BigInt(input.lastNsu);
        if (queued.some(item => item.firstNsu <= last && item.lastNsu >= candidate)) throw new Error('O lote se sobrepõe a um intervalo da fila.');
        await enqueueBatch(input);
        added++;
        candidate = last + 1n;
      }
    } catch (error) {
      failures++;
      onFailure(key, error.message);
    }
  }
  return { added, failures };
}
