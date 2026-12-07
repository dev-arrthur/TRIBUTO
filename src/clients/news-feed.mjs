// Fontes RSS públicas e previamente delimitadas. Nunca renderizar HTML vindo do feed.
const SOURCES = Object.freeze([
  { name: 'Receita Federal', url: 'https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/reforma-tributaria-do-consumo/ultimas-noticias/noticias/RSS', host: 'www.gov.br', category: 'Tributário' },
  { name: 'Agência Brasil · Economia', url: 'https://agenciabrasil.ebc.com.br/rss/economia/feed.xml', host: 'agenciabrasil.ebc.com.br', category: 'Economia' },
]);
const CACHE_MS = 20 * 60_000;
const RECENT_MS = 30 * 86400000;
function unescapeXml(s) {
  return s.replace(/&#(x[0-9a-f]+|\d+);/gi, (_, raw) => {
    const value = raw[0]?.toLowerCase() === 'x' ? parseInt(raw.slice(1), 16) : parseInt(raw, 10);
    return Number.isInteger(value) && value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
      ? String.fromCodePoint(value) : '';
  }).replace(/&(?:amp|lt|gt|quot|apos|nbsp);/gi, entity => ({
    '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ',
  })[entity.toLowerCase()] || '');
}
function xmlField(item, name) {
  const open = item.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + name + '>', 'i'));
  return open?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1') ?? '';
}
function textField(item, name, size) {
  return unescapeXml(xmlField(item, name).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, size);
}
export function parseClientNewsRss(xml, source, now = Date.now()) {
  if (typeof xml !== 'string' || xml.length > 550_000) return [];
  const items = [];
  for (const match of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const body = match[1];
    const title = textField(body, 'title', 160);
    const rawLink = textField(body, 'link', 700);
    const date = Date.parse(textField(body, 'pubDate', 100));
    if (!title || !Number.isFinite(date) || now - date > RECENT_MS || date > now + 86400000) continue;
    try {
      const url = new URL(rawLink);
      if (url.protocol !== 'https:' || url.hostname !== source.host || url.username || url.password) continue;
      items.push({
        title, url: url.href, publishedAt: new Date(date).toISOString(),
        description: textField(body, 'description', 235),
        source: source.name, category: source.category,
      });
    } catch { /* links malformados nunca são exibidos */ }
    if (items.length >= 12) break;
  }
  return items;
}

export class ClientNewsFeed {
  constructor(fetchImpl = globalThis.fetch, now = () => Date.now()) {
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.cached = [];
    this.expires = 0;
    this.pending = null;
  }

  async list() {
    if (this.now() < this.expires) return this.cached;
    if (this.pending) return this.pending;
    this.pending = this.refresh();
    try { return await this.pending; } finally { this.pending = null; }
  }

  async refresh() {
    const now = this.now();
    const results = await Promise.allSettled(SOURCES.map(async source => {
      const response = await this.fetchImpl(source.url, {
        headers: { accept: 'application/rss+xml, application/xml, text/xml' },
        signal: AbortSignal.timeout(4500), redirect: 'follow',
      });
      if (!response.ok || Number(response.headers?.get?.('content-length') || 0) > 550_000) throw Error('Feed indisponível');
      const xml = await response.text();
      return parseClientNewsRss(xml, source, now);
    }));
    const news = results.filter(r => r.status === 'fulfilled').flatMap(r => r.value)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .filter((article, i, all) => all.findIndex(other => other.url === article.url) === i)
      .slice(0, 7);
    // Falhas de fontes não derrubam o painel. Notícias antigas não são inventadas.
    this.cached = news;
    this.expires = now + (news.length ? CACHE_MS : 3 * 60_000);
    return news;
  }
}
