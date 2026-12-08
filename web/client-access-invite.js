// Convite ao Portal do Cliente: o código temporário nunca vai no link de acesso.
// A autenticação permanece vinculada ao CPF/CNPJ/CAEPF e à senha pessoal do cliente.
export const CLIENT_PORTAL_LOGIN_PATH = '/cliente?entrar=1';

export function clientPortalLoginUrl(origin) {
  let url;
  try { url=new URL(CLIENT_PORTAL_LOGIN_PATH,origin); }
  catch { throw new Error('Endereço do portal inválido.'); }
  if (!['https:','http:'].includes(url.protocol)) throw new Error('Endereço do portal inválido.');
  return url.href;
}

export function clientAccessInvitation({
  name='',username='',url,activationCode='',expiresAt='',includeCode=true
}={}) {
  if (typeof url!=='string'||!/^https?:\/\//i.test(url)) throw new Error('Link do cliente inválido.');
  const displayName=String(name||'').trim();
  const login=String(username||'').trim();
  const code=includeCode && typeof activationCode==='string' && activationCode.length
    ? activationCode : '';
  const header=displayName ? 'Olá! O acesso ao Portal do Cliente Maximum Contábil está disponível para '+displayName+'.'
    : 'Olá! Seu acesso ao Portal do Cliente Maximum Contábil está disponível.';
  return [
    header,
    '',
    'Entre pelo link: '+url,
    ...(login ? ['Login (CNPJ/CPF/CAEPF): '+login] : []),
    ...(code ? ['Código de primeiro acesso: '+code] : []),
    ...(code && expiresAt ? ['Validade do código: '+expiresAt] : []),
    '',
    code ? 'No primeiro acesso, use o código para definir sua senha pessoal.'
      : 'Use sua senha pessoal cadastrada. Se ainda não possui senha, solicite um código de ativação à Maximum.',
    'O link é o endereço oficial de acesso; ele não dispensa a autenticação.',
    'Se precisar de ajuda, entre em contato com a equipe Maximum.',
  ].join('\n');
}

export function clientAccessEmailHref({to='',name='',username='',url}={}) {
  const recipient=typeof to==='string'&&/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to.trim())?to.trim():'';
  const subject='Acesso ao Portal do Cliente Maximum Contábil';
  // Não colocar código de ativação na URL mailto: para evitar exposição em logs e histórico.
  const body=clientAccessInvitation({name,username,url,includeCode:false});
  return 'mailto:'+encodeURIComponent(recipient)+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
}
