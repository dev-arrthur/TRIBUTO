import test from 'node:test';
import assert from 'node:assert/strict';
import { mountGobFileScan } from '../web/gob-file-scan.js';
import { gobFileExport, mountGobFileIndex } from '../web/gob-file-index.js';
import { mountGobCollectionStatus, mountGobFiscal, gobScheduleLabel } from '../web/gob-fiscal.js';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.textContent = '';
    this.value = '';
  }
  append(...items) { this.children.push(...items); }
  prepend(...items) { this.children.unshift(...items); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this[name]; delete this.attributes[name]; }
  addEventListener(type, callback) { this.listeners[type] = callback; }
  querySelector(selector) { return descendants(this).find(node => node.tagName === selector); }
  get childElementCount() { return this.children.length; }
}
const descendants = root => root.children.flatMap(child => typeof child === 'object' ? [child, ...descendants(child)] : []);
const settled = () => new Promise(resolve => setImmediate(resolve));
const company = { id: '65e1f000-0000-4000-8000-000000000001', document: '11222333000181', name: 'Empresa vinculada' };
const link = { document: company.document, accountId: 'remote-account', verified: true };
const baseStatus = { configured: true, status: 'idle', company, link, canCollect: false,
  schedule: { enabled: true, frequency: 'daily', time: '06:00', onOpen: true }, sections: [] };

function documentFor(t) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const listeners = new Map(), events = [];
  const document = { hidden: false, createElement: tag => new Element(tag),
    addEventListener(type, callback) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(callback); },
    removeEventListener(type, callback) { listeners.get(type)?.delete(callback); },
    dispatchEvent(event) { events.push(event); for (const callback of listeners.get(event.type) || []) callback(event); },
  };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => prior ? Object.defineProperty(globalThis, 'document', prior) : delete globalThis.document);
  return { root: new Element('section'), document, listeners, events };
}

test('a programação distingue coleta manual e frequência horária sem inventar um horário', () => {
  assert.equal(gobScheduleLabel({ enabled: false }), 'Somente coleta manual');
  assert.equal(gobScheduleLabel({ enabled: true, frequency: '6h' }), 'A cada 6 horas');
  assert.match(gobScheduleLabel(baseStatus.schedule), /06:00.*Brasília/);
});

test('ao abrir empresa vencida, a coleta usa apenas sua chave e solicita uma atualização automática uma vez', async t => {
  const { root } = documentFor(t), calls = [];
  const close = mountGobCollectionStatus(root, { key: company.document, request: async (path, options) => {
    calls.push({ path, options });
    return options.method === 'POST' ? { ...baseStatus, status: 'queued' } : baseStatus;
  } });
  await settled();
  assert.deepEqual(calls.map(call => call.path), ['/fiscal/gob/companies/' + company.document + '/collection', '/fiscal/gob/companies/' + company.document + '/collect']);
  assert.equal(calls[1].options.method, 'POST');
  assert.deepEqual(calls[1].options.body, { reason: 'open' });
  descendants(root).find(node => node.tagName === 'button' && node.textContent === 'Verificar coleta').listeners.click();
  await settled();
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 1);
  assert.equal(descendants(root).find(node => node.textContent === 'Coletar agora').hidden, true);
  close();
});

test('a coleta concluída notifica somente a empresa em questão e conserva o estado parcial por área', async t => {
  const { root, events } = documentFor(t);
  let reads = 0, updated = 0;
  const close = mountGobCollectionStatus(root, { key: company.document, onUpdated: () => updated++, request: async () => {
    reads++;
    return reads === 1 ? { ...baseStatus, status: 'running' } : { ...baseStatus, status: 'partial',
      sections: [{ label: 'CND Federal', complete: true, total: 49 }, { label: 'Procurações', complete: false, status: 'failed' }] };
  } });
  await settled();
  descendants(root).find(node => node.textContent === 'Verificar coleta').listeners.click();
  await settled();
  const collected = events.filter(event => event.type === 'gob:collected');
  assert.equal(collected.length, 1);
  assert.deepEqual(collected[0].detail, { key: company.document, completedAt: null });
  assert.equal(updated, 1);
  const text = descendants(root).map(node => node.textContent);
  assert.ok(text.includes('Coleta parcial'));
  assert.ok(text.includes('49 registros · última coleta completa'));
  assert.ok(text.includes('Atualização pendente'));
  close();
});

test('o intervalo entre páginas permanece em coleta e impede pedidos simultâneos', async t => {
  const { root } = documentFor(t), calls = [];
  const close = mountGobCollectionStatus(root, { key: company.document, request: async (path, options) => {
    calls.push({ path, options });
    return { ...baseStatus, status: 'waiting', canCollect: true,
      progress: { sectionIndex: 2, sectionsTotal: 8, recordsCollected: null } };
  } });
  await settled();
  const text = descendants(root).map(node => node.textContent);
  assert.ok(text.includes('Coleta em andamento'));
  assert.ok(text.includes('2 de 8 áreas percorridas'));
  assert.ok(!text.some(value => /última coleta não foi concluída/.test(value)));
  assert.equal(descendants(root).find(node => node.textContent === 'Coletar agora').disabled, true);
  assert.equal(calls.length, 1);
  close();
});

test('uma conclusão parcial entre verificações atualiza o vínculo e revela falhas nos dados preservados', async t => {
  const { root, events } = documentFor(t);
  let reads = 0;
  const close = mountGobCollectionStatus(root, { key: company.document, request: async () => ({ ...baseStatus,
    status: 'partial', lastAttemptAt: ++reads === 1 ? '2026-12-01T10:00:00Z' : '2026-12-01T11:00:00Z',
    schedule: { enabled: false }, nextRunAt: '2026-12-02T09:00:00Z',
    sections: [{ entity: 'CND', label: 'CND Federal', complete: true, total: 49, status: 'stale', lastError: 'GOB_TIMEOUT' }],
  }) });
  await settled();
  descendants(root).find(node => node.textContent === 'Verificar coleta').listeners.click();
  await settled();
  assert.equal(events.filter(event => event.type === 'gob:collected').length, 1);
  const text = descendants(root).map(node => node.textContent);
  assert.ok(text.includes('49 registros · última coleta completa · atualização pendente'));
  assert.ok(text.includes('Atualização automática desativada'));
  assert.ok(text.includes('Sob solicitação'));
  close();
});

test('as falhas de vínculo e de área mostram motivos conhecidos em português sem expor respostas da origem', async t => {
  const { root } = documentFor(t);
  const cases = [
    ['GOB_ACCOUNT_UNMATCHED', 'O GOB não encontrou um cadastro com o mesmo CPF ou CNPJ completo desta empresa. Confira o cadastro na origem.'],
    ['GOB_ACCOUNT_AMBIGUOUS', 'O GOB retornou mais de um cadastro para o documento desta empresa. Confira o vínculo na origem antes de consultar.'],
    ['GOB_QUERY_UNAVAILABLE', 'Esta consulta não é fornecida pelo GOB para a configuração atual.'],
    ['GOB_SCOPE_UNVERIFIED', 'O vínculo dos dados com esta empresa não pôde ser confirmado. A consulta não será exibida.'],
    ['erro desconhecido com informação reservada', null],
  ];
  for (const [code, reason] of cases) {
    const close = mountGobCollectionStatus(root, { key: company.document, request: async () => ({
      ...baseStatus, schedule: { enabled: false }, status: 'failed',
      ...(code === 'GOB_ACCOUNT_AMBIGUOUS' ? { errorCode: code } : { lastError: code }),
      message: 'resposta técnica reservada',
      sections: [{ label: 'CND Federal', status: 'failed', lastError: code }],
    }) });
    await settled();
    const text = descendants(root).map(node => node.textContent);
    if (reason) {
      assert.ok(text.includes(reason));
      assert.ok(text.some(value => value.startsWith(reason) && value.includes('dados já confirmados')));
    } else {
      assert.ok(text.includes('Não foi possível atualizar esta área nesta coleta. Consulte novamente mais tarde.'));
      assert.ok(text.some(value => value.startsWith('A última coleta não foi concluída.')));
    }
    assert.ok(!text.some(value => value.includes(code) || value.includes('resposta técnica reservada')));
    assert.ok(text.some(value => value.includes('11.222.333/0001-81')));
    close();
  }
});

test('os registros exibem empresa e CNPJ, os campos completos e sua coleta salva sem expor senhas', async t => {
  const { root, document } = documentFor(t), calls = [];
  const response = { configured: true, available: true, status: 'success', company, link, cached: true, complete: true,
    collectedAt: '2026-12-01T12:00:00Z', records: [{ id: 'record', fields: [
      ...Array.from({ length: 9 }, (_, i) => ({ label: 'Informação ' + i, value: 'Conteúdo ' + i })),
      { label: 'Senha', value: 'valor reservado' },
    ] }], total: 1, hasMore: false };
  const close = mountGobFiscal(root, { key: company.document, panel: 'cnd-federal', request: async path => { calls.push(path); return response; } });
  await settled();
  const text = descendants(root).map(node => node.textContent);
  assert.ok(text.includes(company.name));
  assert.ok(text.includes('CNPJ / CPF · 11.222.333/0001-81'));
  assert.ok(text.includes('Vínculo com a empresa confirmado'));
  assert.ok(text.includes('Conteúdo 8'));
  assert.ok(!text.includes('valor reservado'));
  assert.ok(text.some(value => value.includes('Coleta completa salva')));
  document.dispatchEvent(new CustomEvent('gob:collected', { detail: { key: 'outra-empresa' } }));
  await settled();
  assert.equal(calls.length, 1);
  document.dispatchEvent(new CustomEvent('gob:collected', { detail: { key: company.document } }));
  await settled();
  assert.equal(calls.length, 2);
  close();
});

test('ocultar a página ou sair cancela a consulta e impede uma resposta tardia de preencher o painel', async t => {
  const { root, document, listeners } = documentFor(t);
  let finish, signal;
  const close = mountGobCollectionStatus(root, { key: company.document,
    request: (_path, options) => { signal = options.signal; return new Promise(resolve => { finish = resolve; }); } });
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(signal.aborted, true);
  close();
  finish(baseStatus);
  await settled();
  assert.equal(root.childElementCount, 0);
  assert.equal(listeners.get('visibilitychange').size, 0);
});

test('anexos verificados usam somente rotas da empresa e o download preserva os bytes e o nome do servidor', async t => {
  const { root, document } = documentFor(t);
  const calls = [], downloads = [];
  const originalCreateElement = document.createElement.bind(document);
  document.createElement = name => {
    const node = originalCreateElement(name);
    if (name === 'a') {
      node.click = () => downloads.push({ url: node.href, name: node.download });
      node.remove = () => {};
    }
    return node;
  };
  document.body = new Element('body');
  const records = [{ id: 'parent1', entity: 'CndFederal', fields: [], attachmentsChecked: true, attachments: [
    { id: 'pdf1', name: 'Certidão.pdf', url: 'https://exemplo.invalido/arquivo' },
    { id: 'txt1', name: 'Relatório.txt' },
    { id: '../outro', name: 'Fora.pdf' }, { id: 'private', name: 'Chave.pfx' },
  ] }];
  const base = '/fiscal/gob/companies/' + company.document + '/cnd-federal/records/parent1/attachments';
  const close = mountGobFiscal(root, { key: company.document, panel: 'cnd-federal', request: async (path, options) => {
    calls.push([path, options]);
    if (options.responseType === 'attachment') return new Response('%PDF-conteudo-original', {
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': "attachment; filename*=UTF-8''Certid%C3%A3o%20original.pdf" } });
    return { configured: true, status: 'success', company, link, records };
  } });
  await settled();
  assert.equal(descendants(root).find(node => node.className === 'gob-attachment-count').textContent, '2 anexos');
  assert.deepEqual(descendants(root).filter(node => node.tagName === 'a').map(node => node.href), ['/v1/platform' + base + '/pdf1?view=1']);
  const save = descendants(root).find(node => node.attributes['aria-label'] === 'Baixar Certidão.pdf');
  await save.listeners.click();
  assert.equal(calls.at(-1)[0], base + '/pdf1');
  assert.equal(calls.at(-1)[1].responseType, 'attachment');
  assert.equal(downloads[0].name, 'Certidão original.pdf');
  assert.equal(await (await fetch(downloads[0].url)).text(), '%PDF-conteudo-original');
  URL.revokeObjectURL(downloads[0].url);
  close();
});

test('um snapshot antigo busca seus anexos no registro escolhido e permite repetir após uma falha', async t => {
  const { root } = documentFor(t);
  const calls = [];
  const records = [{ id: 'old1', entity: 'CndFederal', fields: [], attachments: [] }];
  const base = '/fiscal/gob/companies/' + company.document + '/cnd-federal/records/old1/attachments';
  const close = mountGobFiscal(root, { key: company.document, panel: 'cnd-federal', request: async path => {
    calls.push(path);
    if (path !== base) return { configured: true, status: 'success', cached: true, company, link, records };
    if (calls.length === 2) throw Object.assign(new Error(), { status: 404 });
    return { attachments: [{ id: 'recover1', name: 'Certidão salva.pdf' }] };
  } });
  await settled();
  assert.equal(calls.length, 1);
  const consult = descendants(root).find(node => node.textContent === 'Consultar anexos');
  await consult.listeners.click();
  assert.equal(consult.disabled, false);
  assert.ok(descendants(root).some(node => node.textContent.includes('não está mais disponível')));
  await consult.listeners.click();
  assert.deepEqual(calls.slice(1), [base, base]);
  assert.equal(consult.hidden, true);
  assert.ok(descendants(root).some(node => node.textContent === 'Certidão salva.pdf'));
  assert.equal(descendants(root).find(node => node.tagName === 'a').href, '/v1/platform' + base + '/recover1?view=1');
  close();
});

test('consulta tardia de documentos é abortada ao sair da empresa', async t => {
  const { root } = documentFor(t);
  let reply, signal;
  const close = mountGobFiscal(root, { key: company.document, panel: 'cnd-federal', request: async (path, options) => {
    if (!path.endsWith('/attachments')) return { status: 'success', records: [{ id: 'old', fields: [] }] };
    signal = options.signal;
    return new Promise(resolve => { reply = resolve; });
  } });
  await settled();
  const pending = descendants(root).find(node => node.textContent === 'Consultar anexos').listeners.click();
  close();
  assert.equal(signal.aborted, true);
  reply({ attachments: [{ id: 'late', name: 'Tardio.pdf' }] });
  await pending;
  assert.equal(root.childElementCount, 0);
});

const sourceFile = n => ({ id: 'file' + n, name: 'Certidão.pdf', panelId: 'cnd-federal', recordId: 'registro' + n, label: 'CND Federal', entity: 'CndFederal' });
const indexFixture = (files, page, extra = {}) => ({ files: files.slice(25 * (page - 1), 25 * page),
  pagination: { page, limit: 25, total: files.length, hasMore: files.length > page * 25 }, status: files.length ? 'available' : 'empty', ...extra });

test('índice de arquivos permite paginar, consultar registros antigos e salvar os originais da empresa em ZIP', async t => {
  const { root } = documentFor(t), requests = [], files = Array.from({ length: 26 }, (_, i) => sourceFile(i + 1));
  const find = caption => descendants(root).find(item => item.textContent === caption);
  const close = mountGobFileIndex(root, { key: company.document, company, request: async (path, options) => {
    requests.push(path);
    if (path.endsWith('/conferencia')) return { status: 'idle', canScan: true, progress: {}, sections: [] };
    if (options.responseType !== 'attachment') return indexFixture(files, Number(new URL(path, 'http://local').searchParams.get('page')), { needsRefresh: true });
    return new Response('%PDF-' + path.split('/').at(-1));
  } });
  await settled();
  assert.ok(find('26 documentos disponíveis'));
  assert.equal(find('Abrir CND Federal').href, '/setor/fiscal/empresas/' + company.document + '/cnd-federal');
  assert.equal(find('Ver coleta da empresa').href, '/setor/fiscal/empresas/' + company.document);
  assert.ok(find('CND Federal · Registro registro1'));
  await find('Próxima').listeners.click(); await settled();
  assert.ok(find('CND Federal · Registro registro26'));
  await find('Exportar em ZIP').listeners.click();
  assert.ok(find('ZIP pronto · 26 de 26 documentos preparados.'));
  const download = find('Baixar ZIP');
  assert.equal(download.download, 'GOB-' + company.document + '-parte-001.zip');
  assert.equal(requests.filter(path => path.includes('/attachments/')).length, 26);
  assert.ok(requests.every(path => path.startsWith('/fiscal/gob/companies/' + company.document + '/')));
  const bytes = Buffer.from(await (await fetch(download.href)).arrayBuffer());
  assert.equal(bytes.readUInt16LE(bytes.length - 12), 26);
  assert.ok(bytes.includes(Buffer.from('registro-registro26/00026-Certidão.pdf')));
  assert.ok(bytes.includes(Buffer.from('%PDF-file26')));
  close();
});

test('exportação divide os arquivos em ZIPs válidos e retoma a partir do arquivo que falhou', async () => {
  const files = Array.from({ length: 28 }, (_, i) => sourceFile(i + 1)), calls = [];
  let firstAttempt = true;
  const read = gobFileExport('/fiscal/gob/companies/' + company.document, async (path, options) => {
    if (options.responseType !== 'attachment') return indexFixture(files, Number(new URL(path, 'http://local').searchParams.get('page')));
    const id = path.split('/').at(-1);
    calls.push(id);
    if (id === 'file2' && firstAttempt) { firstAttempt = false; throw new Error('temporário'); }
    return new Response(id, { headers: { 'Content-Disposition': "attachment; filename*=UTF-8''Certid%C3%A3o.pdf" } });
  }, new AbortController().signal, () => {}, { volumeBytes: 1000000, volumeFiles: 12 });
  await assert.rejects(read(), /temporário/);
  const entries = [];
  for (let part = 0; part < 3; part++) {
    const volume = await read();
    const bytes = Buffer.from(await volume.blob.arrayBuffer());
    assert.equal(volume.part, part + 1);
    assert.equal(volume.last, part === 2);
    assert.equal(bytes.readUInt32LE(bytes.length - 22), 0x06054b50);
    const count = bytes.readUInt16LE(bytes.length - 12);
    assert.equal(count, [12, 12, 4][part]);
    let offset = 0;
    for (let index = 0; index < count; index++) {
      assert.equal(bytes.readUInt32LE(offset), 0x04034b50);
      const nameLength = bytes.readUInt16LE(offset + 26);
      const size = bytes.readUInt32LE(offset + 22);
      const start = offset + 30 + nameLength;
      assert.match(bytes.toString('utf8', offset + 30, start), /^cnd-federal\/registro-registro\d+\/\d{5}-Certidão\.pdf$/);
      entries.push(bytes.toString('utf8', start, start + size));
      offset = start + size;
    }
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
  }
  assert.equal(await read(), null);
  assert.deepEqual(entries, files.map(file => file.id));
  assert.deepEqual(calls.slice(0,4), ['file1', 'file2', 'file2', 'file3']);
});

test('índice inconsistente ou repetido não é marcado como exportado', async () => {
  const files = [sourceFile(1), { ...sourceFile(1), recordId: 'outroRegistro' }];
  const read = gobFileExport('/fiscal/gob/companies/' + company.document, async (_path, options) =>
    options.responseType ? new Response('%PDF-1') : indexFixture(files, 1), new AbortController().signal, () => {});
  await assert.rejects(read(), { code: 'GOB_INDEX_CHANGED' });
});

test('registro já conferido permite examinar nomes de campos no GOB sem exibir seus valores', async t => {
  const { root } = documentFor(t), calls = [];
  const close = mountGobFiscal(root, { key: company.document, panel: 'cnd-federal', request: async path => {
    calls.push(path);
    return path.endsWith('?examinar=1') ? { attachments: [], attachmentFields: [
      { field: 'arquivoPdf', type: 'texto', populated: true, value: 'NAO-EXIBIR' },
      { field: 'token', type: 'texto', populated: true },
    ] } : { configured: true, status: 'success', company, link, records: [{ id: 'pai', entity: 'CndFederal', attachmentsChecked: true, attachments: [] }] };
  } });
  await settled();
  const examine = descendants(root).find(node => node.textContent === 'Examinar campos no GOB');
  await examine.listeners.click();
  assert.ok(calls.at(-1).endsWith('/cnd-federal/records/pai/attachments?examinar=1'));
  assert.ok(descendants(root).some(node => node.textContent === 'arquivoPdf · texto · preenchido'));
  assert.ok(!descendants(root).some(node => /token|NAO-EXIBIR/.test(node.textContent)));
  close();
});

test('49 CNDs antigas são conferidas em duas páginas, com consultas individuais sequenciais, badges e sem anexos repetidos', async t => {
  const { root } = documentFor(t);
  const records = Array.from({ length: 49 }, (_, i) => ({ id: 'cnd' + (i + 1), entity: 'CndFederal', fields: [] }));
  let active = 0, peak = 0;
  const lookups = [];
  const find = label => descendants(root).find(item => item.textContent === label);
  const close = mountGobFiscal(root, { key: company.document, panel: 'cnd-federal', request: async (path, options) => {
    assert.ok(!options.method || options.method === 'GET');
    const url = new URL(path, 'https://example.test');
    const record = url.pathname.match(/\/records\/(cnd[0-9]+)\/attachments$/)?.[1];
    if (record) {
      assert.equal(url.search, '');
      lookups.push(record);
      peak = Math.max(peak, ++active);
      await settled();
      active--;
      const ref = { id: 'arquivo' + record, name: record + '.pdf' };
      return { attachments: record === 'cnd4' ? [] : [ref, ref] };
    }
    assert.equal(url.pathname, '/fiscal/gob/companies/' + company.document + '/cnd-federal');
    const page = Number(url.searchParams.get('page'));
    return { status: 'success', company, cached: true, total: 49, hasMore: page === 1, records: records.slice((page - 1) * 25, page * 25) };
  } });
  await settled();
  assert.equal(lookups.length, 0);
  const scan = find('Conferir anexos desta página').listeners.click();
  const manual = find('Consultar anexos').listeners.click();
  await Promise.all([scan, manual]);
  assert.equal(peak, 1);
  assert.equal(lookups.length, 25);
  assert.ok(find('Conferência finalizada · 24 com anexos · 1 sem anexos · 0 a conferir'));
  assert.equal(descendants(root).filter(item => item.textContent === '1 anexo').length, 24);
  assert.equal(find('Conferir anexos desta página').hidden, true);
  assert.equal(find('Interromper conferência').hidden, true);
  find('Próxima').listeners.click();
  await settled();
  await find('Conferir anexos desta página').listeners.click();
  assert.ok(find('Conferência finalizada · 24 com anexos · 0 sem anexos · 0 a conferir'));
  assert.deepEqual(lookups, records.map(record => record.id));
  close();
});

test('a conferência interrompida ou limitada pelo GOB mantém apenas os registros pendentes para a próxima tentativa', async t => {
  const { root } = documentFor(t);
  const records = ['pronto', 'antigo', 'falha', 'ultimo'].map(id =>
    ({ id, entity: 'CndFederal', fields: [], attachmentsChecked: id === 'pronto' }));
  let signal, respond, failed = false, deferred = true;
  const calls = [];
  const find = label => descendants(root).find(item => item.textContent === label);
  const close = mountGobFiscal(root, { key: company.document, panel: 'cnd-federal', request: async (path, options) => {
    const id = path.match(/\/records\/(\w+)\/attachments$/)?.[1];
    if (!id) return { status: 'success', company, records };
    calls.push(id);
    if (id === 'falha' && deferred) {
      deferred = false;
      signal = options.signal;
      return new Promise(resolve => { respond = resolve; });
    }
    if (id === 'falha' && !failed) {
      failed = true;
      throw Object.assign(new Error(), { status: 429, code: 'GOB_RATE_LIMITED' });
    }
    return { attachments: [] };
  } });
  await settled();
  const pending = find('Conferir anexos desta página').listeners.click();
  await settled();
  find('Interromper conferência').listeners.click();
  assert.equal(signal.aborted, true);
  respond({ attachments: [] });
  await pending;
  assert.ok(find('Conferência interrompida · 0 com anexos · 2 sem anexos · 2 a conferir'));
  await find('Conferir anexos desta página').listeners.click();
  assert.deepEqual(calls, ['antigo', 'falha', 'falha']);
  assert.ok(descendants(root).some(item => item.textContent.includes('2 a conferir')));
  await find('Conferir anexos desta página').listeners.click();
  assert.deepEqual(calls, ['antigo', 'falha', 'falha', 'falha', 'ultimo']);
  assert.ok(find('Conferência finalizada · 0 com anexos · 4 sem anexos · 0 a conferir'));
  close();
});

test('conferência documental inicia sob demanda, permite pausar e retomar, e atualiza o índice quando uma área fica pronta', async t => {
  const { root, document, listeners } = documentFor(t);
  const paths = [], actions = [], find = label => descendants(root).find(node => node.textContent === label);
  const sections = [{ entity: 'CndFederal', label: 'CND Federal', status: 'pending' }, { entity: 'CDctfwebGuia', label: 'Guia DCTFWeb', status: 'pending' }];
  const progress = { sectionsTotal: 2, sectionsCompleted: 0, records: 0, detailChecks: 0, attachments: 0, unverifiedRecords: 0 };
  let state = { status: 'idle', canScan: true, progress, sections };
  let updates = 0;
  const close = mountGobFileScan(root, { key: company.document, onUpdated: () => updates++, request: async (path, opts) => {
    paths.push(path);
    if (opts.method === 'POST') {
      actions.push(opts.body.action);
      state = { ...state, status: opts.body.action === 'pause' ? 'paused' : 'running',
        activePanel: { entity: 'CndFederal', label: 'CND Federal' } };
    }
    return state;
  } });
  await settled();
  assert.deepEqual(actions, []);
  assert.equal(find('Buscar documentos no GOB').disabled, false);
  await find('Buscar documentos no GOB').listeners.click();
  assert.equal(find('Pausar busca').hidden, false);
  assert.ok(descendants(root).some(node => node.textContent.includes('Área atual · CND Federal')));
  await find('Pausar busca').listeners.click();
  assert.ok(find('Busca pausada'));
  await find('Retomar busca').listeners.click();
  assert.deepEqual(actions, ['start', 'pause', 'resume']);
  state = { ...state, status: 'partial', sections: [
    { ...sections[0], status: 'completed', records: 49, attachments: 49 },
    { ...sections[1], status: 'partial', errorCode: 'GOB_TIMEOUT', unverifiedRecords: 1 },
  ], progress: { ...progress, sectionsCompleted: 2, records: 50, attachments: 49, unverifiedRecords: 1 } };
  await find('Verificar progresso').listeners.click();
  assert.ok(find('Busca concluída com pendências'));
  assert.ok(find('Áreas pendentes ou fora da busca (1)'));
  assert.ok(descendants(root).some(node => node.textContent.startsWith('Guia DCTFWeb · Conferência parcial') && node.textContent.includes('não respondeu no prazo')));
  assert.ok(updates > 0);
  const calls = paths.length;
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(paths.length, calls);
  assert.ok(paths.every(path => path === '/fiscal/gob/companies/' + company.document + '/documentos-gob/conferencia'));
  close();
  assert.equal(listeners.get('visibilitychange').size, 0);
});

test('conferência respeita acesso de leitura e ignora resposta de outra empresa ao sair', async t => {
  const { root } = documentFor(t);
  let calls = 0, finish, signal;
  const close = mountGobFileScan(root, { key: company.document, request: async (_path, opts) => {
    signal = opts.signal;
    if (!calls++) return { status: 'running', canScan: false, sections: [], progress: {} };
    return new Promise(resolve => { finish = resolve; });
  } });
  await settled();
  assert.equal(descendants(root).find(node => node.textContent === 'Pausar busca').hidden, true);
  assert.equal(descendants(root).find(node => node.textContent === 'Buscar documentos no GOB').hidden, true);
  const check = descendants(root).find(node => node.textContent === 'Verificar progresso').listeners.click();
  close();
  assert.ok(signal.aborted);
  finish({ status: 'completed', canScan: true, sections: [], progress: {} });
  await check;
  assert.equal(root.childElementCount, 0);
});
