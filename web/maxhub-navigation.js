const reviews = { id: 'avaliacoes', label: 'Avaliações', icon: 'journal-text', view: 'reviews' };
const feedback = { id: 'feedbacks', label: 'Feedbacks', icon: 'chat-dots', view: 'feedback' };
const plans = { id: 'pdi', label: 'Planos de Desenvolvimento', icon: 'diagram-3', view: 'pdi' };
const meetings = { id: 'reunioes', label: 'Reuniões 1:1', icon: 'people', view: 'meetings' };
const goals = { id: 'objetivos', label: 'Objetivos', icon: 'check2', view: 'objectives' };
const announcements = { id: 'comunicados', label: 'Comunicados', icon: 'megaphone', view: 'announcements' };
const gamification = { id: 'gamificacao', label: 'Gamificação', icon: 'graph-up', view: 'gamification' };
const surveys = { id: 'pesquisas', label: 'Pesquisas de clima', icon: 'list-task', view: 'surveys' };

export function hasRhAccess(session) {
  return session?.user?.role === 'admin' || ['view', 'edit', 'manage'].includes(session?.permissions?.rh);
}

export function canPublishForRh(session) {
  return session?.user?.role === 'admin' || ['edit', 'manage'].includes(session?.permissions?.rh);
}

export function maxHubAreas(session) {
  return {
    inicio: { label: 'Início', icon: 'house-door', view: 'home' },
    desempenho: { label: 'Desempenho e Desenvolvimento', icon: 'graph-up', sections: [reviews, feedback, plans, meetings, goals] },
    clima: { label: 'Clima e Engajamento', icon: 'people', sections: [
      announcements, gamification, ...(hasRhAccess(session) ? [surveys] : []),
    ] },
    perfil: { label: 'Meu perfil', view: 'profile' },
  };
}

export function rhNavigation({ activities, clubMood, session }) {
  const sections = [{ id: 'overview', label: 'Visão Geral', icon: 'grid' }];
  if (activities) sections.push({ id: 'tasks', label: 'Tarefas', icon: 'list-task' });
  if (!hasRhAccess(session)) return sections;
  sections.push(
    { heading: true, divider: true, label: 'MaxHUB' },
    { id: 'feed', label: 'Feed da equipe', icon: 'house-door', view: 'home' },
    ...(clubMood ? [{ id: 'humor', label: 'Humor e presença', icon: 'graph-up', view: 'mood' }] : []),
    feedback, plans, meetings, goals, announcements, gamification, surveys,
    { heading: true, divider: true, label: 'Avaliações' },
    { ...reviews, view: 'rh-assessments' },
    { id: 'pesquisa-comportamental', label: 'Pesquisa Comportamental', icon: 'person-badge', view: 'rh-behavioral' },
  );
  return sections;
}

export function maxHubSection(area, requested, sections = []) {
  const key = area === 'clima' && ['ranking', 'historico'].includes(requested) ? 'gamificacao' : requested;
  return sections.find(item => item.id === key) || sections[0];
}
