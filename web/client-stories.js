// Maximum Informa · Stories. Sem reprodução automática: o cliente avança por
// arraste lateral, setas ou botões. Curtidas são salvas na conta pelo servidor.
const ALLOWED = new Set(['www.gov.br', 'agenciabrasil.ebc.com.br']);
const dateFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: 'America/Sao_Paulo',
});
const $ = id => document.getElementById(id);

export function normalizeClientStories(items) {
  if (!Array.isArray(items)) return [];
  const known = new Set();
  const stories = [];
  for (const item of items) {
    if (typeof item?.url !== 'string' || typeof item.title !== 'string') continue;
    let url;
    try {
      url = new URL(item.url);
      if (url.protocol !== 'https:' || !ALLOWED.has(url.hostname) || url.username || url.password) continue;
      url.hash = '';
    } catch { continue; }
    if (!item.title.trim() || known.has(url.href)) continue;
    const published = Date.parse(item.publishedAt || '');
    if (!Number.isFinite(published)) continue;
    known.add(url.href);
    stories.push({
      url: url.href,
      title: item.title.slice(0, 160),
      description: String(item.description || '').slice(0, 235),
      category: String(item.category || 'Atualização').slice(0, 60),
      source: String(item.source || 'Fonte oficial').slice(0, 65),
      publishedAt: published,
    });
    if (stories.length >= 12) break;
  }
  return stories.sort((a, b) => b.publishedAt - a.publishedAt);
}

export function storySwipeDirection(start, end, threshold = 65) {
  if (!start || !end || ![start.x, start.y, end.x, end.y].every(Number.isFinite)) return 0;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.35) return 0;
  return dx < 0 ? 1 : -1;
}
export function storyStep(index, count, direction) {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, index + (direction < 0 ? -1 : 1)));
}

function node(tag, className = '', text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
function icon(name) {
  const el = node('i', 'bi bi-' + name);
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export function createClientStories({ request }) {
  const track = $('clientStoriesTrack');
  const dialog = $('clientStoryDialog');
  const canvas = $('clientStoryCanvas');
  const like = $('clientStoryLike');
  const progress = $('clientStoryProgress');
  let stories = [];
  let liked = new Set();
  let index = 0;
  let identity = '';
  let readOnly = false;
  let version = 0;
  let likeBusy = false;
  let sourceButton = null;
  let pointerStart = null;

  function updateTrackControls() {
    $('clientStoriesBack').disabled = track.scrollLeft <= 5;
    $('clientStoriesForward').disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 6;
  }
  track.addEventListener('scroll', updateTrackControls, { passive: true });
  $('clientStoriesBack').addEventListener('click', () => {
    track.scrollBy({ left: -Math.max(200, track.clientWidth * .65), behavior: 'smooth' });
  });
  $('clientStoriesForward').addEventListener('click', () => {
    track.scrollBy({ left: Math.max(200, track.clientWidth * .65), behavior: 'smooth' });
  });
  window.addEventListener('resize', updateTrackControls, { passive: true });

  function updateLikesView() {
    const article = stories[index];
    if (!article) return;
    const saved = liked.has(article.url);
    like.classList.toggle('is-liked', saved);
    like.setAttribute('aria-pressed', String(saved));
    like.setAttribute('aria-label', saved ? 'Descurtir notícia' : 'Curtir notícia');
    like.querySelector('span').textContent = saved ? 'Curtido' : 'Curtir';
    like.disabled = readOnly || likeBusy;
    like.title = readOnly ? 'O acesso assistido é somente leitura' : '';
    for (const tile of track.querySelectorAll('.client-story-tile')) {
      tile.classList.toggle('is-liked', liked.has(tile.dataset.storyUrl));
    }
  }

  function show(indexRequested) {
    if (!stories.length) return;
    index = Math.max(0, Math.min(stories.length - 1, indexRequested));
    const article = stories[index];
    canvas.dataset.theme = String(index % 4);
    $('clientStorySource').textContent = article.source;
    $('clientStoryCategory').textContent = article.category.toLocaleUpperCase('pt-BR');
    $('clientStoryTitle').textContent = article.title;
    $('clientStoryDescription').textContent = article.description;
    $('clientStoryDescription').hidden = !article.description;
    $('clientStoryDate').textContent = dateFormatter.format(article.publishedAt);
    $('clientStoryPosition').textContent = (index + 1) + ' / ' + stories.length;
    $('clientStoryOpenArticle').href = article.url;
    $('clientStoryPrevious').disabled = index === 0;
    $('clientStoryNext').disabled = index === stories.length - 1;
    $('clientStoryFeedback').textContent = '';
    progress.replaceChildren(...stories.map((_, i) =>
      node('span', 'client-story-progress-segment' + (i < index ? ' done' : i === index ? ' active' : ''))));
    updateLikesView();
  }

  function open(at, button) {
    if (!stories.length) return;
    sourceButton = button || null;
    show(at);
    if (!dialog.open) dialog.showModal();
    $('clientStoryClose').focus({ preventScroll: true });
  }
  function close() { if (dialog.open) dialog.close(); }
  function step(direction) { show(storyStep(index, stories.length, direction)); }

  $('clientStoryClose').addEventListener('click', close);
  $('clientStoryPrevious').addEventListener('click', () => step(-1));
  $('clientStoryNext').addEventListener('click', () => step(1));
  dialog.addEventListener('close', () => {
    if (sourceButton?.isConnected) sourceButton.focus({ preventScroll: true });
    sourceButton = null;
  });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowRight') { event.preventDefault(); step(1); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
  });
  // Pointer Events cobrem toque, mouse e caneta; não capturam cliques nos botões.
  canvas.addEventListener('pointerdown', event => {
    pointerStart = event.target.closest('button,a') ? null : { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener('pointerup', event => {
    const move = storySwipeDirection(pointerStart, { x: event.clientX, y: event.clientY });
    pointerStart = null;
    if (move) step(move);
  });
  canvas.addEventListener('pointercancel', () => { pointerStart = null; });

  like.addEventListener('click', async () => {
    const article = stories[index];
    if (!article || readOnly || likeBusy) return;
    const next = !liked.has(article.url);
    const selectedUrl = article.url;
    likeBusy = true;
    like.disabled = true;
    $('clientStoryFeedback').textContent = '';
    try {
      const saved = await request('news/likes', { url: selectedUrl, liked: next });
      if (saved.liked) liked.add(selectedUrl); else liked.delete(selectedUrl);
      updateLikesView();
    } catch (error) {
      $('clientStoryFeedback').textContent = error.message || 'Não foi possível salvar a curtida.';
    } finally {
      likeBusy = false;
      updateLikesView();
    }
  });

  async function setStories(items, { clientId, assisted = false } = {}) {
    version++;
    const generation = version;
    if (clientId !== identity) liked = new Set();
    identity = clientId || '';
    readOnly = assisted;
    close();
    stories = normalizeClientStories(items);
    track.replaceChildren();
    $('clientStoriesCount').textContent = stories.length
      ? stories.length + (stories.length === 1 ? ' notícia' : ' notícias') : 'Sem notícias novas';
    if (!stories.length) {
      const empty = node('div', 'client-stories-empty', 'Sem notícias recentes no momento.');
      empty.prepend(icon('megaphone'));
      track.append(empty);
    }
    for (let i = 0; i < stories.length; i++) {
      const article = stories[i];
      const button = node('button', 'client-story-tile');
      button.type = 'button';
      button.dataset.storyUrl = article.url;
      button.setAttribute('aria-label', 'Abrir notícia: ' + article.title);
      button.title = article.title;
      const cover = node('span', 'client-story-cover theme-' + i % 4);
      const seal = node('span', 'client-story-seal');
      seal.append(icon('megaphone'));
      cover.append(seal);
      const copy = node('span', 'client-story-tile-caption', article.title);
      button.append(cover, copy);
      button.addEventListener('click', () => open(i, button));
      track.append(button);
    }
    track.scrollLeft = 0;
    requestAnimationFrame(updateTrackControls);
    if (!stories.length) return;
    try {
      const response = await request('news/likes');
      if (generation !== version) return;
      liked = new Set(Array.isArray(response.likes) ? response.likes : []);
      updateLikesView();
    } catch {
      if (generation !== version) return;
      liked = new Set();
      // Notícias continuam acessíveis mesmo se o serviço de curtidas falhar.
    }
  }

  return { setStories, close };
}
