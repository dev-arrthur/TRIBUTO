import { ApiError } from '../api/validation.mjs';
import { canPerform } from '../platform/policy.mjs';
import { readFinanceConfig, createFinanceCipher } from './config.mjs';
import { createOmieClient, OmieError } from './omie-client.mjs';
import { FINANCE_ACTIONS, KINDS, uuid, fields, code, document, date, omieDate, safeString, moneyCents,
  pagination, connectionInput, receivableInput, serviceOrderInput, cancellationInput, invalid } from './validation.mjs';
import { assertCustomer, NORMALIZERS, normalizeReceivable, normalizeServiceOrder, normalizeNfse, omieCode,
  omieDocument, invalidResponse, publicRecord, verifyNfseXml } from './mapping.mjs';
import { publicConnection, publicOperation, fingerprintOf } from './store.mjs';
import { receivablePayload, serviceOrderPayload } from './payloads.mjs';

const listSpecs = Object.freeze({
  receivables: { action: 'receivables', key: 'conta_receber_cadastro', filter: code => ({ filtrar_cliente: code, exibir_obs: 'S', apenas_importado_api: 'N' }) },
  'service-orders': { action: 'serviceOrders', key: 'osCadastro', filter: code => ({ filtrar_por_cliente: code, apenas_importado_api: 'N' }) },
  nfse: { action: 'nfse', key: 'nfseEncontradas', modern: true, filter: code => ({ nCodigoCliente: code, cExibirDescricao: 'S' }) },
});
const stateError = message => new ApiError(409, 'FINANCE_INVALID_STATE', message);
const emptyList = (page = 1, pageSize = 50) => ({ items: [], page, pageSize, hasMore: false });
const pageParameters = (page, modern = false, size = 50) => modern ? { nPagina: page, nRegPorPagina: size } : { pagina: page, registros_por_pagina: size };
function pageData(data, key, page, modern = false) {
  const current = Number(data?.[modern ? 'nPagina' : 'pagina']), total = Number(data?.[modern ? 'nTotPaginas' : 'total_de_paginas']);
  const rows = data?.[key];
  if (!Number.isSafeInteger(current) || current !== page || !Number.isSafeInteger(total) || total < 0 || total > 100000
    || !Array.isArray(rows) || rows.length > 100 || (total >= page && !rows.length)) throw invalidResponse();
  return { items: rows, hasMore: total > page, total };
}
function safeCode(error) { return error instanceof ApiError && /^FINANCE_[A-Z_]+$/.test(error.code || '') ? error.code : 'FINANCE_UNAVAILABLE'; }
function permissionsFor(user) { return Object.fromEntries(FINANCE_ACTIONS.map(action => [action, canPerform(user, 'financeiro', action) && (action !== 'financeConnectionsManage' || user.role === 'admin')])); }
function mappingPublic(mapping) { if (!mapping) return null; const { revision, sync, ...value } = mapping; return value; }

export function createFinanceService({ store, config = readFinanceConfig(), clientFactory = createOmieClient,
  maxSyncPages = 3, clock = () => new Date() } = {}) {
  const cipher = config.configured ? createFinanceCipher(config.encryptionKey) : null;
  const syncs = new Map();
  const configured = () => { if (!cipher) throw new ApiError(503, 'FINANCE_NOT_CONFIGURED', 'A integração Omie ainda não foi configurada no servidor.'); };
  const apiFor = connection => { configured(); return clientFactory(cipher.decrypt(connection.credentialsEncrypted, connection.id)); };
  async function checkCurrent(ctx, options) { const current = await store.context(ctx.client.id, options); store.checkSame(ctx, current); return current; }
  async function verifyIssuer(api, connection) {
    const data = await api.call('listCompanies', pageParameters(1));
    const result = pageData(data, 'empresas_cadastro', 1);
    const matches = result.items.filter(row => { try { return omieDocument(row.cnpj) === connection.issuerDocument && row.inativa !== 'S'; } catch { return false; } });
    if (matches.length !== 1) throw new ApiError(409, 'FINANCE_ISSUER_MISMATCH', 'O CNPJ emissor não corresponde à conta Omie. Confira a conexão.');
    return { document: connection.issuerDocument, name: safeString(matches[0].razao_social || matches[0].nome_fantasia, 160) };
  }
  async function remoteScope(ctx, api) {
    await verifyIssuer(api, ctx.connection);
    return assertCustomer(await api.call('customer', { codigo_cliente_omie: ctx.customerCode }), ctx);
  }
  async function fetchRecord(ctx, api, kind, externalId, integrationCode) {
    let raw;
    if (kind === 'receivables') raw = await api.call('receivable', externalId ? { codigo_lancamento_omie: Number(externalId) } : { codigo_lancamento_integracao: integrationCode });
    else if (kind === 'service-orders') raw = await api.call('serviceOrder', externalId ? { nCodOS: Number(externalId) } : { cCodIntOS: integrationCode });
    else {
      const response = await api.call('nfse', { ...pageParameters(1, true), nCodNF: Number(externalId), nCodigoCliente: ctx.customerCode, cExibirDescricao: 'S' });
      const result = pageData(response, 'nfseEncontradas', 1, true);
      if (result.items.length !== 1 || result.hasMore) throw invalidResponse();
      raw = result.items[0];
    }
    const record = NORMALIZERS[kind](raw, ctx);
    if (externalId && record.externalId !== String(externalId)) throw invalidResponse();
    if (integrationCode && record.data.integrationCode !== integrationCode) throw invalidResponse();
    return { raw, record };
  }
  function snapshotResponse(result, { portal = false } = {}) {
    const { ctx, lists, summary } = result;
    const list = kind => ({ ...lists[kind], items: lists[kind].items.map(record => publicRecord(record, { portal })) });
    return { status: ctx.eligible === false ? 'not_applicable' : !config.configured ? 'not_configured' : !ctx.mapping ? 'unmapped' : 'ready',
      ...(portal ? {} : { client: { id: ctx.client.id, name: ctx.client.name, document: ctx.document }, mapping: mappingPublic(ctx.mapping),
        connection: ctx.connection ? { id: ctx.connection.id, name: ctx.connection.name, allowWrites: ctx.connection.allowWrites, mode: ctx.connection.mode } : null,
        summary, serviceOrders: list('service-orders'), permissions: permissionsFor(ctx.actor) }),
      receivables: list('receivables'), nfse: list('nfse'), sync: { lastSyncAt: ctx.mapping?.sync?.lastSyncAt ?? null,
        lastAttemptAt: ctx.mapping?.sync?.lastAttemptAt ?? null, lastError: ctx.mapping?.sync?.lastError ?? null,
        partial: Boolean(ctx.mapping?.sync?.partial), progress: ctx.mapping?.sync?.cursors ?? {} },
    };
  }
  async function dashboard(clientId, user) { return snapshotResponse(await store.snapshot(uuid(clientId), { user }, { page: 1, pageSize: 50 })); }
  async function sync(clientId, user) {
    configured();
    const ctx = await store.context(uuid(clientId), { user, action: 'financeSync' });
    const key = ctx.client.id + ':' + ctx.mapping.revision;
    if (syncs.has(key)) { await syncs.get(key); return dashboard(clientId, user); }
    const work = (async () => {
      const api = apiFor(ctx.connection);
      const running = await store.beginSync(ctx, user);
      const result = { startedAt: clock(), errorCode: null, leaseToken: running.mapping.sync.lease.token };
      try {
        await remoteScope(running, api);
        for (const kind of KINDS) {
          const cursor = running.mapping.sync.cursors[kind];
          if (cursor.complete) continue;
          const spec = listSpecs[kind], batch = { items: [], complete: false, nextPage: cursor.page }; result[kind] = batch;
          const seen = new Set();
          for (let page = cursor.page; page < cursor.page + maxSyncPages; page++) {
            let pageResult;
            try { pageResult = pageData(await api.call(spec.action, { ...pageParameters(page, spec.modern), ...spec.filter(ctx.customerCode) }), spec.key, page, spec.modern); }
            catch (error) { if (error.code === 'FINANCE_OMIE_EMPTY' && page === 1) { batch.complete = true; break; } throw error; }
            const pageRecords = [];
            for (const raw of pageResult.items) {
              const record = NORMALIZERS[kind](raw, ctx);
              if (seen.has(record.externalId)) throw invalidResponse(); seen.add(record.externalId); pageRecords.push(record);
            }
            batch.items.push(...pageRecords); batch.nextPage = page + 1;
            if (!pageResult.hasMore) { batch.complete = true; break; }
          }
        }
      } catch (error) { result.errorCode = safeCode(error); }
      await store.saveSync(running, { user, action: 'financeSync' }, result);
    })();
    syncs.set(key, work);
    try { await work; } finally { syncs.delete(key); }
    return dashboard(clientId, user);
  }
  async function list(clientId, kind, user, params = {}) {
    if (!KINDS.includes(kind)) throw invalid();
    const { page } = pagination(params), result = await store.listRecords(uuid(clientId), kind, { user }, { page, pageSize: 50 });
    return { items: result.items.map(record => publicRecord(record)), page, pageSize: 50, hasMore: result.hasMore };
  }
  async function detail(clientId, kind, id, user) {
    configured();
    const { ctx, record } = await store.getRecord(uuid(clientId), kind, uuid(id), { user });
    const api = apiFor(ctx.connection); await remoteScope(ctx, api);
    const fresh = await fetchRecord(ctx, api, kind, record.externalId);
    return { item: publicRecord(await store.refreshRecord(ctx, { user }, fresh.record)) };
  }
  async function testConnection(id, user) {
    configured(); const connection = await store.connectionFor(user, uuid(id)), company = await verifyIssuer(apiFor(connection), connection);
    return { connection: await store.markConnectionTested(user, connection, company) };
  }
  async function customers(id, user, params = {}) {
    const { page, search } = pagination(params), connection = await store.connectionFor(user, uuid(id)), api = apiFor(connection);
    const clean = search.replace(/[.\/\-\s]/g, '').toUpperCase();
    const filter = search ? /^[A-Z0-9]{12}\d{2}$/.test(clean) ? { cnpj_cpf: clean } : /^\d+$/.test(search) ? { codigo_cliente_omie: code(search) } : { razao_social: search } : {};
    let data;
    try { data = await api.call('customers', { ...pageParameters(page), clientesFiltro: { inativo: 'N', ...filter }, apenas_importado_api: 'N' }); }
    catch (error) { if (error.code === 'FINANCE_OMIE_EMPTY') { await store.connectionFor(user, connection.id); return emptyList(page); } throw error; }
    const result = pageData(data, 'clientes_cadastro', page);
    const items = result.items.flatMap(row => { try { return [{ code: omieCode(row.codigo_cliente_omie), name: safeString(row.razao_social || row.nome_fantasia, 160), document: omieDocument(row.cnpj_cpf) }]; } catch { return []; } });
    await store.connectionFor(user, connection.id); return { items, page, pageSize: 50, hasMore: result.hasMore };
  }
  async function saveMapping(clientId, user, input) {
    fields(input, ['connectionId', 'customerCode']); const connection = await store.connectionFor(user, uuid(input.connectionId));
    const base = await store.context(uuid(clientId), { user, action: 'financeConnectionsManage', mappingOnly: true });
    if (!connection.active || connection.testedVersion !== connection.credentialVersion) throw stateError('Ative e teste a conexão antes de vincular a empresa.');
    const customerCode = code(input.customerCode), api = apiFor(connection);
    await verifyIssuer(api, connection);
    const customer = assertCustomer(await api.call('customer', { codigo_cliente_omie: customerCode }), { customerCode, document: base.document });
    return { mapping: mappingPublic(await store.saveMapping(user, clientId, connection, customer)) };
  }
  async function catalogs({ clientId, connectionId, user, page = 1 }) {
    pagination({ page });
    const ctx = clientId ? await store.context(uuid(clientId), { user }) : null;
    const connection = ctx?.connection || await store.connectionFor(user, uuid(connectionId));
    const api = apiFor(connection), output = { accounts: [], categories: [], services: [], stages: [], paymentTerms: [], page, hasMore: false };
    const specs = [ ['accounts', 'ListarContasCorrentes'], ['categories', 'categoria_cadastro'], ['services', 'cadastros', true], ['stages', 'cadastros'], ['paymentTerms', 'cadastros'] ];
    for (const [kind, key, modern] of specs) {
      let result;
      try { result = pageData(await api.call(kind, { ...pageParameters(page, modern), ...(kind === 'categories' ? { filtrar_apenas_ativo: 'S' } : {}), ...(kind === 'services' ? { inativo: 'N' } : {}) }), key, page, modern); }
      catch (error) { if (error.code === 'FINANCE_OMIE_EMPTY') continue; throw error; }
      output.hasMore ||= result.hasMore;
      output[kind] = result.items.flatMap(row => {
        if (kind === 'accounts') return row.inativo === 'S' ? [] : [{ code: omieCode(row.nCodCC), name: safeString(row.descricao, 120) }];
        if (kind === 'categories') return row.conta_inativa === 'S' || row.totalizadora === 'S' || row.conta_receita !== 'S' ? [] : [{ code: safeString(row.codigo, 20), name: safeString(row.descricao, 120) }];
        if (kind === 'services') return row.cabecalho?.inativo === 'S' || row.viaUnica?.cUtilizaViaUnica === 'S' ? [] : [{ code: omieCode(row.intListar?.nCodServ), name: safeString(row.cabecalho?.cDescricao, 160), unitAmountCents: moneyCents(row.cabecalho?.nPrecoUnit) }];
        if (kind === 'stages') return (row.etapas || []).filter(item => item.cInativo !== 'S').map(item => ({ code: safeString(item.cCodigo, 2), name: safeString(item.cDescricao, 120), operation: safeString(row.cCodOperacao, 2) }));
        return row.nCodigo === '999' ? [] : [{ code: safeString(row.nCodigo, 3), name: safeString(row.cDescricao, 120) }];
      });
    }
    if (ctx) await checkCurrent(ctx, { user }); else await store.connectionFor(user, connection.id);
    return output;
  }
  async function validateAccounting(api, input) {
    if (input.accountCode) { const value = await api.call('account', { nCodCC: input.accountCode }); if (omieCode(value.nCodCC) !== input.accountCode || value.inativo === 'S') throw stateError('Selecione uma conta corrente ativa no Omie.'); }
    if (input.categoryCode) { const value = await api.call('category', { codigo: input.categoryCode }); if (value.codigo !== input.categoryCode || value.conta_inativa === 'S' || value.totalizadora === 'S' || value.conta_receita !== 'S') throw stateError('Selecione uma categoria ativa de receita no Omie.'); }
    if (input.items) for (const item of input.items) {
      const value = await api.call('service', { nCodServ: item.serviceCode });
      if (omieCode(value.intListar?.nCodServ) !== item.serviceCode || value.cabecalho?.inativo === 'S' || value.viaUnica?.cUtilizaViaUnica === 'S') throw stateError('Selecione serviços ativos configurados para NFS-e no Omie.');
    }
    if (input.paymentTermsCode) {
      let found = false;
      for (let page = 1; page <= 10; page++) {
        const result = pageData(await api.call('paymentTerms', pageParameters(page)), 'cadastros', page);
        found = result.items.some(row => String(row.nCodigo) === input.paymentTermsCode);
        if (found || !result.hasMore) break;
      }
      if (!found) throw stateError('A condição de pagamento não foi encontrada na Omie.');
    }
  }
  const actionMap = Object.freeze({
    'receivables:create': 'financeReceivableCreate', 'receivables:edit': 'financeReceivableEdit', 'receivables:cancel': 'financeReceivableCancel',
    'receivables:generate': 'financeBoletoGenerate', 'receivables:extend': 'financeBoletoEdit', 'receivables:cancel-boleto': 'financeBoletoCancel',
    'service-orders:create': 'financeServiceOrderCreate', 'service-orders:edit': 'financeServiceOrderEdit', 'service-orders:cancel': 'financeServiceOrderCancel',
    'service-orders:issue': 'financeNfseIssue', 'nfse:cancel': 'financeNfseCancel',
  });
  function mutationInput(kind, intent, input) {
    if (intent === 'create' || intent === 'edit') return kind === 'receivables' ? receivableInput(input, intent === 'edit') : serviceOrderInput(input, intent === 'edit');
    if (intent === 'cancel' || intent === 'cancel-boleto') return cancellationInput(input);
    if (intent === 'extend') { fields(input, ['dueDate']); return { dueDate: date(input.dueDate) }; }
    if (intent === 'issue') { fields(input, ['confirm']); if (input.confirm !== true) throw invalid('Confirme a emissão desta NFS-e.'); return { confirm: true }; }
    fields(input, []); return {};
  }
  async function safeOrderStatus(ctx, api, externalId) {
    const status = await api.call('serviceOrderStatus', { nCodOS: Number(externalId) });
    if (omieCode(status.nCodOS) !== Number(externalId)) throw invalidResponse();
    if (status.ListaRpsNfse != null && !Array.isArray(status.ListaRpsNfse)) throw invalidResponse();
    for (const rps of status.ListaRpsNfse || []) if (rps.cCNPJ && omieDocument(rps.cCNPJ) !== ctx.issuerDocument) throw invalidResponse();
    return status;
  }
  function hasInvoiceActivity(status) {
    return status.cFaturada === 'S' || (status.ListaRpsNfse || []).some(row => ['001', '002', '004'].includes(row.cStatusRps) || ['001', '002', '004'].includes(row.cStatusLote));
  }
  async function planMutation(ctx, api, operation, kind, intent, input, cached) {
    if (intent === 'create') {
      await validateAccounting(api, input);
      return { method: kind === 'receivables' ? 'createReceivable' : 'createServiceOrder',
        payload: (kind === 'receivables' ? receivablePayload : serviceOrderPayload)(input, ctx, { integrationCode: operation.integrationCode }) };
    }
    const { raw, record } = await fetchRecord(ctx, api, kind, cached.externalId);
    if (kind === 'receivables') {
      if (record.data.status !== 'aberto' || record.data.partiallyPaid || record.data.blocked) throw stateError('A cobrança precisa estar em aberto, sem recebimento parcial e sem bloqueio.');
      if (intent === 'edit') {
        if (record.data.boletoAvailable) throw stateError('A cobrança já possui boleto. Use Prorrogar para alterar o vencimento ou cancele o boleto antes de editar a cobrança.');
        await validateAccounting(api, input);
        return { method: 'editReceivable', payload: receivablePayload(input, ctx, { externalId: record.externalId }) };
      }
      if (intent === 'cancel') {
        if (record.data.boletoAvailable) throw stateError('Cancele o boleto vinculado antes de cancelar a cobrança.');
        return { method: 'cancelReceivable', payload: { chave_lancamento: Number(record.externalId) } };
      }
      if (intent === 'generate' && record.data.boletoAvailable) throw stateError('Esta cobrança já possui boleto. Use a opção de baixar o documento.');
      if (intent !== 'generate' && !record.data.boletoAvailable) throw stateError('Esta cobrança não possui boleto ativo.');
      return { method: { generate: 'generateBoleto', extend: 'extendBoleto', 'cancel-boleto': 'cancelBoleto' }[intent],
        payload: { nCodTitulo: Number(record.externalId), ...(intent === 'extend' ? { dDtVenc: omieDate(input.dueDate) } : {}) } };
    }
    if (kind === 'nfse') {
      if (record.data.status !== 'emitida' || !record.data.serviceOrderCode) throw stateError('Somente uma NFS-e emitida e vinculada a uma ordem de serviço pode ser cancelada por aqui.');
      await fetchRecord(ctx, api, 'service-orders', record.data.serviceOrderCode);
      return { method: 'cancelServiceOrder', payload: { nCodOS: Number(record.data.serviceOrderCode), cCancelarNfse: 'S' } };
    }
    if (record.data.status !== 'aberta') throw stateError('A ordem de serviço precisa estar aberta para esta operação. Para notas emitidas, use o cancelamento de NFS-e.');
    const status = await safeOrderStatus(ctx, api, record.externalId);
    if (hasInvoiceActivity(status)) throw stateError('Já há uma emissão em andamento ou concluída para esta ordem de serviço. Consulte o resultado.');
    if (intent === 'edit') {
      await validateAccounting(api, input);
      if (input.items && (raw.ServicosPrestados || []).some(item => !item.nIdItem)) throw stateError('Os itens desta ordem não possuem identificadores para edição segura. Ajuste os serviços no Omie.');
      return { method: 'editServiceOrder', payload: serviceOrderPayload(input, ctx, { externalId: record.externalId, current: raw }) };
    }
    if (intent === 'cancel') return { method: 'cancelServiceOrder', payload: { nCodOS: Number(record.externalId), cCancelarNfse: 'N' } };
    if (Object.entries(raw.Email || {}).some(([key, value]) => ['cEnvLink', 'cEnvBoleto', 'cEnvPix', 'cEnvRecibo', 'cEnvViaUnica'].includes(key) && value === 'S')) {
      throw stateError('Esta OS tem envio automático por e-mail ou outro tipo de documento habilitado. Desative essas opções no Omie antes de emitir a NFS-e por aqui.');
    }
    if (!Array.isArray(raw.Parcelas) || !raw.Parcelas.length || raw.Parcelas.some(parcel => parcel.nao_gerar_boleto !== 'S')) {
      if (!canPerform(ctx.actor, 'financeiro', 'financeBoletoGenerate')) throw new ApiError(403, 'FINANCE_BOLETO_PERMISSION_REQUIRED', 'Esta OS pode gerar boletos automaticamente e exige também a permissão de gerar boletos.');
    }
    await api.call('validateServiceOrder', { nCodOS: Number(record.externalId) });
    return { method: 'issueServiceOrder', payload: { nCodOS: Number(record.externalId) } };
  }
  function operationResponse(operation) {
    if (operation.status === 'succeeded') return { operation: publicOperation(operation), ...operation.result };
    const code = operation.status === 'failed' ? 'FINANCE_OPERATION_FAILED' : operation.status === 'pending' ? 'FINANCE_OPERATION_PENDING' : 'FINANCE_OPERATION_UNKNOWN';
    const error = new ApiError(409, code, operation.status === 'failed' ? 'A operação anterior não foi concluída. Confira a situação antes de criar outra solicitação.'
      : 'A operação precisa de conciliação. Consulte o resultado antes de emitir outra solicitação; nenhuma emissão será repetida automaticamente.');
    error.operation = publicOperation(operation); throw error;
  }
  async function mutate(clientId, kind, intent, id, user, body, idempotencyKey) {
    configured(); const action = actionMap[kind + ':' + intent]; if (!action) throw invalid();
    const input = mutationInput(kind, intent, body); uuid(idempotencyKey);
    const { ctx, record: cached } = id ? await store.getRecord(uuid(clientId), kind, uuid(id), { user, action }) : { ctx: await store.context(uuid(clientId), { user, action }), record: null };
    const resourceKey = cached ? (kind === 'nfse' ? 'os:' + (cached.data.serviceOrderCode || 'nfse:' + cached.externalId) : kind === 'service-orders' ? 'os:' + cached.externalId : 'receivable:' + cached.externalId)
      : ctx.client.id + ':create:' + kind + ':' + fingerprintOf(input);
    const api = apiFor(ctx.connection);
    const started = await store.beginOperation(ctx, user, { action, kind, recordId: id || null, externalId: cached?.externalId || null, resourceKey, input, idempotencyKey });
    if (started.replay) return operationResponse(started.operation);
    const operation = started.operation; let dispatched = false, accepted = false;
    try {
      await remoteScope(ctx, api);
      const plan = await planMutation(started.ctx, api, operation, kind, intent, input, cached);
      // Recheck the extra automatic-boleto permission immediately before dispatch as well.
      const current = await checkCurrent(ctx, { user, action });
      if (intent === 'issue' && !canPerform(current.actor, 'financeiro', 'financeBoletoGenerate') && canPerform(started.ctx.actor, 'financeiro', 'financeBoletoGenerate')) throw new ApiError(403, 'FINANCE_FORBIDDEN', 'As permissões financeiras mudaram. Atualize o painel.');
      await store.markDispatched(ctx, user, operation); dispatched = true;
      const response = await api.call(plan.method, plan.payload); accepted = true;
      const externalId = cached?.externalId || (kind === 'receivables' ? response.codigo_lancamento_omie : response.nCodOS);
      const fresh = await fetchRecord(ctx, api, kind, externalId ? String(omieCode(externalId)) : null, cached ? null : operation.integrationCode);
      // An accepted request may still be processing. Keep the durable resource lock until
      // a fresh read confirms its effect, using the same rules as manual reconciliation.
      if (!await confirmsMutation(ctx, api, operation, fresh.record)) throw new ApiError(409, 'FINANCE_RESULT_UNCONFIRMED', 'A Omie aceitou a solicitação, mas o resultado ainda precisa de conciliação.');
      const outcome = await store.finishOperation(operation, { status: 'succeeded', record: fresh.record, result: { accepted: true } });
      await checkCurrent(ctx, { user, action });
      return operationResponse(outcome);
    } catch (error) {
      const ambiguous = accepted || (dispatched && (error.ambiguous !== false || !(error instanceof OmieError)));
      const outcome = await store.finishOperation(operation, { status: ambiguous ? 'unknown' : 'failed', errorCode: safeCode(error), result: accepted ? { accepted: true } : null });
      await checkCurrent(ctx, { user, action });
      if (ambiguous) return operationResponse(outcome);
      throw error instanceof ApiError ? error : new ApiError(503, 'FINANCE_UNAVAILABLE', 'A operação não pôde ser concluída. Tente novamente mais tarde.');
    }
  }
  async function validateOrder(clientId, id, user) {
    const { ctx, record } = await store.getRecord(uuid(clientId), 'service-orders', uuid(id), { user });
    const api = apiFor(ctx.connection); await remoteScope(ctx, api);
    const fresh = await fetchRecord(ctx, api, 'service-orders', record.externalId);
    if (fresh.record.data.status !== 'aberta') throw stateError('A validação exige uma ordem de serviço aberta.');
    await api.call('validateServiceOrder', { nCodOS: Number(record.externalId) });
    await checkCurrent(ctx, { user }); return { valid: true, message: 'A Omie validou a ordem de serviço. A emissão depende das regras da prefeitura e da conta emissora.' };
  }
  function matchesEdit(input, fresh) {
    return Object.entries(input).every(([key, value]) => {
      if (key !== 'items') return fresh.data[key] === value;
      return fresh.data.items?.length === value.length && value.every((item, index) => {
        const actual = fresh.data.items[index];
        return item.serviceCode === actual.serviceCode && item.quantity === actual.quantity && item.unitAmountCents === actual.unitAmountCents
          && (!item.description || item.description === actual.description);
      });
    });
  }
  async function confirmsMutation(ctx, api, operation, fresh) {
    const state = fresh.data;
    if (['financeReceivableCreate', 'financeServiceOrderCreate'].includes(operation.action)) return state.integrationCode === operation.integrationCode;
    if (['financeReceivableEdit', 'financeServiceOrderEdit'].includes(operation.action)) return matchesEdit(operation.request, fresh);
    if (['financeReceivableCancel', 'financeServiceOrderCancel', 'financeNfseCancel'].includes(operation.action)) return ['cancelado', 'cancelada'].includes(state.status);
    if (operation.action === 'financeBoletoGenerate') return state.boletoAvailable === true;
    if (operation.action === 'financeBoletoCancel') return state.boletoAvailable === false;
    if (operation.action === 'financeBoletoEdit') return state.boletoAvailable === true && state.dueDate === operation.request.dueDate;
    if (operation.action === 'financeNfseIssue') return state.status === 'faturada' || hasInvoiceActivity(await safeOrderStatus(ctx, api, fresh.externalId));
    return false;
  }
  async function reconcile(clientId, id, user) {
    const authorized = await store.context(uuid(clientId), { user, action: 'financeSync' });
    const { ctx, operation } = await store.operation(clientId, uuid(id), user); store.checkSame(authorized, ctx);
    if (['succeeded', 'failed'].includes(operation.status)) return { operation: publicOperation(operation), ...operation.result };
    if (operation.status === 'pending' && clock().getTime() - new Date(operation.updatedAt).getTime() < 120_000) throw new ApiError(409, 'FINANCE_OPERATION_PENDING', 'A operação ainda está sendo processada. Aguarde antes de conciliar.');
    if (!operation.dispatched) {
      const outcome = await store.finishOperation(operation, { status: 'failed', errorCode: 'FINANCE_NOT_DISPATCHED', expectedDispatched: false });
      await checkCurrent(ctx, { user, action: 'financeSync' }); return { operation: publicOperation(outcome) };
    }
    const api = apiFor(ctx.connection); await remoteScope(ctx, api);
    let fresh, confirmed = false;
    try {
      fresh = await fetchRecord(ctx, api, operation.kind, operation.externalId, operation.externalId ? null : operation.integrationCode);
      confirmed = await confirmsMutation(ctx, api, operation, fresh.record);
    } catch (error) { if (error.code !== 'FINANCE_OMIE_NOT_FOUND') throw error; }
    const outcome = await store.finishOperation(operation, { status: confirmed ? 'succeeded' : 'unknown',
      errorCode: confirmed ? null : 'FINANCE_RESULT_UNCONFIRMED', record: confirmed ? fresh.record : null,
      result: confirmed ? { reconciled: true, accepted: true } : operation.result?.accepted ? { accepted: true } : null });
    await checkCurrent(ctx, { user, action: 'financeSync' });
    return { operation: publicOperation(outcome), ...outcome.result };
  }
  async function documentFile(clientId, kind, id, format, options) {
    if (!KINDS.includes(kind) || !['pdf', 'xml'].includes(format) || (kind !== 'nfse' && format !== 'pdf')) throw invalid();
    const { ctx, record } = await store.getRecord(uuid(clientId), kind, uuid(id), options);
    const api = apiFor(ctx.connection); await remoteScope(ctx, api);
    const fresh = await fetchRecord(ctx, api, kind, record.externalId);
    let bytes;
    if (kind === 'receivables') {
      if (!fresh.record.data.boletoAvailable) throw stateError('Não há boleto disponível para esta cobrança.');
      const data = await api.call('boleto', { nCodTitulo: Number(record.externalId) });
      bytes = await api.download(data.cLinkBoleto, 'pdf');
    } else if (kind === 'service-orders') {
      const data = await api.call('serviceOrderDocument', { nIdOs: Number(record.externalId) });
      if (data.cNumOs && String(data.cNumOs) !== fresh.record.data.number) throw invalidResponse();
      bytes = await api.download(data.cPdfOs, 'pdf');
    } else {
      if (fresh.record.data.status === 'processando') throw stateError('A NFS-e ainda está sendo processada. Atualize os dados em alguns instantes.');
      const data = await api.call('nfseDocuments', { nIdNf: Number(record.externalId) });
      if (String(data.cNumNFSe) !== fresh.record.data.number) throw invalidResponse();
      if (format === 'pdf') bytes = await api.download(data.cPdfNFSe, 'pdf');
      else {
        if (typeof data.cXmlNFSe !== 'string' || !data.cXmlNFSe) throw invalidResponse();
        const xml = /^https:\/\//i.test(data.cXmlNFSe) ? await api.download(data.cXmlNFSe, 'xml') : Buffer.from(data.cXmlNFSe, 'utf8');
        bytes = verifyNfseXml(xml, ctx.document);
      }
    }
    await checkCurrent(ctx, options);
    return { bytes, mimeType: format === 'pdf' ? 'application/pdf' : 'application/xml', fileName: (kind === 'receivables' ? 'boleto' : kind === 'nfse' ? 'nfse' : 'ordem-servico') + '-' + record.id + '.' + format };
  }
  async function portalBilling(clientId, { page = 1, pageSize = 50, authorize } = {}) {
    return snapshotResponse(await store.snapshot(uuid(clientId), { portal: true, authorize }, { page, pageSize }), { portal: true });
  }
  async function portalList(clientId, kind, page = 1, { authorize } = {}) {
    if (!['receivables', 'nfse'].includes(kind)) throw invalid();
    pagination({ page });
    const result = await store.listRecords(uuid(clientId), kind, { portal: true, authorize }, { page, pageSize: 50 });
    return { status: result.ctx.eligible === false ? 'not_applicable' : !config.configured ? 'not_configured' : !result.ctx.mapping ? 'unmapped' : 'ready', items: result.items.map(record => publicRecord(record, { portal: true })), page, pageSize: 50, hasMore: result.hasMore };
  }
  return Object.freeze({
    async status(user) { const permissions = await store.permissions(user); return { status: config.configured ? 'ready' : 'not_configured', configured: config.configured,
      missing: [...config.missing], invalidConfiguration: Boolean(config.invalid), permissions, canManageConnections: permissions.financeConnectionsManage }; },
    async listConnections(user) { return { items: await store.listConnections(user) }; },
    async createConnection(user, input) { configured(); return { connection: await store.saveConnection(user, connectionInput(input), { cipher, create: true }) }; },
    async updateConnection(id, user, input) { configured(); return { connection: await store.saveConnection(user, connectionInput(input, true), { id: uuid(id), cipher }) }; },
    testConnection, customers, catalogs,
    async clients(user, params) { return store.listClients(user, pagination(params)); },
    async mapping(clientId, user) { const ctx = await store.context(uuid(clientId), { user, mappingOnly: true }); return { mapping: mappingPublic(ctx.mapping) }; },
    saveMapping, dashboard, sync, list, detail, mutate, validateOrder,
    operations: (clientId, user, params = {}) => store.operations(uuid(clientId), user, pagination(params).page), reconcile,
    document: (clientId, kind, id, format, user) => documentFile(clientId, kind, id, format, { user }),
    portalBilling, portalList,
    portalDocument: (clientId, kind, id, format, { authorize } = {}) => documentFile(clientId, kind, id, format, { portal: true, authorize }),
  });
}
