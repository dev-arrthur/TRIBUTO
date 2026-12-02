# Clube e Loja Maximum

## Rotas e navegação

- `/clube/beneficios`: 15 benefícios internos fornecidos pela Maximum.
- `/clube/vantagens`: 38 vantagens vinculadas aos 38 parceiros, com busca, categorias, condições e mapa.
- `/clube/parceiros` abre Vantagens para preservar os links anteriores. Os contatos e as informações de localização ficam na própria oferta.
- `/loja-maximum`: catálogo, inventário, resgates e seleção dos itens do perfil.
- O menu de perfil contém Meu perfil e Loja Maximum. Empresas e Clientes e Dossiês ficam na navegação lateral; os cartões da página inicial exibem apenas os setores autorizados.

## Catálogo e preservação de dados

O catálogo inicial está em `src/club/maximum-seed.mjs`. A versão `maximum-2026-12-01` é aplicada uma vez, em transação, ao iniciar a aplicação. Títulos existentes são reconciliados mantendo seus IDs, visibilidade e vínculos. Registros excluídos não são reativados. Registros fora do catálogo não são removidos. Alterações administrativas posteriores permanecem nos próximos reinícios.

Para editar preços, descrição ou imagens da loja, consulte `src/maxhub/shop-catalog.mjs`. Os PNGs originais ficam em `web/assets/maximum-shop/`. Nenhuma imagem depende de URL temporária de upload.

### Itens disponíveis

| Item | Categoria | MaxCoins | Identificador |
|---|---|---:|---|
| Max Maximum | Roupa do Max padrão | Gratuito | `max-default` |
| Merry Christmas | Banner | 600 | `banner-merry-christmas` |
| Papai Noel · Merry Christmas | Roupa do Max | 800 | `max-santa` |
| SnowMan | Roupa do Max | 900 | `max-snowman` |
| Ajudante de Papai Noel | Roupa do Max | 1.100 | `max-elf` |
| Max 2026 | Roupa do Max | Gratuito, conforme admissão | `max-2026` |
| Merry Christmas · Globo de neve | Contorno de foto | 300 | `frame-merry-christmas` |
| Matriz | Banner | 1.900 | `banner-matrix` |
| BlueMan | Roupa do Max | 4.900 | `max-blueman` |
| Medieval | Banner | 2.100 | `banner-medieval` |
| Matriz | Roupa do Max | 2.900 | `max-matriz` |
| Verão | Roupa do Max | 1.900 | `max-verao` |
| Nerd | Roupa do Max | 1.600 | `max-nerd` |
| Dinossauro | Roupa do Max | 3.400 | `max-dinossauro` |
| Formatura | Roupa do Max | 2.100 | `max-formatura` |
| Fantasia de Vaca | Roupa do Max | 2.400 | `max-vaca` |
| Matriz | Contorno de foto | 500 | `frame-matriz` |
| Verão | Contorno de foto | 600 | `frame-verao` |
| Formatura | Contorno de foto | 400 | `frame-formatura` |
| Nave puxando a vaca | Contorno de foto | 800 | `frame-nave-vaca` |
| Jiujitsu | Roupa do Max | 3.000 | `max-jiujitsu` |
| Corredor | Roupa do Max | 2.500 | `max-corredor` |
| Ciclista | Roupa do Max | 1.900 | `max-ciclista` |
| Jogador | Roupa do Max | 2.300 | `max-jogador` |
| Rio de Janeiro | Contorno de foto | 900 | `frame-rio-de-janeiro` |
| Diversões | Contorno de foto | 600 | `frame-diversoes` |
| Futebol | Contorno de foto | 400 | `frame-futebol` |
| Futebol | Banner | 800 | `banner-futebol` |
| Max Pirata | Banner | 1.800 | `banner-max-pirata` |
| Max Samurai | Banner | 2.800 | `banner-max-samurai` |
| Max Velho Oeste | Banner | 1.900 | `banner-max-velho-oeste` |
| Max Intergaláctico | Banner | 3.200 | `banner-max-intergalactico` |
| Max Cyberpunk | Banner | 3.000 | `banner-max-cyberpunk` |
| Max Jurássico | Banner | 2.900 | `banner-max-jurassico` |
| Max Feiticeiro | Banner | 3.500 | `banner-max-feiticeiro` |
| Max Carioca | Banner | 1.400 | `banner-max-carioca` |
| Max Acampamento | Banner | 1.200 | `banner-max-acampamento` |
| Max Diversões | Banner | 1.500 | `banner-max-diversoes` |
| Max Domador de Dragões | Banner | 5.000 | `banner-max-domador-de-dragoes` |
| Max Olimpo | Banner | 4.500 | `banner-max-olimpo` |
| Max Atlântida | Banner | 4.200 | `banner-max-atlantida` |
| Max Pirata | Roupa do Max | 2.200 | `max-pirata` |
| Max Explorador | Roupa do Max | 4.000 | `max-explorador` |
| Max Fórmula 1 | Roupa do Max | 3.200 | `max-formula-1` |
| Max Samurai | Roupa do Max | 3.800 | `max-samurai` |
| Max Cavaleiro Real | Roupa do Max | 5.000 | `max-cavaleiro-real` |

Arquivos da coleção anterior:

- `banner-matrix.png`: 1440 × 192 pixels. O anexo se chamava `Banner_Matrix_TRIBUTO(2).gif`, mas a inspeção da assinatura e do conteúdo confirmou PNG estático de um quadro, sem animação. Por isso, é entregue com extensão PNG e MIME `image/png`.
- `max-blueman.png`: 1122 × 1402 pixels, com transparência.
- `banner-medieval.png`: 2048 × 682 pixels.

As dez artes de avatares e contornos de 02/12 usam os PNGs originais com transparência. O servidor e o verificador de publicação usam o mesmo catálogo de 46 itens.

## MaxCoins, itens e presente 2026

Compras usam preços do servidor e bloqueio por usuário no MySQL. Inventário e débito são gravados juntos; repetir uma compra não debita novamente. A carteira mostra os pontos conquistados menos os resgates. O ranking e os emblemas usam os pontos conquistados. A regra anterior de revogação de pontos por exclusão de celebração continua vigente; esse ajuste pode reduzir o saldo após um resgate.

O Max padrão é gratuito para todos os usuários ativos. O presente 2026 é concedido automaticamente quando a admissão cadastrada é válida, já começou e é até 31/12/2026. Sem admissão informada, o colaborador recebe orientação para procurar o RH. A concessão é permanente: mudança de ano ou alteração posterior da admissão não remove um item já recebido.

Equipar exige que o item pertença ao usuário e à categoria correspondente. Remover um banner, contorno ou fantasia apenas muda a aparência; o item continua no inventário.

## Concessão administrativa de MaxCoins

Somente administradores podem consultar a carteira de outro colaborador e conceder créditos. A concessão exige sessão autenticada, proteção CSRF, usuário ativo, quantidade inteira de 1 a 65.535 MaxCoins e motivo de 3 a 500 caracteres. O motivo e o administrador responsável ficam registrados na auditoria. Os créditos concedidos passam a integrar a carteira e os pontos usados no ranking.

- `GET /v1/platform/maxhub/users/:uuid/wallet`: retorna o usuário, a carteira, as concessões recentes e o limite por concessão.
- `POST /v1/platform/maxhub/users/:uuid/coins`: recebe `{ amount, reason, idempotencyKey }`, sendo `idempotencyKey` um UUID criado para aquela concessão. Retorna a carteira atualizada, a concessão e o indicador `replayed`.

Repetir a mesma chave com os mesmos dados não duplica o crédito. Reutilizar a chave com dados diferentes resulta em conflito HTTP 409. A compra continua usando apenas o saldo efetivamente registrado no servidor.

Na interface, abra **Equipe e acessos → Editar acesso → MaxCoins**. O painel mostra saldo disponível, quantidade recebida, gastos e os últimos 20 créditos administrativos. Quantidade e motivo pertencem a um formulário próprio: adicionar um crédito não salva alterações de acesso, e salvar permissões não concede pontos. Em uma resposta de rede incerta, a interface mantém a mesma chave para repetir a operação com segurança.

## Perfil

O banner ocupa toda a largura do cabeçalho do perfil, sem borda própria nem recuos nas laterais ou acima. A área de identidade fica abaixo da capa, com o Max ampliado para exibir os detalhes da fantasia. O mesmo layout se aplica ao perfil pessoal e à visualização de integrantes da equipe.

## Max na tela

Use **Recolher o Max** para transformá-lo em uma bolha. A bolha pode ser arrastada por mouse ou toque; soltá-la perto de uma borda lateral esconde o mascote e mantém uma alça acessível. Clique na bolha ou alça para reabrir. As opções do Max também oferecem esconder à esquerda, esconder à direita e voltar à posição inicial.

A bolha e a alça aceitam as setas do teclado; Shift amplia o deslocamento. Home e End escondem à esquerda e à direita, respectivamente. Escape encaixa na lateral mais próxima, ou cancela um arraste em andamento. Enter e espaço reabrem o Max.

A posição e o estado recolhido são preferências locais deste navegador. As coordenadas são normalizadas e ajustadas quando a janela ou a área visível muda; a fantasia continua sendo carregada do inventário do usuário no servidor.

## Publicação e validação

As novas tabelas são criadas automaticamente durante a inicialização, sem alterações destrutivas nas tabelas existentes. Não são necessárias variáveis de ambiente adicionais. O mapa utiliza o endereço fornecido, sem coordenadas presumidas; endereços incompletos têm observação. A CSP permite o iframe somente em `https://www.google.com`.

Verificação: `npm run build` e `node --test test/club.test.mjs test/club-maximum-seed.test.mjs test/maxhub-core.test.mjs test/maxhub-shop.test.mjs test/maxhub-admin-coins.test.mjs test/static.test.mjs`.
