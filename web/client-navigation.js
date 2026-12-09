// Navegação inferior limitada às seções realmente liberadas para cada cliente.
import { CLIENT_MODULES } from './client-modules.js';

const FAVORITES = ['financeiro', 'documentos', 'guias'];
const CLIENT_VISIBLE_MODULES = new Set(CLIENT_MODULES.map(module => module.id));
const IGNORED_WORDS = new Set(['DA', 'DE', 'DO', 'DAS', 'DOS', 'E', 'LTDA', 'ME', 'EPP', 'EIRELI', 'SA']);
const NAVIGATION_LABELS = Object.freeze({ financeiro: 'Boletos', documentos: 'Docs', guias: 'Guias', cadastro: 'Empresa' });

export function bottomNavigationModules(modules = []) {
  const records = Array.isArray(modules) ? modules.filter(item => item && CLIENT_VISIBLE_MODULES.has(item.id)) : [];
  const preferred = [
    ...FAVORITES.map(id => records.find(item => item.id === id)).filter(Boolean),
    ...records.filter(item => !FAVORITES.includes(item.id)),
  ];
  const unique = preferred.filter((item, index, all) => all.findIndex(other => other.id === item.id) === index);
  // Os três serviços mais usados ficam sempre visíveis. O restante abre em Mais,
  // com no máximo cinco posições: Início, três serviços permitidos e Mais.
  return { primary: unique.slice(0, 3), other: unique.slice(3) };
}

/** Rótulo visual curto; aria-label e title continuam usando o nome completo. */
export function clientNavigationLabel(id, label = '') {
  return Object.hasOwn(NAVIGATION_LABELS, id) ? NAVIGATION_LABELS[id] : label;
}

export function clientProfileInitials(name) {
  const words = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().split(/[^A-Z0-9]+/).filter(word => word && !IGNORED_WORDS.has(word));
  if (!words.length) return 'MC';
  if (words.length === 1) return words[0].slice(0, 2);
  return words[0][0] + words[1][0];
}

/** Centraliza o indicador de seleção no item, independente da largura da tela. */
export function dockIndicatorGeometry(navBox, itemBox, diameter = 58) {
  const values = [navBox?.left, navBox?.top, itemBox?.left, itemBox?.top, itemBox?.width, itemBox?.height, diameter];
  if (!values.every(Number.isFinite) || itemBox.width <= 0 || itemBox.height <= 0 || diameter <= 0) return null;
  return {
    x: Math.round(itemBox.left - navBox.left + (itemBox.width - diameter) / 2),
    y: Math.round(itemBox.top - navBox.top + (itemBox.height - diameter) / 2),
  };
}
