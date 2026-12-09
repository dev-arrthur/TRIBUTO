# Maximum Informa — Stories do Portal do Cliente

## Como usar

Acesse **Central Maximum → Marketing → Stories** (é necessária a permissão de editar o módulo Marketing). Clique em **+ Novo story**.

O editor oferece **modelos visuais** vinho, azul, dourado ou roxo, título, resumo, link para a notícia completa, até três botões e uma prévia vertical em tempo real. A imagem de fundo é opcional: na ausência de um arquivo, o próprio modelo visual do sistema será exibido.

Para desistir de uma imagem, clique em **Remover imagem**, abaixo do campo **Imagem vertical**. O botão funciona tanto para uma imagem recém-selecionada quanto para a imagem de um story já salvo. A prévia volta imediatamente ao modelo de fundo; clique em **Salvar story** para confirmar a remoção. Você também pode escolher outra imagem, inclusive o mesmo arquivo, antes de salvar.

Use **Rascunho**, **Publicado** ou **Arquivado**. Também é possível escolher as datas de início e fim. O cliente só vê stories publicados durante o período programado, por no máximo **48 horas**.

## Duração das atualizações

A janela de 48 horas começa na publicação ou no início agendado, se este for posterior à publicação. A data de encerramento pode reduzir esse período, mas não ampliá-lo. No instante em que as 48 horas se completam, a atualização deixa de aparecer no aplicativo.

Editar título, imagem, botões ou prioridade de uma atualização já publicada não reinicia a janela. Para publicar novamente, use uma transição explícita de **Rascunho** ou **Arquivado** para **Publicado**. O histórico permanece disponível para a equipe de Marketing; a expiração não apaga o registro nem sua imagem.

O servidor aplica o limite na lista, na consulta individual, nas imagens e nas curtidas do aplicativo. A tela também remove atualizações vencidas durante uma sessão aberta e revalida os prazos quando o usuário volta à aba. Se a atualização em exibição vencer, o visualizador é fechado.

## Tamanhos recomendados para o time

| Propriedade | Valor |
| --- | --- |
| **Tamanho ideal** | **1080 × 1920 px** |
| Proporção | **9:16, vertical** |
| Formatos | PNG, JPG/JPEG, WebP |
| Peso máximo | **2 MB** |
| Mínimo aceito | 540 × 960 px |
| Máximo aceito | 2160 × 3840 px |
| Área de segurança | **100 px nas laterais** e **200 px no topo/rodapé** como margem sugerida |

**Atenção à composição:** a imagem funciona como fundo. Título, resumo e botões clicáveis são adicionados pelo portal. Não replique os botões dentro da arte; mantenha contraste adequado e um espaço visual livre no centro/inferior.

## Botões e notícias

Cada story pode apresentar até **3 botões** com texto de no máximo **28 caracteres**, cada um com URL HTTPS pública e estilo de destaque/discreto. O link da notícia original é adicional e opcional.

Sugestões: **Ler notícia completa**, **Saiba mais**, **Conhecer os serviços**. O destino abre em outra aba. Não são permitidos scripts, HTML arbitrário, links sem HTTPS, credenciais embutidas ou URLs locais.

## Segurança e permissões

Apenas Marketing autorizado pode criar e publicar, com sessão e CSRF. O Portal do Cliente recebe somente stories ativos. As imagens são guardadas no MySQL com MIME e dimensão validados. As curtidas ficam vinculadas à empresa e o suporte assistido é somente leitura.

A política CSP bloqueia scripts inline na página, e os textos são inseridos como conteúdo, jamais interpretados como código. **Não é tecnicamente possível impedir o F12 ou o console de um navegador sob controle do usuário**; a segurança depende de permissões, escopo e validações aplicadas no servidor.

## Alertas de vencimento

A faixa vermelha aparece abaixo do cabeçalho, antes do conteúdo principal, **somente quando houver boleto ou guia em aberto vencido ou com prazo nos próximos sete dias**, respeitando as permissões da empresa. Itens quitados e cancelados não geram alerta. Não há KPIs na página inicial.

## Publicação na Hostinger

Depois do merge, publique a versão da branch main no Web App. Confirme que o usuário MySQL pode criar as duas novas tabelas: platform_marketing_stories e platform_marketing_story_likes. Valide a criação e publicação com uma conta de Marketing e a visualização com uma empresa de homologação. Merge no GitHub não comprova implantação em produção.
