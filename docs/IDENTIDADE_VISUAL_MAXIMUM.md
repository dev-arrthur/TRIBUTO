# Paleta Maximum

A paleta compartilhada está em `web/brand.css`, carregada antes dos estilos de cada interface.

| Cor | Hexadecimal | Aplicação |
| --- | --- | --- |
| Marsala | `#770004` | Ações principais, seleção, identidade e gradientes |
| Laranja | `#e49451` | Destaques, ícones decorativos, progresso e CTAs secundários |
| Laranja fechado | `#de8b4e` | Hover dos CTAs laranjas e detalhes complementares |
| Cinza escuro | `#545454` | Texto e elementos neutros no tema claro |
| Cinza claro | `#a6a6a6` | Elementos de apoio, bordas e detalhes neutros |

## Uso dos tokens

- Use `--brand-primary` e `--brand-on-primary` para botões marsala com texto branco. O fundo permanece marsala nos dois temas.
- Use `--brand-accent`, `--brand-accent-hover` e `--brand-on-accent` para botões laranjas. O texto usa uma variação mais escura do marsala, `#5c0003`, para manter contraste também no hover.
- Use `--brand-link` e `--brand-focus` em links e foco. Eles passam de marsala para laranja no tema escuro.
- Use `--brand-text`, `--brand-muted`, `--brand-surface`, `--brand-canvas`, `--brand-soft` e `--brand-border` nas superfícies e textos que acompanham o tema.
- Use `--brand-on-primary-muted` para texto secundário sobre áreas marsala; os tokens de superfície escurecem no tema escuro e não servem para essa finalidade.

As variações claras e escuras derivadas da paleta permitem hierarquia, foco e gradientes sem trocar as cinco cores oficiais. O cinza claro não é usado como texto principal sobre branco.

## Cobertura

A paleta está integrada à Central Maximum, login, setores, Marketing, calendário, relógio de publicação, Stories, CRM, Portal do Cliente, navegação, MaxHub e páginas públicas. Os documentos gerados e o painel local do agente usam os mesmos hexadecimais, pois são interfaces independentes.

O tema persistido `wine` recebe o nome **Marsala Maximum**. Seus identificadores continuam compatíveis com preferências e Stories existentes. As opções de cor `plum`/`ocean`, os outros modelos visuais dos Stories e as cores que representam estados operacionais mantêm suas próprias paletas.

Os novos modelos do editor CRM usam a nova identidade. Cores explicitamente salvas em conteúdos continuam sendo escolhas editoriais. O renderizador de e-mails enfileirados mantém sua compatibilidade de bytes e chaves de idempotência.

## Contraste e verificação

Branco sobre `#770004` oferece aproximadamente **11,76:1**; `#5c0003` sobre os laranjas oferece **5,94:1** e **5,43:1**. São relações calculadas a partir da luminância relativa das cores.

A verificação visual cobre desktop e mobile, temas claro e escuro, foco, hover, navegação e Stories. As animações existentes continuam respeitando a preferência por movimento reduzido.
