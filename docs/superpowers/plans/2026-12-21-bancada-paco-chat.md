# Bancada PACO: plano de implementação (incrementos 11 a 14)

> **Para agentes:** este plano é independente de harness. Ele serve ao Codex, ao Claude Code ou a qualquer agente que leia arquivos e rode comandos de shell. Leia antes o `AGENTS.md` da raiz e o desenho.
>
> Siga as tarefas em ordem. Cada passo tem uma caixa (`- [ ]`) para marcar o andamento. No Claude Code, use o sub-skill `superpowers:subagent-driven-development` ou `superpowers:executing-plans`. Em outros harnesses, siga os passos como estão.

**Objetivo:** o app passa a ter o visual PACO, a janela principal vira uma bancada ajustável como a do VS Code, e ganha um chat com a LLM que conversa e age com autorização.

**Arquitetura:**

- **Visual (inc 11):** os tokens PACO substituem os valores em `packages/ui/tokens.json`. Os nomes atuais das variáveis CSS são mantidos.
- **Bancada (inc 12):**
  - Uma página só (`shell/workbench.html`) monta, em áreas de um CSS grid com divisórias, as telas que hoje são páginas separadas.
  - O `ui.js` vira uma fábrica (`UI.createApp`).
  - As mensagens levam `pane`, e o principal valida o `pane` como valida o remetente hoje.
- **Chat (inc 13 e 14):** é um serviço no motor (`chat-service`) que usa o mesmo empréstimo de provedor e o mesmo `stream` com ferramentas da pipeline. As ferramentas que agem viram ações do motor, sempre com um cartão de autorização no chat.

**Stack:**

- Electron 41, com `BaseWindow` e `WebContentsView`.
- JS puro, CommonJS, sem framework.
- Style Dictionary para os tokens.
- `node --test` e Playwright (`_electron`).
- Os provedores ficam em `packages/providers`.

**Desenho:** [`docs/superpowers/specs/2026-12-21-bancada-paco-chat-design.md`](../specs/2026-12-21-bancada-paco-chat-design.md). As seções citadas como "§x" são desse arquivo.

**Design system PACO:** o pacote entregue pelo usuário (`tokens.css`, `tokens.json`, `components.css`, `assets/`). A Tarefa 1 copia o pacote para `packages/ui/media/paco/`, e daí em diante a referência é essa cópia no repositório.

## Restrições globais

- CSP de todas as páginas: `default-src 'none'; script-src app:; style-src app:; img-src app: data:; font-src app:`. Não altere.
- Sem `innerHTML` novo. Monte o DOM com `UI.h()` e `textContent`. O texto do modelo nunca vira HTML.
- Sem módulos nativos e sem dependências de runtime novas. Os pacotes `@fontsource` servem só para copiar os arquivos, não entram em `dependencies`.
- `appId` `com.aidlc.workbench`, pasta de dados `AI-DLC Workbench` e `APP_DIR` em `packages/mcp/src/protocol.js`: **não mudam**.
- Só tema claro. Não deve sobrar nenhum `prefers-color-scheme` no CSS gerado.
- As âncoras de e2e do Anexo A do desenho continuam existindo com o mesmo nome. As classes `ds-*` entram ao lado das atuais.
- O chat nunca chama `phase.approve`, `phase.reject`, `phase.reopen`, `demand.cancel`, `settings.*`, `member.*`, `role.*`, `marketplace.*` nem `draft.publish`.
- Textos da interface, commits e docs em pt-BR. Mensagem de commit no formato `incN: <resumo>`.
- Ao fim de cada incremento, rode `npm test`, `npm run tokens:check -w @aidlc/ui`, `npm run e2e -w @aidlc/desktop`, `npm run dist -w @aidlc/desktop` e `node apps/desktop/scripts/check-asar.js`. Atualize o `min=` do CI.
- Branches empilhados: `incremento-11-visual-paco` sai da `main` (depois do PR de documentação); `incremento-12-bancada` sai do 11; `incremento-13-chat` sai do 12; `incremento-14-chat-agente` sai do 13.

## Foco da revisão

As cinco situações abaixo são as que mais provavelmente atingem quem usa o app. Cada uma tem um teste na tarefa dona:

1. **IDs repetidos na página única.** `sidebar.html`, `panel.html` e `status.html` tinham, cada uma, `#app`, `#toast` e `#sr`. Na bancada eles colidem. Esperado: zero IDs duplicados no `workbench.html` (Tarefa 11).
2. **`layout.json` de um monitor maior ou janela menor que a soma dos mínimos.** Esperado: a área central fica com pelo menos 360 px, as laterais encolhem até o mínimo e depois se recolhem, e nada some fora da tela (Tarefa 8).
3. **Chat sem provedor configurado, ou com o provedor ocupado numa execução de fase.** Esperado: aviso com o botão para Configurações, sem travar e sem perder o texto digitado (Tarefa 15).
4. **Resposta do modelo com HTML, `<script>`, link `javascript:` ou link enorme.** Esperado: tudo aparece como texto. Só links `http(s)` ficam clicáveis, e abrem no navegador do sistema depois de uma confirmação (Tarefa 17).
5. **Fechar o app, trocar de conversa ou clicar em Parar com um cartão de autorização aberto.** Esperado: a ação pendente é recusada e nada é executado depois (Tarefa 20).

---

## Incremento 11: visual PACO

Branch `incremento-11-visual-paco`, a partir da `main`.

### Tarefa 1: ativos do PACO no repositório (fontes, ícones, símbolo)

**Arquivos:**
- Criar: `packages/ui/media/paco/` (cópia de `tokens.css`, `tokens.json`, `components.css`, `README.md` e `assets/`). É só a referência, não é carregada pelas páginas.
- Criar: `packages/ui/media/fonts/ibm-plex-sans-700.woff2`, `ibm-plex-mono-400.woff2`, `ibm-plex-mono-500.woff2` e o `OFL-IBM-Plex.txt` (o que já existe vale também para a Mono).
- Remover: `packages/ui/media/fonts/jetbrains-mono-*.woff2` e `OFL-JetBrains-Mono.txt`.
- Teste: `packages/ui/test/ativos.test.js`.

**Interfaces:**
- Produz: os arquivos de fonte acima, usados pelos `@font-face` da Tarefa 2.

- [ ] **Passo 1: escrever o teste.** `ativos.test.js` tem dois testes:
  - "fontes PACO empacotadas": cada arquivo `ibm-plex-sans-{400,500,600,700}.woff2` e `ibm-plex-mono-{400,500}.woff2` existe, tem mais de 10 KB e começa com a assinatura `wOF2`.
  - "sem JetBrains Mono": nenhum arquivo em `media/fonts` contém `jetbrains`.
- [ ] **Passo 2: rodar `npm test -w @aidlc/ui`.** Esperado: FALHA nos dois testes.
- [ ] **Passo 3: baixar as fontes sem instalar nada.**
  ```bash
  cd "$(mktemp -d)" && npm pack @fontsource/ibm-plex-sans@5 @fontsource/ibm-plex-mono@5 && for f in *.tgz; do tar xzf "$f" --one-top-level; done
  ```
  Copie `files/ibm-plex-sans-latin-700-normal.woff2` para `ibm-plex-sans-700.woff2`, e `files/ibm-plex-mono-latin-{400,500}-normal.woff2` para `ibm-plex-mono-{400,500}.woff2`. Copie também a cópia do PACO.
- [ ] **Passo 4: rodar `npm test -w @aidlc/ui`.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc11: fontes IBM Plex (Sans 700, Mono) e referência do design system PACO`.

### Tarefa 2: tokens PACO, tema único claro

**Arquivos:**
- Modificar: `packages/ui/tokens.json` (os valores PACO de §5.1 e o grupo `component.light` único; o grupo `dark` sai).
- Modificar: `packages/ui/scripts/tokens.mjs` (o manifesto e um só `:root`).
- Modificar: `packages/ui/media/styles.css` (o bloco `tokens:start/end` regenerado e os `@font-face`).
- Teste: `packages/ui/test/tokens.test.js`.

**Interfaces:**
- Produz estas variáveis CSS, usadas por todas as tarefas seguintes:
  - Cores: `--bg --bg-2 --surface --fg --fg-body --fg-muted --fg-3 --border --border-strong --border-hover --accent --accent-hover --accent-soft --on-accent --focus --ok --ok-soft --warn --warn-soft --danger --danger-soft --info --info-soft --warning --warning-soft --link --muted --inverse --inverse-soft --inverse-hover --on-inverse --on-inverse-2`.
  - Espaços: `--s4 --s6 --s8 --s10 --s12 --s16 --s20 --s24 --s28 --s32`.
  - Raios: `--r4 --r5 --r7 --r8 --r12 --r18 --r24 --r26 --pill`.
  - Fontes: `--font --mono`.
  - Tamanhos de texto: `--t-2xs --t-xs --t-sm --t-md --t-base --t-lg --t-xl --t-2xl`.
  - Sombras: `--shadow-sm --shadow-md --shadow-lg --shadow-composer --shadow-float`.
  - Movimento: `--dur-hover --dur-fast --dur-base --dur-enter --dur-exit --ease-out --ease-standard --ease-pop`.
  - Os nomes antigos que as folhas usam (`--muted`, `--info`, `--warning`, `--link`, `--r6`) continuam como **apelidos** para não quebrar o CSS atual: `--r6` = 7px, `--info` = `--fg-muted`, `--link` = `--accent`, `--warning` = `--warn`.
- `buildTokens(input)` devolve **um** bloco `:root { … }`.

- [ ] **Passo 1: atualizar os testes.** Em `tokens.test.js`, troque o teste do "contrato de dois temas" por "tema único claro":
  - O bloco gerado tem exatamente um `:root {` e nenhum `prefers-color-scheme`.
  - `--bg: #F5F5F4`, `--surface: #FFFFFF`, `--fg: #14171B`, `--accent: #C7203F`, `--ok: #287957`, `--warn: #9B6B18`, `--danger: #B42318`.
  - `--font` começa com `"IBM Plex Sans"` e `--mono` começa com `"IBM Plex Mono"`.

  O teste de idempotência fica como está. No teste de render Playwright, só o modo claro.

  Novo teste, "sem cor solta": fora do bloco de tokens e dos `@font-face`, `media/styles.css` e `shell/shell.css` não têm literais `#rgb`/`#rrggbb` nem `rgb(`/`rgba(`. As exceções são `transparent`, `currentColor` e `color-mix(...)` sobre `var(--…)`.
- [ ] **Passo 2: rodar `npm test -w @aidlc/ui`.** Esperado: FALHA ("dois temas" removido e valores antigos).
- [ ] **Passo 3: implementar.**
  - Em `tokens.mjs`: o novo `manifest` (lista acima); `cssValue` aceita `$type: shadow` (string pronta), `duration` e `cubicBezier`; `buildTokens` monta só `root('light','')`.
  - Em `tokens.json`: os valores de `packages/ui/media/paco/tokens.json`, mapeados pelos nomes de §5.1.
  - Os `@font-face` de `styles.css` passam para IBM Plex Sans 400/500/600/700 e IBM Plex Mono 400/500, com `font-display: swap`.
- [ ] **Passo 4: regenerar e conferir.**
  ```bash
  npm run tokens -w @aidlc/ui
  npm test -w @aidlc/ui
  ```
  Esperado: PASSA. O teste "sem cor solta" pode falhar até a Tarefa 3; se falhar, marque-o com `{ todo: 'Tarefa 3' }` e tire a marca na Tarefa 3.
- [ ] **Passo 5: commit** `inc11: tokens PACO em tema único claro`.

### Tarefa 3: componentes PACO nas telas

**Arquivos:**
- Modificar: `packages/ui/media/styles.css` (as regras fora do bloco de tokens).
- Modificar: `packages/ui/shell/shell.css`.
- Modificar: `packages/ui/media/ui.js` (as classes dos botões).
- Modificar: `packages/ui/media/sidebar.js`, `panel.js` e as páginas `shell/*.html` e `shell/*.js`, só para acrescentar classes `ds-*`.
- Teste: o `tokens.test.js` (sem cor solta) e os e2e existentes.

**Interfaces:**
- Produz em `ui.js` a função `UI.btn(kind, props, ...children)`, com `kind` em `'default'|'primary'|'dark'|'subtle'|'cta'|'icon'`. Ela devolve um `<button>` com `class="btn ds-btn ds-btn-<kind>"` (para `cta`, `ds-btn-cta`; para `icon`, `ds-icon-btn`) mais o `props.class` que vier.
- As classes `ds-*` copiadas de `packages/ui/media/paco/components.css` ficam em `styles.css` com os nomes de variável da Tarefa 2:
  - `ds-btn*`, `ds-btn-cta`, `ds-icon-btn`, `ds-badge`, `ds-alert`, `ds-field`, `ds-input`, `ds-label`, `ds-kicker`.
  - `ds-card`, `ds-doc*`, `ds-stepper`, `ds-step*`, `ds-nav-item`, `ds-menu`, `ds-toast`.
  - `ds-composer`, `ds-round-btn`, `ds-send`, `ds-pill-select`.
  - Ficam de fora: `ds-auth*`, `ds-title`, `ds-lede` e os tamanhos fluidos.

Mapeamento obrigatório (§5.1, tabela "Componentes"):

| Onde | O que muda |
|---|---|
| Botão "Publicar nova versão" (editor) e confirmação de entrega | `ds-btn-dark` |
| Ação principal da sua vez ("Executar", "Começar", "Revisar") | `ds-btn-cta` |
| Status da fase em `UI` (`locked/ready/running/review/approved/skipped/failed`) | `ds-badge`; `approved` usa `is-success`; `review` e `locked` usam `is-warning`; "sua vez" usa a classe nova `is-accent` (fundo `--accent-soft`, texto `--accent`) |
| Ciclo de vida da demanda (sidebar) | `ds-stepper`, `ds-step` (`is-done` aprovada ou pulada, `is-active` atual ou sua vez, `is-soon` bloqueada) |
| Toast `#toast` | `ds-toast`, mais `is-success` quando for sucesso |
| Avisos e erros em linha (`.erro`, `#aviso`, `#aviso-trava`) | `ds-alert` com `is-error` ou `is-warning` |
| Campos `.campo` e inputs | `ds-field` e `ds-input` |
| Chaves de demanda (`.demand-key`) e rótulos de seção | `ds-label` (Mono, maiúsculas, 0,04em) |

- [ ] **Passo 1: tirar o `todo` do teste "sem cor solta"** e rodar `npm test -w @aidlc/ui`. Esperado: FALHA, listando as cores soltas.
- [ ] **Passo 2: implementar.**
  - Reescreva as regras de `styles.css` e `shell.css` só com variáveis.
  - Aplique o mapeamento da tabela.
  - Use as durações e as curvas dos tokens.
  - Envolva as transformações em `@media (prefers-reduced-motion: no-preference)`.
- [ ] **Passo 3: rodar `npm test -w @aidlc/ui`.** Esperado: PASSA.
- [ ] **Passo 4: rodar `npm run e2e -w @aidlc/desktop`.** Esperado: os 79 passam, com as mesmas âncoras.
- [ ] **Passo 5: conferir visualmente.**
  - Rode `npm start -w @aidlc/desktop` com o modo demonstração.
  - Compare com `packages/ui/media/paco/preview.html`, aberto no navegador: os botões, os selos, o stepper, os campos e o toast.
  - Salve capturas em `docs/superpowers/capturas/inc11/` (lista, painel, configurações).
- [ ] **Passo 6: commit** `inc11: componentes PACO (botões, selos, stepper, campos, avisos, toast)`.

### Tarefa 4: ícones PACO

**Arquivos:**
- Modificar: `packages/ui/media/ui.js` (a tabela `ICONS` e `icon(name, size)`).
- Teste: `packages/ui/test/icones.test.js`.

**Interfaces:**
- `UI.icon(name, size)` continua com a mesma assinatura. O SVG passa a ter `viewBox="0 0 24 24"`, `stroke-width="1.65"`, `stroke-linecap="round"`, `stroke-linejoin="round"`, `fill="none"` e `stroke="currentColor"`.

- [ ] **Passo 1: escrever o teste.** `icones.test.js`:
  - Leia `media/*.js` e `shell/*.js` e extraia todo `icon('<nome>'` e todo `icon: '<nome>'`.
  - Carregue a tabela `ICONS` de `ui.js` (exporte-a também via `if (typeof module !== 'undefined') module.exports = { ICONS }`, sem quebrar o uso no navegador).
  - Afirme que todo nome usado existe na tabela.
  - Afirme que os ícones do PACO (`agent`, `arrow-right`, `chevron-down`, `pipeline`, `plus`, `search`, `send`, `sidebar-toggle`) têm os mesmos `d` dos SVG em `media/paco/assets/icons/`.
- [ ] **Passo 2: rodar `npm test -w @aidlc/ui`.** Esperado: FALHA.
- [ ] **Passo 3: implementar.**
  - Troque os paths dos ícones atuais pelos do PACO onde houver equivalente.
  - Desenhe no mesmo traço, em 24×24, os que faltam e que a interface usa. Os nomes atuais ficam: `lock`, `circle-play`, `play`, `eye`, `circle-check`, `skip`, fechar, pasta, log, engrenagem, ramo, lixeira, parar e anexo.
- [ ] **Passo 4: rodar `npm test -w @aidlc/ui`.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc11: ícones de traço do PACO`.

### Tarefa 5: Monaco claro, fundo da janela e marca PACO

**Arquivos:**
- Modificar: `packages/ui/shell/editor.js` e `changes.js` (tema `vs` fixo, sem `matchMedia`).
- Modificar: `apps/desktop/src/main.js`:
  - `FUNDO = '#F5F5F4'`.
  - Os títulos de janela "AI-DLC Workbench" viram "PACO".
  - Antes de `app.whenReady`, `app.setName('AI-DLC Workbench')`, para fixar a pasta de dados. Confira se já existe.
- Modificar: `apps/desktop/package.json` e `electron-builder.yml`. O `productName` passa a `"PACO"`; o `appId` fica.
- Modificar: as páginas `packages/ui/shell/*.html` (`<title>`).
- Criar ou modificar: `apps/desktop/build/icon.svg` (o símbolo PACO sobre `rect` de 1024 com `rx` 225 e `fill #F5F5F4`, com o símbolo em 70% do quadro) e `apps/desktop/build/tray-template.svg` (o símbolo em `#000000` chapado, sem fundo).
- Modificar: `apps/desktop/scripts/render-icon.js`. O Template passa a vir de `tray-template.svg`; sai a troca de `#22C55E`.
- Teste: `apps/desktop/test/marca.test.js`.

- [ ] **Passo 1: escrever o teste.** `marca.test.js`:
  - `require('../package.json').productName === 'PACO'`.
  - O `appId` no `electron-builder.yml` continua `com.aidlc.workbench`.
  - O `APP_DIR` em `packages/mcp/src/protocol.js` continua `'AI-DLC Workbench'`.
  - O `main.js` contém `app.setName('AI-DLC Workbench')`.
  - `build/tray-template.svg` existe e não contém `url(#`.
  - Nenhum `shell/*.html` tem "AI-DLC Workbench" no `<title>`.
- [ ] **Passo 2: rodar `npm test -w @aidlc/desktop`.** Esperado: FALHA.
- [ ] **Passo 3: implementar** conforme a lista de arquivos e regenerar os ícones.
  ```bash
  npm run icons -w @aidlc/desktop
  ```
  Esperado: `build/icon.png`, `icon.ico`, `icon.icns` e `assets/tray/*` regenerados, sem erro.
- [ ] **Passo 4: rodar.** Esperado: PASSA. Se algum e2e procurar o título antigo, troque só o texto esperado.
  ```bash
  npm test
  npm run e2e -w @aidlc/desktop
  ```
- [ ] **Passo 5: commit** `inc11: Monaco claro, fundo da janela e marca PACO (dados e appId inalterados)`.

### Tarefa 6: fechar o incremento 11

- [ ] **Passo 1: rodar a verificação completa.** Esperado: tudo verde, e o `.dmg` gerado. Anote os totais de testes.
  ```bash
  npm test
  npm run tokens:check -w @aidlc/ui
  npm run e2e -w @aidlc/desktop
  npm run dist -w @aidlc/desktop
  node apps/desktop/scripts/check-asar.js
  ```
- [ ] **Passo 2: atualizar o CI.** Em `.github/workflows/ci.yml`, ajuste `min=` e o comentário com a soma por pacote.
- [ ] **Passo 3: commit e push.** Abra o PR contra a `main`, com o resumo, as capturas e o que não foi verificado (Windows: só no CI).
  ```bash
  git commit -am "inc11: guarda do CI" && git push -u origin incremento-11-visual-paco
  ```

---

## Incremento 12: bancada única

Branch `incremento-12-bancada`, a partir do 11.

### Tarefa 7: telas montáveis (`UI.createApp`)

**Arquivos:**
- Modificar: `packages/ui/media/ui.js`, `sidebar.js` e `panel.js`.
- Modificar: `packages/ui/shell/status.js` e `log.js`.
- Modificar: `packages/ui/shell/sidebar.html`, `panel.html`, `status.html` e `log.html` (o boot).
- Criar: `packages/ui/shell/boot.js`, que monta uma tela numa página isolada.
- Teste: os e2e existentes (as páginas isoladas continuam funcionando).

**Interfaces** (produz):

```js
// ui.js
UI.createApp({ root: HTMLElement, pane: 'sidebar'|'panel', api: PaneApi, layer: HTMLElement }) -> AppInstance
// PaneApi = { postMessage(msg), getState(), setState(s), onMessage(fn: (data) => void) }
// AppInstance = { App, h, icon, act, S, ui, rerender(), toast(text, kind), dialog(...) }  // o mesmo conjunto que window.UI expõe hoje
// sidebar.js / panel.js
window.AidlcScreens.sidebar = function mount(U: AppInstance): void
window.AidlcScreens.panel = function mount(U: AppInstance): void
// status.js / log.js
window.AidlcScreens.status = function mount({ root, api, layer }): void
window.AidlcScreens.log = function mount({ root, api, layer }): void
```

Regras:
- `createApp` não usa `document.body`, `document.getElementById('app')`, `acquireVsCodeApi` nem `window.scrollTo`. Usa `root`, `api` e `root.scrollTo`.
- O toast e os diálogos vão para `layer`.
- Os IDs que hoje ficam fora da tela (`#toast`, `#sr`) passam a ser criados em `layer`, uma vez por página.
- Nas páginas isoladas, `boot.js` cria o `PaneApi` a partir de `acquireVsCodeApi()` (que o `channel.js` já dá) e chama a tela pelo `document.body.className`.

- [ ] **Passo 1: rodar o e2e antes de mexer, para ter a linha de base.** Esperado: 79 passam.
  ```bash
  npm run e2e -w @aidlc/desktop
  ```
- [ ] **Passo 2: implementar a fábrica e converter as quatro telas** sem mudar o comportamento. As variáveis de módulo passam a ser locais de `mount`.
- [ ] **Passo 3: rodar.** Esperado: 79 passam, e o mesmo total de unidade.
  ```bash
  npm run e2e -w @aidlc/desktop
  npm test
  ```
- [ ] **Passo 4: commit** `inc12: telas montáveis (UI.createApp) sem mudar as páginas isoladas`.

### Tarefa 8: regras de layout da bancada (puras) e persistência

**Arquivos:**
- Criar: `packages/ui/media/workbench-layout.js` (UMD simples: `window.WorkbenchLayout` no navegador, `module.exports` no Node).
- Criar: `apps/desktop/src/layout-store.js`.
- Teste: `packages/ui/test/workbench-layout.test.js` e `apps/desktop/test/layout-store.test.js`.

**Interfaces** (produz):

```js
// workbench-layout.js
DEFAULTS = { sidebar: 300, chat: 380, bottom: 220, show: { sidebar: true, chat: true, bottom: false } }
LIMITS = { sidebar: [220, 0.5], chat: [300, 0.6], bottom: [120, 0.7], center: 360, collapseSlack: 40, narrow: 900, activity: 48, status: 24 }
fit(layout, { width, height }) -> { sidebar, chat, bottom, show, overlay: { sidebar: bool, chat: bool } }   // tamanhos efetivos
drag(layout, area: 'sidebar'|'chat'|'bottom', size: number, viewport) -> layout                      // aplica o arrasto; abaixo de min-40 recolhe
step(layout, area, delta: number, viewport) -> layout                                                // teclado: ±16 / ±64
toggle(layout, area) -> layout
reset(layout, area) -> layout                                                                        // duplo clique: tamanho padrão
// layout-store.js
normalizeLayout(raw: unknown) -> layout      // inválido ou ausente -> DEFAULTS; números finitos e arredondados
readLayout(file: string) -> layout           // ENOENT ou JSON inválido -> DEFAULTS
writeLayout(file: string, layout) -> void    // grava normalizado, escrita atômica (tmp + rename)
```

- [ ] **Passo 1: escrever os testes.** Em `workbench-layout.test.js`:
  - "padrão em 1440×900": `fit(DEFAULTS, {width:1440,height:900})` dá `sidebar 300`, `chat 380`, e o centro `1440-48-300-380 = 712`.
  - "centro nunca abaixo de 360": em `{width:1000}`, `sidebar + chat <= 1000-48-360`, e as laterais ficam pelo menos no mínimo ou se recolhem (`show.chat=false` primeiro, depois `sidebar`).
  - "estreito vira sobreposição": em `{width:880}`, `overlay.chat === true` e `overlay.sidebar === true`.
  - "arrastar abaixo do mínimo recolhe": `drag(DEFAULTS,'sidebar',179,…)` dá `show.sidebar === false`. Com `181`, a lateral fica e o tamanho vira `220`.
  - "máximo relativo": `drag(…,'chat',5000,{width:1440})` dá `chat === 864` (60%).
  - "teclado": `step(DEFAULTS,'sidebar',+16)` dá `316`.
  - "duplo clique": `reset` volta a `300`.

  Em `layout-store.test.js`:
  - `normalizeLayout(null)` é igual a `DEFAULTS`.
  - `normalizeLayout({sidebar:'x', chat: 1e9, show:{chat:'sim'}})` dá `sidebar 300`, `chat` como número finito e `show.chat` como booleano.
  - "arquivo corrompido" dá `DEFAULTS`.
  - "gravar e ler" é idêntico.
- [ ] **Passo 2: rodar `npm test -w @aidlc/ui` e `npm test -w @aidlc/desktop`.** Esperado: FALHA (módulos ausentes).
- [ ] **Passo 3: implementar as funções** com as assinaturas acima. Os máximos relativos usam a largura útil, que é a largura menos a barra de atividades.
- [ ] **Passo 4: rodar os dois testes.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc12: regras de layout da bancada e persistência`.

### Tarefa 9: a página `workbench.html`

**Arquivos:**
- Criar: `packages/ui/shell/workbench.html`, `workbench.js` e `workbench.css`.
- Modificar: `packages/ui/media/styles.css` (estilos de divisória e barra de atividades, se não forem para `workbench.css`).
- Teste: `apps/desktop/e2e/bancada.spec.js` (Tarefa 11).

**Interfaces:**
- Consome: `UI.createApp` e `AidlcScreens.*` (Tarefa 7) e `WorkbenchLayout` (Tarefa 8).
- Produz:
  - O DOM com as áreas `<section data-pane="sidebar" id="area-sidebar">`, `#area-panel`, `#area-chat`, `#area-bottom` (log) e `<footer data-pane="status" id="area-status">`.
  - As divisórias `<div class="sash" role="separator" aria-orientation="vertical|horizontal" tabindex="0" data-area="sidebar|chat|bottom" aria-valuenow aria-valuemin aria-valuemax>`.
  - A barra de atividades `<nav id="atividades">`, com `button[data-atividade=demandas|workflows|chat|log|config]`.
  - O barramento: `window.aidlc.post({ pane, msg })` para mandar. Ao receber, `aidlc.onMessage(({ pane, data }) => …)` despacha para o `PaneApi` daquela área.
  - `getState` e `setState` por área ficam em `sessionStorage` com a chave `aidlc-<pane>`.
  - Ao abrir, a página manda `{ pane: 'workbench', msg: { type: 'host', command: 'layoutReady' } }` e recebe `{ pane: 'workbench', data: { type: 'layout', layout } }`.
  - A cada fim de arrasto ou alternância, com debounce de 300 ms, manda `layoutSave` com o layout.
- Comportamento (§5.2):
  - Linha de 1 px. No hover, depois de 300 ms, ou durante o arrasto, ela fica com 2 px em `--accent`.
  - Cursor `col-resize`/`row-resize`.
  - O arrasto usa `pointerdown` + `setPointerCapture`, e aplica `drag`.
  - Teclado: setas e `Shift`+setas chamam `step`; `Home` chama `reset`.
  - Atalhos, com `Cmd` no macOS e `Ctrl` no resto: `B` alterna a lateral; `Alt+B` e `Alt+I` alternam o chat; `J` alterna o painel inferior; `Shift+E` mostra a lateral e foca nela.
  - No estado estreito, a área sobreposta ganha `shadow-float` e fecha com `Esc` ou com um clique fora.
  - Ícones da barra de atividades: os da Tarefa 4. O ativo ganha uma barra de 2 px em `--accent` à esquerda.
  - Topo da barra de atividades: o símbolo PACO.
  - A área `chat` mostra, até o inc 13, um estado vazio: "O chat chega no próximo incremento". Ele é substituído na Tarefa 17.

- [ ] **Passo 1: implementar a página** com a CSP padrão, os scripts por `app:` e nada inline.
- [ ] **Passo 2: conferir à mão.** Com a Tarefa 10 pronta, rode `npm start -w @aidlc/desktop` e verifique: o arrasto, o recolher, os atalhos e a persistência entre aberturas. O teste automatizado está na Tarefa 11.
- [ ] **Passo 3: commit** junto com a Tarefa 10 (as duas só funcionam juntas).

### Tarefa 10: o processo principal com a bancada

**Arquivos:**
- Modificar: `apps/desktop/src/main.js`:
  - A janela principal passa a ter **uma** view `workbench`, no lugar de `sidebar`, `panel` e `status`. `arranjar()` passa a ocupar a janela inteira.
  - `remetente()` aceita o kind `workbench`.
  - O roteamento passa a ser por `pane`.
  - `entregar(kind, m)` embrulha `{ pane: kind, data: m }` quando a bancada está ativa.
  - O log da execução também vai para `pane: 'log'`.
  - Novos comandos `layoutReady` e `layoutSave`.
- Modificar: `apps/desktop/src/app-protocol.js`, se precisar servir `workbench.*` (as raízes `shell` e `media` já cobrem).
- Teste: `apps/desktop/test/bancada-rotas.test.js`.

**Interfaces:**
- Consome: `readLayout` e `writeLayout` (Tarefa 8), com o arquivo `path.join(app.getPath('userData'), 'layout.json')`.
- Produz:

```js
// main.js (exporte para teste via um módulo novo apps/desktop/src/workbench-routes.js)
PANES = ['sidebar', 'panel', 'status', 'log', 'conversa']
routeWorkbench(post: unknown) -> { pane, msg } | null   // null se não for objeto, pane fora de PANES, msg não-objeto, ou msg maior que 1 MB serializado
COMANDOS.workbench = new Set(['layoutReady', 'layoutSave'])
```

  As mensagens de `sidebar` e `panel` vão a `host.handle(pane, msg)`, com as mesmas regras de hoje: `type:'host'` é recusado, e `ready` libera a fila do pane. As de `status`, `log` e `conversa` vão a `tratarShell(pane, msg, info)`, com as allowlists de `COMANDOS[pane]`. `layoutSave` passa por `normalizeLayout` antes de gravar.

- [ ] **Passo 1: escrever o teste.** `bancada-rotas.test.js`:
  - `routeWorkbench({pane:'panel', msg:{action:'ready'}})` dá `{pane:'panel', msg:{action:'ready'}}`.
  - `pane:'editor'` dá `null`, `pane:'__proto__'` dá `null`, `msg:'x'` dá `null`, e `msg` com 2 MB dá `null`.
  - `COMANDOS.workbench` contém exatamente `layoutReady` e `layoutSave`.
- [ ] **Passo 2: rodar `npm test -w @aidlc/desktop`.** Esperado: FALHA.
- [ ] **Passo 3: implementar** `workbench-routes.js` e a troca em `main.js`. As janelas auxiliares (editor, mudanças, pausa, configurações, times, discovery e log em janela) não mudam.
- [ ] **Passo 4: rodar `npm test -w @aidlc/desktop`.** Esperado: PASSA. Os e2e ainda quebram até a Tarefa 11.
- [ ] **Passo 5: commit** `inc12: bancada única na janela principal (workbench.html, divisórias, atalhos, layout persistido)`.

### Tarefa 11: e2e migrados e `bancada.spec.js`

**Arquivos:**
- Criar: `apps/desktop/e2e/bancada.js` (helper).
- Modificar: todos os `apps/desktop/e2e/*.spec.js` que fazem `achar(app,'panel.html'|'sidebar.html'|'status.html')` ou contam as três janelas.
- Criar: `apps/desktop/e2e/bancada.spec.js`.

**Interfaces** (produz):

```js
// e2e/bancada.js
async function abrirBancada(app) -> { page, sidebar: Locator, panel: Locator, status: Locator, chat: Locator, bottom: Locator }
// espera exatamente 1 janela que termina em 'workbench.html'; os Locators são '#area-sidebar', '#area-panel', '#area-status', '#area-chat', '#area-bottom'
```

Nos specs, as chamadas de página (`evaluate`, `keyboard`, `waitForFunction`) usam `page`, e os `locator(...)` usam a área. Os seletores internos (Anexo A) não mudam.

- [ ] **Passo 1: escrever `bancada.spec.js`**, com estes testes:
  - "IDs únicos": `page.evaluate(() => { const ids=[...document.querySelectorAll('[id]')].map(e=>e.id); return ids.filter((x,i)=>ids.indexOf(x)!==i) })` é igual a `[]`, com a demanda aberta, as configurações da squad abertas e o log visível.
  - "arrastar a divisória": arrastar `.sash[data-area=sidebar]` 100 px para a direita deixa `#area-sidebar` com largura de 400 ± 2.
  - "recolher pelo atalho": `Meta+B` (macOS) ou `Control+B` esconde `#area-sidebar`, e o atalho de novo mostra.
  - "teclado na divisória": focar o `.sash` e apertar `ArrowRight` aumenta 16 px; `aria-valuenow` acompanha.
  - "persistência": fechar e reabrir com o mesmo `AIDLC_USER_DATA` mantém a largura de 400.
  - "janela estreita": `win.setSize(860, 700)` deixa `#area-chat` em sobreposição (classe `is-overlay`) depois de abri-lo.
- [ ] **Passo 2: migrar os specs** existentes para `abrirBancada`.
- [ ] **Passo 3: rodar `npm run e2e -w @aidlc/desktop`.** Esperado: os specs antigos e o `bancada.spec.js` passam.
- [ ] **Passo 4: commit** `inc12: e2e na bancada única`.

### Tarefa 12: fechar o incremento 12

- [ ] **Passo 1: rodar a verificação completa** da Tarefa 6.
- [ ] **Passo 2: atualizar o CI e salvar as capturas** da bancada em 1280×800 e 1600×1000, em `docs/superpowers/capturas/inc12/`.
- [ ] **Passo 3: commit, push e PR** contra `incremento-11-visual-paco`.

---

## Incremento 13: chat (modo Perguntar)

Branch `incremento-13-chat`, a partir do 12.

### Tarefa 13: conversas guardadas (`chat-store`)

**Arquivos:**
- Criar: `packages/engine/src/host/chat-store.js`.
- Teste: `packages/engine/test/chat-store.test.js`.

**Interfaces** (produz):

```js
LIMITS = { conversations: 200, messages: 200, userText: 8000, title: 60 }
createChatStore({ file: string, now?: () => number, newId?: () => string }) -> {
  list(): Array<{ id, title, updatedAt }>,                    // mais recente primeiro
  get(id): Conversation | null,
  create(): Conversation,
  append(id, message: { role: 'pessoa'|'agente'|'ferramenta', content: string, tool?: { name, args, status, result } }) -> Conversation,
  rename(id, title) -> Conversation, remove(id) -> boolean,
}
// Conversation = { id, title, createdAt, updatedAt, messages: Message[] }
```

- [ ] **Passo 1: escrever os testes.**
  - "cria e lista".
  - "título das primeiras palavras": o primeiro `append` de `pessoa` com "Resuma o artefato da Discovery da PIX-1, por favor, com detalhes" dá um título com até 60 caracteres, terminado em "…" se cortado.
  - "corta texto da pessoa acima de 8000": lança `Error` com `code 'TOO_LONG'`.
  - "acima de 200 mensagens descarta as mais antigas".
  - "acima de 200 conversas descarta a menos recente".
  - "persiste e relê de outro store no mesmo arquivo".
  - "arquivo corrompido vira lista vazia e é preservado como `chats.json.corrompido`".
- [ ] **Passo 2: rodar** `node --test packages/engine/test/chat-store.test.js`. Esperado: FALHA.
- [ ] **Passo 3: implementar.** A escrita é atômica (tmp + rename) e serializada por uma fila de promessas.
- [ ] **Passo 4: rodar de novo.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc13: conversas do chat guardadas em chats.json`.

### Tarefa 14: contexto e histórico para o provedor

**Arquivos:**
- Criar: `packages/engine/src/host/chat-context.js`.
- Teste: `packages/engine/test/chat-context.test.js`.

**Interfaces** (produz):

```js
CONTEXT_MAX = 60 * 1024
// item de contexto (ficha '#'):
// { kind: 'demanda', demandKey } | { kind: 'fase', demandKey, phaseKey } | { kind: 'artefato', demandKey, phaseKey } | { kind: 'selecao', text, fileName }
contextOptions(integration, memberView) -> Array<{ kind, label, demandKey?, phaseKey? }>   // para o '#': demanda em foco, fases dela, artefatos com versão
async resolveContext(items, integration) -> { text: string, cut: boolean }                 // usa integration.call('status'|'readArtifact')
buildMessages({ system: string, context: { text }, history: Message[], question: string }) -> string[]   // [system, corpo] no formato que asLlm.stream espera
```

O corpo segue este modelo, nesta ordem, com as mensagens mais antigas saindo primeiro até caber em `CONTEXT_MAX`:

```
# Contexto anexado
<texto do contexto>

# Conversa até aqui
Pessoa: …
Agente: …
Ferramenta <nome>: <resultado, até 2000 caracteres>

# Pergunta
<pergunta>
```

- [ ] **Passo 1: escrever os testes.**
  - "artefato entra com o conteúdo lido": com um fake `integration.call('readArtifact')` devolvendo `content`, o texto contém `## PIX-1 · discovery` e o conteúdo.
  - "corte em 60 KB": com contexto de 100 KB, `cut === true` e `Buffer.byteLength(text) <= 61440`.
  - "histórico mais antigo sai primeiro".
  - "a pergunta sempre entra inteira".
  - "seleção leva o nome do arquivo".
- [ ] **Passo 2: rodar.** Esperado: FALHA.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: rodar.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc13: contexto e histórico do chat para o provedor`.

### Tarefa 15: `chat-service` (Perguntar, streaming, parar)

**Arquivos:**
- Criar: `packages/engine/src/host/chat-service.js` e `packages/engine/src/host/chat-tools.js` (só as ferramentas de leitura neste incremento).
- Modificar: `packages/engine/src/host/index.js` (exportar `createChatService`).
- Modificar: `packages/providers/src/fake.js` (o roteiro de chat).
- Teste: `packages/engine/test/chat-service.test.js`.

**Interfaces:**
- Consome: `createChatStore` (Tarefa 13) e `resolveContext`/`buildMessages` (Tarefa 14). Também `leaseProvider`/`asLlm`, como no `discovery-service`, e `integration.call` (`createIntegrationService`).
- Produz:

```js
// chat-tools.js
READ_TOOLS = ['ler_status', 'ler_proximo_passo', 'ler_artefato', 'listar_demandas']
toolsFor({ mode: 'perguntar'|'agente', providerKind: string, integration, member, act?, confirm? }) -> { defs, invoke(name, args) -> Promise<string> } | null   // null para providerKind 'cli'
// chat-service.js
createChatService({ store, integration, leaseProvider, asLlm, model: () => string, log, member: () => ({ id, name }) }) -> {
  send({ conversationId, text, context, mode, model }, { onDelta(chunk: string), onTool(card), onEnd({ text }), onError({ code, message }) }) -> Promise<void>,
  cancel(conversationId) -> void,
  busy(conversationId) -> boolean,
  capabilities() -> { agent: boolean, reason?: string, models: Array<{ id, name }> },
}
```

Regras (§5.3):
- `system` em pt-BR: "Você é o agente do PACO. Responda em pt-BR, direto…". Ele lista as ferramentas disponíveis no modo atual.
- O texto vazio é recusado. Um `send` com `busy` é recusado com `code 'BUSY'`.
- O provedor é emprestado por pedido e sempre devolvido no `finally`.
- O prazo de 180 s vem do `asLlm.stream`.
- O `onDelta` recebe o segundo argumento de `onChars(len, chunk)`.
- No fim, a resposta inteira vai para o `store`.
- Sem provedor (`leaseProvider()` lança erro, ou não há configuração): `onError({ code: 'NO_PROVIDER', message: 'Configure um provedor em Configurações para usar o chat.' })`.
- `cancel` aborta o `signal`, e a resposta parcial é guardada com o sufixo " (interrompida)".

- [ ] **Passo 1: escrever os testes**, com o provedor falso (`createFakeProvider({ script })`) e um `integration` falso.
  - "responde em streaming e guarda": `onDelta` é chamado pelo menos uma vez, e `store.get(id).messages` termina em `agente`.
  - "modo Perguntar só tem leitura": os `defs` só têm nomes de `READ_TOOLS`.
  - "provedor CLI não recebe ferramentas": `toolsFor({providerKind:'cli'})` é `null`, e `capabilities().agent === false` com `reason` contendo "CLI".
  - "sem provedor dá NO_PROVIDER, sem lançar".
  - "parar guarda a parcial com (interrompida)".
  - "BUSY no segundo envio simultâneo".
  - "o empréstimo é sempre devolvido": o contador de `release` é igual ao de `leaseProvider`, também em erro e em cancelamento.
- [ ] **Passo 2: rodar `npm test -w @aidlc/engine`.** Esperado: FALHA.
- [ ] **Passo 3: implementar.** No `fake.js`, quando o prompt contém `# Pergunta`, responda "Resposta simulada do chat." em pedaços de 5 caracteres. Se a pergunta contiver "execute a fase", chame `executar_fase` com `{ demanda, fase }` do primeiro `PIX-` e da fase citada (usado no inc 14).
- [ ] **Passo 4: rodar `npm test`.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc13: serviço do chat (Perguntar, streaming, parar)`.

### Tarefa 16: ligação no app (host e principal)

**Arquivos:**
- Modificar: `apps/desktop/src/host.js` (cria o `chatService` com `chats.json` no `userData`).
- Modificar: `apps/desktop/src/main.js` (`COMANDOS.conversa` e `tratarConversa`).
- Modificar: `apps/desktop/src/workbench-routes.js` (nada, o `conversa` já está em `PANES`).
- Teste: `apps/desktop/test/conversa-rotas.test.js`.

**Interfaces** (produz):

```js
COMANDOS.conversa = new Set(['conversaReady', 'conversaEnviar', 'conversaParar', 'conversaNova', 'conversaAbrir', 'conversaRenomear', 'conversaApagar', 'conversaOpcoes'])
validarConversa(msg) -> { ok: true, cmd, args } | { ok: false }   // em apps/desktop/src/conversa-validar.js
```

Campos aceitos:

| Comando | Campos |
|---|---|
| `conversaEnviar` | `{ conversationId?: string(≤64), text: string(1..8000), context: Item[] (≤10, cada item validado pelo kind), mode: 'perguntar'\|'agente', model?: string(≤120) }` |
| `conversaParar` | `{ conversationId }` |
| `conversaAbrir` | `{ conversationId }` |
| `conversaRenomear` | `{ conversationId, title: string(1..60) }` |
| `conversaApagar` | `{ conversationId }` |
| `conversaNova`, `conversaOpcoes`, `conversaReady` | sem campos |

Eventos para o `pane: 'conversa'`:

| Evento | Conteúdo |
|---|---|
| `conversa.lista` | `{ items }` |
| `conversa.aberta` | `{ conversation }` |
| `conversa.delta` | `{ conversationId, chunk }` |
| `conversa.fim` | `{ conversationId }` |
| `conversa.erro` | `{ conversationId, code, message }` |
| `conversa.opcoes` | `{ context: contextOptions(...), models, agent, reason }` |
| `conversa.ferramenta` | `{ conversationId, card }`, a partir do inc 14 |

- [ ] **Passo 1: escrever o teste.** `conversa-rotas.test.js`:
  - Uma mensagem válida de cada comando passa.
  - Estes casos são recusados: `text` vazio, `text` com 8001 caracteres, `mode:'admin'`, `context` com 11 itens, item `{kind:'arquivo'}`, `conversationId` com 65 caracteres e `type` diferente de `'host'`.
- [ ] **Passo 2: rodar `npm test -w @aidlc/desktop`.** Esperado: FALHA.
- [ ] **Passo 3: implementar.** O `tratarConversa` chama o `chatService` e repassa os callbacks como eventos. Ao fechar o app, ele chama `cancel` em todas as conversas ocupadas.
- [ ] **Passo 4: rodar `npm test`.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc13: chat ligado ao principal (comandos e eventos validados)`.

### Tarefa 17: a tela do chat

**Arquivos:**
- Criar: `packages/ui/media/markdown.js` (UMD: `parseMarkdown` puro e `renderMarkdown(blocks, h)`).
- Criar: `packages/ui/shell/conversa.js` (`AidlcScreens.conversa = mount({ root, api, layer })`).
- Modificar: `packages/ui/shell/workbench.html` e `workbench.js` (monta a conversa em `#area-chat`), e `styles.css`/`workbench.css`.
- Teste: `packages/ui/test/markdown.test.js`.

**Interfaces** (produz):

```js
parseMarkdown(text: string) -> Block[]
// Block = { t: 'h', level, inl } | { t: 'p', inl } | { t: 'ul'|'ol', items: Inline[][] } | { t: 'code', lang, text } | { t: 'quote', inl }
// Inline = { t: 'text'|'strong'|'em'|'code', text } | { t: 'link', text, href }   // href só http(s):, com até 2048 caracteres; senão, vira text
renderMarkdown(blocks, h) -> DocumentFragment   // só createElement/textContent; bloco de código com botões "Copiar" e "Inserir no artefato"
```

Os IDs e as classes da tela:

| Elemento | Âncora |
|---|---|
| Lista de mensagens | `#conversa-lista`, com cada mensagem em `.conversa-msg` mais `.pessoa` ou `.agente` |
| Caixa de texto | `#conversa-texto` (`textarea` dentro de `.ds-composer`) |
| Enviar e parar | `#conversa-enviar` (vira Parar: `aria-label="Parar"`, ícone de parar) |
| Pílulas de modo e de modelo | `#conversa-modo` e `#conversa-modelo` (`select` dentro de `.ds-pill-select`) |
| Fichas de contexto | `#conversa-fichas` |
| Lista de `#` | `#conversa-hash`, com `role="listbox"` |
| Cabeçalho | `#conversa-nova`, `#conversa-historico` e `#conversa-titulo` |
| Avisos | `#conversa-aviso` (`.ds-alert`) |

Comportamento (§5.3):
- `Enter` envia, `Shift+Enter` quebra linha e `Esc` para.
- `#` no início ou depois de um espaço abre a lista. Setas, `Enter` e `Esc` navegam na lista.
- Durante o streaming há um cursor piscando no fim, com `prefers-reduced-motion` (`no-preference`). "Pensando…" aparece até o primeiro `delta`.
- Os links abrem por `{ type:'host', command:'openExternal', url }`, com confirmação nativa no principal. Acrescente `openExternal` em `COMANDOS.conversa`, aceitando só `https?:`.
- "Inserir no artefato" abre o editor da fase em foco com o trecho. Se não houver editor aberto, aparece o toast "Abra o artefato para inserir".
- Estado vazio: três sugestões montadas a partir da sua vez (`conversa.opcoes`).
- Sem provedor: `#conversa-aviso` com um botão "Abrir configurações" (`openPrefs`).

- [ ] **Passo 1: escrever `markdown.test.js`.**
  - "texto com `<script>` vira texto": nenhum bloco tem `t` diferente de `p`/`text`, e o texto contém `<script>` literal.
  - "link javascript: vira texto".
  - "link https vira link".
  - "link com 3000 caracteres vira texto".
  - "bloco de código com linguagem".
  - "lista numerada e marcada".
  - "negrito e código inline aninhados não quebram".
- [ ] **Passo 2: rodar `npm test -w @aidlc/ui`.** Esperado: FALHA.
- [ ] **Passo 3: implementar** `markdown.js` e a tela.
- [ ] **Passo 4: rodar `npm test`.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc13: tela do chat (mensagens, composer, contexto #, modelo, parar)`.

### Tarefa 18: e2e do chat e fechamento do 13

**Arquivos:**
- Criar: `apps/desktop/e2e/chat.spec.js`.

- [ ] **Passo 1: escrever os testes**, com `AIDLC_E2E_PROVIDER=falso` e a semente dos outros specs.
  - "pergunta e recebe em streaming": digitar em `#conversa-texto` e apertar `Enter`. Aparece `.conversa-msg.agente` com "Resposta simulada do chat.".
  - "anexar fase pelo #": digitar `#` e escolher a fase. A ficha aparece em `#conversa-fichas`.
  - "parar no meio": com o roteiro lento (variável `AIDLC_E2E_CHAT_LENTO=1`, lida pelo falso), clicar em Parar mostra "(interrompida)".
  - "histórico persiste": reabrir o app, abrir `#conversa-historico` e ver a conversa.
  - "sem provedor": com a configuração de provedor vazia (semente própria), aparece `#conversa-aviso`.
- [ ] **Passo 2: rodar `npm run e2e -w @aidlc/desktop`.** Esperado: PASSA.
- [ ] **Passo 3: fechar o incremento** como na Tarefa 6. O PR vai contra `incremento-12-bancada`.

---

## Incremento 14: chat que age (modo Agente)

Branch `incremento-14-chat-agente`, a partir do 13.

### Tarefa 19: ferramentas que agem e autorização

**Arquivos:**
- Modificar: `packages/engine/src/host/chat-tools.js` e `chat-service.js`.
- Teste: `packages/engine/test/chat-agente.test.js`.

**Interfaces** (produz):

```js
ACT_TOOLS = {
  executar_fase:            { action: 'phase.run',     params: ['demanda', 'fase'], summary: 'Executar a fase {fase} da {demanda}' },
  cancelar_execucao:        { action: 'phase.cancel',  params: ['demanda', 'fase'], summary: 'Cancelar a execução de {fase} da {demanda}' },
  salvar_rascunho_artefato: { action: 'artifact.saveVersion', params: ['demanda', 'fase', 'conteudo'], summary: 'Salvar nova versão do artefato de {fase} da {demanda}' },
  entregar_artefato:        { action: 'phase.deliver', params: ['demanda', 'fase', 'conteudo'], summary: 'Entregar o artefato de {fase} da {demanda} para revisão' },
  criar_demanda:            { action: 'demand.create', params: ['titulo', 'workflow'], summary: 'Criar a demanda "{titulo}"' },
}
NAV_TOOLS = ['abrir_demanda']   // sem autorização; manda navigate ao pane sidebar
FORBIDDEN = ['phase.approve', 'phase.reject', 'phase.reopen', 'demand.cancel', 'draft.publish', /^settings\./, /^member\./, /^role\./, /^marketplace\./]
// confirm(req) -> Promise<'permitir' | 'conversa' | 'recusar'>
// req = { conversationId, requestId, tool, summary, details: { demanda?, fase?, preview?: string(≤600), bytes? } }
createChatService({ ..., act, confirm, dispatchAs: (member, action, payload) -> Promise<{ ok, code?, message? }> })
```

Regras:
- Cada ferramenta de `ACT_TOOLS` chama `confirm` antes de agir. Se a decisão para aquela ferramenta naquela conversa já foi `'conversa'`, a chamada pula o cartão.
- `'recusar'`, ou erro no `confirm`, devolve ao modelo "A pessoa recusou esta ação." e não age.
- `executar_fase` devolve "Execução iniciada…" sem esperar a fase.
- `salvar_rascunho_artefato` faz `artifact.lock`, depois `artifact.saveVersion` e por fim `artifact.unlock`. O `unlock` acontece também quando o `saveVersion` falha. Se a trava for de outra pessoa, a ferramenta devolve o erro `LOCKED` ao modelo.
- `entregar_artefato` recusa conteúdo acima de 200 KB antes do cartão.
- Os erros de regra do motor (`FORBIDDEN`, `LOCKED`, `NOT_YOUR_TURN`…) voltam como texto ao modelo, e não lançam.
- Toda decisão e toda ação vão ao `log`: "chat: <ferramenta> autorizada/recusada/feita/erro <código>".
- `cancel(conversationId)` resolve todo `confirm` pendente como `'recusar'`.

- [ ] **Passo 1: escrever os testes**, com um `dispatchAs` falso que registra as chamadas.
  - "Perguntar não expõe ACT_TOOLS".
  - "Agente: permitir age uma vez": `dispatchAs` é chamado com `phase.run` e `{ demanda, fase }`.
  - "permitir nesta conversa não pergunta de novo para a mesma ferramenta, mas pergunta para outra".
  - "recusar não age e informa o modelo".
  - "nenhuma definição de ferramenta mapeia para FORBIDDEN": nenhuma ação de `ACT_TOOLS` casa com a lista.
  - "o modelo pedindo `aprovar_fase` recebe ferramenta desconhecida".
  - "salvar rascunho destrava mesmo com erro".
  - "entrega acima de 200 KB recusada sem cartão".
  - "cancelar com cartão aberto": `confirm` fica pendente, `cancel` é chamado e `dispatchAs` nunca é chamado.
  - "erro LOCKED volta como texto".
- [ ] **Passo 2: rodar `npm test -w @aidlc/engine`.** Esperado: FALHA.
- [ ] **Passo 3: implementar.** O `dispatchAs` no host usa o mesmo caminho de `host.handle` com a pessoa atual (`currentMemberId`), para que as regras de papel e de trava valham.
- [ ] **Passo 4: rodar `npm test`.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc14: ferramentas do chat que agem, com autorização por ação`.

### Tarefa 20: cartões de autorização na tela

**Arquivos:**
- Modificar: `apps/desktop/src/host.js` (`confirm` do chat: emite `conversa.ferramenta` e espera `conversaDecidir`).
- Modificar: `apps/desktop/src/main.js` e `conversa-validar.js` (`conversaDecidir`).
- Modificar: `packages/ui/shell/conversa.js` (os cartões).
- Teste: `apps/desktop/test/conversa-rotas.test.js` (amplia) e `apps/desktop/test/conversa-decidir.test.js`.

**Interfaces** (produz):

```js
// comando novo
conversaDecidir: { conversationId, requestId: string(≤64), decision: 'permitir'|'conversa'|'recusar' }
// card enviado em conversa.ferramenta
card = { requestId, tool, summary, details, status: 'aguardando'|'executando'|'feita'|'recusada'|'erro', result?: string }
// host
createChatConfirm({ send: (event) => void, timeoutMs = 10 * 60 * 1000 }) -> { confirm(req) -> Promise<decision>, decide(conversationId, requestId, decision) -> boolean, cancelAll(conversationId?) }
```

O que a tela faz:
- O cartão é um `.ds-card` compacto, com o selo de estado (`ds-badge`), o resumo, os detalhes e uma prévia em `<pre>` com no máximo 12 linhas e um "ver tudo".
- Os botões são `ds-btn ds-btn-primary` "Permitir", `ds-btn` "Permitir nesta conversa" e `ds-btn ds-btn-subtle` "Recusar". O foco inicial fica em "Permitir".
- O modo Agente indisponível (provedor CLI) desabilita a opção no `#conversa-modo` e mostra o `reason` como dica.

- [ ] **Passo 1: escrever os testes.**
  - "decidir resolve o pendente certo".
  - "requestId desconhecido é ignorado (false)".
  - "decisão inválida é recusada pela validação".
  - "o prazo de 10 min recusa sozinho" (com relógio falso).
  - "cancelAll recusa todos os pendentes da conversa".
  - "fechar o app chama cancelAll()".
- [ ] **Passo 2: rodar `npm test -w @aidlc/desktop`.** Esperado: FALHA.
- [ ] **Passo 3: implementar.**
- [ ] **Passo 4: rodar `npm test`.** Esperado: PASSA.
- [ ] **Passo 5: commit** `inc14: cartões de autorização do chat`.

### Tarefa 21: e2e do modo Agente e fechamento

**Arquivos:**
- Modificar: `apps/desktop/e2e/chat.spec.js`.
- Modificar: `apps/desktop/README.md` e `packages/engine/README.md` (a seção "Chat").

- [ ] **Passo 1: escrever os testes.**
  - "agente executa a fase com permissão": escolher o modo Agente e pedir "execute a fase discovery da PIX-1". Aparece um cartão com "Executar a fase"; ao clicar em Permitir, o cartão passa a "feita" e a lista da lateral mostra a fase em execução.
  - "recusar não executa": o cartão fica "recusada" e a fase não muda.
  - "parar com cartão aberto": o cartão fica "recusada" e nada é executado.
  - "não há botão nem ferramenta de aprovar no chat": o texto "Aprovar" não aparece em nenhum cartão.
- [ ] **Passo 2: rodar `npm run e2e -w @aidlc/desktop`.** Esperado: PASSA.
- [ ] **Passo 3: documentar** nos READMEs o chat, o modo Agente, as ferramentas, o que ele nunca faz e o provedor CLI sem modo Agente.
- [ ] **Passo 4: fechar o incremento** como na Tarefa 6. O PR vai contra `incremento-13-chat`.

---

## Como executar em outro harness (Codex e outros)

1. Clone, rode `git checkout main && git pull`, e rode `npm ci`. Leia `AGENTS.md`, o desenho e este plano.
2. Peça ao agente uma tarefa por vez: *"Siga a Tarefa N de `docs/superpowers/plans/2026-12-21-bancada-paco-chat.md`. Escreva o teste antes, rode os comandos indicados, mostre a saída e faça o commit. Pare no fim da tarefa."*
3. Revise o diff e a saída dos testes antes da tarefa seguinte. Marque as caixas no plano (`- [x]`) no mesmo commit.
4. A cada incremento, crie o branch indicado e abra o PR contra o branch anterior (empilhado).
5. O e2e e o `dist` precisam do macOS (o `.dmg`) e de tela. Em ambiente sem tela (sandbox de nuvem), rode só `npm test` e o `tokens:check`, e deixe o e2e para a máquina local ou para o CI.
