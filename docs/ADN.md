# Coleta de NFS-e por empresa

## Consultar pelo TRIBUTO

1. Acesse **Empresas & Clientes → ficha da empresa → Módulos → Fiscal → Coleta e certificado** com um administrador autorizado a visualizar a ficha.
2. Selecione o arquivo A1 `.pfx` ou `.p12` de até 512 KB, digite a senha e salve. O servidor precisa da variável secreta `CLIENT_CERT_ENCRYPTION_KEY` para usar o cofre. Um certificado instalado apenas no Windows requer o conector local ou o arquivo original para cadastrar no TRIBUTO.
3. Para validar o primeiro acesso, clique em **Buscar agora**. O pedido entra na fila e o painel mostra o andamento. Em **Documentos fiscais**, confira as notas disponíveis para o CNPJ, o período e os eventos. O ADN pode concluir a consulta com zero documentos. A conclusão informa o que a fonte disponibilizou para esse estabelecimento.
4. Com a aplicação ativa, a coleta seguinte entra na fila às **22h de Brasília** (`America/Sao_Paulo`). O servidor usa o certificado cadastrado para cada empresa ativa com CNPJ numérico. O administrador acompanha a última conclusão, o último NSU confirmado e eventual próxima tentativa na mesma aba.

Na primeira coleta, o TRIBUTO começa no NSU zero e percorre o histórico que o ADN disponibiliza ao CNPJ. As seguintes continuam do último NSU confirmado no MySQL. O NSU do ADN tem controle próprio para empresas que já recebiam exportações de outras fontes. A cobertura depende do compartilhamento pelo município e da autorização efetiva concedida ao certificado. A coleta central é de consulta de NFS-e e respectivos eventos. NF-e, NFC-e, CT-e, CNDs e pendências precisam de fontes próprias.

A credencial da empresa é usada via HTTPS com autenticação mútua. Para a consulta com um certificado de outra raiz de CNPJ, o cliente precisa conceder procuração válida ao titular do certificado. Em caso de E2245, confira a outorga no Portal de Serviços da Receita Federal e o CNPJ da ficha. [Manual oficial do contribuinte](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-contribuintes-api-adn-snnfse-v1-1-20261103.pdf)

## Fila e acompanhamento

| Situação | O que acontece |
| --- | --- |
| Aguardando configuração | Confira a chave do cofre, a vigência do A1, o CNPJ e a situação ativa da empresa. |
| Na fila ou coletando | O servidor processa uma página por vez. Pedidos repetidos para a mesma empresa aproveitam o trabalho já enfileirado. |
| Aguardando a próxima consulta | Há uma página confirmada. O agente continua a leitura após o intervalo de um minuto. |
| Coleta concluída | A fonte informou fim da distribuição disponível. O agente observa um intervalo de uma hora antes de aceitar nova consulta para esse CNPJ. |
| Falha na coleta | O painel informa a ocorrência e a próxima tentativa. A espera inicia em uma hora, dobra em falhas consecutivas até 24 horas e respeita esperas maiores indicadas pela fonte. |

Cada requisição tem limite de 30 segundos. Uma página pode conter até 50 registros. Quando a resposta ultrapassa 1 MB, o agente tenta obter apenas o próximo NSU. Cada documento também tem limite de descompressão. O processo valida o vínculo com o CNPJ e grava a página e o cursor na mesma transação. Eventos reconhecidos como vinculados à nota, mas com tipo ou identificação que exigem conferência, aparecem como **Evento a conferir** no histórico, com o NSU e o motivo. O servidor conserva o hash do XML desses eventos. Só um evento validado de cancelamento ou substituição altera essa situação na nota.

A fila durável controla o horário e a exclusividade do processamento por empresa. Se o Web App parar às 22h, ele recupera a rodada pendente quando voltar. Uma tentativa interrompida durante a consulta reserva uma hora antes de nova tentativa. A recuperação usa o último NSU confirmado, inclusive quando o processo caiu entre a confirmação do lote e a atualização da fila.

## Acesso pela API da plataforma

A sessão precisa de permissão fiscal e acesso à empresa. A rota parte da ficha e aceita o UUID ou o CNPJ da empresa.

| Operação | Resultado |
| --- | --- |
| `GET /v1/platform/fiscal/companies/{id}/collection` | Situação, último NSU, última conclusão, próxima coleta programada e próxima tentativa, quando aplicável. |
| `POST /v1/platform/fiscal/companies/{id}/collection` | Exige administrador com acesso à empresa, sessão e token CSRF. Envie `{}` como JSON. A resposta 202 indica enfileiramento ou pedido já em andamento. O intervalo de espera pode produzir HTTP 429. |

## Agente Windows com certificado local

O conector Windows continua disponível para instalações que mantêm a credencial no escritório. Quando o mesmo CNPJ tem A1 vigente no TRIBUTO e coleta central habilitada, a API reserva a fonte NFS-e para o coletor central. Os vínculos de outras fontes continuam ativos no agente local. Atualize o agente para que reconheça essa atribuição. Ele preserva os lotes locais pendentes e retoma sua própria sequência e janela se a empresa deixar de ter um A1 vigente no cofre.

### Habilitar a coleta local

1. No painel, atribua a fonte **NFS-e** e o CNPJ ao agente. Confira o último NSU confirmado ou o NSU inicial do vínculo. Na ficha da empresa, habilite o horário de consulta de notas de serviço. O agente respeita a janela em São Paulo informada pela API. Vínculos de instalações anteriores que não possuam uma configuração de janela seguem sua atribuição ativa.
2. Disponibilize o PFX para leitura pela identidade que executa o serviço. Configure nessa identidade a variável de ambiente que contém a senha do PFX. O JSON local referencia apenas o nome da variável.
3. Crie um arquivo JSON local em UTF-8 com o ambiente e os CNPJs que deverão usar o ADN. Cada entrada aceita o caminho do PFX e o nome da variável da senha. Um caminho relativo de PFX parte da pasta do arquivo de configuração.

```json
{
  "environment": "production",
  "companies": {
    "11222333000181": {
      "pfxPath": "certificados/escritorio.pfx",
      "passphraseEnv": "ADN_A1_ESCRITORIO"
    }
  }
}
```

4. Na instalação do Windows, informe o caminho absoluto em `-AdnConfigFile`. Essa opção instala as dependências do parser de XML. Para execução diretamente pelo Node, instale as dependências do projeto e defina `AGENT_ADN_CONFIG` com o caminho absoluto do JSON. Reinicie o processo após alterar as variáveis do serviço. Consulte o [guia de instalação no Windows](WINDOWS-INSTALL.md).

Os CNPJs da configuração usam o ADN como origem da sequência de NSUs de NFS-e. Os demais CNPJs continuam aptos a usar a pasta de exportações. Ao trocar de origem para um CNPJ, confira se o último NSU confirmado na Central corresponde à sequência da nova fonte. Um arquivo de configuração ADN ilegível interrompe a seleção da origem de NFS-e até sua correção.

### Entrega e retomada no Windows

A cada ciclo, o agente entrega os lotes pendentes e consulta novamente a Central para obter os vínculos ativos, o horário e o último NSU confirmado. Ele seleciona até três CNPJs elegíveis, priorizando os que aguardam há mais tempo. A consulta em lote informa o último NSU confirmado para receber os seguintes. Cada requisição tem limite de 30 segundos.

Para cada retorno reconhecido, o agente confere o CNPJ, a chave e a sequência antes de preparar lotes de até 20 documentos. Se a página ultrapassar o limite de 1 MB, consulta apenas o próximo NSU com `lote=false` e valida o número retornado. Cada XML continua sujeito ao limite individual de descompressão. O agente grava os metadados na fila local e envia os lotes em ordem. A confirmação da Central avança o checkpoint. Se a conexão cair após o envio, o agente mantém o lote para repetir a entrega com o mesmo identificador e conteúdo.

Quando o ADN indica ausência de documentos com E2220 ou E2230, o agente preserva o NSU e aguarda pelo menos uma hora. Falhas consecutivas geram esperas progressivas de uma até 24 horas. Em HTTP 429 ou 503, um prazo maior no cabeçalho `Retry-After` prevalece. O arquivo `adn-retry.json`, na pasta de estado, registra as tentativas por CNPJ, inclusive na reinicialização do serviço.

O agente reconhece notas em que o CNPJ consultado é prestador, tomador ou intermediário. Ele lê os eventos já registrados no ADN. Uma confirmação de cancelamento ou substituição atualiza a situação observada na Central. Uma solicitação ou um indeferimento de cancelamento preserva a situação da nota. O agente verifica se a chave e o identificador do evento conferem com o XML. Um evento desconhecido ou uma lacuna na sequência mantém o cursor do CNPJ no último lote confirmado. A cobertura depende dos documentos efetivamente compartilhados pelo município.

## API oficial

A operação do agente é `GET /contribuintes/DFe/{ultimoNSU}?cnpjConsulta={CNPJ}&lote=true` em `https://adn.nfse.gov.br`, com autenticação TLS mútua. Cada matriz ou filial é consultada com o seu CNPJ completo. Para um CNPJ de outra raiz, o cliente deve conceder ao titular do certificado a procuração para o serviço de NFS-e no Portal de Serviços da Receita Federal. A rejeição E2245 indica falta dessa autorização. [Manual de Contribuintes do ADN, versão 1.1](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-contribuintes-api-adn-snnfse-v1-1-20261103.pdf)

## Conferir o acesso em homologação

Na conta autorizada do Windows, defina `AGENT_ADN_CONFIG` para o caminho absoluto do JSON e disponibilize a variável de senha indicada nele. Com a versão atualizada do agente instalada no diretório padrão, o comando abaixo consulta uma página no ambiente de produção restrita. Substitua o CNPJ de exemplo pelo da empresa habilitada.

```powershell
node C:\ProgramData\TRIBUTO\bin\agent\agent.mjs --test-adn 11222333000181
```

O resultado mostra a quantidade recebida na página e o tipo de autorização informado pelo ADN ou indica que a página está vazia. O teste não envia dados à Central nem movimenta a fila de produção. O ambiente restrito tem sua própria base. Os testes automatizados usam XMLs sintéticos. A homologação com o A1 do escritório e a conferência da primeira coleta em produção dependem da autorização efetiva para cada CNPJ. [Ambientes de homologação e produção](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/apis-prod-restrita-e-producao)
