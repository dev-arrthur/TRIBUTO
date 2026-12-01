# Agente Windows do TRIBUTO

## Instalar o agente Python pelo módulo Tecnologia

Abra **Tecnologia → Agentes → Gerenciar**. Em **Editar**, confira o perfil, os CNPJs e as fontes atribuídos à instalação. O botão **Guia de instalação** abre as instruções da Central. A cópia no ZIP pode ser consultada sem internet. [Guia HTML](../web/guia-agentes-questor.html)

| Perfil | Configuração no Windows | O que o teste verifica |
| --- | --- | --- |
| Questor Desktop / nWeb | Endereço do nWeb e TokenApi da instalação | Leitura do catálogo de consultas disponíveis. A coleta de notas exige mapeamento fiscal. |
| Questor Novo ZEN | Origem HTTPS da API v2, JWT e CNPJ autorizado para o teste | Existência do cadastro de uma empresa no Gerenciador de Empresas do Novo ZEN. |
| Questor ZEN Antigo | Origem HTTPS do escritório, Token API Questor Zen e CNPJ autorizado para o teste | Cadastro correspondente ao CNPJ no CRM do ZEN Antigo. |

1. Clique em **Baixar**, extraia o ZIP inteiro em uma pasta permanente por agente e abra `Iniciar.cmd` no Windows com Python 3.10 ou superior. A primeira ativação deve acontecer em até 20 minutos após o download. Para ler o guia offline, abra `Guia-de-instalacao.html` na pasta extraída, ao lado de `guia-agentes-questor.css`.
2. No painel que abrir no navegador do servidor, preencha os campos do perfil da instalação. Nos perfis ZEN, digite um CNPJ que você tenha autorização para consultar e faça o teste. O resultado manual aparece no painel local.
3. Salve a configuração. A rotina automática usa os vínculos da Central. Para Desktop, mapeie também as consultas fiscais. Para conferir o CRM, atribua **Cadastro de empresas** (`ZEN_EMPRESA`). Para o Q-Drive do ZEN antigo, atribua cada modelo fiscal e habilite a origem Questor e os horários na ficha da empresa.
4. Para trocar o token ou acompanhar o estado, abra `Iniciar.cmd` na mesma conta Windows. A coleta continua ao fechar a aba enquanto o processo estiver aberto. O `LEIA-ME.txt` do ZIP também orienta como instalar a inicialização automática no logon.

A ativação exige conexão com a Central e o teste usa o endereço do Questor escolhido. O Windows protege os tokens salvos para a conta que configurou o agente. Se a primeira ativação expirar, baixe um novo pacote daquele agente. [Configuração do Questor](QUESTOR.md)

Em **Agentes → Visão Geral**, selecione a frota ou um agente e o período. A disponibilidade começa no primeiro contato e registra as interrupções. A média considera os agentes com tempo observado. Em **Informações**, o histórico mostra empresa, fonte, horário e resultado das consultas registradas. **Excluir** revoga as instalações vinculadas e retira o agente da lista operacional. A revogação preserva os eventos já registrados.

Para aproveitar a instalação existente do ZEN antigo, baixe o ZIP da mesma linha, encerre o processo anterior, extraia na mesma pasta e reinicie a tarefa com a mesma conta Windows. O agente reutiliza o token. Confira uma nota conhecida no Fiscal e, quando disponível, seu XML de emissão na pasta **XML-Questor** indicada no painel local. [Passo a passo para notas do Q-Drive](../web/guia-agentes-questor.html#notas-zen-antigo)

## Coletor anterior em Node.js

O agente também possui integração de leitura com o Questor Desktop/nWeb, com fila e cursores próprios. Consulte [configuração e troca da origem das notas](QUESTOR.md). O cadastro precisa selecionar a origem Questor e habilitar os horários dos modelos; a descoberta das consultas reais da instalação precede a migração.

O agente Node.js roda no servidor do escritório e abre conexões HTTPS de saída para a Central. Ele comunica sua disponibilidade, recebe os vínculos autorizados e transmite metadados fiscais preparados localmente. Com o [conector ADN configurado](ADN.md), também consulta automaticamente as NFS-e dos CNPJs habilitados, na janela de coleta de cada empresa.

## Ciclo de sincronização

1. O administrador cadastra empresas e um agente no painel; define CNPJs/fontes. O token aparece uma vez.
2. O serviço Windows envia `POST /v1/agent/heartbeat` e consulta `GET /v1/agent/jobs` com `Authorization: Bearer <AGENT_TOKEN>`.
3. Um conector autorizado, quando configurado, transforma os resultados em **chave e campos mínimos** e coloca lotes JSON na fila. O arquivo da fila não deve conter XML/PDF.
4. O transporte envia `POST /v1/agent/batches`; a API grava lote, nota/eventos e checkpoint em uma transação MySQL. Só após ACK válido o arquivo local é removido e o checkpoint local é avançado.
5. Se cair a rede ou o processo reiniciar, o mesmo lote é reenviado. A API reconhece repetição idêntica sem duplicar registros.

O contrato JSON completo e as regras de NSU estão em [API.md](API.md). O token do agente é diferente da senha de login do painel. Não é necessário abrir uma porta de entrada no servidor Windows.

## Configuração

| Variável | Uso |
| --- | --- |
| `API_BASE_URL` | Origem HTTPS do painel, sem caminho, por exemplo `https://tributo.exemplo.com`. HTTP só em loopback para desenvolvimento. |
| `AGENT_TOKEN` | Token exibido uma vez no painel; nunca no Git ou nos argumentos do processo. |
| `AGENT_STATE_DIR` | Pasta persistente de identidade, fila, quarentena e checkpoints. Use caminho absoluto em produção. |
| `AGENT_POLL_MS` | Intervalo em milissegundos: padrão `60000`, permitido de `10000` a `3600000`. Falhas aplicam espera progressiva. |

Com Node.js 20+ instalado, comandos de diagnóstico/manutenção:

```text
node src/agent/agent.mjs --help
node src/agent/agent.mjs --once
node src/agent/agent.mjs
node src/agent/agent.mjs --enqueue caminho/para/lote.json
```

`--once` executa um ciclo; sem argumentos, o transporte continua em execução. `--enqueue` valida um lote já preparado e o grava na fila, **sem consultar qualquer portal**. Cada lote pode ter até 20 itens e 1 MB de JSON; `XML`/`PDF` e campos extras são rejeitados. Consulte [API.md](API.md) antes de implementar um produtor de lotes.

## Instalação no Windows

1. Instale Node.js 20+, crie um agente no painel e copie o token exibido uma vez.
2. Execute o instalador em [WINDOWS-INSTALL.md](WINDOWS-INSTALL.md), informando o endereço HTTPS e digitando o token quando solicitado. Ele testa o acesso, instala os arquivos em `C:\ProgramData\TRIBUTO` e cria tarefas para inicialização/reinício.
3. O token fica protegido com DPAPI e ACL NTFS; fila, checkpoints e logs permanecem fora do código. Restrinja acesso à pasta, faça backup e monitore disco, fila e comunicação no painel.
4. O instalador atual usa `LocalService` para **transporte**. Antes de liberar acesso a certificado A1, utilize conta de serviço dedicada e conceda somente à identidade correta acesso à chave privada. Mantenha o PFX e a senha usados pelo agente sob a conta de serviço. O cofre A1 do cadastro de clientes é independente da execução do agente.

O arquivo `.env.example` é apenas ilustrativo; o instalador guarda o token conforme o guia Windows. O conector ADN tem configuração separada e só deve operar após os testes/homologação indicados em [ADN.md](ADN.md).

## Recuperação e limites

- Em falha de envio, o lote permanece na pasta `queue`. Um lote inválido vai para `quarantine`; outros CNPJs continuam, mas lotes posteriores do mesmo CNPJ/fonte aguardam a reconciliação.
- Não apague fila nem edite checkpoints para “destravar” uma falha. Preserve os arquivos para investigação e recupere o intervalo da fonte antes de avançar.
- O heartbeat atesta o transporte, **não** a cobertura fiscal. A ficha da empresa mostra o último checkpoint recebido; cobertura por período/município depende do conector e da fonte.
- O MySQL guarda apenas metadados. Se precisar manter XML ou PDF para outra finalidade, providencie armazenamento e política próprios; este agente não faz backup de documento integral.

## Importação automática de NF-e, NFC-e, CT-e e NFS-e de um sistema emissor ou fiscal

O agente importa lotes de metadados produzidos por uma fonte que já tem acesso aos documentos da empresa. Para ativar, configure a origem para publicar em uma pasta de leitura do agente Windows. Passe o caminho absoluto ao instalador com `-FiscalInbox 'D:\Integracoes\Notas'`, ou defina `AGENT_FISCAL_INBOX` quando executar o agente diretamente. Durante uma atualização, o instalador preserva a pasta previamente configurada. Para interromper a leitura da pasta, informe `-FiscalInbox ''`.

Cada arquivo é imutável e segue o nome `<CNPJ>-<FONTE>-<primeiro NSU>.json`, com fonte `NFE`, `NFCE`, `CTE` ou `NFSE`. Por exemplo, após a confirmação do NSU 100 para NF-e, o agente procura `11222333000181-NFE-101.json`. A exportação usa o contrato de lote descrito em [API.md](API.md), incluindo um `batchId` exclusivo, intervalo contínuo de NSUs, chaves e metadados. O CNPJ, a fonte e o primeiro NSU do conteúdo devem coincidir com o nome do arquivo. Cada lote aceita até 20 documentos e 1 MB. Publique o arquivo completo por renomeação dentro da mesma pasta. Os originais permanecem sob controle do exportador.

A cada ciclo o agente identifica os vínculos e as janelas de coleta liberados no painel. Ele procura até quatro lotes consecutivos por CNPJ/fonte a partir do checkpoint da API. Se o próximo arquivo ainda não foi publicado, o agente aguarda o próximo ciclo. A fila durável tenta novamente quando uma confirmação falha, inclusive após reiniciar o Windows. O cursor oficial avança na transação do servidor e o cursor local acompanha após uma confirmação válida. Quando nenhum sistema alimenta a pasta, não há novas notas para importar. Para NFS-e em um CNPJ com o conector ADN configurado, prevalece o ADN.

## Coleta automática de certidões e pendências

O agente pode ler as exportações de um sistema autorizado e sincronizá-las com **Empresas & Clientes → Módulos → Pendências**. No cadastro do agente, marque os CNPJs e as categorias que aquele servidor pode enviar. Cada categoria exige seu próprio vínculo. Um vínculo existente de NF-e ou NFS-e atende apenas à coleta de documentos fiscais.

Configure o exportador do seu sistema para atualizar, em uma pasta de leitura do serviço, um arquivo JSON UTF-8 completo por CNPJ e categoria. Informe esse caminho na instalação Windows com `-ConsultationDirectory 'D:\Integracoes\Consultas'` ou, ao executar pelo Node, na variável `AGENT_CONSULTATION_DIR`. O serviço precisa de leitura da pasta. O exportador pode escrever um arquivo temporário no mesmo diretório e renomeá-lo quando terminar. O agente não move nem altera as exportações. Para desabilitar a fonte instalada, execute o instalador com `-ConsultationDirectory ''`.

| Vínculo no painel | Categoria usada no arquivo |
| --- | --- |
| CNDs | `cnds` |
| Tributárias e Fiscais | `tributarias` |
| Trabalhistas | `trabalhistas` |
| Contábeis | `contabeis` |

O arquivo segue o nome `<CNPJ com 14 dígitos>-<categoria>.json`. Exemplo de formato para `12345678000190-cnds.json`, com dados ilustrativos.

```json
{
  "companyCnpj": "12345678000190",
  "category": "cnds",
  "source": "Sistema de origem da exportação",
  "collectedAt": "2026-01-15T14:00:00.000Z",
  "complete": true,
  "items": [
    {
      "id": "registro-01",
      "title": "Certidão municipal",
      "statusLabel": "Em análise",
      "issuer": "Emissor indicado na origem",
      "due": "2026-04-15",
      "note": "Situação retornada na consulta."
    }
  ]
}
```

Use a data da consulta na fonte, em UTC, e o resultado completo mais recente da categoria. Cada registro exige identificação estável, título e situação. Emissor, validade/prazo e observação são opcionais. O limite é de 500 registros e 1 MB por arquivo. Para múltiplos emissores, o exportador deve consolidar os registros antes de publicar. Envie `items: []` apenas quando a consulta à fonte terminar e retornar zero registros. Uma interrupção do exportador preserva a última consulta identificada pela data e pela origem. Um arquivo vazio, incompleto ou não lido não comprova regularidade.

O agente verifica a pasta ao sincronizar e confirma a entrega no endpoint autenticado `POST /v1/agent/consultations`. Reenvios idênticos são aceitos, e uma consulta mais antiga preserva o resultado mais recente. Uma correção da fonte deve trazer nova data de observação. Se a origem estiver indisponível, o agente registra a falha e tenta novamente. A instalação da Central, isoladamente, não dá acesso a bases governamentais. Cabe ao sistema de origem emitir a exportação por uma integração autorizada para o CNPJ e o órgão.
