import { ApiError } from '../api/validation.mjs';
import { gobEntityNames } from './gob-catalog.mjs';
import { gobAllowsAttachments, gobFileLimit, gobSafeId, gobVerifiedFile } from './gob-attachments.mjs';

const origin = 'https://integracao.gob.com.br';
const error = (status, code, message) => new ApiError(status, code, message);

function providerError(status) {
  if (status === 401) return error(502, 'GOB_AUTH_FAILED', 'A chave da integração não foi aceita pelo GOB.');
  if (status === 403) return error(502, 'GOB_ACCESS_DENIED', 'O GOB recusou o acesso desta integração. Não foi possível consultar os dados.');
  if (status === 429) return error(503, 'GOB_RATE_LIMITED', 'O GOB limitou temporariamente as consultas. Tente novamente mais tarde.');
  if (status === 400 || status === 404) return error(502, 'GOB_QUERY_UNAVAILABLE', 'Esta consulta não está disponível no GOB para a configuração atual.');
  return error(502, 'GOB_UNAVAILABLE', 'Não foi possível consultar o GOB no momento.');
}

async function readBytes(response, limit) {
  const declared = response.headers.get('content-length');
  if (declared && Number(declared) > limit) throw error(502, 'GOB_RESPONSE_TOO_LARGE', 'A resposta do GOB excedeu o limite da consulta.');
  const chunks = [];
  let size = 0;
  if (response.body) {
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          throw error(502, 'GOB_RESPONSE_TOO_LARGE', 'A resposta do GOB excedeu o limite da consulta.');
        }
        chunks.push(Buffer.from(value));
      }
    } finally { reader.releaseLock(); }
  }
  return Buffer.concat(chunks);
}

async function readJson(response, limit) {
  const data = await readBytes(response, limit);
  try { return JSON.parse(data.toString('utf8')); }
  catch { throw error(502, 'GOB_INVALID_RESPONSE', 'O GOB retornou uma resposta que não pôde ser conferida.'); }
}

export function createGobClient({ apiKey = process.env.GOB_API_KEY, fetchImpl = fetch, timeoutMs = 15_000, maxBytes = 2_000_000 } = {}) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  const configured = key.length >= 12 && key.length <= 512 && !/\s/.test(key);
  let active = 0;
  let deniedUntil = 0;
  const jsonLimit = Math.max(1024, Math.min(maxBytes, 5_000_000));

  async function get(url, signal, accept, read, missingFile = false) {
    if (!configured) throw error(503, 'GOB_NOT_CONFIGURED', 'A integração GOB ainda não foi configurada no servidor.');
    const retryAfterMs = deniedUntil - Date.now();
    if (retryAfterMs > 0) throw Object.assign(providerError(403), {retryAfterMs});
    if (active >= 4) throw error(503, 'GOB_BUSY', 'Há consultas GOB em andamento. Aguarde e tente novamente.');
    const controller = new AbortController();
    if (signal?.aborted) throw error(499, 'GOB_ABORTED', 'A consulta foi interrompida.');
    let rejectAbort;
    const aborted = new Promise((_, reject) => { rejectAbort = reject; });
    const abort = () => { controller.abort(); rejectAbort(error(499, 'GOB_ABORTED', 'A consulta foi interrompida.')); };
    signal?.addEventListener('abort', abort, { once: true });
    let timer;
    active++;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(error(504, 'GOB_TIMEOUT', 'O GOB não respondeu dentro do prazo da consulta.'));
        }, Math.max(1, Math.min(60_000, timeoutMs)));
      });
      const work = (async () => {
        const response = await fetchImpl(url, {
          method: 'GET', redirect: 'error', signal: controller.signal,
          headers: { Accept: accept, 'X-Api-Key': key },
        });
        if (response.status !== 200) {
          if (response.status === 403) deniedUntil = Date.now() + 60_000;
          await response.body?.cancel().catch(() => {});
          if (response.status === 404 && missingFile) throw error(404, 'GOB_ATTACHMENT_NOT_FOUND', 'O documento não está mais disponível no GOB.');
          throw providerError(response.status);
        }
        return read(response);
      })();
      return await Promise.race([work, timeout, aborted]);
    } catch (failure) {
      if (signal?.aborted) throw error(499, 'GOB_ABORTED', 'A consulta foi interrompida.');
      if (failure instanceof ApiError) throw failure;
      throw error(502, 'GOB_UNAVAILABLE', 'Não foi possível consultar o GOB no momento.');
    } finally {
      clearTimeout(timer);
      controller.abort();
      signal?.removeEventListener('abort', abort);
      active--;
    }
  }

  return Object.freeze({
    configured,
    async query(entity, params, { signal } = {}) {
      if (!gobEntityNames.has(entity)) throw error(400, 'GOB_ENTITY_NOT_ALLOWED', 'Consulta GOB não permitida.');
      if (!params || !Number.isSafeInteger(params.maxSize) || params.maxSize < 1 || params.maxSize > 100 ||
        (params.offset !== undefined && (!Number.isSafeInteger(params.offset) || params.offset < 0))) {
        throw error(400, 'GOB_INVALID_QUERY', 'Revise os parâmetros da consulta GOB.');
      }
      const url = new URL('/api/v1/' + entity, origin);
      url.searchParams.set('searchParams', JSON.stringify(params));
      return get(url, signal, 'application/json', async response => {
        const result = await readJson(response, jsonLimit);
        if (!result || !Array.isArray(result.list) || !Number.isSafeInteger(result.total) || result.total < 0 ||
          result.total < result.list.length || result.list.length > params.maxSize ||
          result.list.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
          throw error(502, 'GOB_INVALID_RESPONSE', 'O GOB retornou uma resposta que não pôde ser conferida.');
        }
        return result;
      });
    },
    async record(entity, id, { signal } = {}) {
      if (!gobEntityNames.has(entity) || !gobAllowsAttachments(entity) || typeof id !== 'string' || !gobSafeId.test(id)) {
        throw error(400, 'GOB_INVALID_QUERY', 'Identificação do documento inválida.');
      }
      return get(new URL('/api/v1/' + entity + '/' + id, origin), signal, 'application/json',
        response => readJson(response, jsonLimit), true);
    },
    async file(ref, { signal } = {}) {
      if (!ref || typeof ref.id !== 'string' || !gobSafeId.test(ref.id)) {
        throw error(400, 'GOB_INVALID_QUERY', 'Identificação do arquivo inválida.');
      }
      return get(new URL('/api/v1/Attachment/file/' + ref.id, origin), signal, '*/*',
        async response => gobVerifiedFile(ref, response.headers, await readBytes(response, gobFileLimit)), true);
    },
  });
}
