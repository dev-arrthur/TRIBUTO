# Questor no Fiscal do TRIBUTO

O conector preparado nesta versão lê consultas do Questor Desktop pela API **nWeb** no servidor Windows e transmite os metadados ao TRIBUTO por HTTPS. A configuração é feita uma vez no servidor; os CNPJs, modelos e horários autorizados vêm do painel. O banco reúne as notas importadas com o histórico existente e mostra a origem em cada documento.

**Situação da implantação:** o código foi testado com servidores HTTP e respostas simuladas do contrato documentado. Falta executar a descoberta e homologar as consultas fiscais na instalação real da Maximum. Não foi feita uma conexão com o nWeb do escritório nem uma instalação Windows neste ambiente. O endereço informado do ZEN é `https://maximumassessoria.app.questorpublico.com.br/empresa/inicio`; esse endereço, sozinho, não confirma a geração do produto.

## O que a documentação realmente oferece

| Produto | Contrato confirmado | Aplicação nesta versão |
| --- | --- | --- |
| Desktop / nWeb | Catálogo de consultas, descrição dos parâmetros e consulta paginada com filtro. | Adaptador de leitura, descoberta e mapeamento explícito dos campos da consulta fiscal real. |
| Novo ZEN / Gerenciador de Empresas | A consulta autenticada `GET /api/v2/Empresas` aceita o filtro `InscricaoFederal`. | O agente Novo ZEN verifica os CNPJs atribuídos e registra o resultado de cada consulta no painel de Tecnologia. |
| Novo ZEN / Q-Drive | As operações públicas `POST /api/v2/QDrive/DocumentosFiscais/Importar` e `POST /api/v2/QDrive/Nfse/Importar` recebem arquivos para o ZEN. | A coleta fiscal do TRIBUTO usa consultas homologadas do Desktop/nWeb. |
| ZEN legado | A página oficial aponta para uma coleção Postman. | A coleção recusou acesso deste ambiente. Seus endpoints de leitura não foram presumidos. |

As consultas genéricas do nWeb não comprovam, por si, que todos os XMLs estejam disponíveis. A cobertura depende das rotinas, dos filtros e dos dados existentes no Questor. Não foram implementados emissão, manifestação, cancelamento, importação no Questor ou execução de processos. Os arquivos XML/PDF completos não são enviados nem arquivados por este conector; o painel recebe somente os campos fiscais permitidos.

## Verificar CNPJs no Novo ZEN pelo agente Python

Em **Tecnologia → Agentes**, escolha o perfil **Novo ZEN**, atribua as empresas e baixe o pacote desse agente. No servidor Windows, extraia o ZIP e execute `Iniciar.cmd`. No painel local, informe a origem HTTPS da API v2 confirmada para o escritório e o JWT de acesso. Informe um CNPJ autorizado para testar a conexão e salve a configuração. A página `/empresa/inicio` é o endereço informado para acesso pelo navegador. Confirme com a Questor a geração do produto e a origem da API antes de informar a credencial.

Acompanhe a ativação do agente pelo sinal confirmado no painel. A cada ciclo ele consulta cada CNPJ atribuído e verifica se a resposta identifica exatamente uma empresa com a mesma inscrição. O histórico distingue cadastro confirmado, cadastro ausente ou ambíguo, divergência de CNPJ, falha de autenticação e indisponibilidade da API. O painel recebe o CNPJ, o resultado e a contagem de cadastros confirmados. Quando o JWT expirar, obtenha uma nova credencial autorizada e atualize o token no painel local pela mesma conta Windows.

## 1. Descobrir a instalação real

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
| Cadastro | O agente Novo ZEN já verifica a existência do CNPJ atribuído. | Ampliar a conferência para código Questor, IE/IM, CNAE e regime mediante revisão. |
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
