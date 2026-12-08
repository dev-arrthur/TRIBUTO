# Portal do Cliente Maximum — Temas Claro, Escuro e Automático

## Como selecionar o tema
- **No computador:** abra a área **Aparência** no rodapé da barra lateral ou em **Foto da empresa → Aparência do portal**.
- **No celular:** toque no avatar da empresa e selecione **Claro**, **Escuro** ou **Auto**.
- **Antes de entrar:** o seletor também aparece abaixo do formulário de acesso.

A opção **Auto** segue a preferência de aparência configurada no navegador/sistema operacional e acompanha suas alterações. A escolha manual persiste no próprio dispositivo e acompanha outras abas do mesmo site, inclusive após atualização da página.

## Cobertura visual

A aparência funciona na área de login, na ativação da conta, na tela inicial, na faixa de stories, no alerta de vencimentos, em Boletos e cobranças, em Documentos e Guias, em Minha empresa e em notificações, perfil, ações rápidas e menu Mais. O visual noturno usa grafite com detalhes vinho, textos de alto contraste, cores semânticas para pagamento e ícones com foco visível.

O player de stories usa temas editoriais independentes escolhidos pelo Marketing; a arte publicada não deve ser recolorida pelo tema do cliente.

## Segurança e privacidade

A preferência utiliza apenas a chave local \`maximum:client:appearance:v1\`, com valor \`light\`, \`dark\` ou \`auto\`. Nenhum dado cadastral, financeiro ou de login é salvo para controlar o tema. A configuração de aparência não altera módulos, permissões ou o escopo da empresa. Se o navegador bloquear armazenamento local, a escolha funciona durante a sessão.

A aplicação carrega o tema antes das folhas de estilo para reduzir mudanças visuais perceptíveis ao abrir a página. Scripts continuam servidos pela mesma origem conforme a política de segurança já existente.

## Publicação
A atualização exige que a Hostinger faça deploy do commit integrado à \`main\`. Depois, valide os três modos em celular e desktop, além do login e das páginas Boletos, Documentos e Notificações.
