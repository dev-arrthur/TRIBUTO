# Larguras, espaçamentos e modais do TRIBUTO

## Padrão do painel interno

`web/ui-layout.css` é carregado depois das folhas dos módulos em `web/index.html`. Ele harmoniza os tamanhos dos componentes internos sem alterar permissões, dados, fluxos de confirmação ou o comportamento nativo dos diálogos. O App do Cliente usa suas próprias folhas de estilo; o Marketing mantém as regras específicas de calendário, tarefas e prévias. Os formulários de métricas e Stories compartilham as medidas de leitura e espaçamento.

As páginas internas utilizam largura máxima de **1.600 px**, centralizada, e margens laterais fluidas de **16 a 40 px**. Os cartões têm espaçamento de **20 px**, reduzido a **16 px** em telas menores. O preenchimento interno acompanha a largura disponível, entre **16 e 32 px**.

O WhatsApp do setor conserva seu espaço de comunicação sem margens adicionais. Visualizadores de documentos, artes e outros conteúdos mantêm os próprios formatos; a folha comum limita a moldura sem alterar a proporção da mídia ou o `display` que controla a abertura.

## Largura conforme o conteúdo

| Uso | Largura máxima adotada |
| --- | --- |
| Confirmação, senha e resumo de perfil | 520 px |
| Token e ajustes simples de perfil | 640 px |
| Seleção de responsáveis e acesso administrativo ao App do Cliente | 720 px |
| Formulários usuais, visibilidade, métricas, Financeiro e Clube | 800 px |
| Consulta fiscal inicial | 840 px |
| Usuários, formação e detalhes fiscais | 960 px |
| Solicitações do cliente, chamados, feedback, detalhe de métricas e prévia de item | 1.040 px |
| Dossiês, planos de desenvolvimento e histórico de agentes | 1.200 px |

Esses valores são limites superiores, não larguras mínimas. A moldura nunca ultrapassa o espaço da janela: ficam **24 px** de margem em cada lado no desktop, **16 px** em telas intermediárias e **8 px** no celular. A altura usa `dvh`, acompanhando a área útil do navegador, e deixa a mesma margem vertical.

Formulários curtos continuam com altura determinada pelo conteúdo. Apenas componentes que já possuem uma área interna de rolagem — dossiês, planos, feedback e formação — recebem uma moldura de altura limitada. Isso evita uma janela alta quase vazia para uma confirmação simples, mantendo espaço de trabalho para conteúdos extensos.

## Leitura e interação

- Texto principal e campos: **14 px**, com entrelinha confortável.
- Rótulos e textos auxiliares: **12–14 px**, conforme a hierarquia.
- Títulos de formulário: **22–28 px**.
- Ações principais, fechar, salvar e controles de formulário: altura mínima de **44 px**.
- Campos editáveis no celular: **16 px**, para facilitar a leitura e evitar ampliação automática durante a edição em navegadores móveis.
- Grupos de campos usam duas colunas quando há espaço; em janelas de até **560 px**, passam a uma coluna.
- Conteúdo longo pode quebrar linha; detalhes fiscais e metadados preservam o alinhamento sem obrigar a página inteira a rolar horizontalmente.

Cabeçalhos e ações ficam fixos durante a rolagem nos componentes com estrutura própria de cabeçalho/corpo/rodapé. Formulários legados mantêm a rolagem do diálogo, com ações ao final protegidas por fundo opaco. Não há alteração de `showModal()`, foco inicial, fechamento por Escape, bloqueio durante salvamento ou seletores `[hidden]`.

## Manutenção

Os tamanhos principais ficam nas variáveis `--ui-dialog-compact`, `--ui-dialog-form`, `--ui-dialog-wide`, `--ui-dialog-workspace`, `--ui-panel-pad` e `--ui-page-gutter`. Uma família incluída na regra comum pode definir `--ui-dialog-size` para ajustar o limite de largura conforme seu conteúdo.

Evite regras globais que imponham a mesma altura a todos os diálogos. Preserve as famílias especiais: confirmação de feedback com animação, chat, modais do App do Cliente, calendário e tarefas de Marketing continuam sob suas folhas específicas. Ao introduzir um novo componente, avalie a estrutura real antes de adicioná-lo à lista comum. Campos especiais (checkbox, radio, range, arquivo, hidden, cor e imagem) conservam as próprias dimensões.

## Conferência visual após publicar

1. Abrir um formulário curto, um editor extenso, um detalhe de solicitação e um visualizador de documento.
2. Conferir o aproveitamento da largura, o acesso a fechar/salvar e a rolagem até o último campo.
3. Verificar títulos longos, anexos e campos de permissões, inclusive estados vazios.
4. Conferir claro/escuro e larguras de 320, 375, 768, 1.024 e 1.365 px, além de uma janela baixa na orientação horizontal.
5. Confirmar que conteúdo oculto permanece oculto e que áreas especializadas de mídia e comunicação conservam seus comportamentos.

A revisão desta folha não substitui a conferência dos componentes reais na publicação. O calendário e o App do Cliente têm guias próprios, em [MARKETING_CALENDAR.md](MARKETING_CALENDAR.md) e [CLIENT_PORTAL_APPEARANCE.md](CLIENT_PORTAL_APPEARANCE.md).
