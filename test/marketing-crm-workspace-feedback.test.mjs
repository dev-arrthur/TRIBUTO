import assert from 'node:assert/strict';
import test from 'node:test';
import { CrmEmailFeedbackStore } from '../src/marketing/crm-feedback.mjs';
import { instrumentCrmEmail } from '../src/marketing/crm-email-tracking.mjs';
import { buildCrmEmailMarkup } from '../src/marketing/crm-email-template.mjs';
import { createWorkspaceTransport } from '../src/marketing/workspace-mail.mjs';
import { pageBlocks } from '../src/marketing/crm-pages.mjs';

const key = Buffer.alloc(32, 21).toString('base64');
const token = 'a'.repeat(64);
const blockId = 'avaliacao-1';
const store = new CrmEmailFeedbackStore({}, { key });
const origin = 'https://central.example.com';

test('links de avaliação e de clique só são aceitos com assinatura válida', () => {
  const survey = new URL(store.surveyUrl(origin, token, blockId, '5'));
  assert.equal(survey.pathname, '/crm/avaliar/' + token + '/' + blockId);
  assert.equal(store.verifyAnswer(token, blockId, '5', survey.searchParams.get('sig')), true);
  assert.equal(store.verifyAnswer(token, blockId, '0', survey.searchParams.get('sig')), false);
  const tracked = new URL(store.clickUrl(origin, token, 'https://maximumcontabil.com.br/?p=1&u=2', 3));
  assert.equal(store.verifyClick(token, tracked.searchParams.get('link'), tracked.searchParams.get('id'),
    tracked.searchParams.get('sig')), 'https://maximumcontabil.com.br/?p=1&u=2');
  assert.equal(store.verifyClick(token, 'https://phishing.example.com/', tracked.searchParams.get('id'),
    tracked.searchParams.get('sig')), null);
  assert.equal(store.clickUrl(origin, token, 'http://localhost:3000/admin', 1), null);
});

test('template HTML de e-mail inclui pesquisa e escala de 0 a 5 sem JavaScript', () => {
  const blocks = pageBlocks([
    { id: blockId, type: 'rating', title: 'Como você avalia o atendimento da Maximum?' },
    { id: 'assuntos', type: 'poll', title: 'Quais temas são importantes?', text: 'Fiscal\nContábil\nPessoal' },
  ], { kind:'landing' });
  const html = buildCrmEmailMarkup({ subject:'Maximum Avalia', content:'Obrigado', blocks, origin,
    feedback: (id, option) => store.surveyUrl(origin, token, id, option) });
  assert.match(html, /Como você avalia/);
  assert.match(html, /\/crm\/avaliar\//);
  assert.match(html, /Fiscal/);
  assert.doesNotMatch(html, /<script/i);
  assert.throws(() => pageBlocks([
    { id:'poll-1', type:'poll', title:'Pergunta', text:'Opção única' },
  ], { kind:'landing' }), { status:400 });
});

test('instrumentação adiciona somente URLs assinadas, pixel sem script e preserva descadastro', () => {
  const html = '<html><body><a href="https://maximumcontabil.com.br/informa?a=1&amp;b=2">Notícia</a>'
    + '<a href="' + origin + '/crm/descadastrar/' + token + '">Descadastro</a></body></html>';
  const output = instrumentCrmEmail(html, { origin, feedbackStore:store, trackingToken:token });
  assert.match(output, /\/crm\/clique\//);
  assert.match(output, /\/crm\/abertura\//);
  assert.match(output, /\/crm\/descadastrar\//);
  assert.ok(!output.includes('<script'));
  assert.equal((output.match(/\/crm\/clique\//g)||[]).length, 1);
  const invalid = instrumentCrmEmail(html,{origin,feedbackStore:store,trackingToken:'invalid'});
  assert.equal(invalid, html);
});

test('transportador do Workspace não aceita SMTP arbitrário nem senhas comuns', () => {
  const credentials = { provider:'workspace', host:'smtp.gmail.com', port:465,
    user:'no-reply@maximumcontabil.com.br',password:'abcdefghijklmnop' };
  assert.doesNotThrow(() => createWorkspaceTransport(credentials).close());
  assert.throws(() => createWorkspaceTransport({...credentials,host:'smtp.evil.test'}));
  assert.throws(() => createWorkspaceTransport({...credentials,password:'senha-normal'}));
  assert.throws(() => createWorkspaceTransport({...credentials,user:'attacker@example.com'}));
});
