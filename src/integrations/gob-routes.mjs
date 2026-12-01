import { ApiError } from '../api/validation.mjs';
import { canAccessCompany, canPerform } from '../platform/policy.mjs';
import { visibleIdentity } from '../clients/visibility.mjs';
import { createGobClient } from './gob-client.mjs';
import { gobCatalog, gobFieldLabels, gobPanel, gobSensitiveField } from './gob-catalog.mjs';

const companyPath = /^\/fiscal\/gob\/companies\/(\d{11}|\d{14}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/([a-z][a-z0-9-]{0,70})$/i;
const safeId = /^[a-z\d_-]{1,128}$/i;
const fail = (status, code, message) => { throw new ApiError(status, code, message); };

function filters(req) {
  const query = new URL(req.url, 'http://localhost').searchParams;
  if ([...query.keys()].some(key => !['page', 'limit'].includes(key) || query.getAll(key).length !== 1)) {
    fail(400, 'INVALID_GOB_FILTER', 'Revise os filtros da consulta GOB.');
  }
  const output = {};
  for (const [key, fallback, maximum] of [['page', 1, 10000], ['limit', 25, 100]]) {
    const value = query.get(key) ?? String(fallback);
    if (!/^[1-9]\d*$/.test(value) || Number(value) > maximum) fail(400, 'INVALID_GOB_FILTER', 'Revise os filtros da consulta GOB.');
    output[key] = Number(value);
  }
  return output;
}

function primitive(value) {
  if (typeof value === 'string') return value.slice(0, 2000);
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'boolean') return value;
  if (Array.isArray(value) && value.length <= 100 && value.every(item => ['string', 'number', 'boolean'].includes(typeof item))) {
    return value.map(item => typeof item === 'string' ? item.slice(0, 300) : item);
  }
  return undefined;
}

export function gobRecord(record, entity) {
  if (typeof record.id !== 'string' || !safeId.test(record.id)) fail(502, 'GOB_INVALID_RESPONSE', 'O GOB retornou um registro que não pôde ser conferido.');
  const fields = [];
  for (const [name, label] of Object.entries(gobFieldLabels)) {
    if (gobSensitiveField.test(name) || !Object.hasOwn(record, name)) continue;
    const value = primitive(record[name]);
    if (value !== undefined) fields.push({ label, value });
  }
  return { id: record.id, entity, fields, attachments: [] };
}

export function createGobRouter({ clients, requester = createGobClient(), clock = () => new Date() } = {}) {
  async function readAccount(document) {
    // Matching by the entire tax document prevents mixing headquarters,
    // branches or homonymous companies. Never search by name or CNPJ prefix.
    const result = await requester.query('Account', {
      maxSize: 2, offset: 0, select: ['id', 'name', 'sicCode', 'tipoDaEmpresa', 'createdAt', 'modifiedAt'],
      where: [{ type: 'equals', attribute: 'sicCode', value: document }],
    });
    if (result.list.some(item => item.sicCode !== document || typeof item.id !== 'string' || !safeId.test(item.id))) {
      fail(502, 'GOB_SCOPE_UNVERIFIED', 'O GOB retornou dados sem confirmação do vínculo com esta empresa.');
    }
    if (result.total === 0 && result.list.length === 0) return { status: 'unmatched' };
    if (result.total !== 1 || result.list.length !== 1) return { status: 'ambiguous' };
    return { account: result.list[0] };
  }

  return async ({ req, res, route, user, send }) => {
    if (!canPerform(user, 'fiscal', 'fiscalDocumentsRead')) fail(403, 'FORBIDDEN', 'Sem acesso à consulta fiscal.');
    if (req.method !== 'GET') fail(405, 'GOB_READ_ONLY', 'A integração GOB está disponível apenas para consulta.');
    if (route === '/fiscal/gob/status') {
      if (new URL(req.url, 'http://localhost').search) fail(400, 'INVALID_GOB_FILTER', 'A configuração não recebe filtros.');
      return send(res, 200, { configured: Boolean(requester.configured), source: 'GOB',
        status: requester.configured ? 'configured' : 'not_configured',
        catalog: gobCatalog.map(({ id, label, supported, reason }) => ({ id, label, supported, reason })),
      });
    }
    const match = companyPath.exec(route);
    if (!match) fail(404, 'NOT_FOUND', 'Consulta GOB não encontrada.');
    const [, key, panelId] = match;
    const panel = gobPanel(panelId);
    if (!panel) fail(404, 'NOT_FOUND', 'Consulta GOB não encontrada.');
    const { page, limit } = filters(req);
    if (!visibleIdentity(user, key)) fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    if (/^\d{14}$/.test(key) && !canAccessCompany(user, key)) fail(403, 'FORBIDDEN', 'Sem acesso ao Fiscal desta empresa.');
    const client = await clients.get(key);
    if (!client || client.active === false || !visibleIdentity(user, client.id) || !visibleIdentity(user, client.document || client.cnpj) ||
      !canAccessCompany(user, client.cnpj)) fail(404, 'NOT_FOUND', 'Empresa não encontrada.');
    const document = client.document || client.cnpj || '';
    const payload = {
      configured: Boolean(requester.configured), source: 'GOB', panel: { id: panel.id, label: panel.label },
      company: { id: client.id, name: client.name, document }, queriedAt: clock().toISOString(),
      records: [], total: 0, page, hasMore: false, available: false,
    };
    function unavailable(status, message) { return send(res, 200, { ...payload, status, message }); }
    if (!panel.supported) return unavailable('unsupported', panel.reason);
    if (!requester.configured) return unavailable('not_configured', 'Configure a chave GOB no servidor para habilitar as consultas.');
    if (!/^\d{11}(?:\d{3})?$/.test(document)) {
      return unavailable('unsupported', 'O GOB identifica clientes por CPF ou CNPJ numérico. Este documento ainda não possui vínculo compatível.');
    }
    const found = await readAccount(document);
    if (found.status === 'unmatched') return unavailable('unmatched', 'Não foi encontrado no GOB um cliente com o mesmo CPF ou CNPJ completo.');
    if (found.status === 'ambiguous') return unavailable('ambiguous', 'Há mais de um cadastro no GOB para este documento. Revise o cadastro antes de consultar.');
    const { account } = found;
    if (panel.account) return send(res, 200, { ...payload, status: 'success', available: true,
      records: page === 1 ? [gobRecord(account, 'Account')] : [], total: 1,
      catalog: gobCatalog.filter(item => !item.account).map(({ id, label, supported }) => ({ id, label, supported })),
      message: 'Cadastro localizado pelo CPF ou CNPJ completo. A consulta não comprova regularidade fiscal.',
    });
    const where = [{ type: 'equals', attribute: 'accountId', value: account.id }];
    if (panel.obligation !== undefined) where.push({ type: 'equals', attribute: 'idObrigacao', value: panel.obligation });
    const result = await requester.query(panel.entity, {
      maxSize: limit, offset: (page - 1) * limit, orderBy: 'modifiedAt', order: 'desc', where,
    });
    if (!result.list.length && result.total > 0) {
      return unavailable('unavailable', 'Esta página não retornou registros verificáveis. Volte à primeira página da consulta.');
    }
    // The published API has no entity-specific schemas. accountId is the adapter's
    // scoped foreign-key contract, documented for SituacaoFiscalFederal and
    // validated on every returned row. An ignored/unknown filter fails closed.
    if (result.list.some(item => item.accountId !== account.id ||
      (panel.obligation !== undefined && String(item.idObrigacao) !== String(panel.obligation)))) {
      fail(502, 'GOB_SCOPE_UNVERIFIED', 'O GOB retornou dados sem confirmação do vínculo com esta empresa.');
    }
    return send(res, 200, { ...payload, status: 'success', available: true,
      records: result.list.map(item => gobRecord(item, panel.entity)), total: result.total,
      hasMore: page * limit < result.total,
      message: result.total ? 'Dados consultados no GOB para esta empresa.'
        : 'Nenhum registro foi retornado pelo GOB para esta consulta. Isso não confirma regularidade fiscal.',
    });
  };
}
