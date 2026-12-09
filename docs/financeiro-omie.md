# Financeiro Omie e filiais no App Cliente

Guia de configuração e conferência do TRIBUTO · Maximum Contábil.

## 1. O que o sistema oferece

O setor **Financeiro** reúne a visão geral da empresa, contas a receber, boletos, ordens de serviço, NFS-e, histórico das operações, conexões Omie e vínculos de clientes. O administrador master configura as conexões; cada integrante da equipe recebe as operações permitidas e a carteira de empresas que pode acessar.

No **App Cliente → Boletos e cobranças**, a empresa consulta as cobranças sincronizadas, baixa os boletos disponíveis e obtém os arquivos PDF/XML das NFS-e emitidas para seu CNPJ. As cobranças publicadas manualmente pela Maximum continuam disponíveis. Uma cobrança da Omie é administrada no Financeiro; ela não é tratada como um anexo manual editável no aplicativo do cliente.

A integração usa os serviços oficiais de [Contas a receber](https://app.omie.com.br/api/v1/financas/contareceber/), [Boletos](https://app.omie.com.br/api/v1/financas/contareceberboleto/), [Ordens de serviço](https://app.omie.com.br/api/v1/servicos/os/), [Faturamento de OS](https://app.omie.com.br/api/v1/servicos/osp/), [Consulta de NFS-e](https://app.omie.com.br/api/v1/servicos/nfse/) e [Documentos de serviços](https://app.omie.com.br/api/v1/servicos/osdocs/). A [lista oficial de APIs](https://developer.omie.com.br/service-list/) descreve os recursos de cada serviço.

### Operações implementadas

| Área | Recursos |
| --- | --- |
| Visão geral | Totais dos registros sincronizados, cobranças recentes, identificação da empresa e da conexão, data da atualização e aviso de consulta parcial. |
| Contas a receber | Consultar, criar, editar os campos suportados e cancelar lançamentos elegíveis. Campos: descrição, vencimento, previsão, valor, categoria, conta corrente e número de documento. |
| Boletos | Gerar, obter PDF, prorrogar vencimento e cancelar conforme a situação do título e a resposta da Omie/banco. |
| Ordens de serviço | Consultar, criar e editar com serviços do catálogo Omie, quantidade, valor unitário, categoria, conta corrente e condição de pagamento; validar, faturar e cancelar OS elegíveis. |
| NFS-e | Consultar, obter PDF/XML e solicitar cancelamento conforme o estado da nota e as regras do emissor. A emissão começa no faturamento da OS. |
| Histórico | Consultar protocolos e resultados; conferir operações sem confirmação consultando a Omie, sem reenviar a operação original. |
| Administração | Cadastrar mais de uma conexão, testar o emissor, permitir/bloquear operações, ativar/desativar conexões e vincular clientes pelo CNPJ completo. |

**Limites do fluxo:** editar uma conta a receber não equivale a alterar um boleto já registrado; o boleto tem ações próprias. Uma NFS-e emitida não possui edição livre neste painel. Para corrigir uma nota, siga o procedimento permitido pelo emissor, que pode envolver cancelamento e nova emissão. A aprovação de emissão/cancelamento depende da Omie e do ambiente fiscal configurado; o TRIBUTO não transforma uma rejeição externa em sucesso. O módulo não implementa todos os produtos da Omie, como pagamentos a fornecedores, conciliação bancária, baixa manual de recebimentos, Pix, contratos recorrentes ou cadastros fiscais completos.

## 2. O que adicionar no servidor

Adicione **uma variável nova** às variáveis de ambiente do aplicativo Node.js:

```dotenv
OMIE_CREDENTIALS_ENCRYPTION_KEY=COLE_AQUI_UMA_CHAVE_BASE64_DE_32_BYTES
```

Gere a chave uma vez em um terminal confiável com Node.js:

```bash
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64') + '\n')"
```

O resultado tem 44 caracteres em Base64 e termina com `=`. Cole o resultado completo como valor da variável, sem o texto de exemplo. Reinicie/republique o aplicativo para que o processo carregue a variável.

Na Hostinger, cadastre a variável nas configurações do aplicativo Node.js. Apenas enviar um arquivo `.env` não é suficiente: o ponto de entrada atual lê as variáveis do processo e não carrega esse arquivo automaticamente.

A chave protege as credenciais Omie com AES-256-GCM. Ela é diferente de `CLIENT_CERT_ENCRYPTION_KEY`: não reutilize o valor `#`, não copie a senha do banco e não altere a chave a cada implantação. Guarde uma cópia segura. Se ela for perdida ou trocada, será necessário recadastrar as credenciais das conexões afetadas.

**Não é necessário remover ou substituir** `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`, `HOST`, `PORT`, `COOKIE_SECURE` ou `GOB_API_KEY` para habilitar este módulo. Em produção HTTPS, mantenha `COOKIE_SECURE=true`. O banco MySQL e o processo Node precisam continuar acessíveis como já estavam.

As novas tabelas de filiais e Financeiro são criadas automaticamente na inicialização, usando o mesmo mecanismo de inicialização dos demais módulos. Não há limpeza ou substituição das tabelas existentes. O usuário do banco precisa ter permissão para criar as tabelas necessárias.

Se a chave estiver ausente ou inválida, o Financeiro informa **Configuração pendente**. A configuração Omie é opcional e não deve impedir o restante do TRIBUTO de iniciar.

## 3. Credenciais que devem ser cadastradas no painel

**App Key e App Secret da Omie são cadastrados em Financeiro → Conexões Omie**, pelo administrador master. Não devem ser inseridos em JavaScript, HTML, repositório Git, URL do aplicativo ou no navegador como código de teste.

A Omie informa que apenas um administrador do aplicativo consegue obter essas chaves. O caminho é **Meus Aplicativos → engrenagem do aplicativo → Resumo do App → Chave de Integração (API)**. Também é possível consultá-las em **Developer → Aplicativos**. Veja a [orientação oficial para obter as credenciais](https://ajuda.omie.com.br/pt-BR/articles/499061-obtendo-a-chave-de-acesso-para-integracoes-de-api).

Use as credenciais do **aplicativo emissor das cobranças**, por exemplo, o aplicativo da Maximum que emite os honorários para seus clientes. O campo **CNPJ da empresa emissora** é o CNPJ desse aplicativo. O CNPJ do cliente tomador será conferido no vínculo da empresa, no próximo passo.

1. Abra **Financeiro → Conexões Omie → Adicionar conexão Omie**.
2. Informe nome da conexão, CNPJ emissor, App Key e App Secret.
3. Salve. A conexão começa em **Somente consulta**.
4. Clique em **Testar conexão**. O sistema consulta a empresa na Omie e confere o CNPJ emissor.
5. Após conferir o aplicativo e o ambiente, use **Habilitar operações** quando quiser permitir alterações.

Editar as credenciais exige informar App Key e App Secret juntos. Deixar os dois campos vazios mantém os valores atuais. Uma mudança de emissor ou credenciais exige novo teste antes de liberar operações.

Não gere uma App Secret nova apenas para integrar o TRIBUTO se a chave existente já estiver válida. A Omie informa que regenerar o segredo invalida as integrações que ainda usam o valor antigo.

**Somente consulta é um bloqueio do TRIBUTO; não é um ambiente de homologação.** Ao habilitar operações com as credenciais de um aplicativo de produção, as operações podem produzir efeitos reais nesse aplicativo.

## 4. Vincular cada empresa e filial ao cliente Omie

1. Verifique o CNPJ completo no cadastro da empresa no TRIBUTO.
2. No aplicativo Omie emissor, confira se o tomador está cadastrado como cliente, com esse mesmo CNPJ.
3. No Financeiro, selecione a empresa correta.
4. Abra **Vínculo de clientes** e selecione a conexão emissora.
5. Pesquise pelo CNPJ, nome ou código Omie.
6. Escolha **Vincular esta empresa** no cadastro correspondente e confira a confirmação.
7. Use **Sincronizar Omie**. Quando houver um lote parcial, continue a sincronização até a conclusão.

O servidor consulta novamente o cliente Omie e exige igualdade do CNPJ completo. Apenas o nome ou a raiz do CNPJ não concedem acesso. Um cliente Omie não pode ser associado simultaneamente a dois cadastros locais na mesma conexão.

Cada filial tem seu próprio CNPJ, vínculo financeiro e conjunto de documentos. O vínculo de filiais permite escolher a empresa no aplicativo; ele não mistura os lançamentos financeiros das empresas.

## 5. Permissões de administrador e equipe financeira

O administrador master possui acesso administrativo. Para outras pessoas, abra **Equipe e acessos**, selecione o usuário e configure o módulo **Financeiro**.

| Nível | Operações que podem ser liberadas |
| --- | --- |
| Visualizar | Consulta de cobranças, boletos, ordens de serviço, NFS-e e histórico, nas empresas da carteira. |
| Editar | Além de consultar, pode receber liberação explícita para sincronizar, criar/editar contas a receber, gerar/prorrogar boletos e criar/editar/validar ordens de serviço. |
| Gerenciar | Além das anteriores, pode receber liberação explícita para cancelar cobranças/boletos/OS e emitir/cancelar NFS-e. |
| Administrador master | Gerencia conexões, credenciais e vínculos de clientes, além das operações do Financeiro. |

**Marque individualmente as ações financeiras autorizadas.** Somente escolher Editar ou Gerenciar não libera automaticamente as novas operações Omie. A consulta financeira também precisa estar habilitada. Se ela for bloqueada, as operações dependentes ficam bloqueadas.

Configure também a **carteira de empresas** da pessoa. A permissão para emitir NFS-e em uma empresa não permite emitir para outro CNPJ fora da carteira. As validações são realizadas no servidor, incluindo a reconsulta das permissões antes de enviar alterações à Omie.

Se uma OS estiver configurada na Omie para gerar boleto durante o faturamento, a pessoa também precisará de **Gerar boletos**. Isso impede que a emissão de NFS-e produza um boleto sem a permissão correspondente. A integração não oferece disparo de e-mails como parte deste fluxo; uma OS importada que tenha envio automático habilitado precisa ser ajustada na Omie antes do faturamento pelo TRIBUTO.

## 6. Preparar a Omie antes de gerar documentos

Confirme no aplicativo emissor:

- Cliente/tomador cadastrado e ativo, com CNPJ e endereço corretos.
- Conta corrente e categoria de receita adequadas.
- Para boletos, a cobrança bancária da conta está configurada e apta a gerar boletos.
- Para NFS-e, o cadastro do emissor e o ambiente fiscal estão configurados para o município/emissor utilizado.
- Serviços cadastrados com os códigos e parâmetros fiscais corretos, além das condições de pagamento.
- Certificado, credenciais municipais e demais requisitos que a configuração do emissor efetivamente exigir estão válidos no Omie.

Os formulários do TRIBUTO consultam os catálogos da Omie. Se a opção desejada não aparecer na primeira página, use **Carregar mais cadastros Omie**. O TRIBUTO não inventa alíquotas, códigos fiscais ou uma conta bancária para completar um lançamento.

## 7. Teste recomendado, em ordem

### Teste de interface e autorização

1. Abra o App Cliente: confira as opções **Claro, Escuro e Auto** e a ausência de **Cor de destaque**.
2. No card da empresa, clique no ícone/foto para alterar a imagem. Confira o funcionamento em uma empresa de teste.
3. Como master, abra a gestão de filiais do App Cliente e vincule uma filial de teste à matriz correta.
4. Entre como usuário da matriz e use **Ver Filial**. Selecione a filial e confirme nome, CNPJ, foto e documentos.
5. Abra uma segunda aba em outra empresa. A seleção de contexto do cliente é por requisição/aba e não troca a credencial principal.
6. Remova o vínculo e confirme que o acesso à filial é recusado. O acesso assistido continua somente leitura e não se expande para outras empresas.
7. Teste **Sair da Conta**. Alterar senha em contexto de filial continua alterando a conta principal, sem criar uma credencial implícita para a filial.

### Teste somente consulta da integração

1. Configure a chave de criptografia no servidor.
2. Cadastre a conexão, mantenha **Somente consulta** e execute **Testar conexão**.
3. Vincule uma empresa de teste com CNPJ idêntico ao cliente Omie.
4. Sincronize os registros e confira os valores, situações e datas diretamente na Omie.
5. Confira no App Cliente que aparecem apenas os documentos daquela empresa.
6. Baixe um boleto e uma NFS-e de teste, quando disponíveis, e verifique o CNPJ no documento.
7. Teste uma pessoa sem permissão financeira e outra com acesso somente a uma empresa: operações e documentos fora da autorização devem ser recusados.

### Teste de alterações, emissão e cancelamento

Use primeiro um aplicativo de teste da Omie. A Omie disponibiliza um [Aplicativo Teste de Demonstração](https://ajuda.omie.com.br/pt-BR/articles/9896736-criando-seu-aplicativo-teste-de-demonstracao); os documentos gerados nesse aplicativo não possuem valor fiscal. Confirme no Omie que as credenciais cadastradas pertencem realmente ao aplicativo de teste.

1. Habilite operações na conexão de teste e libere as ações necessárias para a pessoa responsável.
2. Crie uma conta a receber pequena e identificada como teste.
3. Edite um lançamento elegível, sincronize e confira as alterações na Omie.
4. Se a configuração bancária de teste permitir, gere, consulte, prorrogue e cancele um boleto de teste.
5. Crie uma OS usando os serviços do catálogo, valide o faturamento e confira os campos fiscais no Omie.
6. Solicite o faturamento no aplicativo de teste. Consulte o histórico e sincronize para acompanhar a emissão.
7. Verifique o PDF/XML da NFS-e e o tomador no App Cliente.
8. Teste o cancelamento apenas em registros de teste elegíveis. A confirmação final deve vir do emissor.
9. Confira o histórico e a ausência de duplicação ao clicar novamente ou ao ocorrer falha de comunicação.

Não repita uma emissão porque uma tela demorou a responder. Em **Histórico de operações**, use **Conferir resultado na Omie**. A reconciliação consulta o resultado e não dispara novamente o comando original. Se não houver informação suficiente para concluir, o registro permanece pendente de conferência.

## 8. Atualização e acompanhamento

**Sincronizar Omie** consulta os dados e atualiza a cópia local usada pelo App Cliente. As listas são paginadas. Em empresas com muitos registros, continue os lotes indicados até terminar. Uma consulta incompleta ou com erro mantém os registros anteriormente confirmados e informa a situação parcial.

O App Cliente lê essa cópia, sem disparar uma sincronização de toda a conta a cada abertura. Isso reduz dependência da disponibilidade imediata da Omie para exibir as cobranças. Os downloads de documentos passam por nova conferência de empresa e vínculo antes de retornar o arquivo.

Esta versão não configura webhooks nem uma rotina agendada de sincronização. Alterações feitas diretamente na Omie devem ser atualizadas pelo Financeiro com **Sincronizar Omie**. Após emissão, a autorização fiscal pode não estar concluída na primeira consulta; consulte novamente até existir um resultado definitivo.

## 9. Diagnóstico rápido

| Situação | O que conferir |
| --- | --- |
| Configuração pendente | `OMIE_CREDENTIALS_ENCRYPTION_KEY` está definida, tem Base64 válido de 32 bytes e o aplicativo foi reiniciado. |
| Credenciais não aceitas | App Key/App Secret do aplicativo correto, sem espaços extras, e usuário administrador apto a obtê-las. Teste novamente a conexão. |
| Emissor não corresponde | O CNPJ informado na conexão deve ser o do aplicativo emissor Omie, não o do cliente tomador. |
| Cliente não corresponde | CNPJ completo do cadastro TRIBUTO idêntico ao cadastro de cliente Omie. Cada filial exige vínculo próprio. |
| Botões de operação indisponíveis | Conexão testada e com operações habilitadas, usuário com ação marcada e carteira correta, registro em situação elegível. |
| Categoria/conta/serviço ausente | Cadastro ativo e apropriado na Omie; consulte mais páginas dos catálogos. |
| Cobrança não permite edição | Confira pagamento, pagamento parcial, bloqueio e boleto já gerado. Use o fluxo específico de boleto quando aplicável. |
| OS não permite emissão | Valide a OS, confira o cadastro fiscal e sua situação; verifique permissão de boleto se houver geração no faturamento. |
| Cancelamento recusado | Confira situação, vínculos, prazos e regras do banco ou emissor fiscal na Omie. |
| Dados antigos no cliente | Confira a data da última sincronização e continue/repita a consulta de leitura no Financeiro. |
| Resultado desconhecido | Consulte o histórico e reconcilie. Não envie uma segunda operação para tentar compensar a primeira. |
| Documento indisponível | Confirme se a emissão terminou, se o documento existe na Omie e se ainda pertence ao cliente vinculado. |
| Filial não aparece | Confira o vínculo explícito com a matriz, a situação ativa e os módulos liberados; o nome ou grupo empresarial não gera autorização. |

## 10. O que ainda depende da sua configuração

O código, os formulários e as validações podem ser conferidos sem executar uma transação real. Para validar o resultado de ponta a ponta na sua conta, faltam a chave de criptografia no ambiente, as credenciais do aplicativo Omie, o CNPJ emissor, os vínculos de clientes, os cadastros financeiros/fiscais e a liberação das permissões.

Testes automatizados com respostas controladas verificam permissões, isolamento, formatos e tratamento de falhas. Eles não substituem o teste da sua conta, do seu banco ou do emissor fiscal. Uma instalação sem credenciais reais permanece em configuração pendente até esses passos serem concluídos.
