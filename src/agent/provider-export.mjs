import { constants, promises as fs } from 'node:fs';

export const MAX_EXPORT_BYTES = 1_000_000;

export async function readProviderExport(filename) {
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.size > MAX_EXPORT_BYTES) throw new Error('A exportação deve ser um arquivo regular de até 1 MB.');
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || (opened.ino !== stat.ino || opened.dev !== stat.dev)) throw new Error('A exportação mudou durante a abertura.');
    const chunks = [];
    let size = 0;
    for await (const part of handle.createReadStream({ autoClose: false })) {
      size += part.length;
      if (size > MAX_EXPORT_BYTES) throw new Error('Exportação acima de 1 MB.');
      chunks.push(part);
    }
    const decoded = Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '');
    try { return JSON.parse(decoded); }
    catch { throw new Error('JSON inválido na exportação.'); }
  } finally { await handle.close(); }
}
