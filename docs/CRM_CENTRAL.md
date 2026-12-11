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
