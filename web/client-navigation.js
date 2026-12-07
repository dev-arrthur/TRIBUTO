// Navegação inferior limitada às seções realmente liberadas para cada cliente.
import { CLIENT_MODULES } from './client-modules.js';

const FAVORITES = ['financeiro', 'documentos', 'guias'];
const CLIENT_VISIBLE_MODULES = new Set(CLIENT_MODULES.map(module => module.id));
const IGNORED_WORDS = new Set(['DA', 'DE', 'DO', 'DAS', 'DOS', 'E', 'LTDA', 'ME', 'EPP', 'EIRELI', 'SA']);

export function bottomNavigationModules(modules = []) {
  const records = Array.isArray(modules) ? modules.filter(item => item && CLIENT_VISIBLE_MODULES.has(item.id)) : [];
  const preferred = [
    ...FAVORITES.map(id => records.find(item => item.id === id)).filter(Boolean),
    ...records.filter(item => !FAVORITES.includes(item.id)),
  ];
  const primary = preferred.filter((item, index, all) => all.findIndex(other => other.id === item.id) === index).slice(0, 3);
  const primaryIds = new Set(primary.map(item => item.id));
  return { primary, other: records.filter(item => !primaryIds.has(item.id)) };
}

export function clientProfileInitials(name) {
  const words = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().split(/[^A-Z0-9]+/).filter(word => word && !IGNORED_WORDS.has(word));
  if (!words.length) return 'MC';
  if (words.length === 1) return words[0].slice(0, 2);
  return words[0][0] + words[1][0];
}
