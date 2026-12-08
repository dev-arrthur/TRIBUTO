# Portal do Cliente Maximum — Navegação e aparência

## Onde alterar tema e cor

**Todos os ajustes visuais ficam em Meu perfil**, sem ocupar espaço no login ou na navegação.

- **Computador:** clique na foto da empresa no cabeçalho ou em **Meu perfil** no rodapé da navbar lateral.
- **Celular:** toque na foto da empresa no cabeçalho.
- Na seção **Aparência e cor** escolha **Claro**, **Escuro** ou **Auto** e a cor de destaque: **Vinho Maximum**, **Ameixa** ou **Azul petróleo**.

O modo **Auto** segue o tema do sistema operacional e atualiza quando a configuração do aparelho muda. A escolha é mantida no navegador, inclusive quando a página é atualizada, e acompanha outras abas do portal.

A seleção de **cor de destaque** altera detalhes de navegação, botões e estados ativos. As cores semânticas de status de pagamento e o alerta vermelho de vencimento não são alterados para evitar confusão.

## Navbar do computador

A barra lateral exibe **Início**, somente os serviços liberados para sua empresa e o atalho **Meu perfil**. Use o botão de recolher próximo ao logotipo para deixar a navbar com **82 px** e ganhar espaço para os cartões, documentos e cobranças. Os ícones mantêm rótulos acessíveis e dicas de navegação.

A opção expandido/recolhido também fica salva no navegador. Em computadores compactos e celulares, a navegação se ajusta automaticamente ao espaço disponível.

## Navbar do celular

O portal mantém uma **dock flutuante**, com ícones acessíveis e indicador que acompanha a opção ativa. No máximo quatro posições (Início, atalhos principais e Mais). A opção **Mais** apresenta os demais serviços autorizados. O tema pode ser alterado somente pelo menu de perfil no cabeçalho.

A escolha de tema não interfere na navegação, no histórico, nas permissões da empresa nem no envio de documentos.

## Segurança e privacidade

Os ajustes são locais e armazenam apenas \`maximum:client:appearance:v1\` (light/dark/auto), \`maximum:client:accent:v1\` (wine/plum/ocean) e \`maximum:client:sidebar:v1\` (expanded/collapsed). Nenhum CNPJ, dado financeiro, arquivo ou senha é salvo nesse mecanismo.

A aplicação inicializa o tema antes das folhas de estilo para evitar mudança brusca na abertura. A política de segurança do portal continua bloqueando scripts inline e conteúdo não autorizado.

## Implantação

Depois de integrar o PR à \`main\`, faça o deploy da nova versão do TRIBUTO na Hostinger e teste a escolha das três cores, os temas, as duas larguras da navbar desktop e a dock em celular. O merge no GitHub não confirma a publicação na hospedagem.
