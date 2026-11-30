# Coleta automática de NFS-e pelo ADN

O agente instalado no servidor do escritório pode consultar a distribuição nacional de NFS-e por CNPJ, usando um certificado A1 local e a autorização do contribuinte. A Central recebe a chave e os metadados das notas. O agente interpreta o XML em memória e mantém o PFX e sua senha no servidor do escritório.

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

A cada ciclo, o agente entrega os lotes pendentes e consulta novamente a Central para obter os vínculos ativos, o horário e o último NSU confirmado. Ele seleciona até três CNPJs elegíveis, priorizando os que aguardam há mais tempo, e consulta o próximo NSU de cada um. Cada requisição tem limite de 30 segundos.

Para cada retorno reconhecido, o agente confere o CNPJ, a chave e a sequência antes de preparar lotes de até 20 documentos. Grava os metadados na fila local e envia os lotes em ordem. A confirmação da Central avança o checkpoint. Se a conexão cair após o envio, o agente mantém o lote para repetir a entrega com o mesmo identificador e conteúdo.

Quando o ADN indica ausência de documentos com E2220 ou E2230, o agente preserva o NSU e aguarda pelo menos uma hora. Falhas consecutivas geram esperas progressivas de uma até 24 horas. Em HTTP 429 ou 503, um prazo maior no cabeçalho `Retry-After` prevalece. O arquivo `adn-retry.json`, na pasta de estado, registra as tentativas por CNPJ, inclusive na reinicialização do serviço.

O parser reconhece notas do leiaute nacional em que o CNPJ consultado consta como prestador ou tomador. Um evento de cancelamento, uma nota de intermediação sem o CNPJ nesses campos, uma lacuna de NSU ou um formato desconhecido deixa a coleta daquele CNPJ pendente para análise. Os outros CNPJs seguem a programação. A cobertura depende dos documentos compartilhados por cada município. A validação desta implementação usou respostas simuladas e reenvios de lotes. A homologação com o A1 e a autorização efetivos do escritório continua necessária para confirmar os retornos de seus CNPJs.

## API oficial

A operação usada é `GET /contribuintes/DFe/{NSU}?cnpjConsulta={CNPJ}` em `https://adn.nfse.gov.br`, com autenticação TLS mútua. O CNPJ da mesma raiz do certificado pode consultar documentos conforme o manual. Para outra raiz, é necessária procuração válida. O manual identifica a ausência de procuração pelo código E2245. [Manual de Contribuintes do ADN, versão 1.1](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/manual-contribuintes-api-adn-snnfse-v1-1-20261103.pdf)

A função de consulta também aceita o ambiente de produção restrita para homologação isolada. O coletor que grava lotes na Central aceita a configuração de produção. [Documentação técnica e ambientes da NFS-e Nacional](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual)
