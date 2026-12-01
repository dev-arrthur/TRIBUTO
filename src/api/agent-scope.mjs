import { ApiError } from './validation.mjs';

// Called inside the receipt transaction, after any company lock and before its first write.
export async function lockAgentAssignment(connection, agentId, companyCnpj, source) {
  const [[agent]] = await connection.execute('SELECT active,assignments FROM platform_agents WHERE id=? FOR UPDATE', [agentId]);
  if (!agent || !Number(agent.active)) throw new ApiError(401, 'UNAUTHORIZED', 'Credencial do agente inválida.');
  const entries = typeof agent.assignments === 'string' ? JSON.parse(agent.assignments) : agent.assignments;
  const assignment = Array.isArray(entries) && entries.find(job => job.companyCnpj === companyCnpj && job.source === source && job.enabled !== false);
  if (!assignment) throw new ApiError(403, 'FORBIDDEN_SCOPE', 'A empresa ou fonte está fora dos vínculos atuais do agente.');
  return assignment;
}
