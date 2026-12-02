export const CLUB_PATHS = Object.freeze({
  home: '/clube',
  benefits: '/clube/beneficios',
  advantages: '/clube/vantagens',
});

const pageByPath = new Map(Object.entries(CLUB_PATHS).map(([page, path]) => [path, page]));

pageByPath.set('/clube/parceiros', 'advantages');

export function clubPageFromPath(pathname) {
  return pageByPath.get(pathname.replace(/\/$/, ''));
}
