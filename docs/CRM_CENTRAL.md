# Maximum CRM Central — Marketing do TRIBUTO

## Visão geral

A Central está disponível em **Setor → Marketing → CRM**, com navegação lateral:

1. **Visão Geral** — indicadores reais da base, campanhas recentes e saúde do consentimento.
2. **Contatos** — importação e exportação CSV, edição, tags e situação do consentimento.
3. **Campanhas** — editor, fila de envio, histórico, destinatários e relatório por campanha.
4. **Páginas** — captura de inscrições com confirmação e páginas públicas de descadastro.
5. **Segmentos** — públicos definidos por interesses. O envio considera apenas contatos inscritos.
6. **Automações** — jornadas com até oito e-mails e intervalos de até 90 dias entre etapas.
7. **Google Analytics** — métricas reais do GA4, evolução de sessões, canais e buscas do Search Console.
8. **Integrações** — conectar remetente Resend e conta Google autorizada.

A implementação aproveita a base existente de CRM, consentimento e filas de entrega do TRIBUTO. Nenhum dado fictício é apresentado para as integrações não configuradas.

## Preparação segura do servidor

Defina na infraestrutura de produção (hPanel/secrets, nunca em arquivos commitados):

```bash
CRM_PUBLIC_URL=https://SEU-DOMINIO/
CRM_INTEGRATIONS_KEY=CHAVE_ALEATORIA_BASE64_32_BYTES
CRM_RESEND_WEBHOOK_SECRET=whsec_...
GOOGLE_MARKETING_CLIENT_ID=...
GOOGLE_MARKETING_CLIENT_SECRET=...
GOOGLE_MARKETING_REDIRECT_URI=https://SEU-DOMINIO/v1/platform/marketing/crm/google/callback
```

Gere `CRM_INTEGRATIONS_KEY` uma única vez com `openssl rand -base64 32`. Essa chave AES-256-GCM é necessária para armazenar de forma criptografada a chave Resend e o refresh token do Google. **Nunca substitua a chave em uso sem planejar a reconexão das integrações.**

`CRM_PUBLIC_URL` precisa ter HTTPS e terminar em **/**, sem caminho, query, credenciais ou fragmento.

O provedor **Resend** continua também configurável pelo modo legado, através de:

```bash
CRM_EMAIL_PROVIDER=resend
CRM_RESEND_API_KEY=re_...
CRM_EMAIL_FROM=Maximum Contábil <comunicacao@SEU-DOMINIO>
```

A configuração feita pelo painel tem preferência sobre a configuração legada. Se o painel for desconectado, o remetente via ambiente permanece disponível, se configurado. Os campos de segredo nunca são devolvidos à interface.

## Conectar remetente por dentro do CRM

1. Verifique o domínio de envio no Resend e configure os registros de autenticação **SPF, DKIM e DMARC** conforme o provedor.
2. Abra **Marketing → CRM → Integrações**.
3. Informe o nome exibido, endereço remetente, endereço de resposta opcional e a chave API do Resend.
4. Salve e envie um **e-mail de teste**. Essa ação tem limite de 1 tentativa por minuto, por ambiente.
5. Configure o webhook do Resend em `https://SEU-DOMINIO/v1/marketing/resend/webhook` e armazene o segredo de assinatura em `CRM_RESEND_WEBHOOK_SECRET`. O webhook alimenta eventos do provedor, como entregas, aberturas e cliques.

**Importante:** e-mails de teste não comprovam, sozinhos, a entrega de todos os destinatários. Use uma lista consentida e acompanhe reputação, rejeições e limites de envio. O sistema exige consentimento e exclui contatos descadastrados da audiência.

## Conectar o Google

1. Crie ou selecione um projeto no Google Cloud com o OAuth Consent Screen adequado.
2. Ative as APIs **Google Analytics Data API**, **Google Analytics Admin API** e **Google Search Console API**.
3. Crie um cliente OAuth do tipo **Web application**.
4. Configure a **URI de redirecionamento autorizada exata**:
   `https://SEU-DOMINIO/v1/platform/marketing/crm/google/callback`
5. Preencha `GOOGLE_MARKETING_CLIENT_ID`, `GOOGLE_MARKETING_CLIENT_SECRET` e `GOOGLE_MARKETING_REDIRECT_URI` no ambiente do servidor.
6. Em **CRM → Integrações**, clique em **Conectar conta Google** e autorize permissões de leitura. A conta deve possuir acesso às propriedades GA4 e aos sites do Search Console desejados.
7. Após a conexão, selecione a **propriedade GA4** e/ou o **site Search Console** e salve.
8. Acesse **CRM → Google Analytics**, selecione um período de até 90 dias e consulte os relatórios.

**Métricas GA4:** usuários, sessões, sessões engajadas, visualizações e canais de aquisição. **Search Console:** consultas principais com cliques, impressões, CTR e posição. A soma mostrada das pesquisas principais **não** é o total global do site. Caso uma API falhe, o painel informa a indisponibilidade, sem inventar resultados. Google Ads não foi integrado nesta etapa e não é apresentado como dado disponível.

O login usa OAuth 2.0 com `state` de uso único, vinculado à sessão e com expiração de 10 minutos. Os tokens são armazenados criptografados no banco; o front-end recebe apenas os metadados de status e os resultados autorizados. Os endpoints do CRM continuam exigindo sessão, permissões do setor e proteção CSRF para alterações.

## Contatos, consentimento e LGPD

- **Importação CSV:** até 500 registros por arquivo (máximo de 96 KB), com campos `email;nome;interesses;status;origem`.
- **Pendente:** contato conhecido, sem autorização válida para campanhas.
- **Inscrito:** cadastro com origem do consentimento documentada e apto a receber campanhas.
- **Descadastrado:** excluído da audiência de disparos; reativação requer uma nova autorização verificável.
- **Descadastro automático:** link individual de cancelamento incluído no e-mail, com `List-Unsubscribe` e suporte a one-click.
- **Segmentos:** públicos filtrados pelos interesses dos contatos inscritos. Descadastros e mudanças de consentimento são respeitados mesmo após preparar uma campanha.
- **Auditoria:** alteração de integrações, cadastros, campanhas e jornadas gera registros internos conforme as regras do módulo.

As ferramentas de consentimento ajudam na conformidade, mas **não substituem** governança de base legal, política de privacidade, retenção, atendimento a direitos dos titulares e análise jurídica da LGPD.

## Limites e publicação

- **Envio real** depende de domínio verificado, API key Resend válida e infraestrutura de saída.
- **Métricas Google reais** dependem de OAuth e de autorização sobre GA4 e Search Console.
- **Aberturas/cliques por e-mail** dependem de eventos medidos pelo provedor; não são necessariamente indicadores perfeitos (ex.: bloqueio de imagens).
- **Visualização de Google Ads**, faturamento e campanhas pagas não estão conectados nesta versão.
- **Sem exclusão física automatizada** de contatos nesta versão para preservar integridade de histórico e supressão de envio. A edição e o descadastro estão disponíveis; solicitações de apagamento devem seguir o procedimento de privacidade da empresa.
- Não publicar alterações em produção sem verificar o fluxo completo, testes e configuração das variáveis.

## Verificação

```bash
npm ci
npm test
npm run build
```

Roteiros de aceite:
- Administrador/gestor edita integrações; leitor consulta sem conseguir alterar.
- Conta Google não configurada exibe instruções, sem métricas falsas.
- Consentimento não é criado automaticamente ao importar uma lista sem origem.
- Descadastro bloqueia envios posteriores; confirmação exige prova de intenção.
- Envio de teste falha com mensagem segura em caso de domínio não verificado.
- Anonimização/remoção de contatos não deve ser simulada por exclusão do navegador.

---

## Atualização 11/12/2026 — Maximum CRM: Google Workspace, templates e avaliações

### Remetente e SMTP seguro

O remetente oficial é **Maximum Contábil <no-reply@maximumcontabil.com.br>**. Em Marketing → CRM → Integrações → Google Workspace, o gestor cadastra a conta Workspace, a **senha de aplicativo do Google de 16 letras**, opcionalmente o endereço de resposta, testa a autenticação SMTP e envia um e-mail de teste. Não é possível utilizar a senha normal da conta. O cadastro exige CRM_INTEGRATIONS_KEY (Base64 de 32 bytes, estável entre implantações) e CRM_PUBLIC_URL (origem HTTPS terminada em /), configuradas somente no servidor. A senha fica criptografada com AES-256-GCM no banco.

Nodemailer usa somente smtp.gmail.com:465 com TLS. O endereço remetente visível é sempre no-reply@maximumcontabil.com.br, que deve ser a conta autenticada ou um alias devidamente autorizado. O gestor deve confirmar políticas SMTP e autenticação de dois fatores do Google Workspace. O sistema aplica um intervalo de envio de aproximadamente 60 segundos por mensagem na fila para respeitar os limites operacionais, mas isso não garante cotas diárias ou a entrega final. Se senhas de app forem bloqueadas pelo administrador Google Workspace, este modo não pode ser ativado sem ajustar a política ou futuramente implementar um fluxo de autenticação SMTP OAuth2; a senha principal não é uma alternativa segura.

### Google Analytics dentro do painel

O gestor pode cadastrar Client ID e Client Secret de uma aplicação OAuth Web do Google Cloud, com os segredos criptografados em repouso. O painel gera a URI de redirecionamento HTTPS apropriada (SEU_DOMINIO/v1/platform/marketing/crm/google/callback), autoriza a conta via OAuth e permite escolher propriedades do GA4 e sites do Search Console. Se a conta autorizar exatamente uma propriedade ou site, a seleção inicial ocorre automaticamente.

**A criação inicial do aplicativo OAuth e a ativação das APIs Google Analytics Data, Analytics Admin e Search Console no Google Cloud ainda precisam ser feitas no projeto Google Cloud pelo administrador.** Nenhum login de Analytics sozinho cria o aplicativo ou concede essas permissões. O painel exibe erros de conexão, e não números fictícios.

### Templates exclusivamente para e-mail e páginas auxiliares

Ao abrir Marketing → CRM → Páginas → Nova página, uma galeria mostra cards de prévia para Maximum Informa, Maximum Alerta, Maximum Avalia, Convite, Boas-vindas, Comunicado, Novidade, Inscrição e Descadastro. Há também opção de começar em branco.

O tipo **E-mail HTML** guarda internamente o modelo para envio como corpo de campanha, sem publicar uma página web de conteúdo. O tipo **Inscrição** usa uma página segura para receber formulários de aceite. O tipo **Descadastro** utiliza confirmação segura via link individual; essas duas páginas auxiliares são necessárias porque clientes de e-mail não executam JavaScript e formulários HTML de maneira confiável.

### Perguntas, cliques e métricas honestas

O editor permite inserir avaliações de 0 a 5 e enquetes de 2 a 8 alternativas. Em mensagens HTML, as opções viram links assinados para confirmação em página segura. Uma resposta só é registrada após POST de confirmação; a área Avaliações do CRM mostra e-mail, nome, campanha, pergunta, resposta e data. Também há exportação CSV e gráficos de distribuição de notas.

Abertura por pixel de imagem e clique por redirecionamento são **estimativas**: caches do Gmail, bloqueio de imagens, sistemas antiphishing e prévias podem gerar falsos positivos e falsos negativos. O tempo de leitura de uma mensagem dentro de uma caixa de entrada não é rastreável com precisão. O tempo visível medido em páginas web usa o sistema de tracking existente, sujeito às regras de identificação e consentimento. O sistema não deve declarar que um e-mail foi lido ou que a mensagem chegou à caixa de entrada somente porque o SMTP aceitou o envio.

### Checklist de implantação

1. Executar npm ci, npm test e npm run build, com GitHub Actions aprovado.
2. Atualizar de fato o código do Hostinger Web App pela branch main e reiniciar o processo Node (merge isolado não publica o site).
3. Verificar login, /healthz e a disponibilidade dos novos módulos /talk-quick-menu.js, /marketing-crm-central.js e /marketing-crm-journeys.js, sem disponibilizar arquivos internos.
4. Testar Nodemailer com conta e senha de app reais; conferir domínio autorizado, cabeçalhos de descadastro e eventuais restrições de quota.
5. Testar autorização do GA4/Search Console, gravação de respostas confirmadas e rotas de cancelamento de inscrição.
6. Revisar a política de privacidade, a LGPD e o registro de consentimento antes de iniciar o acompanhamento individual de engajamento.
