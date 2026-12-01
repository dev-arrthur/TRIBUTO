// Read-only entity names and obligation identifiers published by GOB.
// https://docs.gob.com.br/api/entidades/
const obligations = [
  ['federal-dctfweb', 'DCTFWEB', 7], ['federal-defis', 'DEFIS', 11], ['federal-dmed', 'DMED', 12],
  ['federal-ecd-sped', 'ECD SPED', 14], ['federal-ecf-sped', 'ECF SPED', 15],
  ['federal-efd-contribuicoes', 'EFD CONTRIBUIÇÕES', 2], ['federal-esocial', 'ESOCIAL', 16],
  ['federal-pgdas', 'PGDAS', 8], ['federal-reinf-r2099', 'REINF (R-2099)', 9], ['federal-reinf-r4099', 'REINF (R-4099)', 19],
  ['estadual-dapi-mg', 'DAPI/MG', 4], ['estadual-destda-mg', 'DESTDA/MG', 13],
  ['estadual-destda-sp', 'DESTDA/SP', 17], ['estadual-dime-sc', 'DIME/SC', 18],
  ['estadual-efd-icms-ipi', 'EFD ICMS IPI', 1], ['estadual-gia-sp', 'GIA/SP', 5],
];
const entries = [
  { id: 'overview', label: 'Painel Tributário', entity: 'Account', account: true },
  { id: 'clientes', label: 'Clientes', entity: 'Account', account: true },
  { id: 'carteira', label: 'Minha Carteira', entity: 'Account', account: true },
  { id: 'obrigacoes', label: 'Obrigações', entity: 'ObrigacoesAcessoriasReg' },
  ...obligations.map(([id, label, obligation]) => ({ id, label, entity: 'ObrigacoesAcessoriasReg', obligation })),
  { id: 'dctfweb-andamento', label: 'DCTFWeb em Andamento', entity: 'ObrigacoesDctfweb' },
  { id: 'dctfweb-guia', label: 'Guia DCTFWeb', entity: 'CDctfwebGuia' },
  { id: 'situacao-fiscal-federal', label: 'Situação Fiscal Federal', entity: 'SituacaoFiscalFederal' },
  { id: 'cnd-federal', label: 'CND Federal', entity: 'CndFederal' },
  { id: 'cnd-estadual', label: 'CND Estadual', entity: 'CndEstadual' },
  { id: 'cnd-trabalhista', label: 'CND Trabalhista', entity: 'CndTrabalhista' },
  { id: 'cnd-fgts', label: 'FGTS', entity: 'CrfFgts' },
  { id: 'parcelamento-simplificado', label: 'Parcelamento Simplificado', entity: 'ParcelamentoFederalSimplificado' },
  { id: 'parcelamento-pgfn', label: 'Parcelamento PGFN', entity: 'ParcelamentoPgfn' },
  { id: 'parcelamento-simples-nacional', label: 'Parcelamento Simples Nacional', entity: 'ParcelamentoSimplesNacional' },
  { id: 'parcelamento-previdenciario', label: 'Parcelamento Previdenciário', entity: 'ParcelamentoPrevidenciario' },
  { id: 'parcelamento-nao-previdenciario', label: 'Parcelamento Não Previdenciário', entity: 'ParcelamentoNaoPrevidenciario' },
  { id: 'simples-sublimite', label: 'Sublimite', entity: 'SublimiteSimplesNacional' },
  { id: 'simples-recalculo-das', label: 'Recálculo DAS', entity: 'CDasDemonstrativo' },
  { id: 'certificados', label: 'Certificados', entity: 'Certificado' },
  { id: 'procuracao-ecac', label: 'Procuração e-CAC', entity: 'ProcuracaoEcac' },
  { id: 'procuracao-spe', label: 'Procuração SPE', entity: 'ProcuracaoSpe' },
  { id: 'caixa-postal-ecac', label: 'Caixa Postal e-CAC', entity: 'CaixaPostalEcac' },
  { id: 'caixa-postal-det', label: 'Caixa Postal DET', entity: 'CaixaPostalDet' },
  { id: 'perdcomp', label: 'PER/DCOMP', entity: 'Perdcomp' },
  { id: 'eprocesso', label: 'E-Processo', entity: 'CEProcesso' },
  { id: 'regime-tributario', label: 'Regime Tributário', entity: 'RegimeTributario' },
  { id: 'inscricoes-estaduais', label: 'Inscrições Estaduais', entity: 'InscricaoEstadual' },
  { id: 'servicos-contratados', label: 'Serviços Contratados', entity: 'ObrigacoesAcessorias' },
  { id: 'detalhes-ecd', label: 'Detalhes da ECD', entity: 'DetalhesEcd' },
  { id: 'parcelamento-simplificado-parcelas', label: 'Simplificado · Parcelas', entity: 'ParcelamentoFederalSimplificadoParcelas' },
  { id: 'parcelamento-simplificado-arquivos', label: 'Simplificado · Arquivos', entity: 'ParcelamentoFederalSimplificadoArquivos' },
  { id: 'parcelamento-pgfn-parcelas', label: 'PGFN · Parcelas', entity: 'ParcelamentoPgfnParcelas' },
  { id: 'parcelamento-simples-nacional-debitos', label: 'Simples Nacional · Débitos parcelados', entity: 'ParcelamentoSimplesNacionalDebitosParcelados' },
  { id: 'parcelamento-simples-nacional-parcelas', label: 'Simples Nacional · Parcelas', entity: 'ParcelamentoSimplesNacionalParcelas' },
  { id: 'parcelamento-previdenciario-parcelas', label: 'Previdenciário · Parcelas', entity: 'ParcelamentoPrevidenciarioParcelas' },
  { id: 'parcelamento-nao-previdenciario-parcelas', label: 'Não Previdenciário · Parcelas', entity: 'ParcelamentoNaoPrevidenciarioParcelas' },
  { id: 'parcelamento-nao-previdenciario-tributos', label: 'Não Previdenciário · Tributos', entity: 'ParcelamentoNaoPrevidenciarioTributos' },
  { id: 'situacao-fiscal-arrolamento', label: 'Situação Fiscal · Arrolamento de bens', entity: 'SituacaoFiscalFederalArrolbens' },
  { id: 'situacao-fiscal-obrigacoes', label: 'Situação Fiscal · Obrigações', entity: 'SituacaoFiscalFederalObrigacoes' },
  { id: 'situacao-fiscal-parcelamentos', label: 'Situação Fiscal · Parcelamentos', entity: 'SituacaoFiscalFederalParcelamentos' },
  { id: 'situacao-fiscal-regime', label: 'Situação Fiscal · Regime tributário', entity: 'SituacaoFiscalFederalRegimeTributario' },
  { id: 'situacao-fiscal-socios', label: 'Situação Fiscal · Sócios', entity: 'SituacaoFiscalFederalSocios' },
  { id: 'simples-sublimite-composicao', label: 'Sublimite · Composição', entity: 'SublimiteSimplesNacionalComposicao' },
  { id: 'perdcomp-credito', label: 'PER/DCOMP · Crédito', entity: 'PerdcompCredito' },
  { id: 'perdcomp-debito', label: 'PER/DCOMP · Débito', entity: 'PerdcompDebito' },
  { id: 'eprocesso-situacao', label: 'E-Processo · Situação', entity: 'CEProcessoSituacao' },
  { id: 'entregas', label: 'Entregas', reason: 'O controle de entregas permanece no quadro de obrigações do TRIBUTO.' },
  { id: 'parcelamento-mei', label: 'Parcelamento MEI', reason: 'O catálogo publicado pelo GOB não oferece uma entidade específica para parcelamentos MEI.' },
];

const unsupported = [
  { id: 'simples-exclusao', label: 'Exclusão do Simples Nacional' },
  { id: 'credenciais', label: 'Credenciais' },
  ...[['nfe', 'NF-e'], ['nfce', 'NFC-e'], ['cte', 'CT-e'], ['nfse', 'NFS-e']].map(([id, label]) => ({ id: 'notas-' + id, label })),
];

const catalog = [...entries.filter(item => item.id), ...unsupported].map(item => Object.freeze({
  ...item, supported: Boolean(item.entity),
  reason: item.reason ?? (item.entity ? null : 'Esta consulta não possui uma entidade específica no catálogo publicado pelo GOB.'),
}));

export const gobCatalog = Object.freeze(catalog);
const byId = new Map(catalog.map(item => [item.id, item]));
export function gobPanel(id) { return byId.get(id); }
export const gobEntityNames = new Set(catalog.filter(item => item.entity).map(item => item.entity));

// Fields may vary by source and GOB installation. Only these explicit fiscal
// metadata attributes can cross the server boundary. Unrecognized fields,
// credentials, certificate material and arbitrary nested objects never leave it.
export const gobFieldLabels = Object.freeze({
  name: 'Nome', sicCode: 'CNPJ / CPF', tipoDaEmpresa: 'Tipo da empresa',
  nome: 'Nome informado', cnpj: 'CNPJ', cpf: 'CPF', nomeSocio: 'Sócio', percentualParticipacao: 'Participação societária',
  status: 'Situação', situacao: 'Situação na fonte', tipo: 'Tipo', type: 'Tipo de registro',
  competencia: 'Competência', periodo: 'Período', ano: 'Ano', mes: 'Mês', exercicio: 'Exercício',
  idObrigacao: 'Identificador da obrigação', nomeObrigacao: 'Obrigação', tipoObrigacaoName: 'Obrigação',
  numero: 'Número', numeroDocumento: 'Documento', numeroRecibo: 'Recibo', recibo: 'Recibo', protocolo: 'Protocolo',
  protocoloAvaliacao: 'Protocolo da avaliação', numeroProcesso: 'Processo', numeroParcelamento: 'Parcelamento',
  numeroDeclaracao: 'Declaração', codigoReceita: 'Código de receita', codigo: 'Código',
  numeroCertidao: 'Certidão', identificador: 'Identificador', tipoTributo: 'Tributo', tipoCredito: 'Tipo de crédito',
  dataHoraAnalise: 'Data da análise', dataConsulta: 'Data da consulta', dataEmissao: 'Emissão', dataVencimento: 'Vencimento',
  dataHoraConsulta: 'Data e hora da consulta', competenciaInicio: 'Competência inicial', competenciaFim: 'Competência final',
  vencimento: 'Vencimento informado', validade: 'Validade', dataValidade: 'Validade informada',
  dataEntrega: 'Entrega', dataTransmissao: 'Transmissão', dataArrecadacao: 'Arrecadação', dataPagamento: 'Pagamento',
  dataConsolidacao: 'Consolidação', dataAdesao: 'Adesão', dataInicio: 'Início', dataFim: 'Fim',
  dataCriacao: 'Criação na fonte', createdAt: 'Cadastrado no GOB', modifiedAt: 'Atualizado no GOB',
  valor: 'Valor informado', valorTotal: 'Valor total', valorPrincipal: 'Principal', valorMulta: 'Multa',
  valorJuros: 'Juros', valorParcela: 'Valor da parcela', valorConsolidado: 'Valor consolidado', saldoDevedor: 'Saldo devedor',
  valorDebito: 'Valor do débito', valorCredito: 'Valor do crédito', saldoCredito: 'Saldo do crédito',
  quantidadeParcelas: 'Quantidade de parcelas', totalParcelas: 'Total de parcelas', parcelasPagas: 'Parcelas pagas',
  parcelasEmAtraso: 'Parcelas em atraso', numeroParcela: 'Número da parcela',
  regimeTributarioName: 'Regime tributário', regimeTributario: 'Regime informado',
  uf: 'UF', estado: 'Estado', municipio: 'Município', inscricaoEstadual: 'Inscrição estadual',
  optanteSimplesNacional: 'Optante pelo Simples Nacional', sublimite: 'Sublimite', limite: 'Limite', receitaBruta: 'Receita bruta',
  receitaBrutaAcumulada: 'Receita bruta acumulada', cnae: 'CNAE',
  emitente: 'Emitente', emissor: 'Emissor', validadeInicio: 'Início da validade', validadeFim: 'Fim da validade',
  expiresAt: 'Vencimento do certificado', validFrom: 'Início da validade do certificado', serialNumber: 'Número de série',
  outorgante: 'Outorgante', outorgado: 'Outorgado', servicos: 'Serviços autorizados',
  assunto: 'Assunto', titulo: 'Título', lida: 'Leitura confirmada', ciencia: 'Ciência', dataCiencia: 'Data da ciência',
});

export const gobSensitiveField = /senha|password|secret|token|api.?key|private|chave|certificado(?:base64|conteudo|arquivo)|pfx|p12|base64|xml|url|email|phone|telefone|dadosbancarios|banco|agencia|conta/i;
