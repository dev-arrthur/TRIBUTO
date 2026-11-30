// Read-only NFS-e distribution adapter. The CLI/Windows service must persist
// and acknowledge its batch before it advances the CNPJ's distribution NSU.
// This adapter intentionally never publishes the original XML to the panel.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import https from 'node:https';
import { gunzipSync } from 'node:zlib';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

const ORIGINS = Object.freeze({
  restricted: 'https://adn.producaorestrita.nfse.gov.br',
  production: 'https://adn.nfse.gov.br',
});
const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_XML_BYTES = 300_000;
const TIMEOUT_MS = 30_000;
export const MIN_NO_DOCUMENT_RETRY_MS = 60 * 60_000;
const NSU = /^(0|[1-9]\d{0,14})$/;
const CNPJ = /^\d{14}$/;
const ACCESS_KEY = /^\d{50}$/;

export class AdnFormatError extends Error {
  constructor(message) { super(message); this.name = 'AdnFormatError'; }
}

function ensure(condition, message) { if (!condition) throw new AdnFormatError(message); }
function text(value) { return typeof value === 'string' || typeof value === 'number' ? String(value) : null; }
function onlyDigits(value, lengths) { const str = text(value); return str && lengths.includes(str.length) && /^\d+$/.test(str) ? str : null; }
function cents(value) {
  const str = text(value);
  ensure(str && /^\d{1,12}(?:\.\d{1,2})?$/.test(str), 'Valor líquido não encontrado ou inválido no XML');
  const [whole, fraction = ''] = str.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  ensure(Number.isSafeInteger(result), 'Valor da NFS-e excede limite seguro');
  return result;
}
function date(value) {
  const str = text(value);
  const parsed = str && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(str) ? new Date(str) : null;
  const calendar = str && new Date(`${str.slice(0, 10)}T12:00:00Z`);
  ensure(parsed && Number.isFinite(parsed.getTime()) && Number.isFinite(calendar?.getTime()) && calendar.toISOString().slice(0, 10) === str.slice(0, 10), 'Data de emissão inválida no XML');
  return parsed.toISOString();
}
function unpackXml(encoded) {
  ensure(typeof encoded === 'string' && encoded.length < 1_000_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded) && encoded.length % 4 === 0, 'ArquivoXml não é base64 válido');
  const gzip = Buffer.from(encoded, 'base64');
  ensure(gzip.toString('base64') === encoded && gzip[0] === 0x1f && gzip[1] === 0x8b, 'ArquivoXml não contém GZip');
  let xml;
  try { xml = gunzipSync(gzip, { maxOutputLength: MAX_XML_BYTES }).toString('utf8'); }
  catch { throw new AdnFormatError('ArquivoXml GZip inválido ou muito grande'); }
  ensure(!/<!DOCTYPE|<!ENTITY/i.test(xml) && XMLValidator.validate(xml) === true, 'XML inválido ou com entidades externas');
  return xml;
}

// The registered event wraps the original request. A request on its own does
// not prove that the tax authority registered a cancellation.
function eventIdMismatch(info, documentKey, code) {
  const id = text(info['@_Id']);
  if (!id) return 'O XML do evento não trouxe o atributo Id esperado.';
  const parts = /^EVT([0-9]{50})([0-9]{6})([0-9]{3})$/.exec(id);
  if (!parts) return 'O formato do identificador do evento não foi reconhecido.';
  if (parts[1] !== documentKey) return 'A chave no identificador do evento difere da chave da NFS-e.';
  if (parts[2] !== code) return 'O tipo no identificador do evento difere do tipo no pedido de registro.';
  const sequence = text(info.nSeqEvento);
  if (!sequence || !/^\d{1,3}$/.test(sequence) || Number(sequence) < 1) return 'O campo nSeqEvento está ausente ou não pôde ser validado.';
  if (parts[3] !== sequence.padStart(3, '0')) return 'A sequência no identificador do evento difere do campo nSeqEvento.';
  return null;
}

function registeredEvent(parsed, documentKey, nsu, reviewEvents) {
  const info = parsed.evento?.infEvento;
  const request = info?.pedRegEvento?.infPedReg;
  ensure(request?.chNFSe === documentKey, 'Evento registrado não referencia a chave informada');
  const tags = Object.keys(request).filter(name => /^e\d{6}$/.test(name));
  ensure(tags.length === 1 && !Array.isArray(request[tags[0]]), 'Tipo de evento ADN ambíguo');
  const code = tags[0].slice(1);
  const reviewReason = eventIdMismatch(info, documentKey, code);
  if (reviewReason) {
    if (!reviewEvents) throw new AdnFormatError('Identificador de evento não confere. ' + reviewReason);
    return { nsu, documentKey, eventType: 'unverified', status: 'unknown', reviewReason };
  }
  let eventType;
  if (['101101', '105104', '305101'].includes(code)) eventType = 'cancelled';
  else if (code === '105102') eventType = 'substituted';
  else if (['101103', '105105', '202201', '203202', '204203', '205204', '202205',
    '203206', '204207', '205208', '305102', '305103'].includes(code)) eventType = 'other';
  else if (reviewEvents) return { nsu, documentKey, eventType: 'unverified', status: 'unknown', reviewReason: 'Tipo de evento ainda sem mapeamento (' + code + ').' };
  else throw new AdnFormatError('Tipo de DF-e sem mapeamento para este evento; NSU preservado');
  return { nsu, documentKey, eventType, status: eventType === 'other' ? 'unknown' : eventType };
}

/**
 * Parse only the standard national NFS-e layout. If a source changes its
 * envelope or XML, stop at that NSU and investigate instead of skipping it.
 */
export function metadataFromAdnItem(item, companyCnpj, { reviewEvents = false } = {}) {
  ensure(CNPJ.test(companyCnpj), 'CNPJ consultado inválido');
  ensure(item && typeof item === 'object' && !Array.isArray(item), 'Item ADN inválido');
  const nsu = text(item.NSU);
  ensure(NSU.test(nsu || '') && nsu !== '0', 'NSU do documento inválido');
  const type = text(item.TipoDocumento);
  if (type !== 'NFSE' && type !== 'EVENTO') throw new AdnFormatError('Tipo de DF-e ainda não mapeado; NSU preservado');
  const documentKey = text(item.ChaveAcesso);
  ensure(ACCESS_KEY.test(documentKey || ''), 'Chave nacional da NFS-e inválida');
  const xml = unpackXml(item.ArquivoXml);
  const parsed = new XMLParser({
    ignoreAttributes: false, attributeNamePrefix: '@_', removeNSPrefix: true,
    parseTagValue: false, parseAttributeValue: false, processEntities: false,
    numberParseOptions: { leadingZeros: false },
  }).parse(xml);
  if (type === 'EVENTO') {
    const event = registeredEvent(parsed, documentKey, nsu, reviewEvents);
    if (event.reviewReason) event.reviewHash = createHash('sha256').update(xml).digest('hex');
    return event;
  }
  const info = parsed?.NFSe?.infNFSe;
  ensure(info && typeof info === 'object', 'infNFSe não encontrado no XML');
  const id = text(info['@_Id']);
  ensure(id === `NFS${documentKey}`, 'Chave da resposta não confere com o XML');
  const dps = info.DPS?.infDPS;
  const number = text(info.nNFSe);
  ensure(number && /^\d{1,20}$/.test(number), 'Número da NFS-e inválido');
  const rawIssuedAt = info.dhProc ?? dps?.dhEmi;
  const issuedAt = date(rawIssuedAt);
  const rawCompetence = text(dps?.dCompet);
  const competence = rawCompetence && /^\d{4}-\d{2}(?:-\d{2})?$/.test(rawCompetence) ? rawCompetence.slice(0, 7) : String(dps?.dhEmi ?? rawIssuedAt).slice(0, 7);
  const identifier = party => onlyDigits(party?.CNPJ ?? party?.CPF, [11, 14]);
  const issuer = identifier(info.emit);
  const issuerRole = dps?.tpEmit ?? '1';
  const providerCnpj = identifier(dps?.prest) ?? (issuerRole === '1' ? issuer : null);
  const recipientCnpj = identifier(dps?.toma) ?? (issuerRole === '2' ? issuer : null);
  const intermediaryCnpj = identifier(dps?.interm) ?? (issuerRole === '3' ? issuer : null);
  ensure([providerCnpj, recipientCnpj, intermediaryCnpj].includes(companyCnpj), 'NFS-e não referencia o CNPJ consultado');
  const amountCents = cents(info.valores?.vLiq);
  const municipalityCode = onlyDigits(info.cLocEmi ?? dps?.cLocEmi, [7]);
  return {
    nsu, documentKey, number, issuedAt, competence, providerCnpj, recipientCnpj,
    ...(intermediaryCnpj ? { intermediaryCnpj } : {}),
    amountCents, status: 'active', municipalityCode, eventType: 'issued',
  };
}

function errorCodes(body) {
  const list = body?.Erros;
  if (list == null) return [];
  ensure(Array.isArray(list), 'Lista de erros do ADN inválida');
  return list.map(entry => {
    const code = text(entry?.Codigo);
    ensure(code && /^E\d{3,5}$/.test(code), 'Código de erro do ADN desconhecido');
    return code;
  });
}

export function interpretAdnResponse(statusCode, body, companyCnpj, { reviewEvents = false } = {}) {
  ensure(body && typeof body === 'object' && !Array.isArray(body), 'Resposta JSON do ADN desconhecida');
  const errors = errorCodes(body);
  const noDocuments = text(body.StatusProcessamento)?.replace(/_/g, '').toLowerCase() === 'nenhumdocumentolocalizado';
  const empty = !body.DFe && (!Object.hasOwn(body, 'LoteDFe') || body.LoteDFe === null || (Array.isArray(body.LoteDFe) && !body.LoteDFe.length));
  if (empty && [200, 404].includes(statusCode) && (errors.length > 0 || noDocuments)
    && errors.every(code => ['E2220', 'E2230'].includes(code))) return { kind: 'no_document' };
  if (statusCode !== 200 || errors.length) {
    const code = errors[0] ?? `HTTP_${statusCode}`;
    throw new AdnFormatError(`ADN não confirmou a consulta (${code}); NSU preservado`);
  }
  ensure(['Procuracao', 'CnpjBase', 'InscricaoCertificado'].includes(body.TipoConsulta), 'TipoConsulta ausente ou inesperado');
  const items = Array.isArray(body.LoteDFe) ? body.LoteDFe : body.DFe && typeof body.DFe === 'object' ? [body.DFe] : null;
  ensure(items && items.length > 0 && items.length <= 50, 'Documento ausente ou formato de resposta desconhecido');
  const documents = items.map((item) => metadataFromAdnItem(item, companyCnpj, { reviewEvents }));
  for (let i = 1; i < documents.length; i++) ensure(BigInt(documents[i].nsu) === BigInt(documents[i - 1].nsu) + 1n, 'Lote ADN com intervalo de NSU não contínuo; NSU preservado');
  return { kind: 'documents', companyCnpj, authorization: body.TipoConsulta, documents };
}

/** Build a stable, retryable transport batch without forwarding the XML. */
export function batchFromAdn(companyCnpj, expectedNsu, result, { reviewEvents = false } = {}) {
  ensure(CNPJ.test(companyCnpj || '') && NSU.test(expectedNsu || ''), 'CNPJ ou cursor inválido');
  ensure(result?.kind === 'documents' && Array.isArray(result.documents) && result.documents.length >= 1 && result.documents.length <= (reviewEvents ? 50 : 20), 'Lote ADN incompatível com transporte');
  const firstNsu = result.documents[0].nsu;
  const lastNsu = result.documents.at(-1).nsu;
  ensure(BigInt(firstNsu) === BigInt(expectedNsu), 'Resposta ADN não iniciou no NSU esperado; cursor preservado');
  for (let i = 0; i < result.documents.length; i++) {
    const doc = result.documents[i];
    ensure(reviewEvents || doc.eventType !== 'unverified', 'O lote contém evento a conferir; cursor preservado');
    ensure(BigInt(doc.nsu) === BigInt(firstNsu) + BigInt(i), 'Resposta ADN contém lacuna; cursor preservado');
    // Event XML identifies the note and its author, who may be a municipality
    // or proxy. Scope comes from the authenticated distribution for this CNPJ.
    if (doc.eventType === 'issued') {
      ensure([doc.providerCnpj, doc.recipientCnpj, doc.intermediaryCnpj].includes(companyCnpj), 'Documento fora do CNPJ consultado');
    } else {
      ensure(result.companyCnpj === companyCnpj, 'Evento fora do CNPJ consultado');
    }
  }
  return {
    batchId: `adn-${companyCnpj}-${firstNsu}-${lastNsu}`, companyCnpj,
    source: 'NFSE', firstNsu, lastNsu,
    documents: result.documents,
  };
}

/** Read the next distribution page, with an exact-NSU fallback for oversized pages. */
export async function queryAdnDfe({ environment = 'restricted', pfxPath, pfxBuffer, passphrase, companyCnpj, nsu, reviewEvents = false }, request = https.request) {
  ensure(Object.hasOwn(ORIGINS, environment), 'Ambiente ADN não permitido');
  ensure(CNPJ.test(companyCnpj || '') && NSU.test(nsu || ''), 'Parâmetros de consulta inválidos');
  ensure(typeof passphrase === 'string' && passphrase.length > 0, 'Senha do A1 ausente');
  if (pfxBuffer === undefined) ensure(typeof pfxPath === 'string' && pfxPath.length > 0, 'Arquivo A1 ausente');
  else ensure(Buffer.isBuffer(pfxBuffer), 'Arquivo A1 inválido');
  const pfx = pfxBuffer ?? await readFile(pfxPath);
  ensure(pfx.length > 0 && pfx.length <= (pfxBuffer ? 512 * 1024 : 256_000), 'A1 inválido ou excessivamente grande');
  const params = { origin: ORIGINS[environment], request, companyCnpj, pfx, passphrase, reviewEvents };
  return readDistributionPage(nsu, (cursor, lote) => readAdnPage(params, cursor, lote));
}

async function readDistributionPage(nsu, readPage) {
  ensure(NSU.test(nsu), 'NSU inválido');
  try { return await readPage(nsu, true); }
  catch (error) {
    if (error.code !== 'ADN_LARGE_PAGE') throw error;
    const next = String(BigInt(nsu) + 1n);
    ensure(NSU.test(next), 'Limite da sequência ADN alcançado');
    const result = await readPage(next, false);
    ensure(result.kind === 'documents' && result.documents.length === 1 && result.documents[0].nsu === next, 'ADN não devolveu o NSU individual solicitado');
    return result;
  }
}

function readAdnPage({ origin, request: send, companyCnpj, pfx, passphrase, reviewEvents }, nsu, batch) {
  const url = new URL(`/contribuintes/DFe/${nsu}?cnpjConsulta=${companyCnpj}&lote=${batch}`, origin);
  return new Promise((resolve, reject) => {
    const request = send(url, {
      agent: false, signal: AbortSignal.timeout(TIMEOUT_MS), method: 'GET', pfx, passphrase, minVersion: 'TLSv1.2', rejectUnauthorized: true,
      timeout: TIMEOUT_MS, headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' },
    }, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400) {
        response.resume();
        reject(new AdnFormatError('ADN respondeu com redirecionamento; requisição não será repetida em outra origem'));
        return;
      }
      if (response.statusCode === 429 || response.statusCode === 503) {
        const value = response.headers['retry-after'];
        const deadline = typeof value === 'string' && /^\d{1,9}$/.test(value) ? Date.now() + Number(value) * 1000
          : typeof value === 'string' ? Date.parse(value) : NaN;
        const error = new AdnFormatError(`ADN não confirmou a consulta (HTTP_${response.statusCode}); NSU preservado`);
        if (Number.isFinite(deadline)) error.retryAfterMs = Math.max(0, deadline - Date.now());
        response.resume();
        reject(error);
        return;
      }
      const chunks = []; let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          const error = new AdnFormatError('Resposta ADN acima do limite');
          if (batch && response.statusCode === 200) error.code = 'ADN_LARGE_PAGE';
          response.destroy(error);
        } else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(interpretAdnResponse(response.statusCode, body, companyCnpj, { reviewEvents }));
        } catch (error) { reject(error instanceof AdnFormatError ? error : new AdnFormatError('Resposta ADN não é JSON válido')); }
      });
    });
    request.on('timeout', () => request.destroy(new AdnFormatError('Tempo de resposta do ADN esgotado')));
    request.on('error', reject);
    request.end();
  });
}
