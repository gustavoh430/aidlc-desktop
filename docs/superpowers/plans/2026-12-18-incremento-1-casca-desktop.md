# Incremento 1 (Casca desktop): plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIO: use superpowers:subagent-driven-development (ou superpowers:executing-plans) para executar este plano tarefa por tarefa. Os passos usam caixas (`- [ ]`) para acompanhamento.

**Objetivo:** o app Electron "AI-DLC Workbench" abre as telas atuais (barra lateral + painel) com o motor no processo principal, via preload + IPC e `app://`. O estado fica salvo em arquivo, o modo demonstração e os tours funcionam (ainda sem repositório real), e há instaladores `.exe` e `.dmg` sem assinatura, um teste Playwright de fumaça nos dois sistemas e o ícone novo.

**Arquitetura:** a lógica que hoje está no `dev/preview-server.js` da v2 (roteamento de mensagens entre telas, `Engine` e `Tour`) vira um módulo puro e testável, `apps/desktop/src/host.js`, que não importa o Electron. O `main.js` só faz a cola com o Electron: janela com duas `WebContentsView`, protocolo `app://`, IPC num único canal, segurança e instância única. As telas (`packages/ui/media`) não mudam; ganham páginas estáticas com CSP e um adaptador de canal em `packages/ui/shell/`. O motor (`packages/engine`) não muda.

**Stack:** Electron (última estável, versão **exata**, sem `^`), electron-builder, `@playwright/test` (modo Electron), `node:test`, GitHub Actions. JavaScript CommonJS.

**Spec:** `docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md` (seções 6.2, 6.5, 6.7, 6.8, 8 item 1 e 10 itens 1, 7 e 8).

**Base:** branch `incremento-1-casca`, criada a partir de `incremento-0-fundacao` (8f3fa42), no worktree `.worktrees/incremento-1`. Referência somente leitura: `V2="/Users/gustavohenriquedeoliveiragodinho/Claude Code/UI UX Pro Max skill installation/aidlc-workbench-figma"` (sobretudo `dev/preview-server.js` e a função `html()` de `src/extension.js`).

## Restrições globais

- Interface em pt-BR; dados de exemplo fictícios.
- **`packages/engine/` e `packages/ui/media/` não mudam** (cópias literais do incremento 0). Código novo vai para `apps/desktop/` e `packages/ui/shell/`.
- Montar tela só via DOM e `textContent`: nada de `innerHTML` no código novo.
- CSP das páginas, exatamente: `default-src 'none'; script-src app:; style-src app:; img-src app: data:; font-src app:`.
- Janela: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`. Navegação e janelas novas bloqueadas. Todas as permissões (câmera, notificações…) negadas.
- IPC: um canal de cada sentido (`aidlc:post` da tela para o processo principal, `aidlc:message` do principal para a tela). O principal valida quem envia (`event.sender` é uma das duas views e `event.senderFrame.url` começa com `app://ui/shell/`) e só aceita ações conhecidas pelo motor (`ACTIONS` de `@aidlc/engine/src/core/actions`) ou comandos `ui` conhecidos.
- `app://` registrado como privilegiado (`standard`, `secure`, `supportFetchAPI`) **antes** de `app.ready`; ele só serve arquivos de `packages/ui/shell/` e `packages/ui/media/`.
- Estado em `userData/state.json`, gravado de forma atômica (arquivo temporário + `rename`). Preferências dos tours em `userData/prefs.json`. Tamanho e posição da janela em `userData/window.json`.
- Uma instância só (`requestSingleInstanceLock`).
- Nome do produto: **AI-DLC Workbench**. `appId`: `com.aidlc.workbench`.
- Sem módulos nativos no app. Nenhum token, chave ou segredo em arquivo, log ou saída.
- Builds **sem assinatura** (`mac.identity: null`, `CSC_IDENTITY_AUTO_DISCOVERY=false`); nada é publicado (`--publish never`).
- Download de Electron, electron-builder e Playwright: **autorizado** (spec, seção 10, item 5).
- Commits locais na branch `incremento-1-casca`; **push nunca** sem pedido do usuário. Windows só é verificado pelo CI depois do push.
- `npm test` (raiz) roda só testes de unidade (sem abrir o Electron); o Playwright roda com `npm run e2e -w @aidlc/desktop`.

## Rulings (antes da execução)

- **Ruling P1: o número de tours.** O spec fala em "10 tours", mas `TOURS` de `@aidlc/engine/src/core/tour` exporta **9** hoje. Os testes percorrem `TOURS` inteiro, sem número fixo. Se o "10" contar outra coisa (por exemplo, um tour em `SOON`), nada fica de fora do que existe no motor.
- **Ruling P2: canal HTTP/SSE.** O spec cita três canais no adaptador (vscode, electron, http). O incremento 1 implementa só o do Electron e mantém o canal do VS Code intacto (se `acquireVsCodeApi` já existir, o adaptador não faz nada). O canal HTTP fica para quando houver um consumidor (CLI ou serviço da squad); a prévia da v2 continua com o shim dela.
- **Ruling P3: comandos que dependem do incremento 2 ou 3.** `cloneRepo`, `recloneRepo`, `addToWorkspace`, `openConfigFolder`, `openChat`, `editArtifact`, `publishArtifact`, `openArtifactFile`, `codeDiff`, `openFailureLog`, `openPr` e `showTeamsLog` respondem com um aviso na tela (ver Task 2) em vez de agir.
- **Ruling P5: revisão do electron-pro.** O plano foi revisado pelo agente `electron-pro`, e as correções dele estão incorporadas: `env` do Playwright, como achar as telas, instância única por `spawn`, gravação no `before-quit`, limites relativos à tela do runner, asserções de fonte e de protocolo, assinatura ad-hoc no macOS, exclusões no `asar`, NSIS via PowerShell e geração do ícone por `<canvas>`.
- **Ruling P4: Node do CI.** O `.nvmrc` passa a ser o **major** do Node embutido no Electron fixado (`process.versions.node`), e o e2e confirma a igualdade.

## Foco da revisão

1. **`state.json` corrompido ou pela metade** (queda de energia durante a gravação): o app abre com o estado de exemplo, sem travar, e guarda o arquivo ruim como `state.json.corrompido` (Task 1).
2. **URL `app://` adulterada** (`../`, `%2e%2e`, `%2f`, barra invertida, outro host, caminho absoluto): resposta 404, nunca um arquivo fora de `shell/` e `media/` (Task 1).
3. **Janela salva fora da tela** (monitor desconectado, resolução menor): a janela volta para o tamanho padrão, centralizada na tela principal (Task 1).
4. **Pasta de dados com acento e espaço** (usuário "João Silva" no Windows): o estado grava e lê. Os testes usam uma pasta `Área de Teste` (Tasks 1 e 4).
5. **Duas aberturas seguidas** (clique duplo duas vezes): a segunda instância encerra sozinha e foca a primeira; nunca dois motores gravando o mesmo `state.json` (Task 4).

---

## Estrutura de arquivos

```text
apps/desktop/
  package.json            main: src/main.js; scripts start, test, e2e, dist; deps @aidlc/*; devDeps electron, electron-builder, @playwright/test
  electron-builder.yml    Task 6
  playwright.config.js    Task 4
  src/
    store.js              JSON atômico (Task 1)
    app-protocol.js       resolve app:// → arquivo, com segurança (Task 1)
    window-state.js       encaixa os limites salvos na tela (Task 1)
    host.js               roteamento tela ⇄ Engine/Tour, sem Electron (Task 2)
    main.js               cola com o Electron (Task 4)
    preload.js            contextBridge: window.aidlc (Task 4)
  test/                   node:test (Tasks 1, 2, 3, 5)
  e2e/smoke.spec.js       Playwright (Task 4)
  build/                  icon.svg, icon.png, icon.ico, icon.icns, icons/*.png (Task 5)
  scripts/render-icon.js  gera os PNG a partir do SVG com o próprio Electron (Task 5)
  scripts/make-ico.js     monta o .ico (PNG dentro do ICO) (Task 5)
packages/ui/shell/
  sidebar.html, panel.html   páginas estáticas com CSP (Task 3)
  channel.js                 adaptador: window.aidlc → acquireVsCodeApi (Task 3)
```

---

### Task 1: módulos puros do host (estado, protocolo e janela)

**Arquivos:**
- Criar: `apps/desktop/src/store.js`, `apps/desktop/src/app-protocol.js`, `apps/desktop/src/window-state.js`
- Testes: `apps/desktop/test/store.test.js`, `apps/desktop/test/app-protocol.test.js`, `apps/desktop/test/window-state.test.js`
- Alterar: `apps/desktop/package.json` (`"scripts": { "test": "node --test \"test/*.test.js\"" }`), `.github/workflows/ci.yml` (guarda de contagem)

**Interfaces:**
- Produz:
  - `createJsonStore(filePath: string) -> { read(): any | undefined, write(value: any): Promise<void>, writeSync(value: any): void, flush(): Promise<void> }` (`flush` espera a fila de gravações terminar);
  - `resolveAppUrl(url: string, uiRoot: string) -> string | null`;
  - `contentType(filePath: string) -> string`;
  - `fitBounds(saved: {x,y,width,height} | undefined, displays: Array<{workArea:{x,y,width,height}}>, defaults: {width,height}) -> {x?,y?,width,height}`.

- [ ] **Passo 1: escrever os testes que falham.**
  - `store.test.js`, sempre numa pasta temporária `Área de Teste` (com espaço e acento):
    - `read()` sem arquivo → `undefined`;
    - `write({a:1})` e depois `read()` → `{a:1}`;
    - após `write`, não sobra nenhum `*.tmp` na pasta;
    - com JSON inválido no arquivo, `read()` → `undefined`, o arquivo vira `state.json.corrompido` e o original some;
    - dois `write` concorrentes (`Promise.all`) → `read()` devolve um dos dois valores inteiro, nunca um JSON quebrado;
    - `write(x)` sem `await`, depois `await flush()` → `read()` devolve `x`;
    - `writeSync({b:2})` → `read()` devolve `{b:2}` (também atômico).
  - `app-protocol.test.js`, com `uiRoot` temporário contendo `shell/sidebar.html` e `media/ui.js`:
    - `app://ui/shell/sidebar.html` → caminho absoluto do arquivo;
    - `app://ui/media/fonts/ibm-plex-sans-400.woff2` → caminho dentro de `media/fonts`;
    - devolvem `null`: `app://ui/../package.json`, `app://ui/shell/%2e%2e/%2e%2e/package.json`, `app://ui/media/..%2fpackage.json`, `app://ui/media/..\\package.json`, `app://outro/shell/sidebar.html`, `app://ui/test/x.js`, `app://ui/shell/` e `file:///etc/passwd`;
    - `contentType`: `.html` → `text/html; charset=utf-8`, `.js` → `text/javascript; charset=utf-8`, `.css` → `text/css; charset=utf-8`, `.svg` → `image/svg+xml`, `.woff2` → `font/woff2`, outros → `application/octet-stream`.
  - `window-state.test.js`, com `defaults {width:1400,height:900}` e uma tela `workArea {x:0,y:0,width:1920,height:1080}`:
    - `undefined` → `{width:1400,height:900}` (sem x e y: o Electron centraliza);
    - limites salvos dentro da tela → iguais;
    - limites salvos numa tela que não existe mais (x: 3000) → `{width:1400,height:900}`;
    - largura ou altura menores que o mínimo (960×600) → sobem para o mínimo.
- [ ] **Passo 2: rodar e ver falhar.** `npm test -w @aidlc/desktop`. Esperado: `Cannot find module '../src/store'` (e os outros dois).
- [ ] **Passo 3: implementar os três módulos.**
  - `store.js`: só `fs`. A gravação escreve em `<arquivo>.<pid>.<contador>.tmp` e depois faz `rename`, com uma fila interna para que as gravações sejam sequenciais.
  - `app-protocol.js`: só `url` e `path`. Aceita apenas o host `ui`; decodifica o caminho, normaliza, rejeita `\` e qualquer segmento `..`; exige que o primeiro segmento seja `shell` ou `media`; confirma que o caminho resolvido começa com `uiRoot + path.sep`; não verifica a existência do arquivo (o `main.js` responde 404).
  - `window-state.js`: um limite salvo vale se o retângulo cruza a `workArea` de alguma tela em pelo menos 100×100 px.
- [ ] **Passo 4: guarda do CI para vários pacotes com testes.** Em `ci.yml`, a guarda passa a ler **todos** os resumos `tests N` / `fail N` da saída. Ela falha se: houver menos de 2 resumos (engine e desktop); algum `tests` for 0; algum `fail` não for 0; ou a soma de `tests` for menor que 86 + o número de testes do desktop nesta task. Remova `\r` da saída antes de ler.
- [ ] **Passo 5: rodar e ver passar.** `npm test`. Esperado: dois resumos, o do engine com `ℹ tests 86` e `ℹ fail 0`, o do desktop com `ℹ fail 0`. Rodar também a lógica da guarda contra a saída real (passa) e contra uma saída fabricada com `ℹ tests 0` no desktop (falha).
- [ ] **Passo 6: commit.** `feat(desktop): estado atômico, protocolo app:// seguro e limites da janela`.

### Task 2: host (tela ⇄ motor e tours), sem Electron

**Arquivos:**
- Criar: `apps/desktop/src/host.js`, `apps/desktop/test/host.test.js`

**Interfaces:**
- Consome: `createJsonStore` (Task 1); `Engine` de `@aidlc/engine`; `Tour` de `@aidlc/engine/src/tour`; `ACTIONS` de `@aidlc/engine/src/core/actions`; `TOURS` de `@aidlc/engine/src/core/tour`.
- Produz: `createHost({ stateStore, prefsStore, send, confirm, log }) -> { init(): Promise<void>, handle(kind: 'sidebar'|'panel', msg: any): Promise<void>, dispose(): void }`, em que:
  - `send(kind: 'sidebar'|'panel'|null, msg)`: `null` vai para as duas telas;
  - `confirm(message: string) -> Promise<boolean>`;
  - `log(line: string)`.

**Comportamento (equivale ao `/msg` do `preview-server.js` da v2, que serve de referência):**
- `Engine` criado com `load: stateStore.read`, `save: stateStore.write`, `managed: true`, sem `repo` nem `pipeline` (progresso simulado). `onState` e `onProgress` mandam para as duas telas, exceto durante o modo demo; `onNotices`, `onEffect` e `onRemote` vão para o `log`.
- `Tour` criado com `prefs` em `prefsStore`, `post` para as duas telas, `navigate` para a tela do `view` e `onDemoState`/`onExit`/`realState` iguais aos da prévia.
- `init()`: `engine.init()`, depois `engine.autoConnect()`.
- `handle(kind, msg)`, nesta ordem:
  1. `msg` que não seja objeto simples → ignorado, com uma linha no `log`;
  2. `{type:'ui', command:'tour'}` → `tour.command(op, tourId, chapterId)` (só `string` ou `null`);
  3. modo demo e `msg.type !== 'ui'` → `tour.handle(msg)`, com o mesmo tratamento de erro e de `ready` da prévia;
  4. `{type:'ui', command:'openPanel'|'openSidebar'}` → `navigate` na tela correspondente;
  5. `{type:'ui', command:'focusDemand'}` → guarda o id (sem efeito visível ainda);
  6. comandos da Ruling P3 → `send(kind, {type:'error', requestId:null, message})`:
     - no modo demo, `message` é o mesmo texto da extensão: `AI-DLC: no modo demo isso fica desligado (nada vai para o repositório, o chat ou o editor). Saia do tour para usar.`;
     - fora do demo: `AI-DLC: isso ainda não está disponível no app desktop.`;
  7. outro `type:'ui'` → ignorado, com `log`;
  8. `action` fora de `ACTIONS` → `send(kind, {type:'error', requestId: msg.requestId ?? null, message:'Ação desconhecida.'})`, sem chamar o motor;
  9. `action === 'reset'` → `confirm('Restaurar o exemplo? O app volta ao primeiro uso e o estado local é apagado.')`. Se `false`, responde `{type:'error', requestId, message:'Restauração cancelada.'}`; se `true`, usa `stateRevision = engine.revision` e segue;
  10. senão → `engine.handle(msg)`; se `!r.ok`, `send(kind, r.error)`; se `action === 'ready'`, também `send(kind, tour.status())`.

- [ ] **Passo 1: escrever `host.test.js` (falhando),** com stores numa pasta temporária, `send` que acumula as mensagens e `confirm` configurável:
  - `init` e depois `handle('sidebar', {requestId:'init', action:'ready', payload:{}, stateRevision:0})` → as duas telas recebem um `type:'state'`, e a sidebar recebe também o status do tour;
  - uma ação válida de rascunho (`draft.example` ou outra de `LOCAL_ONLY` que mude o estado) → `state.json` existe e tem JSON válido;
  - `{action:'nao.existe'}` → `error` com `Ação desconhecida.`, e a revisão do motor não muda;
  - `null`, `'texto'` e `[]` → nada é enviado;
  - `reset` com `confirm` → `false` → `Restauração cancelada.`, e a revisão não muda;
  - `{type:'ui', command:'openChat'}` fora do demo → o aviso de "ainda não está disponível";
  - **para cada tour de `TOURS`:** `tour start` → um `navigate` ou `state` de demo chega; `openChat` → o aviso do modo demo; `tour exit` → o `state` real volta. O teste não fixa a quantidade de tours (Ruling P1);
  - `{type:'ui', command:'openPanel', screen:'settings'}` → `navigate` só para `panel`.
- [ ] **Passo 2: rodar e ver falhar.** `npm test -w @aidlc/desktop`. Esperado: `Cannot find module '../src/host'`.
- [ ] **Passo 3: implementar `host.js`** seguindo a lista de comportamento acima. Ele não pode importar `electron`.
- [ ] **Passo 4: rodar e ver passar.** `npm test`. Esperado: engine `ℹ tests 86`, desktop sem falhas.
- [ ] **Passo 5: atualizar o mínimo da guarda do CI** com a nova contagem do desktop. Commit: `feat(desktop): host com motor, tours e modo demo, sem Electron`.

### Task 3: páginas estáticas e adaptador de canal (`packages/ui/shell`)

**Arquivos:**
- Criar: `packages/ui/shell/sidebar.html`, `packages/ui/shell/panel.html`, `packages/ui/shell/channel.js`, `apps/desktop/test/shell.test.js`
- Alterar: `packages/ui/package.json` (`"files": ["media", "shell"]`)

**Interfaces:**
- Consome: `window.aidlc = { post(msg), onMessage(cb) }` (criado pelo preload da Task 4).
- Produz: páginas carregadas em `app://ui/shell/sidebar.html` e `app://ui/shell/panel.html`. O `channel.js` define `window.acquireVsCodeApi()` → `{ postMessage(msg), getState(), setState(s) }`: o estado vai para o `sessionStorage` na chave `aidlc-<sidebar|panel>` (a classe do `body`), e cada mensagem de `aidlc.onMessage` vira `window.dispatchEvent(new MessageEvent('message', { data }))`.

- [ ] **Passo 1: escrever `shell.test.js` (falhando):**
  - cada página tem exatamente a meta CSP da Restrição global; `<html lang="pt-BR">`; `<title>AI-DLC Workbench</title>`; `body` com a classe `sidebar` ou `panel`; os mesmos `#app`, `#toast` e `#sr` (com os mesmos atributos) da `html()` da v2;
  - scripts, nesta ordem: `channel.js`, `../media/ui.js`, `../media/tour.js` e `../media/<kind>.js`; folha de estilo `../media/styles.css`; nenhum `<script>` embutido e nenhum atributo `on*=`;
  - `channel.js`, executado com `vm` num `window` falso:
    - com `aidlc`: `postMessage` chega a `aidlc.post`; `setState` e `getState` fazem a ida e volta pelo `sessionStorage` falso; uma mensagem de `onMessage` vira um evento `message` com o mesmo `data`;
    - sem `aidlc`, com `acquireVsCodeApi` já existente → a função original continua lá (canal VS Code intacto);
    - sem nenhum dos dois → `acquireVsCodeApi` não é definido;
  - `channel.js` não contém `innerHTML`.
- [ ] **Passo 2: rodar e ver falhar.**
- [ ] **Passo 3: escrever as páginas e o `channel.js`** (com `'use strict'`, IIFE e sem dependências).
- [ ] **Passo 4: rodar e ver passar; atualizar o mínimo da guarda do CI.** Conferir com `git diff --stat incremento-0-fundacao -- packages/ui/media`: nenhuma saída.
- [ ] **Passo 5: commit.** `feat(ui): páginas com CSP e adaptador de canal do Electron`.

### Task 4: casca Electron (processo principal, preload e e2e) — implementador: `electron-pro`

**Arquivos:**
- Criar: `apps/desktop/src/main.js`, `apps/desktop/src/preload.js`, `apps/desktop/playwright.config.js`, `apps/desktop/e2e/smoke.spec.js`
- Alterar: `apps/desktop/package.json` (`"main": "src/main.js"`; `"productName": "AI-DLC Workbench"`; scripts `start` e `e2e`; `devDependencies` com `electron` em **versão exata**, a mais recente estável no `npm view electron version`, e `@playwright/test`); `.nvmrc` (Ruling P4); `package-lock.json`

**Interfaces:**
- Consome: `createJsonStore`, `resolveAppUrl`, `contentType` e `fitBounds` (Task 1); `createHost` (Task 2); `packages/ui/shell/*` (Task 3), achado com `path.dirname(require.resolve('@aidlc/ui/package.json'))`.
- Produz: `npm start -w @aidlc/desktop` abre o app. Com `--smoke`, ele sai com código 0 quando as duas telas mandaram `ready` e receberam o primeiro `state`, ou com código 1 depois de 30 s (com uma mensagem no stderr). `AIDLC_USER_DATA=<pasta>` troca a pasta de dados (testes). O preload expõe `window.aidlc = { post(msg), onMessage(cb) }`, que os testes usam.

**Requisitos do `main.js`:**
- **Ordem no topo do arquivo:** 1º, se houver `AIDLC_USER_DATA`, `app.setPath('userData', …)`; 2º, `requestSingleInstanceLock()` (o lock vale por pasta de dados); se não obtiver o lock, `app.quit()` e `return` antes de criar qualquer coisa; 3º, `registerSchemesAsPrivileged`.
- `protocol.registerSchemesAsPrivileged` (antes do `ready`), depois `protocol.handle('app', …)`: `resolveAppUrl`, 404 para `null` ou arquivo inexistente, `contentType`.
- `requestSingleInstanceLock`: a segunda instância encerra; a primeira recebe `second-instance` e restaura e foca a janela.
- `BaseWindow` com título `AI-DLC Workbench`, `backgroundColor: '#0F172A'`, mínimo 960×600, limites de `fitBounds` (lidos de `window.json`, gravados com `writeSync` no `close`). Sem `icon` na janela: no Windows vale o ícone do `.exe`; em dev, o ícone padrão.
- Fechamento: `before-quit` → `preventDefault()` na primeira vez → `await flush()` dos stores de estado e de preferências → `app.exit(0)`. No `closed` da janela, `view.webContents.close()` nas duas views.
- Duas `WebContentsView`: sidebar com 360 px de largura e altura total, painel com o resto, com novo arranjo no `resize`. As duas têm o preload, as `webPreferences` da Restrição global e `setBackgroundColor('#0F172A')` (evita o clarão branco).
- Segurança: `will-navigate` e `will-redirect` → `preventDefault`; `setWindowOpenHandler` → `deny`; `session.setPermissionRequestHandler` → `false`; `session.setPermissionCheckHandler` → `false`.
- IPC: `ipcMain.on('aidlc:post', …)` valida o remetente (Restrição global, exigindo também `event.senderFrame && event.senderFrame === event.sender.mainFrame` antes de olhar a URL) e chama `host.handle(kind, msg)`. O `send` do host usa `webContents.send('aidlc:message', msg)` e guarda as mensagens de cada tela até ela mandar o primeiro `action:'ready'`.
- `confirm` do host → `dialog.showMessageBox` com os botões `['Cancelar', 'Restaurar']`, `defaultId: 0` e `cancelId: 0`.
- `log` → `console.log` com o prefixo `[aidlc]`. Menu montado à mão: `appMenu` (macOS), `editMenu`, `windowMenu`; o item "Ferramentas do desenvolvedor" e o recarregar só quando `!app.isPackaged`.
- `ELECTRON_RUN_AS_NODE` herdado (terminal do VS Code) faz o Electron subir como Node: os scripts `start`, `e2e` e `icons` rodam com essa variável removida (`env -u ELECTRON_RUN_AS_NODE` no macOS; no CI ela não existe), e o README avisa.
- `app.on('window-all-closed')` → `app.quit()` em todos os sistemas.
- **Ruling P4:** ler `process.versions.node` do Electron fixado e gravar o major no `.nvmrc`. Rodar `npm test` com esse Node, se for diferente do 24 (via `npx -y node@<major> --test`, ou registrar que só o CI confere).

- [ ] **Passo 1: escrever `e2e/smoke.spec.js` (falhando)** com `_electron.launch({ args: ['.'], cwd: apps/desktop, env: { ...process.env, AIDLC_USER_DATA: <tmp>/Área de Teste } })`, sempre com `ELECTRON_RUN_AS_NODE` removido do `env`. As telas são achadas com `expect.poll(() => app.windows().length).toBe(2)` e escolhidas por `page.url()` (terminando em `sidebar.html` ou `panel.html`). **Não usar** `firstWindow()` nem `browserWindow()`, que não servem para `WebContentsView`.
  - o título da janela nativa, lido com `app.evaluate(({BaseWindow}) => BaseWindow.getAllWindows().map(w => w.getTitle()))`, é `['AI-DLC Workbench']`; o `#app` de cada tela ganha filhos em até 15 s;
  - em cada tela: `typeof require`, `typeof process` e `typeof module` são `'undefined'`; `window.open('https://example.com')` → `null`; `fetch('app://ui/media/ui.js')` na página falha (prova de que a CSP bloqueia `connect-src`);
  - protocolo, testado no principal: `app.evaluate(({net}) => net.fetch(url).then(r => r.status))` dá `200` para `app://ui/shell/sidebar.html` e `404` para `app://ui/shell/%2e%2e/%2e%2e/package.json`, `app://ui/media/..%5cpackage.json` e `app://ui/test/x.js`;
  - fontes: na sidebar, `await document.fonts.load('12px "IBM Plex Sans"')` e depois `[...document.fonts].some(f => f.family.replace(/"/g,'') === 'IBM Plex Sans' && f.status === 'loaded')` é `true`;
  - `process.versions.node` (no principal) tem o mesmo major do `.nvmrc`;
  - **para cada tour de `TOURS`:** `window.aidlc.post({type:'ui', command:'tour', op:'start', tourId})` na sidebar → o balão do tour aparece em alguma das telas (o seletor sai de `media/tour.js`, sem alterá-lo); depois `op:'exit'`;
  - limites da janela: a partir de `screen.getPrimaryDisplay().workArea` (`wa`), `setBounds({x: wa.x+20, y: wa.y+20, width: max(960, wa.width-100), height: max(600, wa.height-100)})`, fechar, abrir de novo com a mesma pasta → `getBounds()` igual, com tolerância de ±2 px;
  - instância única: com o app aberto, uma segunda abertura com `child_process.spawn(require('electron'), ['.'], { cwd, env: {...process.env, AIDLC_USER_DATA} })` sai com código 0 em até 10 s, e a primeira continua com uma janela só;
  - `state.json` existe na pasta de dados depois de uma ação que muda o estado, e é JSON válido.
- [ ] **Passo 2: instalar as dependências e ver o e2e falhar.** `npm i -D -w @aidlc/desktop electron@<exata> @playwright/test`; `npm run e2e -w @aidlc/desktop`. Esperado: falha porque `src/main.js` não existe.
- [ ] **Passo 3: implementar `preload.js`** (só `contextBridge` e `ipcRenderer`; `onMessage` repassa só `msg`, nunca o `event`) **e `main.js`** conforme os requisitos.
- [ ] **Passo 4: rodar e ver passar.** `npm run e2e -w @aidlc/desktop`, `npm test` e `npm start -w @aidlc/desktop -- --smoke` (saída 0).
- [ ] **Passo 5: conferência visual.** Abrir o app e tirar uma captura da janela com as duas áreas e um tour aberto, salva em `.superpowers/` (não commitada), para o resumo ao usuário.
- [ ] **Passo 6: commit.** `feat(desktop): casca Electron com WebContentsView, app:// e IPC validado`.

### Task 5: ícone novo do app

**Arquivos:**
- Criar: `apps/desktop/build/icon.svg`, `apps/desktop/scripts/render-icon.js`, `apps/desktop/scripts/make-ico.js`, `apps/desktop/test/icon.test.js`
- Gerados e commitados: `apps/desktop/build/icon.png` (1024×1024), `build/icons/{16,24,32,48,64,128,256,512,1024}.png`, `build/icon.ico`, `build/icon.icns`
- Alterar: `apps/desktop/package.json` (script `icons`)

**Interfaces:**
- Produz: `build/icon.png`, que a Task 4 usa como ícone da janela, e `build/icon.icns` e `build/icon.ico`, que a Task 6 usa.

**Desenho (spec, seção 10, item 8):** quadrado de cantos arredondados (raio de 22% do lado) com fundo `#0F172A`. Por cima, um **ciclo** de três arcos com setas, em `#22C55E` (as fases do AI-DLC), em volta de um **nó central** que representa a IA (um losango ou uma faísca de quatro pontas) na mesma cor. Contraste legível em 16 px: no máximo três elementos e traço de pelo menos 1/12 do lado. Sem texto. `viewBox="0 0 1024 1024"`.

- [ ] **Passo 1: escrever `icon.test.js` (falhando):**
  - `icon.svg`: `viewBox="0 0 1024 1024"`, contém `#0F172A` e `#22C55E`, sem `<text>` e sem `<script>`;
  - `icon.png` é PNG (assinatura e IHDR) com 1024×1024; cada `icons/N.png` é N×N;
  - `icon.ico`: cabeçalho `0,1`; 7 imagens (16, 24, 32, 48, 64, 128, 256); a de 256 é PNG; as outras são BMP de 32 bpp (`BITMAPINFOHEADER` com `biBitCount` 32 e altura igual ao dobro do lado, por causa da máscara AND), compatíveis com o NSIS;
  - `icon.icns`: começa com `icns`, e o tamanho no cabeçalho é igual ao do arquivo.
- [ ] **Passo 2: rodar e ver falhar.**
- [ ] **Passo 3: desenhar o `icon.svg`** e escrever os scripts:
  - `render-icon.js` roda com `electron scripts/render-icon.js`: uma janela oculta carrega uma página com `<img src=icon.svg>`; para cada N, `executeJavaScript` desenha num `<canvas width=N height=N>` e devolve `toDataURL('image/png')`. Nada de `capturePage`, que depende de DPI e do tamanho mínimo da janela;
  - `make-ico.js` (só `fs` e `zlib`) monta o ICO: PNG na entrada de 256 e BMP de 32 bpp (BGRA, de baixo para cima, mais a máscara AND) nas demais, decodificando os PNG gerados;
  - o `.icns` sai do `iconutil -c icns` (só macOS), a partir de um `.iconset` temporário.
  - Script `"icons": "electron scripts/render-icon.js && node scripts/make-ico.js && iconutil …"`.
- [ ] **Passo 4: gerar, rodar os testes e conferir a 16 px.** `npm run icons -w @aidlc/desktop`, depois `npm test`. Abrir `icons/16.png` e `icons/32.png` ampliados: o ciclo e o nó continuam legíveis.
- [ ] **Passo 5: commit.** `feat(desktop): ícone novo do AI-DLC Workbench (svg, png, ico, icns)`.

### Task 6: instaladores, CI de e2e e de instaladores, e README — implementador: `electron-pro`

**Arquivos:**
- Criar: `apps/desktop/electron-builder.yml`
- Alterar: `apps/desktop/package.json` (script `dist`: `electron-builder --publish never`; `devDependencies`: `electron-builder` em versão exata), `.github/workflows/ci.yml`, `README.md`

**Interfaces:**
- Consome: o app da Task 4 e os ícones da Task 5.
- Produz: `npm run dist -w @aidlc/desktop` gera, em `apps/desktop/release/`, o `AI-DLC-Workbench-<versão>-universal.dmg` (macOS) ou o `AI-DLC-Workbench-<versão>-x64.exe` (Windows).

**`electron-builder.yml`:**
- `appId: com.aidlc.workbench`, `productName: AI-DLC Workbench`;
- `directories: { output: release, buildResources: build }`; `files: [src/**/*, package.json, "!**/node_modules/@aidlc/*/test{,/**/*}", "!**/node_modules/@aidlc/*/*.md"]`; `asar: true`; `npmRebuild: false`; `electronVersion` igual à versão exata do Electron;
- `artifactName: AI-DLC-Workbench-${version}-${arch}.${ext}`;
- `mac`: `target: [{ target: dmg, arch: [universal] }]`, `category: public.app-category.developer-tools`, `identity: "-"` (assinatura **ad-hoc**: sem ela, o Apple Silicon mata o binário modificado com `Killed: 9` e o Gatekeeper diz "danificado"), `minimumSystemVersion: "12.0"`, `icon: build/icon.icns`;
- `win`: `target: [{ target: nsis, arch: [x64] }]`, `icon: build/icon.ico`;
- `nsis`: `oneClick: false`, `perMachine: false`, `allowToChangeInstallationDirectory: true`.

- [ ] **Passo 1: gerar o `.dmg` no macOS e ver o que entrou.** `CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist -w @aidlc/desktop`. Depois `npx @electron/asar list "<…>/AI-DLC Workbench.app/Contents/Resources/app.asar"`. Esperado:
  - contém `/node_modules/@aidlc/engine/src/engine.js`, `/node_modules/@aidlc/ui/media/ui.js` e `/node_modules/@aidlc/ui/shell/channel.js`;
  - não contém `/node_modules/@aidlc/engine/test/` nem `extension.js`;
  - registrar se `chat.js` e `copilot.js` estão presentes (esperado: sim, pela Ruling R1 do incremento 0; ninguém os carrega).
  
  Se o electron-builder não seguir os links de workspace, **pare e registre um Ruling** com a correção mínima.
- [ ] **Passo 2: fumaça do instalador no macOS.** `hdiutil attach` no `.dmg`, copiar o `.app` para uma pasta temporária, rodar `<app>/Contents/MacOS/AI-DLC Workbench --smoke` com `AIDLC_USER_DATA` temporário e conferir a saída 0; depois `hdiutil detach`. Conferir com `lipo -archs` no binário: `x86_64 arm64`. Conferir `codesign --verify --deep --strict "<app>"` (sem erro) e `codesign -dv "<app>"` (com `Signature=adhoc`). Se `identity: "-"` não for aceito pela versão do electron-builder, registre um Ruling com a alternativa que produza a assinatura ad-hoc e ajuste o README ao comportamento real do Gatekeeper.
- [ ] **Passo 3: CI.** Em `ci.yml`:
  - gatilhos `push` só na `main`, `pull_request` e `workflow_dispatch`;
  - `cache: npm` de volta no `setup-node`;
  - versões mais recentes de `actions/checkout` e `actions/setup-node` (conferir; se não houver rede, manter a `v5` e registrar);
  - job `e2e` (`needs: testes`, mesma matriz, `timeout-minutes: 20`): `npm ci`, `npm run e2e -w @aidlc/desktop`, e o relatório do Playwright enviado como artefato quando falhar;
  - job `instaladores` (`needs: e2e`, mesma matriz, `timeout-minutes: 30`, `env: CSC_IDENTITY_AUTO_DISCOVERY: false`): `npm ci`, `npm run dist -w @aidlc/desktop`, fumaça do instalador e upload do `.dmg` ou do `.exe` como artefato (`retention-days: 7`);
  - fumaça no macOS: a mesma do Passo 2;
  - fumaça no Windows, num passo com `shell: pwsh` (o Git Bash transforma `/S` e `/D=` em caminhos): `Start-Process -Wait -FilePath $exe -ArgumentList '/S', "/D=$env:RUNNER_TEMP\aidlc"` (`/D=` por último e sem aspas), depois `$p = Start-Process -Wait -PassThru "$env:RUNNER_TEMP\aidlc\AI-DLC Workbench.exe" -ArgumentList '--smoke'` e `exit $p.ExitCode`, com `AIDLC_USER_DATA` temporário;
  - no job `testes`, `ELECTRON_SKIP_BINARY_DOWNLOAD: 1` (os testes de unidade não abrem o Electron).
- [ ] **Passo 4: conferir o YAML sem rede** (mesma conferência textual do incremento 0, agora também com `needs: testes`, `needs: e2e`, `workflow_dispatch` e `--smoke`).
- [ ] **Passo 5: README.** Seções em pt-BR:
  - **Rodar o app:** `npm start -w @aidlc/desktop`;
  - **Testes:** `npm test`, `npm run e2e -w @aidlc/desktop`;
  - **Gerar instaladores:** `npm run dist -w @aidlc/desktop`; o `.dmg` só sai no macOS e o `.exe` no Windows, ou pelo CI;
  - **Instalar sem assinatura:**
    - macOS 15+: abrir o app, ir em Ajustes do Sistema › Privacidade e Segurança › "Abrir Mesmo Assim"; alternativa para quem sabe o que faz: `xattr -dr com.apple.quarantine "/Applications/AI-DLC Workbench.app"`;
    - Windows SmartScreen: "Mais informações" › "Executar assim mesmo";
  - **Problemas comuns:** se o app abrir como Node (erro com `require('electron')`), remova `ELECTRON_RUN_AS_NODE` do ambiente (o terminal do VS Code define essa variável);
  - **O que o app ainda não faz:** repositório real, Git da squad, execução com IA e conversa (incrementos 2 a 4).
- [ ] **Passo 6: rodar tudo e commitar.** `npm ci && npm test && npm run e2e -w @aidlc/desktop`. Commit: `build: instaladores sem assinatura e CI de e2e e instaladores (Windows + macOS)`.

---

## Fora deste incremento

- Extração da `extension.js` para `src/host/` (`afterReady`, `pendingNavigate`, nova tentativa de `act()`), avisos nativos, Monaco, log e Configurações: incremento 2.
- Login, Git real, `PATH` do shell de login no macOS e verificação do `git` na primeira execução: incremento 3.
- Provedores e conversa: incremento 4. Remoção de `chat.js` e `copilot.js`: incremento 4.
- Assinatura, notarização, fuses e atualização automática: incremento 6.
