import { ApiError } from '../api/validation.mjs';
import { maxHubDay } from './points.mjs';

export const assessmentId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const dimensions = {
  'Execução': ['Gosto de transformar uma decisão em uma primeira ação concreta.', 'Consigo priorizar entregas quando várias demandas competem pela minha atenção.', 'Costumo propor um próximo passo para destravar uma tarefa.'],
  'Comunicação': ['Gosto de ouvir as perspectivas dos colegas antes de chegar a um acordo.', 'Costumo adaptar minha explicação ao público com quem estou conversando.', 'Compartilho informações para que as pessoas consigam trabalhar juntas.'],
  'Planejamento': ['Antes de começar uma atividade, gosto de organizar as etapas.', 'Costumo reservar tempo para imprevistos ao planejar entregas.', 'Acompanho prazos e ajusto o planejamento quando as prioridades mudam.'],
  'Análise': ['Gosto de comparar dados antes de recomendar uma alternativa.', 'Costumo conferir informações e identificar inconsistências.', 'Ao resolver um problema, procuro entender suas causas.'],
};
function invalid(message) { throw new ApiError(400, 'ASSESSMENT_INPUT', message); }
function requiredText(value, limit, message) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) invalid(message);
  return value.trim();
}
function behavioralQuestions() {
  const groups = Object.entries(dimensions);
  return groups[0][1].flatMap((_, index) => groups.map(([dimension, items], group) =>
    ({ id: `b${index + 1}-${group + 1}`, type: 'scale', label: items[index], dimension })));
}

export function assessmentFields(input, now = new Date()) {
  if (!input || !['behavioral', 'review'].includes(input.kind)) invalid('Escolha o tipo de avaliação.');
  const { kind, dueDate, audience } = input;
  const title = requiredText(input.title, 160, 'Informe um título de até 160 caracteres.');
  if (typeof dueDate !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(dueDate) ||
      !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0, 10) !== dueDate ||
      dueDate < maxHubDay(now)) invalid('Informe um prazo válido a partir de hoje.');
  if (!['all', 'selected'].includes(audience)) invalid('Escolha os destinatários.');
  let recipientIds = [];
  if (audience === 'selected') {
    if (!Array.isArray(input.recipientIds) || !input.recipientIds.length ||
      input.recipientIds.some(id => typeof id !== 'string' || !assessmentId.test(id))) invalid('Selecione ao menos um colaborador válido.');
    recipientIds = [...new Set(input.recipientIds.map(id => id.toLowerCase()))];
  }
  let questions;
  if (kind === 'review') {
    if (!Array.isArray(input.questions) || !input.questions.length || input.questions.length > 20) invalid('Adicione entre 1 e 20 perguntas.');
    questions = input.questions.map((value, i) => ({ id: 'q' + (i + 1), type: 'text',
      label: requiredText(value, 300, 'Cada pergunta deve ter de 1 a 300 caracteres.') }));
  } else {
    questions = behavioralQuestions();
  }
  return { title, kind, dueDate, audience, recipientIds, questions };
}

export function responseFields(input, questions) {
  if (!input || !Number.isSafeInteger(input.version) || input.version < 0 || typeof input.submit !== 'boolean' ||
      typeof input.answers !== 'object' || !input.answers || Array.isArray(input.answers)) invalid('Confira a versão e as respostas.');
  const { submit, version } = input;
  const allowed = new Set(questions.map(q => q.id));
  if (Object.keys(input.answers).some(key => !allowed.has(key))) invalid('A resposta contém uma pergunta desconhecida.');
  const answers = {};
  for (const { id, type } of questions) {
    const answer = input.answers[id];
    if (answer === undefined || answer === null || answer === '') continue;
    if (type === 'scale') {
      if (!Number.isInteger(answer) || answer < 1 || answer > 5) invalid('Escolha um número entre 1 e 5.');
    } else {
      if (typeof answer !== 'string' || answer.length > 4000) invalid('Cada resposta pode ter até 4.000 caracteres.');
      if (!answer.trim()) continue;
    }
    answers[id] = answer;
  }
  if (submit && Object.keys(answers).length !== questions.length) invalid('Responda a todas as perguntas antes de enviar.');
  return { answers, version, submit };
}

export function behavioralResult(questions, answers) {
  const scores = {};
  for (const dimension of Object.keys(dimensions)) {
    const group = questions.filter(q => q.dimension === dimension);
    scores[dimension] = Math.round(100 * group.reduce((sum, q) => sum + (answers[q.id] - 1), 0) / (group.length * 4));
  }
  const peak = Math.max(...Object.values(scores));
  const highest = Object.keys(scores).filter(key => scores[key] === peak);
  const label = highest.length === Object.keys(scores).length ? 'Equilibrado' : highest.join(' e ');
  return { label, scores };
}
