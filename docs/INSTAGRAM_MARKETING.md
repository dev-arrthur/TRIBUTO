# Instagram no Marketing

O painel fica em **Marketing → Configurações → Instagram**. A equipe pode conectar várias contas profissionais, alternar a conta no seletor abaixo do cabeçalho e consultar métricas de conta, desempenho dos conteúdos e audiência. A integração usa a **Instagram API with Unified Login**, com chamadas feitas pelo servidor à Graph API da Meta.

Aplicativos novos precisam do Unified Login. A configuração antiga chamada **API setup with Instagram login** continua documentada para integrações existentes, mas não deve ser usada para criar esta integração. Os identificadores e o segredo abaixo são do **aplicativo Meta**, e não de um aplicativo Instagram legado.

## 1. Criar o aplicativo na Meta

1. Abra [Meta for Developers](https://developers.facebook.com/apps/) com uma conta que possa administrar o aplicativo e o portfólio empresarial.
2. Crie um aplicativo com o caso de uso **Manage messaging & content on Instagram** e associe-o ao portfólio empresarial. O fluxo utiliza Facebook Login for Business.
3. Acesse **Use cases → Manage messaging & content on Instagram → Customize → API setup with Unified login**.
4. Em **Configure your app**, crie uma configuração compatível com Instagram. A configuração define quais contas e permissões serão solicitadas. Copie seu **Configuration ID (`config_id`)**.
5. Inclua `instagram_manage_insights`, além de `instagram_basic`. A configuração padrão do Unified Login também exige `instagram_manage_messages`; o TRIBUTO não consulta nem envia mensagens nessa integração. Remova da configuração permissões opcionais de anúncios, publicação e comentários se não forem utilizadas por outra integração do mesmo aplicativo.
6. Cadastre a URL HTTPS de retorno. Ela deve ser exatamente a mesma configurada em `INSTAGRAM_REDIRECT_URI`:

   ```text
   https://SEU-DOMINIO/v1/platform/marketing/instagram/oauth/callback
   ```

7. Para testar em modo de desenvolvimento, adicione a conta profissional como **Instagram Tester** e aceite o convite nas configurações do Instagram na web. A Meta não oferece usuários de teste fictícios para esse fluxo.
8. Para conectar pessoas sem função no aplicativo, conclua o **App Review**, obtenha **Advanced Access** para as permissões exigidas na configuração e coloque o aplicativo em **Live mode**. Preencha no aplicativo as informações e URLs de privacidade e exclusão de dados solicitadas pela Meta.

Contas elegíveis são profissionais **Business** ou **Creator**. No login, a pessoa pode escolher Instagram ou Facebook, o portfólio empresarial e as contas que deseja compartilhar. Uma autorização pode incluir mais de uma conta. Não é necessário criar um aplicativo Meta diferente para cada perfil.

## 2. Configurar a hospedagem

Defina as variáveis no ambiente do processo Node.js. O projeto não lê `.env` automaticamente. Na Hostinger, use as variáveis da aplicação no hPanel e reinicie ou publique a aplicação após salvar.

| Variável | Conteúdo |
| --- | --- |
| `INSTAGRAM_APP_ID` | ID numérico do aplicativo **Meta** |
| `INSTAGRAM_APP_SECRET` | App Secret do aplicativo **Meta**, mantido somente na hospedagem |
| `INSTAGRAM_CONFIG_ID` | ID numérico da configuração do Facebook Login for Business compatível com Instagram |
| `INSTAGRAM_REDIRECT_URI` | URL HTTPS pública exata do callback mostrado acima |
| `INSTAGRAM_TOKEN_ENCRYPTION_KEY` | Chave aleatória de 32 bytes, codificada em Base64 |
| `INSTAGRAM_API_VERSION` | Versão da Graph API; padrão `v27.0` |

Gere a chave de criptografia uma única vez em um terminal seguro:

```sh
openssl rand -base64 32
```

Guarde a chave com os segredos da hospedagem e preserve-a entre publicações. Mudar ou perder a chave impede a leitura das credenciais já cifradas. Não envie o App Secret, os tokens ou essa chave para o GitHub, o chat ou o navegador.

Use HTTPS e `COOKIE_SECURE=true` em produção. O callback precisa chegar à mesma aplicação e ao mesmo domínio no qual o usuário iniciou a conexão. Se houver proxy, confirme que ele encaminha `/v1/platform/marketing/instagram/oauth/callback` ao Node.js. Evite registrar a query string desse callback no acesso do proxy, pois ela contém o código temporário de autorização.

Sem as variáveis, o TRIBUTO continua funcionando e exibe as instruções de ativação na área do Instagram. Não são criadas métricas de demonstração. As tabelas necessárias são criadas na inicialização, seguindo o padrão MySQL do projeto.

## 3. Conectar e alternar contas

1. Entre no TRIBUTO com permissão de gerenciamento das conexões do Instagram no Marketing.
2. Abra **Configurações → Instagram** e clique em **Conectar conta**.
3. Conclua a autorização na Meta e selecione as contas que deseja compartilhar.
4. No retorno ao TRIBUTO, as contas autorizadas aparecem no seletor acima do painel, à direita. Escolha uma para carregar suas métricas.
5. Para adicionar mais contas, use novamente o botão de conexão. Contas já conectadas são atualizadas pela identidade da conta Instagram, sem duplicar o perfil.

As contas são compartilhadas com a equipe autorizada do setor, com limite de 200 contas conectadas. `marketingInstagramRead` permite consultar o painel; `marketingInstagramManage` permite conectar, atualizar os dados e desconectar contas. Bloquear a consulta também bloqueia o gerenciamento correspondente. As permissões podem ser ajustadas em **Equipe e acessos**.

## 4. Interpretar os dados

- **Períodos:** o painel oferece 7, 14 e 30 dias e intervalo personalizado de até 30 dias. As datas de consulta e a série diária usam UTC, indicado na interface. Os atalhos trabalham com dias completos para reduzir a influência do dia ainda em andamento.
- **Comparação:** o período anterior tem a mesma duração. Quando a janela anterior excede o histórico disponível ou a Meta não retorna o valor, a comparação fica indisponível.
- **Alcance:** usa o total fornecido para o intervalo. A soma do alcance diário pode contar uma mesma pessoa em vários dias e não substitui o alcance único do período.
- **Seguidores:** o total atual do perfil é um retrato do momento da coleta. Entradas e saídas do período são mostradas separadamente quando a Meta fornece esses dados.
- **Conteúdos:** cada coleta traz até 12 publicações do período, incluindo feed, reels e carrosséis. Esse histórico não inclui Stories do Instagram. As métricas de uma publicação são acumuladas durante a vida do conteúdo. O período selecionado filtra a data de publicação; ele não transforma os valores acumulados em interações ocorridas somente naquele intervalo. Quando a Meta não disponibiliza o vídeo, o painel mostra a capa disponível e o link da publicação original.
- **Audiência:** os recortes demográficos utilizam a janela própria informada no painel. Eles estão sujeitos aos limiares de privacidade da Meta e não devem ser confundidos com a série diária.
- **Indisponível não significa zero:** a interface diferencia ausência de permissão, métrica incompatível, dados insuficientes e valor zero confirmado pela API.
- **Atualização:** o cache dura 15 minutos. A integração permite até quatro coletas por minuto por conta para períodos diferentes; sincronizações repetidas do mesmo período respeitam um intervalo mínimo de 60 segundos. Limitações da Meta aplicam espera adicional. A data da última coleta e os avisos de dados anteriores permitem avaliar a atualidade do painel.

A Meta informa retenção de até 90 dias para métricas de conta e possível atraso de processamento. Algumas estatísticas dependem do tamanho da audiência, do tipo de conta, do formato do conteúdo e da versão da API. O painel informa resultados parciais e a cobertura dos conteúdos carregados. A API não reproduz necessariamente todos os números e visualizações encontrados no aplicativo Instagram.

## 5. Reconectar e desconectar

O Unified Login entrega um token de usuário de sistema da integração empresarial. Sua expiração depende da configuração criada na Meta. O TRIBUTO identifica autorizações expiradas ou revogadas e oferece reconexão; não aplica o fluxo legado de renovação de tokens de 60 dias do Instagram Login.

Desconectar uma conta remove suas credenciais e dados em cache deste painel. Isso não revoga a autorização do portfólio inteiro na Meta, pois o mesmo token pode atender outros perfis conectados. Para encerrar também a autorização na Meta, remova o aplicativo nas configurações das integrações empresariais do portfólio correspondente e desconecte os demais perfis no TRIBUTO.

## 6. Contrato da integração

Todas as rotas abaixo ficam sob `/v1/platform` e exigem sessão ativa. As mutações exigem o token CSRF da plataforma; o callback GET valida um estado OAuth temporário e de uso único vinculado à sessão e ao usuário que iniciaram a conexão.

| Método e rota | Resultado |
| --- | --- |
| `GET /marketing/instagram/status` | Estado da configuração, versão e orientação de ativação, sem segredos |
| `GET /marketing/instagram/accounts` | Contas conectadas com metadados públicos e estado da conexão |
| `POST /marketing/instagram/connect` | URL de autorização da Meta, vinculada à sessão atual |
| `GET /marketing/instagram/oauth/callback` | Valida o retorno, troca o código no servidor e redireciona ao painel |
| `GET /marketing/instagram/accounts/:id/dashboard?since=AAAA-MM-DD&until=AAAA-MM-DD` | Métricas da conta e do intervalo, com indicadores de disponibilidade e cache |
| `POST /marketing/instagram/accounts/:id/sync` | Solicita nova coleta do intervalo, respeitando os limites de sincronização |
| `DELETE /marketing/instagram/accounts/:id` | Desconecta localmente a conta e remove credenciais e cache |

Tokens são cifrados com AES-256-GCM e permanecem no servidor. O retorno OAuth sempre aponta para a área do Instagram do TRIBUTO. Erros enviados ao navegador usam mensagens controladas, sem códigos de autorização, tokens ou mensagens brutas do provedor. Requisições em andamento não podem recriar uma conexão removida.

O painel consulta a API sob demanda; não precisa receber eventos de mensagens ou comentários para carregar insights. Não há envio de mensagens ou publicação automática de posts neste módulo. O calendário editorial e o relógio de publicações do Marketing continuam disponíveis durante o uso da área do Instagram.

## Referências oficiais

Documentação consultada em 8 de dezembro de 2026:

- [Migração e disponibilidade do Instagram Login para aplicativos novos](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide/)
- [Configuração do Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)
- [Permissões e níveis de acesso](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/permissions)
- [Autenticação e tokens](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication)
- [Insights do Instagram](https://developers.facebook.com/documentation/instagram-platform/insights)
- [Referência de insights da conta](https://developers.facebook.com/documentation/instagram-platform/api-reference/instagram-user/insights)
- [Referência de insights de mídia](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights)
