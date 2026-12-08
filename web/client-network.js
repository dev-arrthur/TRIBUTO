// Requests bounded in time: a slow backend must never leave the client portal loading forever.
// The server remains the sole authority for authentication, permissions and company scope.
export const CLIENT_REQUEST_TIMEOUT_MS = 10000;

export function clientTimeoutError() {
  const error = new Error('A consulta demorou mais que o esperado. Verifique sua conexão e tente novamente.');
  error.status = 504;
  error.code = 'CLIENT_REQUEST_TIMEOUT';
  return error;
}

export async function withClientTimeout(promise, { timeoutMs = CLIENT_REQUEST_TIMEOUT_MS, onTimeout } = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) throw new TypeError('Tempo limite inválido.');
  let timer;
  const timed = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { onTimeout?.(); } catch { /* A limpeza não impede o aviso ao usuário. */ }
      reject(clientTimeoutError());
    }, timeoutMs);
  });
  try { return await Promise.race([Promise.resolve(promise), timed]); }
  finally { clearTimeout(timer); }
}

export async function fetchClientJson(path, options = {}, {
  fetchImpl = fetch, timeoutMs = CLIENT_REQUEST_TIMEOUT_MS,
} = {}) {
  const controller = new AbortController();
  const upstream = options.signal;
  const abort = () => controller.abort();
  upstream?.addEventListener?.('abort', abort, { once: true });
  if (upstream?.aborted) controller.abort();
  const task = (async () => {
    const response = await fetchImpl(path, { ...options, signal: controller.signal });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const error = new Error(data?.message || (response.status === 401
        ? 'Sua sessão expirou. Entre novamente.' : 'Não foi possível concluir a consulta.'));
      error.status = response.status;
      error.code = data?.error || 'CLIENT_RESPONSE_ERROR';
      throw error;
    }
    return data;
  })();
  try {
    return await withClientTimeout(task, { timeoutMs, onTimeout: abort });
  } catch (error) {
    if (error?.code === 'CLIENT_REQUEST_TIMEOUT' || error?.status) throw error;
    const offline = new Error(error?.name === 'AbortError'
      ? 'A consulta foi interrompida. Tente novamente.'
      : 'Não foi possível conectar ao TRIBUTO. Verifique sua conexão e tente novamente.');
    offline.code = error?.name === 'AbortError' ? 'CLIENT_REQUEST_ABORTED' : 'CLIENT_NETWORK_ERROR';
    offline.status = 0;
    throw offline;
  } finally {
    upstream?.removeEventListener?.('abort', abort);
  }
}
