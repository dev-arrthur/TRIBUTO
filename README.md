# TRIBUTO · Maximum Contábil

Painel consultivo em **Hostinger Web Apps (Node.js)**, API com coleta central de NFS-e e um agente Windows para integrações do escritório. O sistema organiza empresas, equipe e permissões por módulo/CNPJ. A área Fiscal oferece uma ficha por empresa com NFS-e prestadas e tomadas, filtros, totais por competência e indicação do último lote recebido. Os registros fiscais no MySQL da Hostinger armazenam metadados. O cadastro de clientes mantém certificados A1 em um cofre cifrado separado.

## Estado das funcionalidades

| Área | Implementado | Ainda necessário |
| --- | --- | --- |
| Acesso | Primeiro administrador, login, sessões, troca de senha, permissões por módulo e empresa, visibilidade restrita por participante e trilha de auditoria. | Processo de convites/recuperação, se desejado. |
| Empresas e clientes | Cadastro PJ/PF, contatos, inscrições, cofre A1, módulos e ativação em `/cliente`; App Cliente com documentos, cobranças, foto no card, temas Claro/Escuro/Auto e filiais vinculadas explicitamente. | Configurar vínculos e permissões da carteira. |
| Fiscal | Painel Tributário da carteira, documentos por estabelecimento, situação das coletas, histórico de eventos e pendências recebidas. | Validar em produção cada A1 e sua autorização no ADN. Definir a origem das CNDs e pendências da Maximum. |
| Financeiro | Contas a receber, boletos, ordens de serviço e NFS-e pela Omie; conexões cifradas, vínculo por CNPJ, permissões por operação e histórico; consulta de boletos/NFS-e no App Cliente. | Configurar a chave de criptografia, as credenciais e os cadastros Omie; validar o aplicativo de teste antes de operar em produção. |
| DP, Contábil, Societário e Gestão | Espaços, atividades e permissões separados. | Fluxos específicos de cada departamento. |
| Agente | Coleta central de NFS-e às 22h de Brasília, retomada por NSU e solicitação manual administrativa. O agente Windows atende às exportações do escritório e às instalações com A1 local. | Configurar as fontes autorizadas e validar a operação com os CNPJs do escritório. |

Em **Empresas & Clientes → ficha da empresa → Módulos → Fiscal**, a equipe consulta notas e pendências do estabelecimento. O **Painel Tributário** no setor Fiscal organiza a carteira conforme as evidências recebidas. A quantidade de notas de uma empresa não determina sua regularidade.

Em **Coleta e certificado**, o administrador com acesso à empresa cadastra o arquivo A1 e a senha. O servidor consulta o ADN às **22h de Brasília** enquanto o Web App estiver em execução. **Buscar agora** solicita uma coleta fora do horário e respeita a espera registrada para o CNPJ. A primeira consulta percorre o histórico disponível a partir do NSU zero. Confira o último NSU confirmado, a última conclusão e as notas em **Documentos fiscais**. [Operação do ADN](docs/ADN.md)

A origem das notas pode ser migrada por empresa para **Questor · agente local**, no cadastro. O agente local pode buscar notas no Q-Drive do ZEN antigo ou em consultas homologadas do Desktop/nWeb. Cada origem tem recibos próprios e o histórico é preservado. Para o ZEN antigo, confirme o acesso ao Q-Drive. Para o Desktop, valide os campos da consulta fiscal no servidor do escritório. [Guia Questor](docs/QUESTOR.md)

Em **Equipe e acessos**, o administrador define a carteira no cadastro ou em **Editar acesso**. **Todas as empresas** inclui automaticamente empresas cadastradas depois. **Escolher empresas** usa a seleção individual, que fica guardada durante a troca de modo. As permissões de cada módulo definem quais ações o colaborador pode realizar.

Em **Financeiro**, o master configura **Conexões Omie** e **Vínculo de clientes**. As operações de sincronizar, criar, editar, emitir e cancelar precisam ser concedidas individualmente à equipe; acessos antigos não recebem essas ações automaticamente. Consulte o [guia de configuração e testes do Financeiro e das filiais](docs/financeiro-omie.md), incluindo a variável `OMIE_CREDENTIALS_ENCRYPTION_KEY`, o ambiente de teste e os limites da integração.

Em **Empresas & Clientes → Visibilidade**, selecione **Somente os participantes selecionados** para restringir uma empresa. Essa lista também se aplica a quem tem acesso a todas as empresas. A regra protege a ficha e os dados coletados sob seu CNPJ. Documentos próprios de outra empresa podem identificá-la como contraparte. A lista vazia oculta os dados da empresa para toda a equipe, inclusive administradores. O administrador que criou a restrição pode revisar a lista em **Visibilidade**, mesmo depois de retirar o próprio acesso à ficha. A consulta automática é executada pelo serviço e continua para empresas ativas que tenham um certificado válido.

## Arquitetura

```mermaid
flowchart LR
  W["Agente Windows"] -->|"Exportações autorizadas"| P["Painel, API e coletor · Hostinger Web Apps"]
  P -->|"HTTPS com A1"| A["ADN · NFS-e"]
  P -->|"Fila, NSUs e metadados"| D["MySQL · Hostinger"]
```

O servidor armazena no MySQL os metadados das notas e eventos por estabelecimento. O cofre guarda o A1 e a senha cifrados. A chave mestra fica nas variáveis secretas da aplicação. O processo da API abre as credenciais em memória durante a consulta. A1 cadastrado na ficha habilita a coleta central. As fontes de NF-e, NFC-e, CT-e e pendências dependem das integrações de cada escritório. [Configuração das exportações](docs/AGENT.md)

## Capacidade e armazenamento

Confira a cota do MySQL no hPanel. O consumo varia com a quantidade de notas, eventos, índices, auditoria e retenção. Como referência, 500 empresas com 100 notas mensais a 1 KB por registro somam aproximadamente 600 MB de dados brutos por ano, antes de índices e histórico. Acompanhe o consumo real durante o piloto.

## Implantação

O módulo **Marketing → Configurações → Instagram** reúne várias contas profissionais em uma central, permite selecionar os perfis após o login oficial da Meta e abre um painel de métricas, conteúdos e audiência para cada conta. Para ativá-lo, crie o aplicativo com **Unified Login** e configure as credenciais na hospedagem seguindo [Instagram no Marketing](docs/INSTAGRAM_MARKETING.md). As mesmas credenciais atendem todos os perfis. Sem essa configuração, o painel apresenta as etapas de ativação.

1. Crie um banco **MySQL** e usuário restrito no hPanel; configure as variáveis de ambiente secretas em [docs/HOSTINGER.md](docs/HOSTINGER.md).
2. Importe este repositório privado em **Hostinger Web Apps**, com Node.js e `src/api/main.mjs` como arquivo de entrada. O painel ocupa a raiz do domínio e a API fica em `/v1/`.
3. Abra o domínio em HTTPS, crie o primeiro administrador com o código de configuração e cadastre empresas e acessos.
4. Configure a chave do cofre, cadastre o certificado de uma empresa autorizada e confirme a primeira coleta na ficha fiscal.
5. Para usar fontes locais, cadastre o agente, instale-o no Windows e confira o primeiro heartbeat. [Instalação no Windows](docs/WINDOWS-INSTALL.md)

Para desenvolvimento local, configure `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, `BOOTSTRAP_ADMIN_TOKEN_SHA256`, `COOKIE_SECURE=false`, `HOST` e `PORT` no ambiente do processo. O Node não carrega `.env` automaticamente. Execute `npm ci`, `npm test` e `npm start`. O esquema é criado pelo aplicativo com `CREATE TABLE IF NOT EXISTS`; em produção, o usuário do banco precisa dessa permissão na inicialização inicial. Depois de criado o esquema, pode-se restringi-la conforme a operação.

Leia [docs/API.md](docs/API.md) para o contrato de lotes e [docs/AGENT.md](docs/AGENT.md) para o serviço Windows. Nenhum segredo ou nota real acompanha o código.

## Dossiê e honorários

Em **Sucesso do Cliente → Dossiês** e **Diretoria → Dossiês**, a equipe autorizada cadastra, consulta e imprime os mesmos dossiês da sua carteira. O link de preenchimento usa uma credencial temporária de uso único. O cliente recebe o protocolo após concluir o formulário. As fichas e o histórico ficam nas tabelas de dossiê do MySQL da Central.

A equipe cadastra os honorários e aciona o envio na própria ficha. A fila salva o resultado de cada destinatário para que a equipe acompanhe a aceitação pelo SMTP e possa reenviar somente o que ficou pendente. O e-mail inclui a identificação do cliente e as condições financeiras. O dossiê completo fica na Central.

Em **Tecnologia → Notificações e envios**, configure e verifique a conexão SMTP. A verificação autentica a conta junto ao servidor SMTP. Salve a configuração para habilitar o envio de honorários. A senha é cifrada com uma chave derivada de `CLIENT_CERT_ENCRYPTION_KEY`, exclusiva para SMTP.
