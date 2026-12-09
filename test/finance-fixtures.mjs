import { randomUUID, randomBytes } from 'node:crypto';
import { ApiError } from '../src/api/validation.mjs';
import { canPerform } from '../src/platform/policy.mjs';
import { createFinanceCipher } from '../src/finance/config.mjs';
import { createFinanceService } from '../src/finance/service.mjs';
import { normalizeReceivable, normalizeServiceOrder, normalizeNfse, publicRecord } from '../src/finance/mapping.mjs';
import { fingerprintOf, publicOperation } from '../src/finance/store.mjs';

export const IDS = { user: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', client: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  connection: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', record: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  order: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', nfse: 'ffffffff-ffff-4fff-8fff-ffffffffffff' };
export const CNPJ = '11222333000181', ISSUER = '11444777000161';
export const createInput = () => ({ description: 'Honorários contábeis', dueDate: '2026-12-20', amountCents: 15000, categoryCode: '1.01.02', accountCode: 555 });
export function financeFixture(options = {}) {
  const user = { _id: IDS.user, name: 'Operador teste', active: true, role: 'admin', companyCnpjs: [CNPJ], moduleGrants: {} };
  const key = randomBytes(32), cipher = createFinanceCipher(key), now = new Date('2026-12-09T12:00:00Z');
  const connection = { id: IDS.connection, name: 'Omie teste', issuerDocument: ISSUER, issuerName: 'Emissor teste', active: true,
    allowWrites: true, mode: 'enabled', credentialVersion: 'version-one', testedVersion: 'version-one',
    credentialsEncrypted: cipher.encrypt({ appKey: 'test-key-12345', appSecret: 'test-secret-12345' }, IDS.connection) };
  const ctx = { client: { id: IDS.client, name: 'Cliente teste', type: 'pj', document: CNPJ, active: true, modules: ['financeiro'] },
    document: CNPJ, customerCode: 123, issuerDocument: ISSUER, connection,
    mapping: { clientId: IDS.client, connectionId: IDS.connection, customerCode: 123, document: CNPJ, customerName: 'Cliente teste', revision: 'mapping-one', sync: {} }, actor: user };
  const raw = {
    receivables: { codigo_cliente_fornecedor: 123, codigo_lancamento_omie: 987, codigo_lancamento_integracao: 'EXISTING', status_titulo: 'A VENCER', valor_documento: 150,
      data_vencimento: '20/12/2026', data_previsao: '20/12/2026', codigo_categoria: '1.01.02', id_conta_corrente: 555, observacao: 'Honorários contábeis', boleto: { cGerado: 'N' } },
    'service-orders': { Cabecalho: { nCodOS: 777, nCodCli: 123, cNumOS: 'OS-1', cCodParc: '000', cCodIntOS: 'EXISTING-OS', dDtPrevisao: '20/12/2026', cEtapa: '10' },
      InfoCadastro: { cCancelada: 'N', cFaturada: 'N' }, InformacoesAdicionais: { cCodCateg: '1.01.02', nCodCC: 555, cDadosAdicNF: 'Consultoria' },
      ServicosPrestados: [{ nCodServico: 999, nIdItem: 1, nQtde: 1, nValUnit: 150, cDescServ: 'Consultoria' }], Parcelas: [{ nao_gerar_boleto: 'S' }], Email: { cEnvLink: 'N', cEnvBoleto: 'N' } },
    nfse: { Cabecalho: { nCodNF: 888, nCodigoCliente: 123, cCNPJDestinatario: CNPJ, cCNPJEmissor: ISSUER, cStatusNFSe: 'F', nNumeroNFSe: '15', nValorNFSe: 150 }, OrdemServico: { nCodigoOS: 777 } },
  };
  const normalizers = { receivables: normalizeReceivable, 'service-orders': normalizeServiceOrder, nfse: normalizeNfse };
  const records = new Map([
    [IDS.record, { id: IDS.record, ...normalizeReceivable(raw.receivables, ctx) }],
    [IDS.order, { id: IDS.order, ...normalizeServiceOrder(raw['service-orders'], ctx) }],
    [IDS.nfse, { id: IDS.nfse, ...normalizeNfse(raw.nfse, ctx) }],
  ]);
  const operations = new Map(), locks = new Set(), calls = [], batches = [];
  let denied = false, beginCount = 0, downloads = 0;
  const copy = value => structuredClone(value);
  const forbid = () => { throw new ApiError(403, 'FINANCE_FORBIDDEN', 'Sem acesso'); };
  const store = {
    async context(clientId, opts = {}) {
      if (clientId !== IDS.client || denied) forbid();
      if (!opts.portal && !canPerform(ctx.actor, 'financeiro', opts.action || 'financeRead')) forbid();
      if (opts.authorize) await opts.authorize({}, copy(ctx.client));
      return copy(ctx);
    },
    checkSame(a, b) { if (a.mapping.revision !== b.mapping.revision || a.connection.credentialVersion !== b.connection.credentialVersion) throw new ApiError(409, 'FINANCE_SCOPE_CHANGED', 'Mudou'); },
    async getRecord(clientId, kind, id, opts) { const current = await this.context(clientId, opts), value = records.get(id); if (!value || value.kind !== kind) throw new ApiError(404, 'FINANCE_NOT_FOUND', 'Ausente'); return { ctx: current, record: copy(value) }; },
    async listRecords(clientId, kind, opts, paging) { return { ctx: await this.context(clientId, opts), items: [...records.values()].filter(x => x.kind === kind).map(copy), ...paging, hasMore: false }; },
    async snapshot(clientId, opts, paging) { return { ctx: await this.context(clientId, opts), lists: Object.fromEntries(Object.keys(normalizers).map(kind => [kind, { items: [...records.values()].filter(x => x.kind === kind).map(copy), ...paging, hasMore: false }])), summary: {} }; },
    async refreshRecord(expected, opts, value) { this.checkSame(expected, await this.context(expected.client.id, opts)); const existing = [...records.values()].find(x => x.kind === value.kind && x.externalId === value.externalId); const item = { ...copy(value), id: existing?.id || randomUUID() }; records.set(item.id, item); return copy(item); },
    async beginOperation(expected, actor, request) {
      beginCount++; const current = await this.context(expected.client.id, { user: actor, action: request.action }); this.checkSame(expected, current);
      if (!current.connection.allowWrites) throw new ApiError(409, 'FINANCE_READ_ONLY', 'Consulta');
      const fingerprint = fingerprintOf({ action: request.action, kind: request.kind, recordId: request.recordId, input: request.input });
      const existing = [...operations.values()].find(x => x.idempotencyKey === request.idempotencyKey);
      if (existing) { if (existing.fingerprint !== fingerprint) throw new ApiError(409, 'FINANCE_IDEMPOTENCY_CONFLICT', 'Conflito'); return { operation: copy(existing), ctx: current, replay: true }; }
      if (locks.has(request.resourceKey)) throw new ApiError(409, 'FINANCE_OPERATION_PENDING', 'Pendente');
      const id = randomUUID(), value = { ...request, id, actorId: actor._id, actorName: actor.name, clientId: expected.client.id,
        mappingRevision: expected.mapping.revision, connectionId: expected.connection.id, integrationCode: 'MAX-' + id,
        status: 'pending', dispatched: false, request: request.input, fingerprint, createdAt: now.toISOString(), updatedAt: now.toISOString() };
      locks.add(value.resourceKey); operations.set(id, value); return { operation: copy(value), ctx: current, replay: false };
    },
    async markDispatched(expected, actor, operation) { await this.context(expected.client.id, { user: actor, action: operation.action }); const current = operations.get(operation.id); if (current.status !== 'pending' || current.dispatched) throw new ApiError(409, 'FINANCE_OPERATION_PENDING', 'Pendente'); current.dispatched = true; },
    async finishOperation(operation, outcome) {
      const current = operations.get(operation.id);
      if (!['pending', 'unknown'].includes(current.status)) return copy(current);
      if (outcome.expectedDispatched !== undefined && current.dispatched !== outcome.expectedDispatched) return copy(current);
      Object.assign(current, { status: outcome.status, errorCode: outcome.errorCode, result: outcome.result || {} });
      if (outcome.record) { const saved = await this.refreshRecord(ctx, { user }, outcome.record); current.recordId = saved.id; current.externalId = saved.externalId; current.result.item = publicRecord(saved); }
      if (outcome.status !== 'unknown') locks.delete(current.resourceKey);
      return copy(current);
    },
    async operation(clientId, id, actor) { return { ctx: await this.context(clientId, { user: actor }), operation: copy(operations.get(id)) }; },
    async beginSync(expected, actor) {
      await this.context(expected.client.id, { user: actor, action: 'financeSync' });
      if (ctx.mapping.sync.lease) throw new ApiError(409, 'FINANCE_SYNC_RUNNING', 'Em andamento');
      if (!ctx.mapping.sync.partial) ctx.mapping.sync = { cycleId: randomUUID(), cycleStartedAt: now.toISOString(), cursors: Object.fromEntries(Object.keys(normalizers).map(kind => [kind, { page: 1, complete: false }])) };
      ctx.mapping.sync.lease = { token: randomUUID() }; ctx.mapping.sync.partial = true; return copy(ctx);
    },
    async saveSync(expected, opts, result) {
      await this.context(expected.client.id, opts); assertLease();
      function assertLease() { if (ctx.mapping.sync.lease.token !== result.leaseToken) throw new Error('lease'); }
      batches.push(copy(result));
      for (const kind of Object.keys(normalizers)) if (result[kind]) { const batch = result[kind]; ctx.mapping.sync.cursors[kind] = { page: batch.nextPage, complete: batch.complete }; for (const item of batch.items) await this.refreshRecord(ctx, opts, item); }
      ctx.mapping.sync.partial = Object.values(ctx.mapping.sync.cursors).some(x => !x.complete); ctx.mapping.sync.lastError = result.errorCode; ctx.mapping.sync.lease = null;
      if (!ctx.mapping.sync.partial) ctx.mapping.sync.lastSyncAt = now.toISOString();
    },
    async permissions() { return Object.fromEntries(['financeRead', 'financeSync', 'financeConnectionsManage'].map(x => [x, true])); },
  };
  const api = {
    async call(action, input) {
      calls.push({ action, input: copy(input) });
      if (options.call) { const result = await options.call(action, input, state); if (result !== undefined) return result; }
      if (action === 'listCompanies') return { pagina: 1, total_de_paginas: 1, empresas_cadastro: [{ cnpj: ISSUER, razao_social: 'Emissor teste' }] };
      if (action === 'customer') return { codigo_cliente_omie: 123, cnpj_cpf: CNPJ, razao_social: 'Cliente teste' };
      if (action === 'account') return { nCodCC: input.nCodCC, inativo: 'N' };
      if (action === 'category') return { codigo: input.codigo, conta_receita: 'S', conta_inativa: 'N', totalizadora: 'N' };
      if (action === 'service') return { intListar: { nCodServ: input.nCodServ }, cabecalho: { inativo: 'N' } };
      if (action === 'paymentTerms') return { pagina: input.pagina, total_de_paginas: 1, cadastros: [{ nCodigo: '000', cDescricao: 'À vista' }] };
      if (action === 'receivable') return copy(raw.receivables);
      if (action === 'serviceOrder') return copy(raw['service-orders']);
      if (action === 'serviceOrderStatus') return { nCodOS: 777, cFaturada: raw['service-orders'].InfoCadastro.cFaturada, ListaRpsNfse: [] };
      if (action === 'receivables') return { pagina: input.pagina, total_de_paginas: 1, conta_receber_cadastro: [copy(raw.receivables)] };
      if (action === 'serviceOrders') return { pagina: input.pagina, total_de_paginas: 1, osCadastro: [copy(raw['service-orders'])] };
      if (action === 'nfse') return { nPagina: input.nPagina, nTotPaginas: 1, nfseEncontradas: [copy(raw.nfse)] };
      if (action === 'createReceivable') { Object.assign(raw.receivables, input, { codigo_lancamento_omie: 123456, status_titulo: 'EM ABERTO' }); return { codigo_status: '0', codigo_lancamento_omie: 123456 }; }
      if (action === 'editReceivable') { Object.assign(raw.receivables, input); return { codigo_status: '0', codigo_lancamento_omie: 987 }; }
      if (action === 'generateBoleto') { raw.receivables.boleto.cGerado = 'S'; return { cCodStatus: '0' }; }
      if (action === 'cancelBoleto') { raw.receivables.boleto.cGerado = 'N'; return { cCodStatus: '0' }; }
      if (action === 'cancelReceivable') { raw.receivables.status_titulo = 'CANCELADO'; return { codigo_status: '0' }; }
      if (action === 'cancelServiceOrder') { raw['service-orders'].InfoCadastro.cCancelada = 'S'; if (input.cCancelarNfse === 'S') raw.nfse.Cabecalho.cStatusNFSe = 'C'; return { cCodStatus: '0' }; }
      if (action === 'validateServiceOrder') return { cCodStatus: '0' };
      if (action === 'issueServiceOrder') { raw['service-orders'].InfoCadastro.cFaturada = 'S'; return { cCodStatus: '0' }; }
      if (action === 'boleto') return { cCodStatus: '0', cLinkBoleto: 'https://app.omie.com.br/fixture.pdf' };
      throw new Error('Unsupported fixture action: ' + action);
    },
    async download(url, format) { downloads++; if (options.download) return options.download(url, format, state); return Buffer.from('%PDF-1.7 fixture'); },
  };
  const service = createFinanceService({ store, config: options.config || { configured: true, encryptionKey: key, missing: [] }, clientFactory: () => api,
    clock: () => new Date(now), maxSyncPages: options.maxSyncPages || 1 });
  const state = { user, ctx, raw, store, api, service, records, operations, locks, calls, batches,
    setDenied(value = true) { denied = value; }, advance(ms) { now.setTime(now.getTime() + ms); },
    get beginCount() { return beginCount; }, get downloads() { return downloads; } };
  return state;
}
