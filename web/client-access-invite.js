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


// Checklist orientativo; o servidor continua sendo a autoridade de acesso.
export function clientAccessReadiness(client = {}, access = {}) {
  const active=client.active===true;
  const status=access?.status || 'unconfigured';
  const credentials=status==='active';
  const pending=status==='activation_pending' || status==='activation_in_progress';
  const enabled=Array.isArray(client.modules) && client.modules.includes('documentos');
  const hasContact=Array.isArray(client.contacts) && client.contacts.some(
    contact=>typeof contact?.email==='string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim())
  );
  return [
    {key:'company',label:'Cadastro da empresa',ready:active,
      detail:active?'Empresa ativa e disponível para login.':'Ative o cadastro antes de liberar o portal.'},
    {key:'credentials',label:'Senha de acesso',ready:credentials,
      detail:credentials?'Cliente já definiu uma senha pessoal.'
        :pending?'Código enviado ou aguardando definição da senha.'
        :status==='activation_expired'?'Código expirado; gere um novo em Dados de acesso.'
        :status==='revoked'?'Acesso revogado; gere um novo código somente com autorização.'
        :'Gere um código de ativação para o primeiro acesso.'},
    {key:'documents',label:'Módulo Documentos',ready:enabled,
      detail:enabled?'Solicitações e envio de documentos habilitados.'
        :'Habilite o módulo Documentos para permitir envios no aplicativo.'},
    {key:'contact',label:'E-mail de contato',ready:hasContact,optional:true,
      detail:hasContact?'Contato disponível para preparar o convite.'
        :'Cadastre um e-mail para facilitar o compartilhamento do convite.'},
  ];
}

// Abre apenas uma mensagem preparada. Nunca inclui código temporário,
// CNPJ/CPF nem outros dados pessoais em parâmetros enviados ao WhatsApp.
export function clientAccessWhatsAppHref(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    throw new Error('Link do portal inválido.');
  }
  const message=[
    'Olá! Segue o acesso ao Portal do Cliente Maximum Contábil:',
    '',
    url,
    '',
    'Entre com seu CNPJ, CPF ou CAEPF e a senha pessoal.',
    'Se for o primeiro acesso, solicite o código de ativação à equipe Maximum.',
    'Por segurança, não compartilhe senhas ou códigos de acesso.',
  ].join('\n');
  return 'https://wa.me/?text='+encodeURIComponent(message);
}
