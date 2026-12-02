# Questor no Fiscal do TRIBUTO

O agente Python oferece três perfis. O Desktop consulta notas pelo nWeb. O ZEN antigo importa notas do Q-Drive e consulta os clientes do CRM. O Novo ZEN confere cadastros de empresas. A Central define os CNPJs e as fontes de cada agente. O guia de instalação está em **Tecnologia → Agentes → Gerenciar** e no arquivo `Guia-de-instalacao.html` do ZIP. [Guia HTML](../web/guia-agentes-questor.html)

| Perfil Windows | Leitura | Configuração |
| --- | --- | --- |
| Questor Desktop | Catálogo nWeb e consultas fiscais paginadas, filtradas por CNPJ | Endereço nWeb, TokenApi e campos das consultas homologadas do escritório. |
| Questor Novo ZEN | `GET /api/v2/Empresas` com filtro `InscricaoFederal` | Origem HTTPS da API v2 e token JWT de leitura. |
| Questor ZEN Antigo | CRM e Q-Drive (NF-e, NFC-e, CT-e e NFS-e) | Origem HTTPS do escritório e chave **Token API Questor Zen**. |

## Conferir uma empresa nos perfis ZEN

Em **Tecnologia → Agentes → Gerenciar**, escolha o perfil correspondente ao produto contratado, atribua os CNPJs e a fonte `ZEN_EMPRESA` e baixe o ZIP. No Windows, extraia todo o pacote e abra `Iniciar.cmd`. Para testar, informe um CNPJ autorizado, com 14 dígitos ou a máscara brasileira. O teste faz uma leitura no Questor e mostra o resultado localmente. Ao salvar, o ciclo automático consulta os CNPJs atribuídos e registra os resultados em **Tecnologia → Agentes → Informações**.

**ZEN Antigo.** Na conta do escritório, abra **Minha Conta → Token API Questor Zen** e copie a chave. No painel do agente, informe a origem HTTPS, por exemplo `https://escritorio.example`, e cole apenas o token no campo próprio. Na coleção Postman publicada pela Questor, a operação é **CRM → Clientes → Consultar Cliente**. O agente envia o token em um segmento codificado da rota e no cabeçalho `Authorization: Bearer`. O exemplo publicado de sucesso é HTTP 200 com um objeto JSON que inclui `InscricaoFederal`. A confirmação exige que essa inscrição coincida com o CNPJ consultado. Registre em chamados somente o código do erro, pois a URL completa da requisição contém a credencial. [Documentação oficial](https://docs.questor.com.br/pt-br/Produtos/Questor_Zen/sincronizacoes-integracoes/api-docs/api_zen) · [Consultar Cliente no Postman](https://documenter.getpostman.com/view/19136635/UyxhonL3#c0c94505-a854-45b6-8e17-e252ef497808)

**Novo ZEN.** Confirme a origem HTTPS da API v2 com o escritório e informe o JWT com permissão de leitura. O agente filtra por `InscricaoFederal` e exige exatamente um cadastro com o CNPJ solicitado. Ao expirar o JWT, substitua o token no painel local, na mesma conta Windows. [Consultar empresas no Novo ZEN](https://83b03guvrf.apidog.io/consulta-informa%C3%A7%C3%B5es-sobre-as-empresas-com-base-nos-filtros-fornecidos-21860129e0)

Nos dois perfis, preencha somente a origem HTTPS, sem o caminho da página de login ou `/empresa/inicio`. A seção de acompanhamento distingue o sinal recebido pela Central do resultado das consultas. O histórico registra o CNPJ, a fonte, o resultado e a quantidade de cadastros confirmados. Os detalhes retornados pelo CRM permanecem no agente.

## Coleta fiscal do Q-Drive no ZEN antigo

O agente usa o mesmo token e a mesma origem HTTPS da instalação já ativada. Cada CNPJ e modelo exige vínculo próprio, origem de notas Questor e horário de coleta habilitado. O editor permite preparar os quatro modelos para as empresas já vinculadas e revisar a lista antes de salvar. O painel Fiscal recebe os metadados e a situação de cada documento. No servidor Windows, o arquivo local guarda os XMLs de emissão que o Q-Drive fornece e que correspondem à nota consultada. A cópia é organizada em `XML-Questor/CNPJ/modelo/AAAA-MM` dentro da pasta de estado do agente. O guia detalha como atualizar os arquivos preservando a instalação. [Instalação e conferência](../web/guia-agentes-questor.html#notas-zen-antigo)

| Modelo | Consulta de leitura na API v1 |
| --- | --- |
| NF-e | [Consultar NF-e](https://documenter.getpostman.com/view/19136635/UyxhonL3#f06c4125-f3bf-4e11-b0f2-b8dcff294c3d) |
| NFC-e | [Consultar NFC-e](https://documenter.getpostman.com/view/19136635/UyxhonL3#2912a169-e458-4fa6-8bbf-b6b432d9658c) |
| CT-e | [Consultar CT-e](https://documenter.getpostman.com/view/19136635/UyxhonL3#1dadc5b9-7543-41ba-8c63-bf778b95fa21) |
| NFS-e | [Consultar NFS-e](https://documenter.getpostman.com/view/19136635/UyxhonL3#7b4b713b-ef7c-4c6a-a367-eb1be2a74f81) |

A varredura inicial cobre períodos de emissão do ano atual até 01/01/2000. Os ciclos seguintes voltam ao período mais recente com 30 dias de sobreposição e repetem a leitura do acervo após sete dias da última conclusão histórica. Recibos e cursores são independentes por CNPJ, modelo e provedor. A listagem é filtrada por inscrição do cliente, datas de emissão e paginação. O arquivo completo vem da operação de leitura `obterxmlporids`. A API pode apresentar notas canceladas sem arquivo de emissão disponível. O CNPJ, o modelo e a identidade do documento são conferidos antes da entrega. Para NFS-e, o valor é líquido, como nas notas de serviço já recebidas pelo ADN. As operações de importação, edição e cancelamento disponibilizadas pela Questor não fazem parte deste fluxo.

### Quando a nota aparece no Q-Drive e ainda falta no Fiscal

1. Em **Tecnologia → Agentes → Gerenciar**, abra o agente ZEN antigo e confira se o CNPJ tem vínculos para os modelos necessários. O vínculo **Cadastro de empresas** consulta o CRM.
2. Na ficha da empresa, confirme **Questor · Desktop ou ZEN antigo** e o horário de cada modelo. **Fiscal → Notas Fiscais** permite buscar a nota pelo número ou pela chave e consultar sua origem.
3. Em **Coleta pelo ZEN antigo**, confira o último sinal e o último recebimento do modelo. Com o agente online e permissão de edição fiscal, clique em **Consultar agora** no modelo desejado. Para solicitar os modelos disponíveis da empresa em conjunto, use **Consultar modelos disponíveis**. Uma nova janela avulsa permite a leitura desse CNPJ e modelo mesmo fora do horário recorrente. Com agente online 1.4.2 ou superior, o prazo é de até 60 minutos. As versões anteriores usam cinco minutos. O painel informa quantos lotes chegaram no intervalo. A janela termina quando a consulta é concluída ou quando o prazo expira. Cada página recebida fica disponível, e a próxima coleta continua do ponto salvo. O agente **1.3** aceita esse comando para iniciar a primeira carga quando o modelo ainda não tem cursor nem recebimentos. Para novas solicitações depois da primeira página, use o **1.4**. A agenda do modelo precisa estar habilitada.
4. Quando o Q-Drive fornece um documento inconsistente, o agente 1.4 separa a pendência, continua a coleta dos documentos válidos e registra a ocorrência. Compare empresa, modelo e nota com o Q-Drive e acompanhe o resultado em **Agentes → Informações**.

A partir do **python-1.4.1**, em uma NF-e de entrada cujo destinatário está ausente na listagem, o agente confere o arquivo indicado pelo Q-Drive se o registro identificar expressamente o CNPJ da empresa. A chave, o número, o emitente e o destinatário do XML precisam confirmar a nota. Se a chave identifica um emitente de terceiros e o destinatário informado também é outro, o agente rejeita a nota antes de solicitar o arquivo.

Na versão **python-1.4.2**, o coletor consulta a posição seguinte a cada página cheia do Q-Drive. Se a origem repetir a página, o coletor tenta intervalos de emissão menores. Uma inconsistência que persista no mesmo dia continua pendente. Para NFS-e, o XML pode complementar número e competência ausentes na listagem quando os dados da nota conferem.

Uma página inteira com divergências de escopo só pode ser ultrapassada quando todos os registros identificam explicitamente o CNPJ consultado e estão no período solicitado. O cursor mantém referências por hash e o intervalo de revisão. Uma segunda página assim exige a conferência do filtro na origem se ainda não houve uma nota válida entre elas. Quando a resposta não comprova a seleção da empresa, a paginação permanece no ponto anterior. Nos modelos que podem identificar o tomador ou intermediário só pelo XML, uma divergência interrompe a abertura de outros arquivos igualmente sem vínculo comprovado na mesma página.

### Consultar pela aba Empresas e conferir uma nota

Na lista **Empresas & Clientes**, o administrador pode abrir **Consulta fiscal** na empresa e selecionar **Consultar todos agora**. Confira o resultado de cada item e acompanhe os recebimentos na ficha do Fiscal. Para um modelo vinculado ao Questor Desktop/nWeb, a consulta avulsa exige o agente Python 1.4.3 ou superior conectado e a programação do modelo habilitada. Se o mesmo CNPJ e modelo também estiverem vinculados ao ZEN antigo, o pedido segue pelo ZEN.

Em **Fiscal → Notas Fiscais**, abra uma nota para visualizar a ficha com os dados recebidos. A ficha pode ser baixada para consulta offline ou impressa em PDF pelo navegador. Para baixar o XML arquivado pelo ZEN antigo, abra **Iniciar.cmd → XMLs das notas fiscais** no servidor do agente 1.4.3 ou superior, com conexão à Central. Pesquise pelo CNPJ, modelo e competência. O painel verifica o vínculo do agente antes de liberar o arquivo.

## 1. Descobrir a instalação real do Desktop

A primeira coleta depende da homologação das rotinas fiscais do nWeb no servidor do escritório. A cobertura de notas depende dos modelos, filtros e períodos disponíveis nessas rotinas. O agente envia metadados por HTTPS à Central e preserva os arquivos fiscais no sistema de origem.

No próprio servidor onde o Questor está instalado, confirme que o **nWeb está em execução** e qual é a porta. O exemplo usa `http://127.0.0.1:8080`, acessível somente pelo servidor. Não é necessário publicar o nWeb na internet para este agente.

No pacote Python, informe o endereço no painel local. Para o diagnóstico por PowerShell descrito a seguir, copie [questor.example.json](../config/questor.example.json) para `C:\Maximum\Coletor\questor.json`. Preencha `desktop.baseUrl` com o endereço real do nWeb. O JSON contém o **nome** da variável de autenticação; não coloque o TokenApi nem senhas dentro dele.

No PowerShell, a partir da raiz do repositório extraído, execute:

```powershell
.\scripts\windows\Test-QuestorConnection.ps1 -QuestorConfigFile 'C:\Maximum\Coletor\questor.json'
```

O diagnóstico pede o TokenApi de forma oculta, consulta os catálogos de leitura e imprime somente nomes/descrições de consultas e parâmetros, sem notas ou credenciais. Não exige o token do TRIBUTO. Para detalhar uma consulta identificada no catálogo:

```powershell
.\scripts\windows\Test-QuestorConnection.ps1 -QuestorConfigFile 'C:\Maximum\Coletor\questor.json' -Action 'NOME_REAL_DA_CONSULTA'
```

O Questor também permite consultar o nome interno de uma rotina com **Alt+Enter**. A descoberta usa apenas os tipos 2 e 6 do catálogo nWeb. Uma rotina precisa estar nesse catálogo antes que o agente possa consultá-la.

## 2. Homologar os campos fiscais

O exemplo começa com `queries: []`: ele permite descobrir a conexão, mas ainda não coleta notas. Adicione uma consulta real por modelo, usando os nomes de campo comprovados na instalação. Não use os marcadores abaixo como se fossem nomes de rotinas do Questor:

```json
{
  "source": "NFE",
  "action": "NOME_REAL_DA_CONSULTA",
  "companyFilter": "CAMPO_REAL_DE_FILTRO_CNPJ",
  "filters": {},
  "fields": {
    "documentKey": "COLUNA_REAL_CHAVE",
    "number": "COLUNA_REAL_NUMERO",
    "issuedAt": "COLUNA_REAL_EMISSAO",
    "providerCnpj": "COLUNA_REAL_EMITENTE",
    "recipientCnpj": "COLUNA_REAL_DESTINATARIO",
    "amount": "COLUNA_REAL_VALOR",
    "status": "COLUNA_REAL_SITUACAO"
  },
  "statusValues": {
    "active": ["VALOR_REAL_NORMAL"],
    "cancelled": ["VALOR_REAL_CANCELADA"]
  },
  "issuedAtFormat": "iso",
  "decimalSeparator": ","
}
```

Os modelos aceitos são `NFE`, `NFCE`, `CTE` e `NFSE`. A chave precisa corresponder ao modelo e ao emitente; o CNPJ consultado precisa participar da nota. O campo de filtro recebe o CNPJ completo automaticamente. Uma consulta que filtra apenas pelo código interno da empresa precisa ser adaptada/homologada antes do uso, pois esse código não comprova o vínculo com o CNPJ.

`amountCents` pode substituir `amount` se a coluna já estiver em centavos. `issuedAtFormat` aceita `iso`, `br-date` ou `br-datetime`; datas sem horário são armazenadas convencionalmente às 00h de Brasília e não comprovam uma hora original de emissão. Situações não mapeadas ficam **sem confirmação**. Nenhum código numérico é interpretado automaticamente como regular ou cancelado.

NFS-e municipal sem chave nacional exige `providerDocumentId`, CNPJ do prestador e município IBGE, além dos dados completos da nota. A referência local serve para deduplicar o registro, mas não é exibida como chave fiscal nacional. O modelo ainda depende da consulta municipal realmente disponibilizada no Questor.

## 3. Instalar e validar o agente

Para o pacote Python, use **Tecnologia → Agentes → Gerenciar → Baixar** e conclua a [instalação pelo painel](AGENT.md). A seguir está o procedimento do coletor anterior em Node.js, para instalações que já usam o token desse transporte.

No servidor Windows com Node.js 20 ou superior, abra o PowerShell como administrador e execute:

```powershell
.\scripts\windows\Install-TributoAgent.ps1 `
  -ApiBaseUrl 'https://authentic-lightcyan-wallaby-50.hostingersite.com' `
  -QuestorConfigFile 'C:\Maximum\Coletor\questor.json'
```

O instalador pede separadamente o token do agente TRIBUTO e o TokenApi do Questor. Os segredos ficam cifrados com DPAPI e protegidos pelas ACLs da instalação. A configuração e o token do nWeb ficam no Windows; não são colocados nas variáveis de ambiente da Hostinger. Uma atualização preserva os caminhos e a fila. `-ReplaceQuestorToken` permite substituir o segredo local. Use conta com as permissões de leitura necessárias no Questor.

## 4. Trocar a origem por empresa

Depois de homologar a consulta no servidor, abra **Empresas & Clientes → Editar cadastro → Consultas de NF → Origem das notas fiscais → Questor · agente local**. Ative os horários dos modelos desejados: NF-e/CT-e, NFC-e e NFS-e têm programações próprias. Salve a alteração e confira a primeira sincronização no Fiscal da empresa.

Essa escolha pausa a coleta anterior e o ADN central para a empresa, inclusive lotes antigos em trânsito ainda não confirmados. Os arquivos locais antigos, NSUs, notas e eventos já recebidos permanecem preservados. Os cadastros existentes continuam na origem anterior até uma troca explícita, para não interromper a coleta antes da instalação do agente.

O novo transporte usa recibos e cursores próprios, sem transformar paginação em NSU governamental. Ele grava cada lote localmente antes de enviar e só o remove depois de receber a confirmação do mesmo lote e cursor. Uma falha de rede preserva a fila; um problema em uma empresa não autoriza dados de outra. Depois de concluir uma varredura, o padrão é consultar novamente em uma hora, dentro da janela ativa da empresa. `pollEveryMs` pode ser ajustado de um minuto a 24 horas. A primeira carga percorre todas as páginas retornadas pela consulta configurada; os filtros dessa consulta delimitam a cobertura.

## Como ampliar o Fiscal e reduzir a dependência do GOB

| Informação | Caminho comprovado | Próxima implementação possível |
| --- | --- | --- |
| CNDs e FGTS | Webhook do Novo ZEN ao cadastrar/capturar certidões. | Validade, situação, protocolo, PDF e alertas por CNPJ. Pode substituir essas fontes do GOB após homologação. |
| Caixa Postal | Webhook do Novo ZEN ao consultar mensagens, com destinatário/CNPJ e leitura. | Avisos, assuntos, datas e acompanhamento da equipe. Pode substituir a fonte equivalente do GOB após homologação. |
| Cadastro | Os agentes Novo ZEN e ZEN Antigo verificam o cadastro dos CNPJs atribuídos em suas respectivas APIs. | Ampliar a conferência para código Questor, IE/IM, CNAE e regime mediante revisão. |
| Conferência fiscal | Consultas fiscais homologadas do Desktop e notas armazenadas. | Comparação de recebidas/escrituradas, cancelamentos, valores por competência e participantes. |
| DCTFWeb, Simples e demais obrigações | Recursos do produto e integrações específicas, conforme contratação. | Exigir contrato de leitura/retorno comprovado antes de substituir a consulta GOB correspondente. |

Os webhooks acima são possibilidades documentadas; eles não estão ativados por esta versão do conector de notas. Um evento novo não garante recuperação automática de todo o histórico anterior. O GOB permanece responsável pelas consultas fiscais já integradas até existir uma substituição validada por área.

## Fontes oficiais consultadas em 01/12/2026

- [nWeb: primeiros passos](https://docs.questor.com.br/pt-br/Produtos/Integracoes/SYN-Privado/nWeb/Primeiros-Passos)
- [nWeb: consultar telas](https://docs.questor.com.br/pt-br/Produtos/Integracoes/SYN-Privado/nWeb/Consultar-Telas)
- [nWeb: exportação](https://docs.questor.com.br/pt-br/Produtos/Integracoes/SYN-Privado/nWeb/Exportacao)
- [Consultar empresas na API do Novo ZEN](https://83b03guvrf.apidog.io/consulta-informa%C3%A7%C3%B5es-sobre-as-empresas-com-base-nos-filtros-fornecidos-21860129e0)
- [Autenticação na API do Novo ZEN](https://83b03guvrf.apidog.io/realiza-o-login-de-um-usu%C3%A1rio-na-api-utilizando-e-mail-e-senha-21860125e0)
- [Webhook de CND](https://docs.questor.com.br/pt-br/Produtos/Questor_NovoZen/sincronizacoes-integracoes/documentacao-api/webhooks-cnd)
- [Webhook de Caixa Postal](https://docs.questor.com.br/pt-br/Produtos/Questor_NovoZen/sincronizacoes-integracoes/documentacao-api/webhooks-cax-postal)
