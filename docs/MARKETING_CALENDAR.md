# Marketing — Calendário de postagens

O calendário reúne a programação dos conteúdos, as artes, a legenda, os responsáveis e os lembretes de publicação. Cada post utiliza a mesma tarefa do Marketing: alterações feitas no calendário ou no editor ficam vinculadas ao registro existente.

## Abrir e escolher a visualização

Acesse **Marketing → Visão geral** para ver o calendário no início do conteúdo, ou **Marketing → Calendário de posts** para abrir a área dedicada.

O calendário dedicado abre na visão **Mês**, com os posts distribuídos pelas datas. Alterne entre **Mês**, **Semana** e **Dia** para ajustar o nível de detalhe. A Visão geral começa com a agenda do dia em uma versão compacta. Os links diretos de publicações abrem o post escolhido.

Use **Hoje**, as setas de período, o campo de data ou o mini calendário para navegar. A data e a visualização escolhidas permanecem no endereço da página; ao recarregá-la, o contexto é mantido. A grade mostra os conteúdos em ordem de horário e permite abrir a prévia sem sair do calendário. No celular, os controles se reorganizam e a agenda mantém uma leitura confortável.

O resumo apresenta **Posts no mês**, **Prontos no mês**, **Publicados no mês** e **Atrasados no mês**. Canal, situação e busca também filtram esses indicadores. A busca consulta título, descrição, campanha e legenda, incluindo registros que ainda não foram carregados na tela.

As visualizações complementares são:

- **Mês:** visão das datas e publicações de até seis semanas, incluindo os dias que completam a grade.
- **Semana:** programação dos sete dias, de segunda a domingo.
- **Dia:** programação da data selecionada.
- **Sem horário:** tarefas pendentes que ainda não possuem data e hora de publicação. Tarefas antigas não recebem um horário automaticamente.
- **Atrasados:** publicações pendentes cujo horário passou, inclusive de meses anteriores. Nesta visualização, o filtro de situação fica desabilitado porque a própria lista já seleciona os atrasados.

As listas de dia, sem horário e atrasados carregam **30 conteúdos por página**. As grades de semana e mês consultam um único intervalo de datas, com **100 conteúdos por página**. Quando houver mais registros, a tela informa que existem outros posts e oferece o botão de carregamento. O resumo mensal e os totais do relógio consideram todos os registros autorizados, não apenas os cards carregados.

## Criar ou editar uma publicação

1. Selecione a data e clique em **Novo post** ou **Criar post para este dia**.
2. O editor de tarefas abre com a data escolhida e a sugestão de **09:00**, que pode ser alterada antes de salvar.
3. Preencha título, responsáveis, canal, formato, situação e legenda. A seção **Planejar publicação** contém os campos específicos da programação.
4. Adicione a arte em **Anexos**. Use checklist, campanha e tags para organizar a produção. O link externo do conteúdo fica no campo **Link do post**.
5. Salve a tarefa. A publicação aparecerá na data e no horário informados.

Todos os horários exibidos e digitados correspondem a **Brasília (`America/Sao_Paulo`)**, independentemente do fuso configurado no computador. O servidor guarda o instante em UTC e devolve seu próprio horário para sincronizar os lembretes.

**Prazo da tarefa** e **data/hora da publicação** são campos separados. O prazo pode indicar quando a equipe precisa concluir a arte; o agendamento indica quando o conteúdo deve ser publicado. Preencha data e hora juntas para ativar os lembretes. **Remover horário** limpa o agendamento e mantém os demais dados da tarefa.

Para editar um post existente, selecione seu card e use **Editar / abrir tarefa**. O editor mantém os dados de colaboração, comentários, métricas e histórico já existentes. Se outra pessoa alterar o registro enquanto ele estiver aberto, o controle de versão impede a substituição silenciosa das alterações.

## Prévia, artes e legenda

Ao selecionar um post, um painel de detalhes abre sobre o calendário com a imagem, o título, a legenda, o canal, o formato, o horário, os responsáveis e o checklist. Feche o painel pelo botão de fechar ou pela tecla **Escape** para continuar na agenda. O botão **Copiar legenda** facilita a publicação manual. Com várias imagens anexadas, as setas permitem conferir cada arte do carrossel. A atualização periódica preserva a publicação escolhida enquanto ela continuar válida para a visualização.

A prévia utiliza até **1.040 px** de largura, com arte e legenda à esquerda e dados da publicação à direita. Em janelas de até **800 px**, o conteúdo passa a uma coluna. O cabeçalho e as ações ficam separados do corpo rolável, mantendo fechar e editar acessíveis mesmo em publicações extensas. A imagem preserva sua proporção, sem recorte dentro da prévia.

Quando a área disponível para o calendário tem até **1.120 px**, a navegação lateral interna se transforma em uma faixa de data, atalhos e resumo. O mês aproveita a largura liberada. Em áreas menores, o mês mostra os indicadores por dia e a lista dos conteúdos selecionados; a semana mantém rolagem horizontal própria. As consultas, os filtros e o agendamento continuam utilizando o mesmo fluxo.

A **Descrição da tarefa** também aparece nos detalhes quando contém informações diferentes da legenda. Isso mantém acessível o conteúdo dos registros antigos, inclusive quando a equipe escreveu a legenda na descrição. O calendário preserva esse texto e suas quebras de linha, sem alterar ou converter automaticamente os dados existentes.

| Conteúdo | Comportamento |
| --- | --- |
| PNG, JPG/JPEG, GIF e WebP | Prévia da imagem autenticada dentro do calendário. |
| Carrossel | Navegação entre as imagens anexadas à tarefa. |
| Reel ou vídeo | Prévia da capa e da legenda; o conteúdo externo é acessado pelo link do post. Não há upload ou reprodução de vídeos nesta entrega. |
| Texto ou e-mail/newsletter | Legenda e dados da publicação, com arte opcional. |
| PDF, TXT, CSV, DOCX, XLSX e PPTX | Download pelo bloco de anexos; não são incorporados à prévia de imagem. |

A legenda aceita até **5.000 caracteres**. Permanecem os limites de anexos das tarefas: **até 5 arquivos**, **5 MiB por envio** e **20 MiB armazenados por tarefa**. A imagem exibida é a arte anexada; a aparência final do conteúdo pode variar conforme a rede social.

## Situações da publicação

| Situação | Valor da API | Uso |
| --- | --- | --- |
| Em produção | `planned` | Conteúdo em preparação. Se estiver agendado e pendente, participa dos lembretes. |
| Pronto para postar | `ready` | Conteúdo preparado para publicação. Continua recebendo lembrete até ser confirmado. |
| Publicado | `published` | Confirmação manual de que a publicação foi realizada. O servidor registra `publishedAt` e o conteúdo deixa de gerar lembrete. |

Na prévia, **Marcar como pronto**, **Marcar como publicado** e **Reabrir publicação** permitem avançar ou reabrir o fluxo quando a tarefa está ativa. A situação também pode ser editada no formulário. Reabrir limpa o horário de confirmação da publicação e mantém o agendamento.

A situação da tarefa continua independente: **Concluída (`done`)** interrompe os lembretes, mas não confirma que houve uma postagem em uma rede social. A tarefa concluída permanece no calendário quando possui agendamento, identificada como **Tarefa concluída**. Tarefas arquivadas ou excluídas não entram no calendário nem nos alertas.

O total de pendentes inclui os conteúdos prontos. O total de publicados exige confirmação explícita; por isso, o total mensal pode superar a soma de pendentes e publicados quando existem tarefas concluídas sem essa confirmação.

**O agendamento organiza a equipe. Ele não publica automaticamente no Instagram, TikTok, LinkedIn, YouTube ou em outros canais e não dispara e-mails.** Faça a publicação pelo canal correspondente e depois confirme **Publicado** no painel. Os Stories do Portal do Cliente e os envios do CRM mantêm seus próprios fluxos.

## Relógio em todo o Marketing

Quando há uma publicação pendente agendada para as próximas **72 horas**, o relógio aparece no canto direito e mostra **horas, minutos e segundos** restantes para a próxima publicação. O limite inclui exatamente 72 horas. Ele permanece disponível durante a navegação entre Visão geral, Calendário, Tarefas, Métricas, CRM, Stories, editor do CRM e **WhatsApp do Marketing**.

Expanda o relógio para consultar a fila de conteúdos próximos e atrasados. Clique em uma publicação para abrir sua data e sua prévia no calendário. Ao atingir o horário, o aviso passa a **Publicar agora**. Conteúdos atrasados permanecem sinalizados até serem publicados, concluídos, arquivados, excluídos ou reagendados. Havendo um próximo post e atrasos anteriores, a contagem regressiva prioriza o próximo horário e a fila continua mostrando os atrasos.

O contador atualiza a cada segundo. A programação é consultada novamente a cada minuto enquanto a página está visível, ao voltar para a janela, ao recuperar a conexão e após alterações de publicação. Falhas de sincronização são informadas no próprio relógio. Ele é desmontado ao sair do setor ou da sessão e não aparece para pessoas sem acesso às tarefas do Marketing.

## Permissões e dados existentes

- Consultar o calendário, o relógio e as imagens exige sessão ativa e `marketing.workItemRead`.
- Criar conteúdo exige `marketing.workItemCreate`; editar ou confirmar publicação exige `marketing.workItemUpdate`.
- As consultas e prévias respeitam a carteira e as restrições de acesso às empresas. Tarefas internas do Marketing continuam disponíveis conforme a política existente do módulo.
- A permissão de Stories e as permissões do CRM não concedem acesso às tarefas por si só.
- O servidor verifica novamente a autorização e o tipo real do arquivo a cada prévia. SVG e documentos ativos não são renderizados como imagens.
- Tarefas que possuíam apenas um prazo continuam preservadas. Nenhuma data de publicação é deduzida desse prazo.

Não há migração de esquema nem dependência adicional para esta funcionalidade: os campos de publicação utilizam os detalhes das tarefas já persistidos. Depois de integrar a alteração, a hospedagem precisa executar a versão atualizada do servidor e servir os arquivos web correspondentes.

## Referência da API

Base autenticada: `/v1/platform`. Os exemplos abaixo utilizam caminhos relativos a essa base.

| Consulta | Retorno principal |
| --- | --- |
| `GET /marketing/calendar?month=2026-12` | `month`, `days[{date,total,pending,ready,published,overdue}]`, `stats`, `unscheduledCount`. |
| `GET /marketing/calendar?date=2026-12-08&page=1` | `date`, `items`, `page`, `pageSize:30`, `hasMore`. |
| `GET /marketing/calendar?view=range&from=2026-12-07&to=2026-12-13&page=1` | `view:'range'`, `from`, `to`, `items`, `page`, `pageSize:100`, `hasMore`. As duas datas são inclusivas no fuso de Brasília; o intervalo máximo é de 42 dias. |
| `GET /marketing/calendar?view=unscheduled&page=1` | Tarefas pendentes sem agendamento, no mesmo formato paginado. |
| `GET /marketing/calendar?view=overdue&page=1` | Pendências atrasadas, sem limite por mês, no mesmo formato paginado. |
| `GET /marketing/calendar?view=attention` | `items` com até 6 próximos posts, `overdueItems` com até 6 atrasados, `upcomingCount`, `overdueCount` e `nextAt`. |
| `GET /work-items/:id/attachments/:fileId?preview=1` | Imagem raster autenticada, com MIME validado e cache desabilitado. Aceita também `HEAD`. |

Todas as respostas de calendário incluem `serverNow` e `timeZone:'America/Sao_Paulo'`. As consultas mensais e paginadas aceitam `channel`, `status` e `q`; `status` pode ser `planned`, `ready`, `published`, `pending` ou `overdue`. A busca aceita até 120 caracteres. `companyCnpj`, quando utilizado, deve pertencer ao escopo autorizado. A consulta `attention` mantém os totais independentes dos filtros visuais de canal, situação e busca.

Escolha um único seletor por requisição: `month`, `date` ou `view`. `from` e `to` são obrigatórios somente em `view=range`; intervalos invertidos, datas inválidas, parâmetros de seleção repetidos e combinações ambíguas são rejeitados. O servidor converte as datas locais para limites UTC, sem depender do fuso do navegador nem das tabelas de fuso do MySQL.

Os itens utilizam o formato público de tarefas, com responsáveis resolvidos, metadados de anexos e URLs autenticadas. O calendário nunca devolve os bytes dos arquivos junto à lista.

Os campos `scheduledAt`, `publicationStatus`, `postFormat` e `postCaption` são enviados nas rotas existentes `POST /work-items` e `PATCH /work-items/:id`. `scheduledAt` aceita `null` ou um instante ISO com fuso explícito, normalizado para UTC. Edições devem enviar `expectedUpdatedAt`. `publishedAt` é controlado pelo servidor e não aceita valor fornecido pelo cliente.
