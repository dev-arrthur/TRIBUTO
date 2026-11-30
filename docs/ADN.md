# Coleta automática de NFS-e pelo ADN

O agente instalado no servidor do escritório consulta a distribuição nacional de NFS-e por CNPJ. Ele usa um certificado A1 local, interpreta o XML em memória e envia à Central a chave, a competência, os participantes, o valor líquido e a situação observada. O PFX e sua senha ficam no servidor do escritório.

## Habilitação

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

## Entrega e retomada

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
