# PACO design system

Estilos extraídos da tela inicial do **PACO | Agent Workspace**
(`https://stazudvbraiahbportalpaco.z15.web.core.windows.net/#/home`), prontos para criar outro app com a mesma identidade visual.

O formato segue a skill `extract-design-tokens`: variáveis CSS + JSON no formato
[Design Tokens Format Module 2025.10](https://www.designtokens.org/TR/2025.10/format/) + linha de fontes.

## Conteúdo

| Arquivo | Para que serve |
|---|---|
| `tokens.css` | Todas as variáveis em `:root` (cores, tipografia, espaçamento, raios, sombras, movimento, layout) |
| `tokens.json` | Os mesmos tokens em Design Tokens 2025.10 (Style Dictionary, Figma Tokens, etc.) |
| `base.css` | Reset, `body`, foco, fontes (Google Fonts) e keyframes |
| `components.css` | Componentes reconstruídos a partir dos estilos computados; classes prefixadas com `ds-` |
| `assets/icons/*.svg` | Ícones de traço (`currentColor`, 24×24, `stroke-width` 1.65) |
| `assets/paco-mark.svg` | Marca do PACO (versão estática) |
| `preview.html` | Reprodução da home e catálogo de componentes; abra no navegador para conferir |

## Como usar no outro app

```html
<link rel="stylesheet" href="paco-design-system/tokens.css">
<link rel="stylesheet" href="paco-design-system/base.css">
<link rel="stylesheet" href="paco-design-system/components.css">
```

- Só quer a identidade (cores, fonte, raios)? Use apenas `tokens.css` + `base.css` e escreva seus componentes com `var(--accent)`, `var(--radius-md)` etc.
- Usa Tailwind, Style Dictionary ou Figma Tokens? Consuma o `tokens.json`.
- As fontes **IBM Plex Sans** e **IBM Plex Mono** vêm do Google Fonts (precisa de internet). Sem elas, cai para Segoe UI / Consolas.

## Resumo dos tokens

**Cores (8 principais)**

| Token | Valor | Uso |
|---|---|---|
| `--bg-primary` | `#F5F5F4` | fundo da página |
| `--surface` | `#FFFFFF` | cards, composer, campos |
| `--text-primary` | `#14171B` | títulos, botão escuro |
| `--text-secondary` | `#6C7177` | descrições, dicas |
| `--border` | `#E2E2DF` | linhas finas |
| `--accent` | `#C7203F` | vermelho da marca: kicker, etapa ativa, foco |
| `--success` | `#287957` | sucesso |
| `--warning` | `#9B6B18` | "Em breve", aguardando aprovação |

**Tipografia:** IBM Plex Sans (corpo e títulos), IBM Plex Mono (rótulos). Escala `--text-2xs` 10px até `--text-3xl` 34px; `--text-4xl` e `--text-display` são fluidos (`clamp()`). Pesos 400/500/600/700.

**Espaçamento (base 4px):** `--space-1` a `--space-10` = 4, 6, 8, 10, 12, 16, 20, 24, 28, 32px.

**Raios:** `--radius-xs` 4px, `sm` 5, `md` 7, `lg` 8, `xl` 12, `2xl` 18, `3xl` 24, `4xl` 26 (composer), `pill` 999. Círculos usam `50%` direto (porcentagem não é válida em `dimension` na spec 2025.10).

**Sombras:** `--shadow-sm`, `md`, `lg`, `composer` (duas camadas), `float`, `ring-accent`.

**Movimento:** durações 120–320 ms, curvas `ease-out`, `ease-in`, `ease-standard`, `ease-accelerate`, `ease-pop` e três transições compostas (`transition-enter`, `transition-exit`, `transition-glyph`).

**Layout:** sidebar 264px, topbar 60px, conteúdo até 1440px.

### Cauda longa de cores (sinalizadas para limpeza)

A paleta tem 25 cores distintas (mais 2 aliases); a skill recomenda 5–8 principais. As demais têm papel real na interface e por isso estão em `tokens.css`/`tokens.json`, mas em um bloco separado, para você decidir se consolida:

| Token | Valor | Onde aparece |
|---|---|---|
| `--bg-secondary` | `#F8F8F6` | botão de envio desabilitado, esqueleto do preview |
| `--text-body` | `#292B2F` | cor padrão do `<body>` |
| `--text-tertiary` | `#7A8793` | status das etapas ("Disponível") |
| `--border-strong` | `#C9C9C5` | borda de hover/foco do composer e campos |
| `--border-hover` | `#B5B3AB` | hover do `.ds-btn` |
| `--accent-soft` | `#FFF1F3` | fundo de badge, halo da etapa ativa |
| `--accent-hover` | `#991B35` | hover da ação primária |
| `--success-soft` / `--warning-soft` | `#EBF5EF` / `#FBF5E8` | fundos de badge e alerta |
| `--danger` / `--danger-soft` | `#B42318` / `#FEF3F2` | alerta de erro |
| `--surface-inverse` | = `--text-primary` | painel escuro do login, toast, botão escuro (alias) |
| `--text-inverse` | = `--surface` | texto sobre fundo escuro (alias) |
| `--surface-inverse-soft` | `#252B32` | avatar |
| `--surface-inverse-hover` | `#333333` | hover do botão escuro |
| `--text-inverse-secondary` / `-tertiary` | `#A8A9AE` / `#9B9CA2` | textos do painel escuro |
| `--accent-on-inverse` / `--info-on-inverse` | `#FF7590` / `#84A7E8` | rótulos do rodapé do login |
| `--connector-gradient` | vermelho → `#666B70` | linha do login (gradiente, um token só) |

## Componentes (`components.css`)

`ds-topbar` · `ds-crumbs` · `ds-icon-btn` · `ds-page` · `ds-kicker` · `ds-title` · `ds-lede` · `ds-hint` · `ds-label` · `ds-composer` (+ `ds-round-btn`, `ds-send`, `ds-pill-select`) · `ds-stepper` / `ds-step` (`is-done`, `is-active`, `is-soon`; progresso via `--p`) · `ds-card` · `ds-facts` · `ds-btn` (`-primary`, `-dark`, `-subtle`) · `ds-btn-cta` · `ds-badge` · `ds-alert` · `ds-field` / `ds-input` · `ds-preview` / `ds-doc` · `ds-sidebar` / `ds-nav-item` / `ds-avatar` / `ds-menu` · `ds-toast` · `ds-auth*` (login).

Breakpoints do original (media queries não aceitam variáveis): `690px`, `960px`, `1200px`, `min 1600px` e `max-height 820px` (layout vertical compacto).

## Limites e observações

- **Tema único (claro).** O original não declara `prefers-color-scheme` nem seletor de tema; nenhum tema escuro foi inventado. O painel escuro do login é uma superfície, não um tema.
- **Tela observada:** home (com a etapa "Protótipo" selecionada). O login foi lido nas regras CSS globais da própria aplicação; não foi reaberto ao vivo.
- **Inconsistências do original** (não replicadas): o CSS traz duas paletas em `:root` (a antiga, `--red: #DB1745`, e a atual, `--red: #C7203F`); a atual vence. `.work-button` e `.work-badge` usam `--accent`, `--border` e `--muted`, só definidos dentro de `.workbench`. O `--blue` atual é cinza (`#666B70`).
- **Raios acima do limite de 3 da skill:** foram mantidos todos os valores usados na interface (9 raios), porque o app precisa deles para reproduzir o visual.
- **Estados:** hover do botão primário/escuro, foco e hover do composer vêm de regras declaradas. Estados que o original não mostra (pressed de botões genéricos, etc.) não foram derivados.
- **Peso e entrelinha:** pesos viraram tokens; `line-height` e `letter-spacing` ficam direto em `components.css`, porque estão em `em`/múltiplos e a spec 2025.10 só aceita `px`/`rem` em `dimension`.

## Fontes

Source: palette + typography from https://stazudvbraiahbportalpaco.z15.web.core.windows.net/#/home (computed styles and the page's declared `:root` custom properties, read in Chrome, single light theme: no `prefers-color-scheme` block or theme selector declared; type scale authored in px, root font size 16px; h1 and login hero authored as `clamp()`); palette: 25 distinct colors plus 2 aliases, 8 core + 17 long tail, the complete set the screens use; spacing from computed padding/margin/gap of the visible elements (base 4px; 6px and 10px also used); radii, shadows and motion from declared stylesheet rules and `:root` custom properties (base and slow durations declared but not observed on the home screen); login styles from the global stylesheet (screen not re-opened live); accent hover from `.work-button.primary:hover`, composer hover/focus from `.pb-dock-bubble` rules; no dark theme declared.
