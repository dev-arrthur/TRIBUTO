/**
 * Email clients strip JavaScript. These links and the image pixel provide only
 * estimated unique opens and actual redirect requests, not read time.
 * All destinations are server-signed to avoid an open redirect.
 */
export function instrumentCrmEmail(html, { origin, feedbackStore, trackingToken } = {}) {
  if (!feedbackStore?.configured || typeof trackingToken !== 'string' || !/^[a-f0-9]{64}$/.test(trackingToken)
    || !/^https:\/\//.test(origin || '')) return html;
  let index = 0;
  const converted = html.replace(/href="([^"]+)"/gi, (match, encoded) => {
    if (index >= 100) return match;
    const raw = encoded.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"');
    let url;
    try { url = new URL(raw, origin); } catch { return match; }
    if (url.protocol !== 'https:' || url.username || url.password) return match;
    if (url.origin === origin && /^\/crm\/(descadastrar|confirmar|avaliar|descadastro|clique|abertura)\//.test(url.pathname)) return match;
    const dest = feedbackStore.clickUrl(origin, trackingToken, url.toString(), index++);
    return dest ? 'href="' + dest.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"' : match;
  });
  const pixel = '<img src="' + origin + '/crm/abertura/' + trackingToken
    + '.gif" alt="" width="1" height="1" style="display:block;width:1px;height:1px;opacity:0" referrerpolicy="no-referrer">';
  return converted.replace('</body>', pixel + '</body>');
}
