import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { ApiError } from '../api/validation.mjs';
import { code, document, isoDate, moneyCents, safeString } from './validation.mjs';

export const invalidResponse = () => new ApiError(502, 'FINANCE_OMIE_RESPONSE', 'Os dados da Omie não puderam ser conferidos. O último resultado válido foi preservado.');
const wrongCompany = () => new ApiError(409, 'FINANCE_COMPANY_MISMATCH', 'O registro Omie não pertence à empresa vinculada. Confira o vínculo antes de continuar.');
const normalizeStatus = value => safeString(value, 100).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
export function omieCode(value) { try { return code(value); } catch { throw invalidResponse(); } }
export function omieDocument(value) { try { return document(value); } catch { throw invalidResponse(); } }
const cents = value => { const result = moneyCents(value); if (result == null) throw invalidResponse(); return result; };
export function assertCustomer(raw, scope) {
  if (omieCode(raw?.codigo_cliente_omie) !== scope.customerCode || omieDocument(raw.cnpj_cpf) !== scope.document || raw.inativo === 'S') throw wrongCompany();
  return { code: scope.customerCode, document: scope.document, name: safeString(raw.razao_social || raw.nome_fantasia, 160) };
}
export function normalizeReceivable(raw, scope) {
  if (omieCode(raw?.codigo_cliente_fornecedor) !== scope.customerCode) throw wrongCompany();
  const value = normalizeStatus(raw.status_titulo);
  const status = value === 'CANCELADO' ? 'cancelado' : value === 'RECEBIDO' ? 'pago'
    : ['PAGTO PARCIAL', 'VENCE HOJE', 'A VENCER', 'ATRASADO', 'EM ABERTO'].includes(value) ? 'aberto' : null;
  if (!status) throw invalidResponse();
  const amountCents = cents(raw.valor_documento);
  return { kind: 'receivables', externalId: String(omieCode(raw.codigo_lancamento_omie)), customerCode: scope.customerCode,
    document: scope.document, issuerDocument: scope.issuerDocument,
    data: { origin: 'omie', title: safeString(raw.numero_documento ? 'Cobrança ' + raw.numero_documento : raw.observacao || 'Cobrança Omie', 160),
      description: safeString(raw.observacao), amountCents, totalCents: amountCents, status, providerStatus: value,
      dueDate: isoDate(raw.data_vencimento), expectedDate: isoDate(raw.data_previsao), createdAt: isoDate(raw.data_emissao || raw.info?.dInc),
      documentNumber: safeString(raw.numero_documento, 20), categoryCode: safeString(raw.codigo_categoria, 20),
      accountCode: Number.isSafeInteger(Number(raw.id_conta_corrente)) ? Number(raw.id_conta_corrente) : null,
      integrationCode: safeString(raw.codigo_lancamento_integracao, 60),
      boletoAvailable: raw.boleto?.cGerado === 'S' && status !== 'cancelado',
      digitableLine: status === 'aberto' && value !== 'PAGTO PARCIAL' ? safeString(raw.codigo_barras_ficha_compensacao, 70).replace(/[^\d]/g, '') : '',
      partiallyPaid: value === 'PAGTO PARCIAL', blocked: raw.bloqueado === 'S',
      serviceOrderCode: raw.nCodOS ? String(omieCode(raw.nCodOS)) : null,
      editable: status === 'aberto' && value !== 'PAGTO PARCIAL' && raw.bloqueado !== 'S' && raw.boleto?.cGerado !== 'S',
      canDownloadPdf: raw.boleto?.cGerado === 'S' && status !== 'cancelado', canDownloadXml: false,
    } };
}
export function normalizeServiceOrder(raw, scope) {
  const header = raw?.Cabecalho, info = raw?.InfoCadastro, extra = raw?.InformacoesAdicionais || {};
  if (omieCode(header?.nCodCli) !== scope.customerCode) throw wrongCompany();
  if (!['S', 'N'].includes(info?.cCancelada) || !['S', 'N'].includes(info?.cFaturada)) throw invalidResponse();
  if (!Array.isArray(raw.ServicosPrestados) || raw.ServicosPrestados.length > 200) throw invalidResponse();
  const items = raw.ServicosPrestados.map(item => ({
    serviceCode: item.nCodServico ? omieCode(item.nCodServico) : null, itemId: item.nIdItem ? omieCode(item.nIdItem) : null,
    description: safeString(item.cDescServ), quantity: Number(item.nQtde) || 0, unitAmountCents: cents(item.nValUnit),
  }));
  const total = items.reduce((sum, item) => sum + Math.round(item.quantity * item.unitAmountCents), 0);
  if (!Number.isSafeInteger(total) || total < 0) throw invalidResponse();
  const status = info.cCancelada === 'S' ? 'cancelada' : info.cFaturada === 'S' ? 'faturada' : 'aberta';
  return { kind: 'service-orders', externalId: String(omieCode(header.nCodOS)), customerCode: scope.customerCode,
    document: scope.document, issuerDocument: scope.issuerDocument,
    data: { origin: 'omie', title: 'OS ' + safeString(header.cNumOS || header.nCodOS, 30), number: safeString(header.cNumOS, 15),
      description: safeString(extra.cDadosAdicNF || items[0]?.description), amountCents: total, status, items,
      expectedDate: isoDate(header.dDtPrevisao), createdAt: isoDate(info.dDtInc), issuedAt: isoDate(info.dDtFat),
      categoryCode: safeString(extra.cCodCateg, 20), accountCode: Number(extra.nCodCC) || null,
      paymentTermsCode: safeString(header.cCodParc, 3), stage: safeString(header.cEtapa, 2), environment: ['H', 'P'].includes(info.cAmbiente) ? info.cAmbiente : null,
      integrationCode: safeString(header.cCodIntOS, 60), editable: status === 'aberta',
      canDownloadPdf: true, canDownloadXml: false,
    } };
}
export function normalizeNfse(raw, scope) {
  const header = raw?.Cabecalho;
  if (omieCode(header?.nCodigoCliente) !== scope.customerCode || omieDocument(header.cCNPJDestinatario) !== scope.document
    || omieDocument(header.cCNPJEmissor) !== scope.issuerDocument) throw wrongCompany();
  const status = { F: 'emitida', C: 'cancelada', N: 'processando' }[header.cStatusNFSe];
  if (!status) throw invalidResponse();
  return { kind: 'nfse', externalId: String(omieCode(header.nCodNF)), customerCode: scope.customerCode,
    document: scope.document, issuerDocument: scope.issuerDocument,
    data: { origin: 'omie', number: safeString(header.nNumeroNFSe, 20), title: 'NFS-e ' + safeString(header.nNumeroNFSe, 20),
      amountCents: cents(header.nValorNFSe), status, description: safeString(raw.ListaServicos?.[0]?.cDescricao || raw.Servicos?.cDescricao || raw.ListaServicos?.[0]?.cDescServ),
      issuedAt: isoDate(raw.Emissao?.cDataEmissao), createdAt: isoDate(raw.Inclusao?.cDataInclusao),
      serviceOrderCode: raw.OrdemServico?.nCodigoOS ? String(omieCode(raw.OrdemServico.nCodigoOS)) : null,
      environment: ['H', 'P'].includes(header.cAmbienteNFSe) ? header.cAmbienteNFSe : null,
      canDownloadPdf: status !== 'processando', canDownloadXml: status !== 'processando',
    } };
}
export const NORMALIZERS = Object.freeze({ receivables: normalizeReceivable, 'service-orders': normalizeServiceOrder, nfse: normalizeNfse });

/** XML content must name the mapped recipient, not merely contain its digits somewhere. */
export function verifyNfseXml(bytes, expectedDocument) {
  const xml = Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes);
  if (Buffer.byteLength(xml) > 15 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml) !== true) throw invalidResponse();
  let tree; try { tree = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false }).parse(xml); } catch { throw invalidResponse(); }
  const recipients = [];
  const visit = (node, path = [], depth = 0) => {
    if (depth > 80) throw invalidResponse();
    if (Array.isArray(node)) { for (const value of node) visit(value, path, depth + 1); return; }
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      const next = [...path, key.toLowerCase()];
      if (/^(?:cnpj|cpfcnpj|cnpjcpf)$/.test(key.toLowerCase()) && ['tomador', 'tomadorservico', 'tomadorservicos', 'destinatario', 'toma', 'dest'].some(part => path.includes(part)) && typeof value !== 'object') {
        recipients.push(String(value).replace(/[.\/\-\s]/g, '').toUpperCase());
      }
      visit(value, next, depth + 1);
    }
  };
  visit(tree);
  if (!recipients.length || recipients.some(value => value !== expectedDocument)) throw wrongCompany();
  return Buffer.from(xml, 'utf8');
}

export function publicRecord(record, { portal = false } = {}) {
  const data = { ...record.data, id: record.id };
  if (portal) for (const key of ['integrationCode', 'categoryCode', 'accountCode', 'serviceOrderCode', 'providerStatus', 'items', 'stage', 'environment', 'editable', 'blocked']) delete data[key];
  return data;
}
