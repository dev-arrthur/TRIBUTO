# Clube e Loja Maximum

## Rotas e navegação

- `/clube/beneficios`: 16 benefícios internos fornecidos pela Maximum.
- `/clube/vantagens`: 38 vantagens vinculadas aos 38 parceiros, com busca, categorias, condições e mapa.
- `/clube/parceiros`: contatos e localização da rede parceira.
- `/loja-maximum`: catálogo, inventário, resgates e seleção dos itens do perfil.
- O menu de perfil contém Meu perfil e Loja Maximum. Empresas e Clientes e Dossiês ficam na navegação lateral; os cartões da página inicial exibem apenas os setores autorizados.

## Catálogo e preservação de dados

O catálogo inicial está em `src/club/maximum-seed.mjs`. A versão `maximum-2026-12-01` é aplicada uma vez, em transação, ao iniciar a aplicação. Títulos existentes são reconciliados mantendo seus IDs, visibilidade e vínculos. Registros excluídos não são reativados. Registros fora do catálogo não são removidos. Alterações administrativas posteriores permanecem nos próximos reinícios.

Para editar preços, descrição ou imagens da loja, consulte `src/maxhub/shop-catalog.mjs`. Os PNGs originais ficam em `web/assets/maximum-shop/`. Nenhuma imagem depende de URL temporária de upload.

## MaxCoins, itens e presente 2026

Compras usam preços do servidor e bloqueio por usuário no MySQL. Inventário e débito são gravados juntos; repetir uma compra não debita novamente. A carteira mostra os pontos conquistados menos os resgates. O ranking e os emblemas usam os pontos conquistados. A regra anterior de revogação de pontos por exclusão de celebração continua vigente; esse ajuste pode reduzir o saldo após um resgate.

O Max padrão é gratuito para todos os usuários ativos. O presente 2026 é concedido automaticamente quando a admissão cadastrada é válida, já começou e é até 31/12/2026. Sem admissão informada, o colaborador recebe orientação para procurar o RH. A concessão é permanente: mudança de ano ou alteração posterior da admissão não remove um item já recebido.

Equipar exige que o item pertença ao usuário e à categoria correspondente. Remover um banner, contorno ou fantasia apenas muda a aparência; o item continua no inventário.

## Publicação e validação

As novas tabelas são criadas automaticamente durante a inicialização, sem alterações destrutivas nas tabelas existentes. Não são necessárias variáveis de ambiente adicionais. O mapa utiliza o endereço fornecido, sem coordenadas presumidas; endereços incompletos têm observação. A CSP permite o iframe somente em `https://www.google.com`.

Verificação: `npm run build` e `node --test test/club.test.mjs test/club-maximum-seed.test.mjs test/maxhub-core.test.mjs test/maxhub-shop.test.mjs test/static.test.mjs`.
