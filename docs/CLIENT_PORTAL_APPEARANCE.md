# Portal do Cliente Maximum — Navegação e aparência

## Onde alterar o tema

**Todos os ajustes visuais ficam em Meu perfil**, sem ocupar espaço no login ou na navegação.

- **Computador:** clique na foto da empresa no cabeçalho ou em **Meu perfil** no rodapé da navbar lateral.
- **Celular:** toque na foto da empresa no cabeçalho.
- Na seção **Aparência** escolha **Claro**, **Escuro** ou **Auto**.

O modo **Auto** segue o tema do sistema operacional e atualiza quando a configuração do aparelho muda. A escolha é mantida no navegador, inclusive quando a página é atualizada, e acompanha outras abas do portal.

A identidade visual Maximum permanece fixa. O perfil oferece apenas os três modos de aparência; não existe seletor de cor de destaque. As cores de status de pagamento e o alerta de vencimento mantêm seu significado.

## Navbar do computador

A barra lateral neutra exibe **Início**, somente os serviços liberados para sua empresa e o atalho **Meu perfil**. O estado ativo usa a identidade visual Maximum. Os nomes dos serviços podem ocupar duas linhas para permanecerem legíveis. Use o botão de recolher próximo ao logotipo para passar de **232 px** para **80 px** e ganhar espaço para os documentos e cobranças. Os ícones mantêm rótulos acessíveis e dicas de navegação. O cabeçalho mantém a marca centralizada e o perfil à direita.

A opção expandido/recolhido também fica salva no navegador. Em computadores compactos e celulares, a navegação se ajusta automaticamente ao espaço disponível.

## Navbar do celular

O portal mantém uma **barra inferior compacta**, com ícones, rótulos visíveis e destaque da opção ativa. São até cinco posições: **Início**, **Boletos**, **Documentos**, **Guias** e **Mais**, sempre limitadas aos serviços autorizados. A opção **Mais** apresenta os demais serviços. Botões e links de navegação têm áreas de toque de pelo menos 44 px; a barra respeita a área segura inferior do aparelho. O tema pode ser alterado pelo menu de perfil no cabeçalho.

A escolha de tema não interfere na navegação, no histórico, nas permissões da empresa nem no envio de documentos.

## Visão geral

A abertura prioriza os **boletos a pagar**, as **guias a pagar** e os **documentos solicitados**. Cada quadro é carregado de forma independente, com ação direta para o serviço e nova tentativa caso sua consulta falhe. Serviços não liberados não ocupam cartões na tela.

Pagamentos mostram valor e prazo, com vencidos e próximos vencimentos à frente. Pedidos de correção e documentos aguardando envio aparecem antes dos que já estão em conferência. A visão geral identifica os registros como recentes e indica quando existe uma lista maior para consultar, sem apresentar a prévia como o total de toda a empresa.

A data e o horário da última consulta seguem Brasília. Uma consulta com falhas é identificada como parcial. O botão **Atualizar** refaz as consultas, sem permitir cliques repetidos durante a carga.

As **Atualizações** ficam abaixo dos assuntos da empresa e permanecem no aplicativo por até **48 horas**, conforme a regra documentada em [Stories do Marketing](STORIES_MARKETING.md). Os atalhos dos serviços seguem abaixo delas. A página inicial não apresenta KPIs.

## Larguras, cartões e formulários

Cabeçalho e conteúdo compartilham um limite de **1480 px**, com margens internas de **24 a 40 px** no computador e **16 px** no celular. Os módulos usam a largura disponível dentro desse limite. A barra lateral continua recolhível para liberar espaço em telas menores.

O espaçamento segue uma escala de **16, 24 e 32 px**: cartões e grupos usam 24 px de preenchimento no computador e 16 px em telas estreitas; seções ganham separação de 32 px no computador e 24 px no celular. Textos longos de empresas, arquivos e descrições quebram dentro de sua própria área.

Os cartões de cobrança se distribuem conforme a largura disponível, com uma coluna quando não há espaço para cartões de pelo menos 360 px. A visão geral mantém três, duas ou uma coluna conforme a tela. Os documentos dentro da central em modal podem usar duas colunas, voltando a uma em telas estreitas.

| Janela | Largura máxima |
| --- | ---: |
| Mais serviços | 560 px |
| Ver filial | 760 px |
| Detalhe da solicitação | 800 px |
| Central de documentos | 960 px |
| Edição administrativa | 960 px |

As janelas respeitam a largura e a altura visíveis do aparelho. O cabeçalho permanece disponível enquanto o conteúdo rola dentro da janela. O formulário administrativo mantém suas ações ao alcance durante a rolagem e usa uma coluna no celular. Campos de edição têm altura mínima de 48 px e fonte de 16 px em telas estreitas; ações principais têm alvo mínimo de 44 px. O visualizador de atualizações conserva seu formato próprio.

## Segurança e privacidade

Os ajustes são locais e armazenam `maximum:client:appearance:v1` (light/dark/auto) e `maximum:client:sidebar:v1` (expanded/collapsed). A seleção antiga de destaque não é oferecida pela interface. Nenhum CNPJ, dado financeiro, arquivo ou senha é salvo nesse mecanismo.

A aplicação inicializa o tema antes das folhas de estilo para evitar mudança brusca na abertura. A política de segurança do portal continua bloqueando scripts inline e conteúdo não autorizado.

## Implantação

Depois de integrar as alterações à `main`, publique a nova versão do TRIBUTO na Hostinger e teste Claro, Escuro e Auto, as duas larguras da navbar desktop e a barra inferior em telas estreitas (320 e 375 px). Verifique a leitura dos cartões, os campos e as ações das janelas, incluindo rolagem longa e teclado virtual. Confira também os quadros de pendências, a abertura de solicitações, os estados vazios e o vencimento das atualizações. O merge no GitHub não confirma a publicação na hospedagem.
