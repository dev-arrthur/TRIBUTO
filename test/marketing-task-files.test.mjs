import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTaskFiles, writeTaskFiles } from '../src/marketing/task-files.mjs';

test('anexos de Marketing validam conteúdo, limites combinados e fragmentos gravados', async () => {
  const file = text => ({ name: 'Roteiro.txt', mimeType: 'text/plain', base64: Buffer.from(text).toString('base64') });
  const attachment = file('Edição');
  const parse = (files, current = [], removeAttachmentIds = []) =>
    parseTaskFiles({ attachments: files, removeAttachmentIds }, current, 'editor');
  assert.throws(() => parse([{ ...attachment, base64: '!!!!' }]), { status: 400 });
  assert.throws(() => parse([{ ...attachment, name: '../Roteiro.txt' }]), { status: 400 });
  assert.throws(() => parse([{ ...attachment, mimeType: 'image/png' }]), { status: 400 });
  assert.throws(() => parse([attachment], [], ['outro']), { status: 400 });
  const mib = 1024 * 1024;
  const current = Array.from({ length: 5 }, (_, index) => ({ id: String(index), size: 4 * mib }));
  assert.throws(() => parse([attachment], current), { status: 400 });
  const full = file('a'.repeat(5 * mib));
  assert.throws(() => parse([attachment, full]), { status: 413 });
  assert.throws(() => parse([full], current, ['0']), { status: 413 });
  const batch = parse([full], current, ['0', '1']);
  assert.equal(batch.attachments.length, 4);
  assert.equal(batch.attachments.at(-1).size, 5 * mib);
  const operations = [];
  await writeTaskFiles({ async execute(sql, args) { operations.push({ sql, args }); } }, 'tarefa', batch);
  assert.deepEqual(operations.filter(op => op.sql.startsWith('DELETE')).map(op => op.args), [['tarefa', '0'], ['tarefa', '1']]);
  const chunks = operations.filter(op => op.sql.startsWith('INSERT')).map(op => op.args);
  assert.ok(chunks.every(([taskId, fileId, part], index) => taskId === 'tarefa' && fileId === batch.attachments.at(-1).id && part === index));
  assert.equal(Buffer.concat(chunks.map(args => args[3])).toString('base64'), full.base64);
});
