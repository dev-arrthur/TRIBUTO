import { omieDate, receivableInput, serviceOrderInput } from './validation.mjs';

/** Only the fields the finance forms own are sent. Unrelated ERP fields are preserved on edits. */
export function receivablePayload(input, scope, { externalId, integrationCode } = {}) {
  const value = receivableInput(input, Boolean(externalId));
  const result = { codigo_cliente_fornecedor: scope.customerCode,
    ...(externalId ? { codigo_lancamento_omie: Number(externalId) } : { codigo_lancamento_integracao: integrationCode }) };
  const names = { description: 'observacao', amountCents: 'valor_documento', categoryCode: 'codigo_categoria', accountCode: 'id_conta_corrente', documentNumber: 'numero_documento' };
  for (const [key, name] of Object.entries(names)) if (Object.hasOwn(value, key)) result[name] = key === 'amountCents' ? value[key] / 100 : value[key];
  if (value.dueDate) result.data_vencimento = omieDate(value.dueDate);
  if (value.expectedDate) result.data_previsao = omieDate(value.expectedDate);
  return result;
}

export function serviceOrderPayload(input, scope, { externalId, integrationCode, current } = {}) {
  const value = serviceOrderInput(input, Boolean(externalId));
  const header = { nCodCli: scope.customerCode, ...(externalId ? { nCodOS: Number(externalId) } : { cCodIntOS: integrationCode, cEtapa: '10' }) };
  if (value.expectedDate) header.dDtPrevisao = omieDate(value.expectedDate);
  if (value.paymentTermsCode) header.cCodParc = value.paymentTermsCode;
  const result = { Cabecalho: header }, extra = {};
  for (const [key, name] of Object.entries({ description: 'cDadosAdicNF', categoryCode: 'cCodCateg', accountCode: 'nCodCC' })) if (Object.hasOwn(value, key)) extra[name] = value[key];
  if (Object.keys(extra).length) result.InformacoesAdicionais = extra;
  if (!externalId) result.Email = { cEnvLink: 'N', cEnvBoleto: 'N', cEnvPix: 'N', cEnvRecibo: 'N', cEnvViaUnica: 'N' };
  if (value.items) {
    result.ServicosPrestados = value.items.map((item, index) => ({
      nCodServico: item.serviceCode, nQtde: item.quantity, nValUnit: item.unitAmountCents / 100,
      ...(item.description ? { cDescServ: item.description } : {}),
      ...(externalId ? current?.ServicosPrestados?.[index]?.nIdItem ? { nIdItem: current.ServicosPrestados[index].nIdItem, cAcaoItem: 'A' } : { cAcaoItem: 'I' } : {}),
    }));
    if (externalId) for (const item of current?.ServicosPrestados?.slice(value.items.length) || []) {
      if (item.nIdItem) result.ServicosPrestados.push({ nIdItem: item.nIdItem, cAcaoItem: 'E' });
    }
  }
  return result;
}
