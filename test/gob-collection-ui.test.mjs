import test from 'node:test';
import assert from 'node:assert/strict';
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
