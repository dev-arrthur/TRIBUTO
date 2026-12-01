# Integração fiscal GOB

A integração consulta a API de dados do GOB pelo servidor do TRIBUTO. O navegador recebe somente campos fiscais permitidos; nunca recebe a chave da API, senhas, material dos certificados ou respostas brutas do provedor.

Configure `GOB_API_KEY` nas variáveis de ambiente do Web App na Hostinger e publique a versão atual do TRIBUTO. Preserve as variáveis e as chaves de criptografia existentes. O aplicativo não carrega `.env` automaticamente. Não inclua o token em arquivos do repositório, HTML, JavaScript do navegador ou parâmetros de URL.

## Autenticação e acesso

O host é fixo: `https://integracao.gob.com.br`. A API exige o cabeçalho `X-Api-Key` (com hífens). Todas as chamadas implementadas usam `GET`, redirecionamentos são recusados, não há tentativas de contornar recusas do provedor e uma resposta 403 suspende novas tentativas por 60 segundos. As consultas têm prazo máximo, limite de tamanho de resposta e até quatro chamadas simultâneas. Uma resposta incompleta ou desconhecida não é apresentada como uma consulta concluída.

O token informado pelo fornecedor é de produção, sem ambiente de desenvolvimento. Em 01/12/2026, a integração publicada na Hostinger confirmou o cadastro da Maximum pelo CNPJ e retornou 49 registros de CND Federal. O ambiente local recebeu uma recusa do provedor; a validação foi feita pelo servidor da aplicação. As coletas leem os dados já disponíveis no GOB e guardam uma cópia no TRIBUTO; não solicitam transmissões ou pagamentos.

## Escopo por empresa

As rotas exigem sessão autenticada, permissão `fiscalDocumentsRead` e acesso atual à empresa local, inclusive para administradores sujeitos à restrição de visibilidade.

Antes de consultar uma entidade, o servidor procura um único `Account` no GOB com `sicCode` igual ao CPF ou CNPJ completo da empresa. Não há busca por nome, raiz de CNPJ ou aproximação. Cadastros ausentes ou duplicados exigem conferência e não liberam uma consulta de outra empresa.

As entidades fiscais usam o contrato do adaptador `accountId = Account.id`, e cada registro retornado deve repetir exatamente esse vínculo. Nas obrigações, `idObrigacao` também é conferido. Um filtro ignorado, um proprietário ausente ou uma divergência bloqueia a resposta. O esquema público documenta `accountId` em Situação Fiscal Federal; as demais entidades publicam nomes, mas não seus campos ou vínculos específicos. Seu uso de `accountId` precisa ser confirmado com o GOB na implantação. Se o provedor utilizar outro vínculo, o adaptador deve ser ajustado com uma prova de associação; não deve ser removida a conferência de escopo.

Campos desconhecidos são omitidos. A lista de campos fiscais exibíveis está em `src/integrations/gob-catalog.mjs`; senhas, tokens, URLs, dados bancários e conteúdo binário não são liberados. Entidades secundárias que não retornem `accountId` falham de forma explícita até que seu vínculo com a empresa seja implementado e validado.

## Rotas internas

| Rota | Resultado |
| --- | --- |
| `GET /v1/platform/fiscal/gob/status` | Configuração presente ou ausente e catálogo de consultas, sem revelar a chave. |
| `GET /v1/platform/fiscal/gob/companies/:key/:panel?page=1&limit=25` | Registros da empresa autorizada, campos permitidos, total e paginação. `key` é o UUID local ou seu documento numérico. |
| `GET /v1/platform/fiscal/gob/companies/:key/documentos-gob` | Índice paginado dos arquivos vinculados à empresa. |
| `GET /v1/platform/fiscal/gob/companies/:key/:panel/records/:recordId/attachments` | Anexos que o GOB associa ao registro fiscal. |
| `GET /v1/platform/fiscal/gob/companies/:key/:panel/records/:recordId/attachments/:fileId` | Arquivo original. O parâmetro `view=1` permite abrir PDFs e imagens verificados. |
| `GET /v1/platform/fiscal/gob/companies/:key/collection` | Programação, estado da fila, progresso por área, vínculo confirmado e datas da coleta. |
| `POST /v1/platform/fiscal/gob/companies/:key/collect` | Solicitação de coleta com `reason: "manual"` ou `"open"`. Exige proteção CSRF; o modo manual exige permissão de edição fiscal ou administrador. |

As listas aceitam `page` e `limit`, com até 100 registros por página. O servidor determina a entidade e a conta GOB a partir da empresa e da área fiscal.

## Abrir e baixar documentos

No Fiscal, abra a empresa e selecione **Documentos do GOB** para localizar os arquivos por área. Use **Exportar em ZIP** para reunir as páginas do índice. Se a exportação for dividida, baixe cada parte antes de preparar a seguinte. Também é possível consultar os anexos diretamente na linha de uma certidão, obrigação ou guia. Em registros coletados antes da inclusão dos anexos, use **Consultar anexos** para verificar o registro na fonte. A quantidade de registros de uma certidão conta as consultas. Uma consulta só oferece download quando o GOB fornece uma referência de arquivo.

Para fazer uma busca em todas as áreas, clique em **Buscar documentos no GOB**. A busca começa pelas certidões, confere na origem os detalhes que a listagem omite e publica os documentos por área. O painel permite acompanhar os horários, as áreas concluídas e eventuais falhas, além de pausar e retomar. Em uma área aberta, **Conferir anexos desta página** verifica os registros exibidos.

Ao obter a primeira cópia, o TRIBUTO confere a inscrição da empresa, a conta GOB, o registro fiscal, a obrigação quando aplicável e a referência do arquivo. O servidor usa `GET /api/v1/Attachment/file/{id}`, confere o formato e preserva os bytes originais no MySQL. O limite por arquivo é de 10 MiB. O acesso ao download requer sessão e visibilidade da empresa. [Documentação da API do GOB](https://docs.gob.com.br/api/endpoints/)

## Programação e armazenamento

Em **Empresas & Clientes → editar empresa → Consultas e coleta GOB**, configure a frequência (uma hora, seis horas, doze horas ou diariamente), o horário diário de Brasília e a atualização ao abrir a empresa. A programação padrão é diária às **06:00**, com atualização ao abrir habilitada. É possível desativar a programação e usar somente **Coletar agora** no Fiscal da empresa.

A execução ocorre no servidor, enquanto o Web App estiver em funcionamento. A fila e o progresso ficam no MySQL e podem continuar após uma reinicialização. A primeira execução inclui empresas ativas com CPF ou CNPJ numérico, quando a integração está configurada. Não é necessário manter uma página aberta. A atualização ao abrir respeita uma espera mínima de uma hora; solicitações manuais também têm intervalo mínimo e são agrupadas quando já existe coleta em andamento.

A coleta percorre todas as páginas de cada entidade fiscal do catálogo suportado. As obrigações federais e estaduais compartilham uma coleta e são separadas pelo identificador da obrigação na consulta. Cada cópia guarda a empresa local, seu documento completo, o `Account.id` confirmado e a data da fonte. Toda leitura continua verificando a permissão e a visibilidade atuais da empresa.

Uma área só passa a ser apresentada como completa depois de confirmar todos os registros, a quantidade e o vínculo. Se uma página falhar ou a fonte mudar durante a consulta, a cópia completa anterior dessa área permanece disponível e a atualização fica pendente. Áreas sem vínculo comprovado não são publicadas. Uma coleta parcial não comprova regularidade fiscal. O painel permite conferir todas as áreas e distingue os dados armazenados das consultas diretas ainda sem uma cópia completa.

As tabelas `platform_gob_collections`, `platform_gob_snapshots` e `platform_gob_records` são criadas automaticamente na inicialização. A publicação não apaga empresas, notas, certificados ou os demais dados existentes.

## Páginas da empresa e visão 360

O Fiscal da empresa abre em `/setor/fiscal/empresas/:key`. Cada item do menu possui um endereço próprio, como `/setor/fiscal/empresas/:key/cnd-federal` ou `/setor/fiscal/empresas/:key/notas-nfse`. Os links anteriores continuam sendo reconhecidos e passam para os endereços atuais, preservando o período das consultas de documentos.

A visão 360 reúne cadastro, situação observada nas fontes locais, documentos e valores por modelo, certificado A1, obrigações e entregas internas e o estado da conexão com o GOB. Os resumos de cada área do GOB são consultados ao acionar o cartão correspondente. Ausência de consulta permanece sem confirmação; contagens parciais são identificadas.

Na Hostinger, adicione `GOB_API_KEY` à configuração existente e aplique a mudança. Preserve os valores atuais de MySQL, certificados e demais serviços; não substitua variáveis existentes por campos vazios de um modelo. A chave é utilizada exclusivamente pelo servidor.

`configured` indica apenas que a variável existe; não confirma a aceitação da chave pelo GOB. Os estados de conteúdo distinguem `not_configured`, `unsupported`, `unmatched`, `ambiguous` e `success`. As recusas do provedor são erros separados, incluindo `GOB_ACCESS_DENIED` para HTTP 403. Uma lista vazia não comprova ausência de débitos ou regularidade fiscal.

## Consultas mapeadas

As obrigações federais e estaduais usam `ObrigacoesAcessoriasReg` e o identificador oficial de cada obrigação. Também há consultas de DCTFWeb em andamento e guias; CNDs Federal, Estadual e Trabalhista; FGTS; parcelamentos Simplificado, PGFN, Simples Nacional, Previdenciário e Não Previdenciário; Situação Fiscal Federal; sublimite e recálculo DAS; certificados e procurações e-CAC/SPE.

O catálogo complementar inclui detalhes da ECD, parcelas e tributos dos parcelamentos, informações da Situação Fiscal Federal, composição do sublimite, caixas postais e-CAC/DET, PER/DCOMP crédito e débito, E-Processo e sua situação, regime tributário, inscrições estaduais e serviços contratados. Cada consulta depende de acesso no GOB e do vínculo comprovado por empresa. Os arquivos disponíveis ficam vinculados ao respectivo registro fiscal.

O catálogo oficial não oferece entidades específicas para notas fiscais NF-e/NFC-e/CT-e/NFS-e, parcelamentos MEI, exclusão do Simples Nacional ou credenciais. Esses itens permanecem identificados como indisponíveis pelo GOB. As fontes de notas já existentes no TRIBUTO continuam sendo utilizadas. O controle local de entregas mantém os registros do TRIBUTO, sem inferir transmissão a partir de dados incompletos. Dados bancários do PER/DCOMP e empréstimos consignados não fazem parte desta integração fiscal.

## Referências oficiais

- [Entidades e identificadores de obrigações](https://docs.gob.com.br/api/entidades/)
- [Consultas, filtros, campos-chave e paginação](https://docs.gob.com.br/api/consultas/)
- [Endpoints e formato das respostas](https://docs.gob.com.br/api/endpoints/)
- [API GOB](https://docs.gob.com.br/)
