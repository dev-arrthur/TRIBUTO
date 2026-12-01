import { resourceAllowed } from './resource-permissions.js';

const TOPICS = [
  {
    id: 'documents', label: 'Documentos da empresa', matches: /document|nota|nf.?e|nfc|ct.?e|cnd|certid|pend[eê]ncia|certificado/i,
    answer: 'Em Empresas & Clientes, abra a ficha e escolha Módulos → Fiscal. Em Documentos fiscais, pesquise a nota por número ou chave. Em Pendências, confira os apontamentos e a data da coleta.',
    link: 'Abrir Empresas & Clientes', href: '/home#companies'
  },
  {
    id: 'portfolio', label: 'Painel Tributário', matches: /document|nota|nf.?e|carteira|cnpj|empresa|fisc|tribut|regular|atras/i,
    answer: 'No Painel Tributário, escolha uma situação para filtrar sua carteira. Abra a empresa para consultar os documentos, as pendências e as fontes disponíveis. “Sem informação” indica que faltam dados para classificar a empresa.',
    link: 'Abrir Painel Tributário', href: '/setor/fiscal'
  },
  {
    id: 'companies', label: 'Responsáveis pela empresa', matches: /respons[aá]ve|t[eé]cnic|empresa|client|cnpj|cpf/i,
    answer: 'Em Empresas & Clientes, pesquise pelo código, nome ou documento. Clique nas fotos no centro da linha para ver os responsáveis técnicos e abrir uma conversa no Talk.',
    link: 'Localizar empresa', href: '/home#companies'
  },
  {
    id: 'tickets', label: 'Chamados de TI', matches: /chamado|suporte|help\s?desk|tecnologia|\bti\b|problema/i,
    answer: 'Em Chamados, clique em Abrir chamado, escolha a prioridade e descreva o que aconteceu. Depois, abra o chamado na lista para acompanhar as respostas da TI.',
    link: 'Abrir Chamados', href: '/chamados'
  },
  {
    id: 'tasks', label: 'Tarefas de Marketing', matches: /tarefa|marketing|quadro|campanha|checklist/i,
    answer: 'No quadro de Marketing, clique em uma tarefa para ver prazo, participantes, checklist e anexos.',
    link: 'Abrir quadro de tarefas', href: '/setor/marketing?painel=tasks'
  },
  {
    id: 'talk', label: 'Conversar no Talk', matches: /talk|convers|mensagem|colega|bate.papo/i,
    answer: 'No Talk, selecione um colega para abrir uma conversa direta ou escolha um grupo do setor.',
    link: 'Abrir Talk'
  }
];

function topicsFor(session) {
  const admin = session.user.role === 'admin';
  const allowed = new Set(['tickets', 'talk']);
  if (resourceAllowed(session, 'clients')) {
    allowed.add('companies');
    if (admin) allowed.add('documents');
  }
  if (admin || session.capabilities?.fiscal?.fiscalDocumentsRead) allowed.add('portfolio');
  if (session.capabilities?.marketing?.workItemRead) allowed.add('tasks');
  return TOPICS.filter(topic => allowed.has(topic.id));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function mountVirtualAssistant(talkButton, session, { openTalk }) {
  const topics = topicsFor(session);
  const button = element('button', 'va-launcher');
  button.type = 'button';
  button.title = 'Assistente virtual';
  button.setAttribute('aria-label', 'Abrir assistente virtual');
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', 'maximumAssistant');
  button.setAttribute('aria-expanded', 'false');
  button.append(element('span', 'va-star', '✦'));

  const panel = element('section', 'va-panel');
  panel.id = 'maximumAssistant';
  panel.popover = 'auto';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', 'maximumAssistantTitle');
  panel.innerHTML = `
    <header class="va-header">
      <div><h2 id="maximumAssistantTitle">Assistente virtual</h2><p>Guia da Central Maximum</p></div>
      <button type="button" class="va-close" aria-label="Fechar assistente virtual">×</button>
    </header>
    <div class="va-content">
      <p class="va-intro">Selecione um assunto ou escreva o que procura. A integração com IA estará disponível em breve.</p>
      <div class="va-topics" role="group" aria-label="Assuntos disponíveis"></div>
      <div class="va-log" role="log" aria-label="Conversa com a assistente" aria-live="polite" aria-relevant="additions"></div>
    </div>
    <form class="va-form">
      <input type="text" maxlength="300" aria-label="Pergunta para a assistente" placeholder="O que você procura?" autocomplete="off">
      <button type="submit" aria-label="Enviar pergunta" title="Enviar pergunta" disabled><i class="bi bi-send" aria-hidden="true"></i></button>
    </form>`;
  const log = panel.querySelector('.va-log');
  const content = panel.querySelector('.va-content');
  const form = panel.querySelector('form');
  const input = form.querySelector('input');
  const send = form.querySelector('button');
  const closeButton = panel.querySelector('.va-close');

  function close() {
    if (panel.matches(':popover-open')) panel.hidePopover();
  }
  function answer(question, topic) {
    const turn = element('div', 'va-turn');
    turn.append(element('p', 'va-question', question));
    const reply = element('div', 'va-answer');
    reply.append(element('p', '', topic?.answer || 'Ainda consigo orientar pelos assuntos acima. Se precisar de ajuda da equipe, abra um chamado de TI.'));
    const target = topic || topics.find(entry => entry.id === 'tickets');
    const link = element(target.href ? 'a' : 'button', 'va-link', target.link);
    if (target.href) {
      link.href = target.href;
      link.addEventListener('click', close);
    } else {
      link.type = 'button';
      link.addEventListener('click', () => { close(); openTalk(); });
    }
    reply.append(link);
    turn.append(reply);
    log.append(turn);
    content.scrollTop = content.scrollHeight;
  }
  for (const topic of topics) {
    const choice = element('button', '', topic.label);
    choice.type = 'button';
    choice.addEventListener('click', () => answer(topic.label, topic));
    panel.querySelector('.va-topics').append(choice);
  }
  input.addEventListener('input', () => { send.disabled = !input.value.trim(); });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    answer(text, topics.find(topic => topic.matches.test(text)));
    input.value = '';
    send.disabled = true;
    input.focus();
  });
  button.popoverTargetElement = panel;
  panel.addEventListener('toggle', () => {
    const isOpen = panel.matches(':popover-open');
    button.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) closeButton.focus({ preventScroll: true });
  });
  closeButton.addEventListener('click', () => { close(); button.focus({ preventScroll: true }); });
  talkButton.before(button);
  document.body.append(panel);
  return { close, destroy() { close(); button.remove(); panel.remove(); } };
}
