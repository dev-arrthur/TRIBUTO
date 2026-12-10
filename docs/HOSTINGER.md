# Publicar o painel e a API na Hostinger Web Apps

O TRIBUTO usa um Web App Node.js para o painel, a API e a coleta de NFS-e das 22h. O MySQL guarda a fila, os últimos NSUs confirmados, os metadados fiscais e o cofre cifrado dos certificados. O agente Windows permanece disponível para fontes locais da Maximum.

## Pré-requisitos

- Web App Node.js e domínio/subdomínio com HTTPS no plano contratado.
- Acesso do GitHub ao repositório privado `dev-arrthur/TRIBUTO`.
- Banco MySQL criado em **Websites → Gerenciar → Bancos de dados → MySQL** (o nome da seção pode variar no hPanel), com usuário e senha exclusivos para TRIBUTO. Confirme host, porta, cota e acesso do Web App ao banco no próprio hPanel.
- Segredo de configuração inicial gerado fora do repositório.

Gere um código inicial aleatório em **PowerShell** no computador do administrador. Coloque apenas o hash no hPanel e use o código original uma vez na tela de cadastro inicial:

```powershell
$setupBytes = [byte[]]::new(32)
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($setupBytes)
$setupToken = [BitConverter]::ToString($setupBytes).Replace('-', '').ToLowerInvariant()
$sha = [Security.Cryptography.SHA256]::Create()
$setupTokenHash = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($setupToken))).Replace('-', '').ToLowerInvariant()
$sha.Dispose()
$rng.Dispose()
```

Guarde `$setupToken` até concluir o primeiro acesso. Não inclua esse valor, a senha MySQL ou o token do agente em arquivos do Git.

## Configuração no hPanel

1. Crie o banco e o usuário MySQL. Anote **host, porta, nome do banco e usuário** exatamente como exibidos no hPanel; o host pode diferir de `127.0.0.1` conforme a infraestrutura da conta. Permita ao usuário criar tabelas e índices na primeira inicialização, pois o aplicativo prepara seu esquema automaticamente.
2. Em **Websites → Create site → Web App**, importe o repositório privado, branch `main`. Use **Framework: Other**, raiz `/`, Node.js 22/24 se disponíveis e entrada `src/api/main.mjs`. Não há diretório de saída estático; o próprio Node serve `web/`. Se for exigido comando de build, use `npm run build`.
3. Defina as variáveis na configuração do Web App. O exemplo `.env.example` serve apenas de referência local; não publique `.env`.
4. Publique e abra `https://SEU-DOMINIO/healthz` e a página inicial. Crie o administrador com `$setupToken`, configure empresas, usuários, permissões e agente.
5. Remova `BOOTSTRAP_ADMIN_TOKEN_SHA256` das variáveis após criar o primeiro administrador. O banco bloqueia uma segunda configuração inicial. Enquanto estiver presente, essa variável é validada a cada inicialização, mesmo com a configuração inicial concluída; um valor inválido impede o processo de iniciar.

| Variável | Valor no Web App |
| --- | --- |
| `MYSQL_HOST` | Host do MySQL informado no hPanel; use `127.0.0.1` somente se for o host indicado. |
| `MYSQL_PORT` | Porta informada no hPanel, normalmente `3306`. |
| `MYSQL_USER` | Usuário exclusivo do TRIBUTO. |
| `MYSQL_PASSWORD` | Senha do usuário MySQL, configurada somente como variável secreta. |
| `MYSQL_DATABASE` | Nome exato do banco criado no hPanel. |
| `CLIENT_CERT_ENCRYPTION_KEY` | Chave de 32 bytes representada por 64 caracteres hexadecimais. Guarde como segredo e mantenha a chave existente ao atualizar. |
| `BOOTSTRAP_ADMIN_TOKEN_SHA256` | `$setupTokenHash` (64 caracteres hex), temporariamente. |
| `COOKIE_SECURE` | `true` para HTTPS. |
| `OMIE_CREDENTIALS_ENCRYPTION_KEY` | Opcional para Financeiro Omie: 32 bytes aleatórios em Base64 (44 caracteres). Preserve esta chave entre implantações. App Key/App Secret são cadastrados no setor Financeiro. [Configuração e testes](financeiro-omie.md). |
| `HOST` | `127.0.0.1` no modo gerenciado, salvo orientação específica para o Web App. |
| `PORT` | `3000` ou a porta atribuída pela Hostinger. |

`MONGODB_URI`, `MONGODB_DB` e `XML_ENCRYPTION_KEY` pertenciam à versão anterior e **não são usadas** nesta instalação. A troca para MySQL não migra automaticamente dados de um MongoDB usado antes; se houver dados reais lá, planeje uma migração explícita antes de desligá-lo. Nunca copie um banco de produção sem testar restauração e permissões.

## Recuperar HTTP 503 após implantação — ocorrência de 09/12/2026

Nesta ocorrência, o build terminou com sucesso, mas o Passenger procurava `src/api/main.mjs` em `hbuilds/current/nodejs`, enquanto o projeto completo estava em `public_html`. A existência de `public_html/src/api/main.mjs` foi confirmada no gerenciador de arquivos. A correção de uma única linha `PassengerAppRoot` foi salva e conferida novamente após o restart. O log novo em `public_html/stderr.log` então revelou um segundo bloqueio: `BOOTSTRAP_ADMIN_TOKEN_SHA256` obsoleta, com formato inválido. Após remover somente essa variável e concluir o rebuild identificado às 12:13, a API e as páginas voltaram a responder com sucesso.

Procedimento para esse diagnóstico:

1. Confira a implantação ativa e os logs produzidos após o último restart. Pelo gerenciador de arquivos disponível, confirme onde estão `package.json`, `src/`, `web/` e as dependências. Se o artefato estiver em `public_html`, ajuste a única diretiva `PassengerAppRoot` do `public_html/.htaccess` para essa pasta. Use o caminho real da conta; o exemplo abaixo contém marcadores:

   ```apache
   PassengerAppRoot /home/USUARIO/domains/DOMINIO/public_html
   ```

2. Mantenha `PassengerStartupFile src/api/main.mjs` e preserve as demais diretivas geradas da Hostinger, incluindo Node e preload. Confira que existe somente uma diretiva `PassengerAppRoot` e que `PassengerRestartDir` corresponde ao aplicativo ativo; a ocorrência de 10/12/2026 abaixo documenta a correção necessária quando esse diretório permaneceu apontando para outra localização. Faça a correção pelo acesso já disponível ao arquivo; este procedimento não requer editar a pasta protegida `hbuilds`.
3. Proteja os arquivos internos quando o projeto estiver dentro de `public_html`. Nesta ocorrência, `/package.json` respondeu HTTP 200 antes da proteção. Foram adicionados bloqueios HTTP para `src/`, `config/`, `docs/`, `scripts/`, `test/`, `node_modules/`, `.github/`, arquivos ocultos, logs e arquivos de pacote. Valide o bloqueio usando arquivos inofensivos conhecidos, como `/package.json` e `/src/api/main.mjs`, que devem responder 403 ou 404; preserve os recursos públicos necessários ao painel. Nunca use segredos como arquivos de teste.
4. Se o log indicar formato inválido de `BOOTSTRAP_ADMIN_TOKEN_SHA256` e o primeiro administrador já existir, remova somente essa variável no hPanel, conforme a etapa de configuração inicial acima, preservando as demais. Reinicie/reimplante e confira os logs novos. Um hash inválido continua interrompendo o startup mesmo após o primeiro cadastro.
5. Conclua a recuperação somente após `/healthz` responder HTTP 200, o painel carregar seus recursos e a autenticação funcionar. Confira também a versão publicada e os bloqueios HTTP do item 3.

**Validação registrada após o rebuild de 12:13:**

| Requisição | Resultado observado |
| --- | --- |
| `GET /healthz` | HTTP 200, `ok: true`, serviço `tributo-api`. |
| `GET /` | HTTP 200, HTML do painel. |
| `GET /cliente` | HTTP 200, HTML do aplicativo do cliente. |
| `GET /package.json` | HTTP 403. |
| `GET /src/api/main.mjs` | HTTP 403. |

O `.htaccess` preservou uma única diretiva `PassengerAppRoot` apontando para `public_html` e os bloqueios de arquivos internos **nesse redeploy verificado**. **Após cada nova implantação**, reabra o arquivo e confira esses pontos: a Hostinger pode regenerá-lo, e o resultado observado não garante persistência em todos os deploys. O caminho `public_html` deste procedimento depende da localização real do artefato e não deve ser aplicado automaticamente a outras implantações.

Depois da recuperação, a atualização do App Cliente do commit `10ffc9e50a5768fb8cdfcb7251a36f7fcc2263e0` foi aplicada pelo gerenciador de arquivos: um pacote com os 31 arquivos adicionados ou alterados em relação a `53b258586658d22991d31008315d1898e6ebfb2f`, seguido do reinício do processo. O pacote não continha `.htaccess`, `.env`, dependências ou credenciais. O fluxo autenticado foi conferido no navegador: perfil, busca por código/nome, acesso administrativo à empresa Maximum, abertura do formulário de edição e retorno ao painel.

O provedor Git permanecia desconectado nessa publicação. Por isso, o histórico de builds da Hostinger pode continuar exibindo o commit antigo, embora os arquivos em execução tenham sido atualizados. Uma nova compilação pela opção de reutilizar a fonte anterior pode restaurar o código antigo. Na próxima publicação, use a versão atual de `dev-arrthur/TRIBUTO`, confira os arquivos publicados e repita a validação da raiz, da API e do acesso administrativo.

## Recuperar painel preso na verificação de acesso — ocorrência de 10/12/2026

Após a publicação do calendário de Marketing do commit `9486474be6fd939f2f1d308a5ff1ad11711e7aae`, o build da Hostinger havia concluído e `/healthz` respondia HTTP 200. Os arquivos públicos `app.js`, `marketing-calendar.js` e `marketing-calendar.css` correspondiam à versão nova, mas `/marketing-calendar-model.js` retornava o JSON 404 do roteador. O painel permanecia em **“Verificando seu acesso…”**: a falha no novo import impedia a execução de `app.js`, antes mesmo de iniciar a consulta de sessão.

O processo Node ainda mantinha o mapa de rotas estáticas da versão anterior. Em `src/api/static.mjs`, esse mapa é carregado na inicialização, enquanto os arquivos de `web/` são lidos do disco a cada requisição. Assim, arquivos novos em URLs já conhecidas podiam ser entregues pelo processo antigo, e a URL recém-adicionada continuava indisponível. O aviso de sucesso do botão **Reiniciar** do hPanel, isoladamente, não resolveu essa ocorrência.

O `.htaccess` ativo já usava `PassengerAppRoot` em `public_html`, mas `PassengerRestartDir` ainda apontava para `hbuilds/current/nodejs/tmp`. A correção foi feita pelo gerenciador de arquivos, somente no diretório autorizado da aplicação:

1. Confirmar que o projeto ativo está em `public_html`, incluindo `src/api/main.mjs`, `src/api/static.mjs` com a rota nova e `web/marketing-calendar-model.js`.
2. Substituir **somente** a diretiva `PassengerRestartDir` por um diretório de reinício pertencente a esse aplicativo. O exemplo usa marcadores; os caminhos devem corresponder à conta e ao domínio reais:

   ```apache
   PassengerRestartDir /home/USUARIO/domains/DOMINIO/public_html/tmp
   ```

   Manter `PassengerAppRoot`, `PassengerStartupFile`, `PassengerNodejs`, preload, variáveis e todas as regras de proteção já existentes. Não criar diretivas duplicadas nem acessar a pasta protegida `hbuilds` para esse procedimento.
3. Criar `public_html/tmp`, se necessário, e salvar `public_html/tmp/restart.txt`. Na operação registrada, o conteúdo foi `TRIBUTO release 9486474`. Em novos reinícios, salvar o arquivo novamente para alterar sua data de modificação. Manter o diretório legível pelo Passenger/Apache e com escrita restrita à conta administrativa. A [referência oficial de PassengerRestartDir](https://www.phusionpassenger.com/library/config/apache/reference/#passengerrestartdir) aceita caminhos absolutos ou relativos à raiz da aplicação e documenta essas permissões.
4. Solicitar uma rota dinâmica, como `/healthz`, e permitir o intervalo de verificação antes de conferir o resultado. O [mecanismo oficial de restart.txt](https://www.phusionpassenger.com/library/admin/apache/restart_app.html) detecta mudanças no timestamp durante requisições, sujeito ao [PassengerStatThrottleRate](https://www.phusionpassenger.com/library/config/apache/reference/#passengerstatthrottlerate), cujo padrão documentado nas versões 5+ é 10 segundos. O conteúdo do marcador não executa comandos.

**Resultado confirmado nessa implantação:** após salvar a diretiva e o marcador, a nova ação **Implantar** concluiu no hPanel; ao recarregar, o modelo novo carregou, o acesso ao painel funcionou e o calendário abriu nas visões mensal e semanal com dados reais.

**Verificar após cada implantação:** `/healthz` deve responder 200; `/marketing-calendar-model.js` deve responder 200 com JavaScript da versão publicada; o acesso ao painel e o calendário mensal/semanal devem funcionar; `/package.json` e `/src/api/main.mjs` devem continuar bloqueados com 403 ou 404. Reabrir o `.htaccess` e conferir a raiz, o diretório de reinício e as proteções, além da existência de `tmp/restart.txt`.

Essa configuração alinhou o reinício ao aplicativo ativo **nesta instalação verificada**. A Hostinger pode regenerar arquivos ou diretivas em builds futuros; o resultado não garante que todas as implantações preservarão o ajuste nem que o botão Reiniciar acionará sempre o processo correto. Se o roteador antigo continuar respondendo, consultar os logs novos e confirmar com a hospedagem o reinício do grupo Passenger correspondente a `public_html`. A documentação oficial também oferece `passenger-config restart-app` quando existe terminal autorizado da conta; sua disponibilidade não é presumida pelo procedimento acima.

## Envio e acompanhamento do CRM

1. Verifique um domínio remetente no Resend e configure `CRM_EMAIL_FROM`, `CRM_RESEND_API_KEY` e `CRM_PUBLIC_URL` no hPanel, usando a origem HTTPS da Central em `CRM_PUBLIC_URL`.
2. Configure no Resend o webhook `https://SEU-DOMINIO/v1/marketing/resend/webhook`. Use a chave de assinatura do webhook em `CRM_RESEND_WEBHOOK_SECRET` e selecione os eventos de envio, entrega, abertura, clique e falha de e-mail. Habilite o rastreamento de aberturas e cliques no domínio remetente para receber esses eventos.
3. Defina `CRM_EMAIL_PROVIDER=resend` para ativar o processamento da fila. No CRM, prepare o público antes de enfileirar uma campanha. Páginas publicadas capturam inscrições com consentimento, e sequências de automação começam após a confirmação por e-mail.

Os valores de `CRM_RESEND_API_KEY` e `CRM_RESEND_WEBHOOK_SECRET` são segredos do servidor. Exercite a fila com uma lista de teste antes de preparar campanhas para a base de assinantes.

## Instagram do Marketing

O painel em **Marketing → Configurações → Instagram** utiliza o **Unified Login da Meta**. Configure `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `INSTAGRAM_CONFIG_ID`, `INSTAGRAM_REDIRECT_URI` e `INSTAGRAM_TOKEN_ENCRYPTION_KEY` no ambiente do Web App. A versão padrão é `v27.0`, configurável em `INSTAGRAM_API_VERSION`. Preserve a chave de criptografia entre implantações e use `COOKIE_SECURE=true` em HTTPS.

A URL de retorno termina em `/v1/platform/marketing/instagram/oauth/callback` e precisa coincidir exatamente com a cadastrada na Meta. Publique/reinicie o processo após salvar as variáveis. Sem as credenciais, a aplicação permanece disponível e o módulo mostra as etapas de configuração. Consulte [Instagram no Marketing](INSTAGRAM_MARKETING.md) para criar o aplicativo, liberar as permissões e conectar várias contas.

A central de contas usa as mesmas variáveis e o mesmo aplicativo Meta para todos os perfis. A atualização cria automaticamente a tabela de seleções temporárias `platform_marketing_instagram_connections`; preserve o banco e a chave de criptografia existentes. Após o login na Meta, confirme os perfis no TRIBUTO e abra o painel da conta desejada. Para o teste em desenvolvimento, o convite de Instagram Tester precisa estar aceito; o uso por clientes externos depende da revisão e publicação do aplicativo na Meta.

## Ativar o coletor das 22h

1. Mantenha o Web App com o processo Node ativo continuamente e reinício em caso de falha. O coletor inicia junto com `src/api/main.mjs` e usa o fuso `America/Sao_Paulo`. A fila roda dentro do processo. O navegador da equipe pode estar fechado às 22h.
2. Permita a conexão HTTPS de saída da hospedagem até `adn.nfse.gov.br:443` com autenticação por certificado de cliente. O conector usa TLS 1.2 ou superior. Valide com um A1 autorizado na ficha de uma empresa.
3. Abra **Empresas & Clientes → ficha da empresa → Módulos → Fiscal → Coleta e certificado** com uma conta administrativa autorizada, cadastre o A1 e clique em **Buscar agora**. Confira o resultado no painel, o NSU confirmado e os documentos retornados. Uma resposta vazia do ADN também conclui a consulta.
4. No dia seguinte, confira **Última coleta concluída**, **Próxima coleta programada** e eventuais ocorrências. Se a hospedagem interromper o processo, os pedidos e o cursor permanecem no MySQL para retomada após o reinício.

O serviço escolhe empresas ativas com CNPJ numérico e A1 vigente. A primeira consulta lê o histórico disponível desde o NSU zero. A rota manual é exclusiva de administrador autorizado para a ficha e respeita o intervalo do ADN. Em **Empresas & Clientes → Visibilidade**, um administrador pode restringir o acesso interno à empresa pelos participantes selecionados. A coleta continua pelo serviço quando a empresa está restrita. [Coleta, fila e códigos do ADN](ADN.md)

### Cofre de certificados A1

Para uma instalação nova, gere 32 bytes aleatórios, por exemplo com `openssl rand -hex 32`, e cadastre o resultado em `CLIENT_CERT_ENCRYPTION_KEY` nas variáveis secretas do Web App. Restrinja o acesso administrativo à hospedagem e mantenha uma cópia recuperável da chave no gerenciador de segredos da operação. Guarde os backups do banco separados da chave. Ela protege tanto o cofre de A1 quanto as credenciais SMTP vinculadas à instalação.

Em uma instalação existente, preserve **exatamente o mesmo valor da chave**. O servidor reconhece os certificados da versão anterior e atualiza a representação cifrada durante o primeiro uso bem-sucedido das credenciais. Gere uma nova chave apenas com migração planejada e restauração testada. A substituição isolada da variável impede abrir os registros anteriores.

O A1 e a senha ficam cifrados separadamente com AES-256-GCM, com chaves derivadas para cada finalidade. O cofre vincula empresas autorizadas ao certificado e reutiliza um único objeto cifrado para a mesma identidade de certificado. O servidor abre as credenciais em memória durante a consulta. A interface da equipe apresenta situação e validade. As operações administrativas de certificado exigem sessão autorizada e são sujeitas ao limite de tentativas. A segurança operacional inclui controlar o acesso ao processo Node, ao hPanel, ao gerenciador de segredos e às cópias de segurança.

No módulo Fiscal da empresa, o administrador pode instalar ou substituir um A1 após informar a senha do arquivo. O servidor abre o PKCS#12 e verifica a presença da chave privada, o período de validade e, se especificado no certificado, o uso para autenticação de cliente. A autorização fiscal para o CNPJ é confirmada pelo ADN durante a consulta.

Sirva o painel por HTTPS. Mantenha a porta interna do Node acessível somente ao proxy gerenciado, que deve enviar `X-Forwarded-Proto: https` e acrescentar o endereço da conexão a `X-Forwarded-For`. O processo aceita o proxy local por padrão. Se o proxy acessar o Node por outro endereço, configure `CLIENT_CERT_TRUSTED_PROXY_IPS` com os IPs exatos da infraestrutura, separados por vírgula. O envio e a verificação compartilham o limite de 12 tentativas por administrador e 120 por endereço em cinco minutos, persistido em MySQL. A auditoria registra operador, vínculo e resultado.

Duas rotas-isca devolvem valores fictícios e registram a sondagem no log do servidor. A aplicação mantém o uso das credenciais reais restrito ao coletor interno.

## Agente Windows e espaço

Para receber exportações locais de NF-e, NFC-e, CT-e ou pendências, vincule os CNPJs e fontes no painel e instale o agente Windows com o token de registro. A conexão do agente com a API usa HTTPS de saída. A origem de CNDs e pendências da Maximum ainda depende da integração com o provedor escolhido. [Instalação no Windows](WINDOWS-INSTALL.md)

Confira a cota do MySQL contratada e acompanhe o crescimento de notas, eventos, índices e auditoria. Configure backups periódicos e teste a restauração do banco com a chave do cofre disponível. Monitore o processo Node, a fila de cada empresa, o espaço do banco e o último heartbeat de agentes Windows utilizados. Use os diretórios do deploy apenas para o código e os arquivos estáticos.


## Acesso assistido de um clique — operação e atualização (07/12/2026)

**Depois de integrar alterações na `main`, publique/reimplante o Web App na Hostinger.** Um merge no GitHub não garante que o processo Node em produção tenha reiniciado ou que os arquivos `web/` tenham sido atualizados. Confira no hPanel o commit implantado e faça restart/redeploy do Web App com a branch `main`.

Para um administrador já autenticado na Central Maximum, existem dois caminhos:
1. No setor **Tecnologia → APP Cliente**, selecione a empresa e clique **Entrar no painel deste cliente**. A Central abre `/cliente?assist=1` na própria aba, sem senha ou código do cliente.
2. Para o acesso administrativo com edição, use **Perfil → Acessar App Cliente**. A partir da atualização de 09/12/2026, a seleção administrativa em `/cliente` também utiliza esse novo modo. Uma sessão de cliente já autenticada continua tendo prioridade em `/cliente`; o botão do perfil abre explicitamente a empresa escolhida.

O acesso assistido mantém o papel de administrador, a verificação do escopo da empresa, registro de auditoria, sessão curta de **15 minutos** e modo **somente leitura**. Não funciona quando o administrador está desconectado, para empresas inativas ou restritas, nem substitui o login normal dos clientes. Não se deve remover a autenticação administrativa.

**Verificação pós-deploy:** (1) abrir `/healthz`; (2) confirmar que `/client-assist.js` responde 200; (3) na conta admin, testar os dois caminhos acima; (4) confirmar o banner "Acesso assistido Maximum"; (5) testar que trocar senha e enviar arquivos são bloqueados no modo assistido; (6) testar que cliente comum segue usando suas credenciais, inclusive o fluxo de ativação original.

Se ainda aparecer o erro "Usuário ou senha incorretos" ao usar o **acesso assistido**, confira se realmente foi publicado o commit contendo `web/client-assist.js` e `src/clients/access-routes.mjs`; a mensagem pertence exclusivamente à rota de login tradicional `POST /v1/client/login`.

## Acesso administrativo ao App Cliente — 09/12/2026

O menu do perfil do administrador apresenta **Meu Perfil**, **Acessar App Cliente** e **Loja Maximum**, nessa ordem. **Acessar App Cliente** abre uma busca por código ou nome. A seleção abre a interface normal do aplicativo, com controles administrativos de cadastro, módulos, documentos, guias, financeiro e solicitações. A empresa selecionada permanece indicada durante esse acesso.

Esse modo exige o papel global `admin` (administrador master), usuário ativo, empresa ativa e autorização de visibilidade. A permissão de um colaborador para gerenciar o APP Cliente no setor Tecnologia não concede esse acesso master. A busca não devolve dados de empresas fora do escopo do administrador.

O servidor usa uma sessão própria em `platform_client_admin_sessions`, criada automaticamente na inicialização. Ela permanece vinculada à sessão interna que a abriu, por até oito horas ou até o vencimento do login interno. Sair da plataforma, desativar o administrador, alterar seu papel ou remover a visibilidade da empresa interrompe o acesso. Cookies e credenciais dos clientes permanecem independentes. Trocar de empresa invalida a seleção anterior; requisições de abas antigas não passam a operar sobre a nova empresa.

As edições gravam o identificador do administrador na auditoria. Alterações parciais de lançamentos preservam os campos e anexos não enviados. Solicitações conservam seu histórico e versões de arquivos. A troca de senha pessoal pertence ao login do cliente; o administrador continua gerenciando o acesso pelo cadastro interno, sem precisar conhecer a senha do cliente.

Na primeira inicialização desta versão, a tabela de fotos do portal deixa de depender de uma conta de login ativada. Isso permite personalizar a foto de uma empresa ainda sem primeiro acesso, preservando fotos e credenciais existentes. O usuário MySQL deve poder criar tabelas e executar a migração de esquema, como nas atualizações anteriores.

**Verificação após a publicação:** confirmar `/healthz`; confirmar os arquivos `client-admin-access.js`, `client-admin-tools.js` e `client-session-context.js`; entrar com administrador e pesquisar uma empresa de homologação; conferir leitura, edição, anexos, troca de empresa e retorno ao painel; conferir que um colaborador comum não recebe o novo botão e não inicia esse tipo de sessão pela API. O acesso assistido de Tecnologia continua separado e somente leitura.
