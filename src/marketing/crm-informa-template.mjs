/**
 * Modelo editorial Maximum Informa, adaptado do HTML da edição #22 fornecido
 * pelo escritório. Tabelas e estilos inline para clientes de e-mail, sem JS.
 * Mantém os blocos editáveis no CRM e os links individuais de pesquisa.
 */
const LOGO = 'https://maximumcnpj.vercel.app/img/logo-maximum-white.png';
const WHATSAPP = 'https://chat.whatsapp.com/LGu8bdpA5UGFFMiYgGAnkY';
const MASCOT = 'https://maximumcontabil.com.br/wp-content/uploads/2026/08/Raposa-fofa-com-camisa-_Maximum_-removebg-preview.png';
const BRAND = '#590D1B';
const ORANGE = '#E9945B';
const TEXT = '#44343A';
const MUTED = '#77656A';
const SAND = '#FBF7F2';

export function isMaximumInformaLayout(blocks) {
  return Array.isArray(blocks) && blocks.some(block =>
    block?.type === 'hero' && block?.variant === 'maximum-informa-v22');
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g,
    character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
}
function url(value, origin) {
  if (typeof value !== 'string' || !value.trim() || /[\u0000-\u0020\\]/.test(value)) return '';
  try {
    const parsed = new URL(value, origin || 'https://maximumcontabil.com.br');
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : '';
  } catch { return ''; }
}
function bodyText(content) {
  return esc(content).replace(/\r?\n/g,'<br>');
}
function cell(inner, background = '#FFFFFF', padding = '18px 40px') {
  return '<tr><td bgcolor="' + background + '" style="background:' + background
    + ';padding:' + padding + '" class="section-pad">' + inner + '</td></tr>';
}
function h2(title) {
  return '<h2 class="article-title" style="font-family:Georgia,Times New Roman,serif;margin:0;color:'
    + BRAND + ';font-size:29px;line-height:1.28;letter-spacing:-.35px">' + esc(title) + '</h2>';
}
function button(label, address) {
  const href = url(address);
  if (!href) return '';
  return '<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="'
    + BRAND + '" style="background:' + BRAND + ';border-radius:7px">'
    + '<a href="' + esc(href) + '" style="display:inline-block;color:#FFFFFF;text-decoration:none;'
    + 'padding:14px 19px;font:700 14px/1.5 Arial,Helvetica,sans-serif">' + esc(label) + '</a>'
    + '</td></tr></table>';
}
function section(block, context) {
  if (block.type === 'heading') {
    const caption = /nesta edição/i.test(block.title) ? '📌 LEITURAS ESSENCIAIS'
      : /conecta max/i.test(block.title) ? 'CONEXÃO MAXIMUM'
        : /radar/i.test(block.title) ? '📅 DE OLHO NAS DATAS' : 'MAXIMUM INFORMA';
    return cell('<p style="font:700 11px/1.7 Arial,Helvetica,sans-serif;letter-spacing:1.4px;color:#A34A28;margin:0 0 12px">'
      + caption + '</p>' + h2(block.title), '#FFFFFF', '34px 40px 7px');
  }
  if (block.type === 'text') return cell(
    '<p style="margin:0;font:15px/1.8 Arial,Helvetica,sans-serif;color:' + TEXT + '">'
    + bodyText(block.text || block.title) + '</p>', '#FFFFFF', '10px 40px 14px');
  if (block.type === 'image') {
    const src = url(block.url, context.origin);
    return src ? cell('<img src="' + esc(src) + '" alt="' + esc(block.alt)
      + '" width="620" style="display:block;width:100%;max-width:620px;height:auto;border:0;border-radius:9px">',
      '#FFFFFF', '12px 40px 20px') : '';
  }
  if (block.type === 'list') {
    const items = String(block.text || '').split(/\r?\n/).map(part=>part.trim()).filter(Boolean).slice(0,25);
    return cell((block.title ? '<h3 style="font:700 20px/1.4 Georgia,serif;color:' + BRAND
      + ';margin:0 0 10px">' + esc(block.title) + '</h3>' : '')
      + '<ul style="margin:0;padding:0 0 0 22px;font:15px/1.78 Arial,Helvetica,sans-serif;color:' + TEXT
      + '">' + items.map(item => '<li style="padding:0 0 6px">' + esc(item) + '</li>').join('') + '</ul>',
      '#FFFFFF','12px 40px 18px');
  }
  if (block.type === 'quote') {
    return cell('<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0"'
      + ' style="background:#F9EDE1;border:1px solid #EDC6A9;border-left:4px solid ' + ORANGE
      + ';border-radius:9px"><tr><td style="padding:19px 22px">'
      + (block.title ? '<strong style="font:700 15px/1.5 Arial,Helvetica,sans-serif;color:' + BRAND
        + ';display:block;margin-bottom:7px">' + esc(block.title) + '</strong>' : '')
      + '<p style="margin:0;font:14px/1.72 Arial,Helvetica,sans-serif;color:' + TEXT + '">'
      + bodyText(block.text) + '</p></td></tr></table>', '#FFFFFF', '12px 40px 18px');
  }
  if (block.type === 'button' || block.type === 'video') {
    return cell(button(block.title || 'Saiba mais', block.url || context.action), '#FFFFFF','8px 40px 24px');
  }
  if (block.type === 'divider') return '<tr><td style="padding:12px 40px"><div style="height:1px;background:#EBDFD7"></div></td></tr>';
  if (block.type === 'spacer') return '<tr><td height="15" style="font-size:1px;line-height:15px">&nbsp;</td></tr>';
  if (block.type === 'links') {
    const items = String(block.text || '').split(/\r?\n/).map(row=>row.trim()).filter(Boolean).slice(0,12);
    return cell((block.title ? h2(block.title) : '') + items.map(row=>{
      const index = row.indexOf('|');
      const href = index>0 ? url(row.slice(index+1).trim(),context.origin) : '';
      return href ? '<p style="margin:10px 0"><a href="' + esc(href) + '" style="font:700 14px/1.6 Arial,Helvetica,sans-serif;color:'
        + BRAND + '">' + esc(row.slice(0,index).trim()) + '</a></p>' : '';
    }).join(''), '#FFFFFF','12px 40px 19px');
  }
  // Keep campaign-specific feedback/unsubscribe links from the standard renderer.
  return typeof context.renderBlock === 'function'
    ? context.renderBlock(block, context) : '';
}

export function buildMaximumInformaMarkup({
  subject='', content='', blocks=[], action='', unsubscribe='', origin='',
  feedback=null, renderBlock=null
} = {}) {
  const cover=blocks.find(block => block?.type==='hero' && block.variant==='maximum-informa-v22');
  const number=/#\s*(\d{1,4})/.exec(subject)?.[1] || '—';
  const current=new Date();
  const month=new Intl.DateTimeFormat('pt-BR', {month:'long',year:'numeric',timeZone:'America/Sao_Paulo'})
    .format(current).toUpperCase();
  const subtitle=cover?.text || 'Notícias que esclarecem. Orientação para as decisões do seu negócio.';
  const title=cover?.title || 'MAXIMUM INFORMA';
  const inside=blocks.filter(block => block !== cover).map(block =>
    section(block,{ action, unsubscribe, origin, feedback, renderBlock })).join('');
  const intro=content ? cell('<p style="font:15px/1.75 Arial,Helvetica,sans-serif;color:'+ TEXT
      +';margin:0">'+bodyText(content)+'</p>',SAND,'24px 40px') : '';
  const newsletter='<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"'
    +' class="wrap" style="width:100%;max-width:700px;table-layout:fixed;background:#FFFFFF;border-radius:16px;overflow:hidden">'
    +'<tr><td bgcolor="'+ORANGE+'" height="6" style="height:6px;font-size:1px;line-height:6px">&nbsp;</td></tr>'
    +'<tr><td bgcolor="'+BRAND+'" style="background:'+BRAND+';padding:27px 40px" class="header-pad">'
      +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>'
      +'<td class="stack"><a href="https://maximumcontabil.com.br/" style="text-decoration:none"><img src="'
      +LOGO+'" alt="Maximum Assessoria Contábil" width="204" style="display:block;width:204px;max-width:100%;height:auto;border:0"></a></td>'
      +'<td class="stack edition" align="right" width="135"><span style="display:block;font:700 10px/1.6 Arial,sans-serif;letter-spacing:1.5px;color:#F1AB7B">NEWSLETTER</span>'
      +'<strong style="font:700 19px/1.5 Arial,sans-serif;color:#FFFFFF">EDIÇÃO #'+esc(number)+'</strong></td>'
      +'</tr></table></td></tr>'
    +'<tr><td bgcolor="'+SAND+'" class="hero-pad" style="background:'+SAND+';padding:34px 40px 39px">'
      +'<p style="margin:0 0 12px;font:700 11px/1.6 Arial,sans-serif;letter-spacing:1.6px;color:#A65B38">'
      +esc(month)+' • INFORMAÇÃO, ATUALIZAÇÃO E CONEXÃO</p>'
      +'<h1 style="font:700 35px/1.2 Georgia,Times New Roman,serif;letter-spacing:-.6px;color:'+BRAND+';margin:0">'
      +'📰 '+esc(title.toUpperCase())+'</h1>'
      +'<p style="font:15px/1.7 Arial,Helvetica,sans-serif;color:'+MUTED+';margin:13px 0 0">'
      +bodyText(subtitle)+'</p>'
      +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"'
      +' style="margin-top:22px;background:#F9EDE1;border:1px solid #EDC6A9;border-radius:10px">'
      +'<tr><td style="padding:24px 25px">'
      +'<p style="margin:0 0 8px;font:700 11px/1.6 Arial,sans-serif;color:#A34A28;letter-spacing:1.4px">'
      +'CONVITE ESPECIAL • COMUNIDADE MAXIMUM</p>'
      +'<h2 style="margin:0 0 10px;color:'+BRAND+';font:700 23px/1.3 Georgia,Times New Roman,serif">'
      +'As novidades da Maximum, também no seu WhatsApp.</h2>'
      +'<p style="font:14px/1.7 Arial,sans-serif;margin:0 0 16px;color:'+TEXT+'">'
      +'Participe da comunidade para acompanhar notícias, comunicados e lembretes importantes.</p>'
      +button('ENTRAR NA COMUNIDADE DO WHATSAPP',WHATSAPP)+'</td></tr></table>'
      +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px">'
      +'<tr><td class="stack" width="68%" valign="middle">'
      +'<h2 style="margin:0 0 10px;font:700 26px/1.25 Georgia,Times New Roman,serif;color:'+BRAND+'">'
      +'Informação que conecta.</h2>'
      +'<p style="margin:0;font:14px/1.75 Arial,sans-serif;color:'+TEXT+'">'
      +'Atualizações e orientações relevantes para as decisões do seu negócio.</p></td>'
      +'<td class="stack mascot-area" width="32%" align="center">'
      +'<img src="'+MASCOT+'" alt="Max, mascote da Maximum" width="136"'
      +' style="width:136px;max-width:100%;height:auto"></td></tr></table>'
      +'</td></tr>'
    +intro+inside
    +(action && url(action,origin) ? cell(button('Acessar conteúdo completo',url(action,origin)),'#FFFFFF','15px 40px 25px') : '')
    +'<tr><td bgcolor="'+BRAND+'" class="footer-pad" style="padding:31px 40px;background:'+BRAND+'">'
      +'<p style="margin:0 0 8px;color:#F1AB7B;font:700 11px/1.5 Arial,sans-serif;letter-spacing:1.2px">'
      +'MAXIMUM INFORMA • '+esc(month)+'</p>'
      +'<strong style="font:700 20px/1.5 Arial,sans-serif;color:#FFFFFF">Equipe Maximum</strong>'
      +'<p style="font:13px/1.8 Arial,sans-serif;color:#F2DAD7;margin:10px 0">'
      +'Conexão, estratégia e informação para o seu negócio.<br>#JuntosSomosMaximum</p>'
      +'<p style="font:12px/1.8 Arial,sans-serif;margin:10px 0;color:#F2DAD7">'
      +'<a style="color:#F9C6A7" href="https://maximumcontabil.com.br/">maximumcontabil.com.br</a>'
      +' • Juiz de Fora/MG • (32) 3212-5584</p>'
      +(unsubscribe && url(unsubscribe,origin) ? '<p style="font:12px/1.6 Arial,sans-serif;color:#F2DAD7;margin:12px 0 0">'
      +'Não deseja receber nossos e-mails? <a style="color:#F9C6A7" href="'+esc(url(unsubscribe,origin))+'">'
      +'Cancelar inscrição</a>.</p>' : '<p style="font:11px/1.5 Arial,sans-serif;color:#F2DAD7">O link individual de descadastro será incluído no envio.</p>')
      +'</td></tr></table>';
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">'
    +'<meta name="viewport" content="width=device-width,initial-scale=1">'
    +'<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">'
    +'<title>'+esc(subject||'Maximum Informa')+'</title>'
    +'<style>@media only screen and (max-width:700px){.outer{padding:12px 8px!important}'
    +'.wrap{width:100%!important;border-radius:12px!important}'
    +'.header-pad,.hero-pad,.section-pad,.footer-pad{padding-left:23px!important;padding-right:23px!important}'
    +'.stack{display:block!important;width:100%!important;box-sizing:border-box!important}'
    +'.edition{text-align:left!important;padding-top:14px!important}.mascot-area{padding-top:20px!important}}'
    +'@media only screen and (max-width:380px){.outer{padding:0!important}'
    +'.header-pad,.hero-pad,.section-pad,.footer-pad{padding-left:20px!important;padding-right:20px!important}}'
    +'</style></head><body style="margin:0;padding:0;background:#EEE8E2;color:'+TEXT+'">'
    +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"'
    +' style="width:100%;background:#EEE8E2"><tr><td align="center" class="outer" style="padding:35px 12px 45px">'
    +'<!--[if mso]><table role="presentation" width="700" align="center" border="0" cellspacing="0" cellpadding="0"><tr><td><![endif]-->'
    +newsletter+'<!--[if mso]></td></tr></table><![endif]-->'
    +'</td></tr></table></body></html>';
}
