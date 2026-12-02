import test from 'node:test';
import assert from 'node:assert/strict';
import { mountQuestorStatus } from '../web/questor-status.js';
import { mountFiscalCompanyWorkspace } from '../web/fiscal-company-workspace.js';
import { mountCompanyFiscal } from '../web/company-fiscal.js';
import { fiscalCompanyTabUrl } from '../web/fiscal-navigation.js';

const cnpj = '12345678000120';
const settled = () => new Promise(resolve => setImmediate(resolve));

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.textContent = '';
    this.value = '';
    this.isConnected = true;
  }
  append(...children) { this.children.push(...children); }
  add(element) { this.append(element); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = value; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  child(tag) { const node = new Element(tag); this.append(node); return node; }
  createTHead() { return this.child('thead'); }
  createTBody() { return this.child('tbody'); }
  insertRow() { return this.child('tr'); }
  insertCell() { return this.child('td'); }
  *walk() { yield this; for (const node of this.children) yield* node.walk(); }
}
function setup() {
  const document = Object.assign(new EventTarget(), { createElement: tag => new Element(tag), hidden: false });
  const original = [globalThis.document, globalThis.Option];
  globalThis.document = document;
  globalThis.Option = class extends Element {
    constructor(text, value) { super('option'); this.textContent = text; this.value = value; }
  };
  return { root: new Element('main'), restore() { [globalThis.document, globalThis.Option] = original; } };
}

test('status Questor separa recebimentos por provedor e abre o modelo da empresa', async t => {
  const { root, restore } = setup();
  const recorded = [];
  let streams = [{ source: 'NFCE', provider: 'zen_legacy', totalDocuments: 0, lastCompletedAt: '2026-06-02T12:00:00Z' }];
  const close = mountQuestorStatus(root, { key: cnpj, request: async path => {
    recorded.push(path); return { selected: true, streams };
  } });
  t.after(() => { try { close(); } finally { restore(); } });
  await settled();
  assert.deepEqual(recorded, ['/fiscal/questor/companies/' + cnpj + '/status']);
  const nodes = () => [...root.walk()];
  assert.ok(nodes().some(n => n.textContent.startsWith('Consulta concluída')));
  assert.ok(nodes().some(n => n.tag === 'td' && n.textContent === 0));
  assert.ok(nodes().some(n => n.textContent === 'Questor ZEN antigo'));
  assert.ok(nodes().some(n => n.href === fiscalCompanyTabUrl(cnpj, 'nfce')));
  streams = [...streams, { source: 'NFE', provider: 'desktop', totalDocuments: 2 }];
  nodes().find(n => n.tag === 'button').dispatchEvent(new Event('click'));
  await settled();
  assert.ok(nodes().some(n => n.textContent === 'Há documentos fiscais recebidos pelo Questor.'));
  assert.ok(nodes().some(n => n.textContent === 'Questor Desktop'));
  assert.ok(nodes().some(n => n.href === fiscalCompanyTabUrl(cnpj, 'nfe')));
  assert.ok(nodes().some(n => n.href === fiscalCompanyTabUrl(cnpj, 'documentos')));
});

test('NFS-e municipal mostra a origem e o histórico sem converter a referência interna em chave pública', async t => {
  const { root, restore } = setup();
  const calls = [];
  const reference = 'QNFSE_' + 'a'.repeat(64);
  const item = { source: 'NFSE', number: '18', role: 'issued', documentKey: null, localReference: reference,
    integration: 'questor', integrations: [{ provider: 'zen_legacy', providerDocumentId: '18', receivedAt: '2026-06-02T12:00:00Z' }] };
  const close = mountCompanyFiscal(root, { key: cnpj, tab: 'nfse', tabUrl: tab => fiscalCompanyTabUrl(cnpj, tab), request: async path => {
    calls.push(path);
    if (path.endsWith('/summary')) return { company: { name: 'Empresa', cnpj }, sources: [] };
    if (path.includes('/events?')) return { events: [{ provider: 'zen_legacy', eventType: 'issued' }] };
    return { documents: [item], total: 1 };
  } });
  t.after(() => { try { close(); } finally { restore(); } });
  await settled();
  const nodes = () => [...root.walk()];
  assert.ok(calls.includes('/fiscal/companies/' + cnpj + '/documents?source=NFSE&page=1'));
  assert.ok(nodes().some(n => n.dataset.state === 'origin' && n.textContent === 'Questor ZEN antigo'));
  nodes().find(n => n.textContent === 'Ver').dispatchEvent(new Event('click'));
  await settled();
  assert.ok(calls.includes('/fiscal/companies/' + cnpj + '/documents/NFSE/' + reference + '/events?page=1'));
  const dialogNodes = [...nodes().find(n => n.tag === 'dialog').walk()];
  assert.ok(dialogNodes.some(n => n.tag === 'span' && n.textContent === 'Questor ZEN antigo'));
  assert.ok(dialogNodes.some(n => n.textContent === 'Chave nacional não disponibilizada pela origem'));
  assert.ok(!dialogNodes.some(n => n.textContent === reference || n.textContent === 'Copiar chave'));
  const sheet = dialogNodes.find(n => n.tag === 'article' && n.className === 'fiscal-note-sheet');
  const fields = [...sheet.walk()];
  assert.ok(fields.some(n => n.textContent === 'NFS-e nº 18'));
  assert.ok(fields.some(n => n.textContent === 'Central Maximum · Ficha de conferência'));
  assert.ok(fields.some(n => n.textContent === '12.345.678/0001-20'));
  assert.ok(!fields.some(n => n.tag === 'a' || n.tag === 'button'));
  assert.ok(dialogNodes.some(n => n.textContent === 'Baixar ficha (HTML)'));
  assert.ok(dialogNodes.some(n => n.textContent === 'Imprimir / salvar PDF'));
  assert.ok(dialogNodes.some(n => n.textContent.includes?.('XMLs das notas fiscais')));
});

test('CT-e exibe os participantes documentados e filtra pelo tomador do frete', async t => {
  const { root, restore } = setup();
  const requests = [], doc = { source: 'CTE', number: '12', role: 'freightPayer', freightPayerCnpj: cnpj, senderCnpj: '12345678000901' };
  const close = mountCompanyFiscal(root, { key: cnpj, tab: 'cte', tabUrl: tab => fiscalCompanyTabUrl(cnpj, tab), request: async path => {
    requests.push(path);
    if (path.endsWith('/summary')) return { company: { name: 'Transportadora', cnpj }, sources: [] };
    return { documents: [doc], total: 1 };
  } });
  t.after(() => { try { close(); } finally { restore(); } });
  await settled();
  const nodes = () => [...root.walk()];
  const role = nodes().find(n => n.tag === 'select' && n.children.some(option => option.value === 'freightPayer'));
  role.value = 'freightPayer';
  nodes().find(n => n.tag === 'form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settled();
  const query = new URL(requests.at(-1), 'https://tributo.example').searchParams;
  assert.equal(query.get('role'), 'freightPayer');
  assert.equal(query.get('source'), 'CTE');
  nodes().find(n => n.textContent === 'Ver').dispatchEvent(new Event('click'));
  const fields = [...nodes().find(n => n.tag === 'dialog').walk()];
  assert.ok(fields.some(n => n.tag === 'dt' && n.textContent === 'Tomador do frete'));
  assert.ok(fields.some(n => n.tag === 'dd' && n.textContent === '12.345.678/0001-20'));
  assert.ok(fields.some(n => n.tag === 'dt' && n.textContent === 'Remetente'));
  assert.ok(!fields.some(n => n.tag === 'dt' && n.textContent === 'Expedidor'));
});

test('nova entrega ZEN na ficha preenche a lista aberta e abre a nota municipal solicitada', async t => {
  const { root, restore } = setup();
  const reference = 'QNFSE_' + 'd'.repeat(64);
  const item = { source: 'NFSE', number: '219', localReference: reference, role: 'issued',
    integrations: [{ provider: 'zen_legacy', providerDocumentId: '219' }] };
  let documents = [];
  const paths = [];
  const close = mountFiscalCompanyWorkspace(root, { key: cnpj, panel: 'notas-nfse', tab: 'nfse', noteKey: reference,
    request: async path => {
      paths.push(path);
      if (path.endsWith('/summary')) return { company: { name: 'Empresa', cnpj }, sources: [] };
      if (path.endsWith('/status')) return { selected: true, streams: documents.length
        ? [{ source: 'NFSE', provider: 'zen_legacy', totalDocuments: 1, receivedBatches: '1' }] : [] };
      if (path.includes('/events?')) return { events: [] };
      assert.ok(path.includes('/documents?'));
      const query = new URL(path, 'https://tributo.example').searchParams;
      assert.deepEqual([query.get('source'), query.get('q'), query.get('page')], ['NFSE', reference, '1']);
      return { documents, total: documents.length };
    } });
  t.after(() => { try { close(); } finally { restore(); } });
  await settled();
  const nodes = () => [...root.walk()];
  assert.ok(nodes().some(n => n.textContent.includes('Ainda não há documentos')));
  documents = [item];
  nodes().find(n => n.textContent === 'Verificar sincronização').dispatchEvent(new Event('click'));
  await settled();
  assert.ok(nodes().some(n => n.tag === 'dialog' && n.open));
  assert.ok(paths.some(path => path.endsWith('/documents/NFSE/' + reference + '/events?page=1')));
  assert.equal(paths.filter(path => path.endsWith('/summary')).length, 1);
  assert.equal(paths.filter(path => path.includes('/documents?')).length, 2);
  nodes().find(n => n.textContent === 'Verificar sincronização').dispatchEvent(new Event('click'));
  await settled();
  assert.equal(paths.filter(path => path.includes('/documents?')).length, 2);
  assert.ok(paths.every(path => !path.includes('/gob/')));
});

test('a ficha solicita nova consulta no ZEN por modelo e notifica a lista quando chega um recibo', async t => {
  const { root, restore } = setup();
  let queued = false;
  const calls = [], receipts = [];
  const stream = {provider:'zen_legacy',source:'NFE',receivedBatches:'2',totalDocuments:1};
  const close = mountQuestorStatus(root, {key:cnpj, onReceived: rows => receipts.push(rows),
    request:async (path, init) => {
      calls.push({path, method:init.method || 'GET'});
      if (init.method === 'POST') { queued=true; return {expiresAt:"2026-12-01T14:06:00Z"}; }
      return {selected:true, streams:[stream], canRequestSync:true, zen:{hasAssignment:true,models:[
        {source:'NFE',state:'outside_window',version:'python-1.4',lastSignalAt:'2026-12-01T14:00:00Z',
          schedule:{period:'night',time:'19:00'}, manual:queued ? {state:'waiting',pages:0,expiresAt:'2026-12-01T14:06:00Z'} : null,canRequest:!queued},
      ]}};
    },
  });
  t.after(() => { try { close(); } finally { restore(); } });
  await settled();
  const nodes=()=>[...root.walk()];
  assert.ok(nodes().some(node=>node.textContent==='python-1.4'));
  nodes().find(node=>node.attributes['aria-label']==='Consultar agora NF-e').dispatchEvent(new Event('click'));
  await settled();
  assert.deepEqual(calls.map(call=>call.method),['GET','POST','GET']);
  assert.equal(calls[1].path,'/fiscal/questor/companies/'+cnpj+'/sync/NFE');
  assert.ok(nodes().some(node=>node.textContent.includes?.('Janela avulsa até')));
  assert.deepEqual(receipts,[[stream],[stream]]);
});

test('solicitação conjunta identifica o resultado de cada modelo disponível da empresa', async t => {
  const {root, restore} = setup();
  const sent = [];
  const close = mountQuestorStatus(root, {key:cnpj, request:async (path, init) => {
    if (init.method === 'POST') {
      sent.push(path);
      if (path.endsWith('NFE')) throw new Error('Agente indisponível');
      return {expiresAt:'2026-12-02T16:00:00Z'};
    }
    return {selected:true,canRequestSync:true,zen:{hasAssignment:true,models:[
      {source:'NFE',canRequest:true},{source:'NFCE',canRequest:false},{source:'CTE',canRequest:true}
    ]}};
  }});
  t.after(() => { try { close(); } finally { restore(); } });
  await settled();
  const group = [...root.walk()].find(node=>node.textContent==='Consultar modelos disponíveis');
  group.dispatchEvent(new Event('click'));
  group.dispatchEvent(new Event('click'));
  await settled();
  assert.deepEqual(sent, ['NFE','CTE'].map(model=>'/fiscal/questor/companies/'+cnpj+'/sync/'+model));
  assert.ok([...root.walk()].some(node=>String(node.textContent).includes('NF-e — Agente indisponível') && node.textContent.includes('CT-e — consulta solicitada')));
});
