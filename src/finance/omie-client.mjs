import { ApiError } from '../api/validation.mjs';

// Method names and payloads follow https://developer.omie.com.br/service-list/.
// No endpoint, credentials, headers, method name or URL comes from the browser.
export const OMIE_METHODS = Object.freeze({
  listCompanies: ['geral/empresas', 'ListarEmpresas'],
  customer: ['geral/clientes', 'ConsultarCliente'], customers: ['geral/clientes', 'ListarClientes'],
  accounts: ['geral/contacorrente', 'ListarContasCorrentes'], account: ['geral/contacorrente', 'ConsultarContaCorrente'],
  categories: ['geral/categorias', 'ListarCategorias'], category: ['geral/categorias', 'ConsultarCategoria'],
  services: ['servicos/servico', 'ListarCadastroServico'], service: ['servicos/servico', 'ConsultarCadastroServico'],
  stages: ['produtos/etapafat', 'ListarEtapasFaturamento'],
  paymentTerms: ['geral/parcelas', 'ListarParcelas'],
  receivables: ['financas/contareceber', 'ListarContasReceber'], receivable: ['financas/contareceber', 'ConsultarContaReceber'],
  createReceivable: ['financas/contareceber', 'IncluirContaReceber', true],
  editReceivable: ['financas/contareceber', 'AlterarContaReceber', true],
  cancelReceivable: ['financas/contareceber', 'CancelarContaReceber', true],
  boleto: ['financas/contareceberboleto', 'ObterBoleto'],
  generateBoleto: ['financas/contareceberboleto', 'GerarBoleto', true],
  extendBoleto: ['financas/contareceberboleto', 'ProrrogarBoleto', true],
  cancelBoleto: ['financas/contareceberboleto', 'CancelarBoleto', true],
  serviceOrders: ['servicos/os', 'ListarOS'], serviceOrder: ['servicos/os', 'ConsultarOS'],
  serviceOrderStatus: ['servicos/os', 'StatusOS'],
  createServiceOrder: ['servicos/os', 'IncluirOS', true], editServiceOrder: ['servicos/os', 'AlterarOS', true],
  validateServiceOrder: ['servicos/osp', 'ValidarOS'],
  issueServiceOrder: ['servicos/osp', 'FaturarOS', true], cancelServiceOrder: ['servicos/osp', 'CancelarOS', true],
  serviceOrderDocument: ['servicos/osdocs', 'ObterOS'], nfse: ['servicos/nfse', 'ListarNFSEs'],
  nfseDocuments: ['servicos/osdocs', 'ObterNFSe'],
});

export class OmieError extends ApiError {
  constructor(code, { ambiguous = false, status = 502, providerCode = null } = {}) {
    const messages = {
      FINANCE_OMIE_AUTH: 'A Omie não aceitou as credenciais. Revise e teste a conexão.',
      FINANCE_OMIE_RATE_LIMIT: 'A Omie está limitando consultas. Tente novamente em alguns instantes.',
      FINANCE_OMIE_REJECTED: 'A Omie não aceitou a operação. Confira o cadastro, os valores e a situação do registro no Omie.',
      FINANCE_OMIE_NOT_FOUND: 'O registro não foi encontrado na Omie.',
      FINANCE_OMIE_EMPTY: 'A Omie informou que esta página não possui registros.',
      FINANCE_DOCUMENT_HOST: 'O documento retornou um endereço ainda não permitido pela integração.',
      FINANCE_DOCUMENT_INVALID: 'O arquivo retornado pela Omie não pôde ser validado.',
      FINANCE_OMIE_RESPONSE: 'A resposta da Omie não pôde ser conferida. Consulte o registro antes de tentar outra operação.',
      FINANCE_OMIE_UNAVAILABLE: 'Não foi possível concluir a comunicação com a Omie.',
    };
    super(status, code, messages[code] || messages.FINANCE_OMIE_UNAVAILABLE);
    this.name = 'OmieError'; this.ambiguous = ambiguous;
    if (typeof providerCode === 'string' && /^[A-Za-z\d_.:-]{1,60}$/.test(providerCode)) this.providerCode = providerCode;
  }
}

async function limitedBytes(response, limit) {
  const length = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(length) && length > limit) { await response.body?.cancel?.().catch(() => {}); throw new Error('LIMIT'); }
  if (!response.body?.getReader) {
    const buffer = Buffer.from(await response.arrayBuffer()); if (buffer.length > limit) throw new Error('LIMIT'); return buffer;
  }
  const reader = response.body.getReader(); const pieces = []; let size = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > limit) throw new Error('LIMIT'); pieces.push(Buffer.from(value)); } }
  catch (error) { await reader.cancel().catch(() => {}); throw error; }
  return Buffer.concat(pieces, size);
}

export function trustedDocumentUrl(input) {
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || url.hash
      || !['omie.com.br', 'omie.com'].some(host => url.hostname === host || url.hostname.endsWith('.' + host))
      || String(input).length > 4000) throw new Error();
    return url;
  } catch { throw new OmieError('FINANCE_DOCUMENT_HOST'); }
}

export function createOmieClient({ appKey, appSecret, fetchImpl = globalThis.fetch, timeoutMs = 20_000,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), readRetries = 1 } = {}) {
  if (![appKey, appSecret].every(value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,256}$/.test(value))) throw new OmieError('FINANCE_OMIE_AUTH', { status: 503 });
  async function call(action, input) {
    const method = OMIE_METHODS[action];
    if (!method || !input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError(400, 'FINANCE_INVALID_METHOD', 'Operação Omie inválida.');
    const [path, name, write = false] = method;
    for (let attempt = 0; ; attempt++) {
      let response, data;
      try {
        response = await fetchImpl('https://app.omie.com.br/api/v1/' + path + '/', {
          method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs), body: JSON.stringify({ call: name, app_key: appKey, app_secret: appSecret, param: [input] }),
        });
        const bytes = await limitedBytes(response, 8 * 1024 * 1024);
        try { data = JSON.parse(bytes.toString('utf8')); } catch { throw new OmieError('FINANCE_OMIE_RESPONSE', { ambiguous: write }); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new OmieError('FINANCE_OMIE_RESPONSE', { ambiguous: write });
        if ([401, 403].includes(response.status)) throw new OmieError('FINANCE_OMIE_AUTH', { status: 502 });
        const fault = String(data.faultstring || data.description || '');
        if (response.status === 429 || /limite.*(?:requisi|chamada)|too many requests/i.test(fault)) throw new OmieError('FINANCE_OMIE_RATE_LIMIT', { ambiguous: write, status: 503 });
        if (data.faultcode || data.faultstring || data.fatal === true) {
          // A missing customer/company is not an empty financial list. Accept only an explicit
          // whole-message empty-page result, for these list methods and the requested page.
          const message = fault.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
          const empty = /^(?:ERROR:\s*)?Nao existem registros(?: para a pagina\s*\[?(\d+)\]?)?[.!]?$/i.exec(message);
          if (['receivables', 'serviceOrders', 'nfse', 'customers', 'accounts', 'categories', 'services', 'paymentTerms', 'stages'].includes(action)
            && empty && (!empty[1] || Number(empty[1]) === Number(input.pagina ?? input.nPagina))) throw new OmieError('FINANCE_OMIE_EMPTY');
          const auth = /app[_ ]?(?:key|secret)|chave.*(?:inv[aá]lid|inexist)|credencia|autentica/i.test(fault);
          const missing = /n[aã]o (?:foi )?(?:encontrad|localizad)|nenhum registro|n[aã]o exist/i.test(fault);
          const rejected = auth || missing || /(?:Client|Validation|Invalid)/i.test(String(data.faultcode || ''));
          throw new OmieError(auth ? 'FINANCE_OMIE_AUTH' : missing ? 'FINANCE_OMIE_NOT_FOUND' : 'FINANCE_OMIE_REJECTED', { ambiguous: write && !rejected });
        }
        if (!response.ok) throw new OmieError('FINANCE_OMIE_UNAVAILABLE', { ambiguous: write });
        const status = data.cCodStatus ?? data.codigo_status;
        if (status != null && !/^0+$/.test(String(status))) throw new OmieError('FINANCE_OMIE_REJECTED', { providerCode: String(status) });
        if (write && status == null) throw new OmieError('FINANCE_OMIE_RESPONSE', { ambiguous: true });
        return data;
      } catch (error) {
        const safe = error instanceof OmieError ? error : new OmieError('FINANCE_OMIE_UNAVAILABLE', { ambiguous: write });
        if (!write && attempt < Math.min(Math.max(readRetries, 0), 2) && ['FINANCE_OMIE_RATE_LIMIT', 'FINANCE_OMIE_UNAVAILABLE'].includes(safe.code)) { await sleep(300 * (attempt + 1)); continue; }
        throw safe;
      }
    }
  }
  async function download(input, format) {
    let url = trustedDocumentUrl(input);
    if (!['pdf', 'xml'].includes(format)) throw new OmieError('FINANCE_DOCUMENT_INVALID');
    for (let hop = 0; hop < 4; hop++) {
      let response;
      try { response = await fetchImpl(url.href, { method: 'GET', headers: { accept: format === 'pdf' ? 'application/pdf' : 'application/xml,text/xml' }, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) }); }
      catch { throw new OmieError('FINANCE_OMIE_UNAVAILABLE'); }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel?.().catch(() => {});
        if (!location) throw new OmieError('FINANCE_DOCUMENT_INVALID');
        url = trustedDocumentUrl(new URL(location, url).href); continue;
      }
      if (!response.ok) { await response.body?.cancel?.().catch(() => {}); throw new OmieError('FINANCE_DOCUMENT_INVALID'); }
      let bytes; try { bytes = await limitedBytes(response, 15 * 1024 * 1024); } catch { throw new OmieError('FINANCE_DOCUMENT_INVALID'); }
      if (!bytes.length || (format === 'pdf' && !bytes.subarray(0, 5).equals(Buffer.from('%PDF-')))
        || (format === 'xml' && !bytes.toString('utf8').trimStart().startsWith('<'))) throw new OmieError('FINANCE_DOCUMENT_INVALID');
      return bytes;
    }
    throw new OmieError('FINANCE_DOCUMENT_INVALID');
  }
  return Object.freeze({ call, download });
}
