import { ApiError } from '../api/validation.mjs';
import { QUESTOR_MODELS } from '../integrations/questor-validation.mjs';
import { scheduleAgentJob } from './agent-schedule.mjs';
import { normalizeGobSchedule } from './profile-fields.mjs';

const item = (source, state, message, details = {}) => ({source, state, message, ...details});

async function requestModel(client, source, user, { questor, adnCollection }) {
  if (client.notesProvider === 'questor') {
    const result = await questor.requestSync(client, source, user, { reportState: true, allowDesktop: true });
    if (result.state === 'completed') {
      return item(source, 'completed', 'A solicitação anterior já foi concluída. Aguarde cinco minutos a partir do pedido para consultar novamente.');
    }
    const origin = result.provider === 'desktop' ? 'Questor Desktop' : 'ZEN antigo';
    return item(source, result.state, result.state === 'in_progress'
      ? `Já existe uma solicitação para este modelo no ${origin}.`
      : `Consulta registrada para o agente ${origin}.`, { expiresAt: result.expiresAt });
  }
  if (source === 'NFSE') {
    if (!['day', 'night'].includes(client.serviceInvoiceSchedule?.period)) {
      return item(source, 'unavailable', 'Ative a programação de NFS-e no cadastro da empresa.');
    }
    const result = await adnCollection.request(client, user._id, { requireSchedule: true });
    return item(source, result.queued ? 'requested' : 'in_progress', result.queued
      ? 'Consulta de NFS-e registrada na fila do ADN.' : 'A consulta do ADN já está na fila ou em execução.');
  }
  const { schedule } = scheduleAgentJob({ source }, client);
  if (!schedule || schedule.period === 'disabled') return item(source, 'unavailable', 'Coleta por pasta desativada no cadastro.');
  return item(source, 'unavailable', 'O coletor de pasta lê arquivos exportados no horário cadastrado. Esta origem aceita apenas a leitura agendada.');
}

async function requestGob(client, user, collection) {
  if (!normalizeGobSchedule(client.gobSchedule).enabled) return item('GOB', 'unavailable', 'Coleta GOB desativada no cadastro.');
  const result = await collection.request(client, { reason: 'manual', actorId: user._id, requireSchedule: true });
  if (result.queued) return item('GOB', 'requested', 'Consulta das áreas fiscais do GOB registrada na fila.');
  const state = result.state || (await collection.status(client)).status;
  if (state === 'cancelled') return item('GOB', 'unavailable', 'Coleta GOB desativada no cadastro.');
  if (['queued','running','waiting'].includes(state)) return item('GOB', 'in_progress', 'Já existe uma consulta na fila do GOB.');
  if (['paused','failed'].includes(state)) return item('GOB', 'unavailable', 'Confira a coleta de documentos pendente no painel GOB.');
  return item('GOB', 'unavailable', 'O GOB não abriu nova consulta. Confira o intervalo entre solicitações.');
}

export async function requestCompanyFiscalSync(client, user, services, logger = console) {
  const items = [];
  for (const source of [...QUESTOR_MODELS, 'GOB']) {
    try {
      items.push(source === 'GOB' ? await requestGob(client, user, services.gobCollection)
        : await requestModel(client, source, user, services));
    } catch (error) {
      if (error instanceof ApiError) {
        if ([401,403,404].includes(error.status)) throw error;
        items.push(item(source, 'unavailable', error.message));
      } else {
        logger?.error?.('Falha ao solicitar consulta fiscal de empresa', { source, code: error?.code || 'FISCAL_SYNC_ERROR' });
        items.push(item(source, 'error', 'Não foi possível confirmar a solicitação. Confira a fila antes de tentar novamente.'));
      }
    }
  }
  return { items };
}
