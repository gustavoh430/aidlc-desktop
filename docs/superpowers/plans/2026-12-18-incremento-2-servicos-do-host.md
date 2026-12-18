# Incremento 2 (Serviços do host): plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIO: use superpowers:subagent-driven-development (ou superpowers:executing-plans) para executar este plano tarefa por tarefa. Os passos usam caixas (`- [ ]`) para acompanhamento.

**Objetivo:** a lógica de host da `extension.js` da v2 (avisos, confirmações, status, log, configurações, pasta de trabalho, abrir e editar artefatos com trava) passa a existir fora do VS Code. Ela fica em `packages/engine/src/host`, atrás de portas testáveis. O app desktop liga essas portas ao Electron: avisos nas telas, barra de status, janela de log, janela de Configurações, escolha da pasta e um editor Monaco com trava, publicação e conflito.

**Arquitetura:** `packages/engine/src/host/` é JavaScript puro, sem Electron e sem VS Code. Ele recebe o `Engine` e um objeto de portas (`ui`, `log`) e devolve serviços. Os testes usam portas falsas. O `apps/desktop/src/host.js` do incremento 1 passa a montar esses serviços e a rotear para eles os comandos `ui` que hoje estão em `ADIADOS`. O `main.js` implementa as portas com o Electron:
- avisos vão como mensagem `notice` para o painel;
- a confirmação usa `dialog.showMessageBox`;
- os documentos abrem numa janela de editor Monaco.

As páginas novas (status, log, Configurações, editor) são estáticas, com CSP, em `packages/ui/shell/`. Todas falam pelo mesmo `window.aidlc` do preload.

**Stack:** Electron 45.8.2 (sem mudança), `monaco-editor` 0.58.0 (MIT, versão **exata**), `electron-log` 5.4.4 (MIT, versão **exata**), `node:test`, Playwright 1.66.1. JavaScript CommonJS.

**Spec:** `docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md`: seções 6.3 (tabela de serviços do host), 6.5, 6.7, 6.8 e 8, item 2.

**Base:** branch `incremento-2-servicos`, criada a partir da `main` (4c11074), no worktree `.worktrees/incremento-2`. Referência somente leitura: `V2="/Users/gustavohenriquedeoliveiragodinho/Claude Code/UI UX Pro Max skill installation/aidlc-workbench-figma"`. Os trechos que importam são:
- em `src/extension.js`: `act`, `findPhase`, `openArtifactFile`, `editArtifact`, `onEditorChange`, `publishFromFile`, `publish`, `showConflict`, `releaseLock`, `openFailureLog`, `updateStatus`, `writeNotices` e o `onEffect` de `activate`;
- em `package.json`: `contributes.configuration`.

## Restrições globais

- Interface em pt-BR; dados de exemplo fictícios. Montar tela só via DOM e `textContent`: nada de `innerHTML` no código novo.
- **`packages/engine/src/core/**`, o resto de `packages/engine/src` e `packages/engine/test` existentes não mudam.** O motor só ganha `packages/engine/src/host/**` e testes novos em `packages/engine/test/host-*.test.js`.
- **`packages/ui/media/` não muda, com duas exceções:** (Task 3) um ramo novo no `ui.js` para a mensagem `{ type: 'notice', level, text }`, que chama o `toast` que já existe (erro e aviso com o estilo de erro; info com o estilo normal); e (Task 6, Ruling P15) a condição dos botões "Editar" no `sidebar.js`.
- CSP das páginas novas igual à do incremento 1: `default-src 'none'; script-src app:; style-src app:; img-src app: data:; font-src app:`. **Exceção só para `editor.html`** (Rulings P2 e P7).
- Janela e views: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`. Navegação, `window.open`, `<webview>` e permissões bloqueados em **toda** janela nova, como no incremento 1.
- IPC: os mesmos dois canais (`aidlc:post`, `aidlc:message`) e o mesmo preload. O principal identifica a página por um registro `Map<webContents.id, { kind, docId? }>` e confere `event.senderFrame.url === app://ui/shell/<tipo>.html` (igualdade exata). Cada tipo de página só pode mandar os comandos da tabela da Task 4 (Ruling P11).
- Nada de segredo em log: a porta de log mascara `gh[pousr]_…`, `github_pat_…`, `sk-ant-…` e `Bearer …` (Task 3).
- Sem módulos nativos. `monaco-editor` e `electron-log` não têm partes nativas.
- `npm test` (raiz) roda só testes de unidade; o Playwright roda com `npm run e2e -w @aidlc/desktop`.
- Commits locais na branch `incremento-2-servicos`; **push nunca** sem pedido do usuário. Windows só é verificado pelo CI depois do push e do PR.
- Downloads de `monaco-editor` e `electron-log`: autorizados (spec, seção 10, item 5).

## Rulings (antes da execução)

- **Ruling P1: sem repositório ainda.** O repositório da squad chega no incremento 3. Por isso o serviço de artefatos trabalha **no estado**: abrir mostra `last.content`, e publicar chama `artifact.saveVersion`. Os passos da v2 que mexem em arquivo no clone (`git checkout -- <artefato>`, `artifactUri`, `fromUri`) ficam fora; o incremento 3 os acrescenta atrás de uma porta `files`. Os textos de sucesso não dizem "enviada ao repositório".
- **Ruling P2: CSP do editor.** Substituído pelo Ruling P7 depois da revisão Electron: o Monaco 0.58.0 não aceita nonce.
- **Ruling P3: comandos que continuam adiados.** `cloneRepo`, `recloneRepo`, `addToWorkspace`, `openConfigFolder`, `openChat`, `codeDiff` e `openPr` continuam com o aviso "ainda não está disponível" (dependem dos incrementos 3 e 4). Saem do adiado: `editArtifact`, `openArtifactFile`, `publishArtifact`, `openFailureLog` e `showTeamsLog`.
- **Ruling P4: as 5 configurações.** São as mesmas da v2, com os mesmos padrões e limites. Elas ficam salvas e visíveis em Configurações, mas só passam a ter efeito com os provedores (incremento 4). A tela diz isso numa linha.
- **Ruling P5: estado inválido.** Continua como no incremento 1: o arquivo vai para `state.json.invalido` e o app recomeça pelo exemplo. Agora a pessoa também recebe um aviso na tela e uma linha no log `app`.
- **Ruling P6: electron-pro.** Esta sessão não carrega agentes novos no meio do caminho. Por isso o `electron-pro` é despachado como agente geral, com a definição que o usuário forneceu (`~/Downloads/electron-pro.md`) colada como instruções de papel, e no modelo declarado nela (sonnet). Antes da execução, o plano foi revisado por um agente geral no modelo mais capaz, com o mesmo foco (Electron 45, segurança, Monaco, Playwright, electron-builder); as correções estão nos Rulings P7 a P15.
- **Ruling P7: CSP do editor, estática.** O Monaco 0.58.0 não lê `csp-nonce`: o helper que cria `<style>` em `min/vs/editor-*.js` não usa nonce. O diff editor também usa o atributo `style`. Por isso o `editor.html` traz no `<meta>` a CSP `default-src 'none'; script-src app:; style-src app: 'unsafe-inline'; img-src app: data:; font-src app: data:; worker-src blob:`, sem cabeçalho e sem nonce. O `font-src data:` é necessário porque o codicon vem embutido como `data:` no `editor.main.css`. O `script-src` nunca ganha `unsafe-*`.
- **Ruling P8: workers padrão do Monaco.** O `MonacoEnvironment` não é definido, porque o `editor.main.js` sobrescreve o que houver. O worker padrão é um `blob:` que faz `importScripts` de `app://ui/monaco/vs/assets/editor.worker-*.js`. O e2e falha se o console mostrar "Content Security Policy" ou "Could not create web worker".
- **Ruling P9: raiz do Monaco.** É `path.dirname(require.resolve('monaco-editor', { paths: [UI_ROOT] }))`, que dá `…/min/vs`. `require.resolve('monaco-editor/package.json')` lança erro, porque o `exports` do pacote não expõe esse arquivo. A assinatura passa a ser `resolveAppUrl(url, uiRoot, roots = {})`, com `roots.monaco` apontando para a pasta `min`. A checagem `startsWith(raiz + sep)` vale contra essa raiz.
- **Ruling P10: fechar e sair com o editor sujo.** No `close` do editor:
  - se houver alterações e a trava ainda não tiver sido liberada, chama `e.preventDefault()` na hora e espera `host.onDocument(id, 'release', { dirty: true })`;
  - se ele devolver `true`, marca como liberado e chama `w.close()` de novo;
  - no `closed`, chama `view.webContents.close()`;
  - o `showMessageBox` recebe a janela do editor como pai.

  No `before-quit`, se houver editores abertos, chama `preventDefault` e libera cada um em sequência. Se algum devolver `false`, a saída é cancelada (`saindo` volta a `false`). Senão, segue o flush que já existe, e editores limpos também liberam a trava antes do `host.dispose()`. Fechar a janela principal encerra o app (`app.quit()`).
- **Ruling P11: registro de páginas.**
  - Só a barra lateral e o painel chegam ao `host.handle`, e nunca aceitam `type: 'host'`.
  - As páginas novas nunca aceitam `action`.
  - O `docId` do editor vem do registro, nunca da mensagem.
  - `send(null)` continua indo só para a barra lateral e o painel.
- **Ruling P12: `Ctrl/Cmd+S` no próprio Monaco.** É um comando do Monaco (`editor.addCommand(KeyMod.CtrlCmd | KeyCode.KeyS, …)`), no editor normal e no de diff, e não um atalho de menu. O Playwright não dispara atalhos de menu nativos.
- **Ruling P13: `electron-log` dentro da pasta de dados.** O arquivo é `userData/logs/main.log`, via `log.transports.file.resolvePathFn` (com `require('electron-log/main')`). O padrão do macOS seria `~/Library/Logs`, que fugiria do isolamento do e2e.
- **Ruling P14: empacotamento do Monaco.** O `electron-builder.yml` exclui `**/node_modules/monaco-editor/{esm,dev}`, `monaco.d.ts`, `CHANGELOG.md` e `README.md`. Também exclui os pacotes `marked`, `dompurify` e `@vscode/diff`, que o `min` já embute. `LICENSE` e `ThirdPartyNotices.txt` ficam. O passo novo do CI é um script Node com `require('@electron/asar').listPackage`, que confere `node_modules/monaco-editor/min/vs/loader.js` presente e nenhum caminho `/esm/`. Os tamanhos de referência são `min` 17 MB, `esm` 33 MB e `dev` 31 MB.
- **Ruling P15: botão "Editar" sem repositório (decisão do usuário).** As telas da v2 só mostram "Editar" e "Editar com trava" com o repositório conectado (`sidebar.js`, linhas 317 e 600), o que só acontece no incremento 3. A proposta é trocar essa condição por `connected || !App.view.repo.root`, ou seja, também quando não há clone nenhum (só nesta máquina). Assim dá para editar com trava já no incremento 2, com o artefato salvo no estado. Com clone e sem conexão, o comportamento continua o da v2. Se o usuário não aprovar, o editor só é alcançado pelo e2e e o "Editar" aparece no incremento 3.

## Foco da revisão

1. **Publicar sobre versão velha** (outra pessoa publicou v2 enquanto você editava a v1): nada se perde. O editor mostra o diff "versão atual ↔ sua edição" com o motivo, e o texto da pessoa continua no lado direito (Tasks 2 e 6).
2. **Trava de outra pessoa** (Ana editando até 15:40): "Editar" não abre editável; o aviso diz quem tem a trava e até quando (Tasks 2 e 6).
3. **Fechar o editor com alterações não publicadas** (fechar a janela, `Cmd+W`, sair do app): pergunta antes. "Descartar e liberar" solta a trava, e cancelar mantém a janela aberta (Tasks 2 e 6).
4. **Configuração inválida no `config.json`** (`parallelApps: 99`, `chatDetail: "x"`, arquivo editado à mão): o app abre com o padrão daquela chave e avisa uma vez, sem travar (Tasks 1 e 3).
5. **Pasta de trabalho que sumiu** (pasta apagada ou disco externo desconectado): a barra de status mostra "pasta não encontrada" e oferece escolher outra; nada quebra (Tasks 3 e 4).

---

## Estrutura de arquivos

```text
packages/engine/src/host/
  index.js        reexporta tudo
  ports.js        checkPorts(ports, nomes): confere as portas (Task 1)
  act.js          createAct(engine): ação com uma nova tentativa em STALE_STATE (Task 1)
  status.js       statusOf(engine, opts): texto da barra de status (Task 1)
  settings.js     SETTINGS, normalizeSettings, validateSetting (Task 1)
  artifacts.js    createArtifactService({ engine, act, ui, now }) (Task 2)
packages/engine/test/host-*.test.js       (Tasks 1 e 2)
apps/desktop/src/
  log-hub.js      createLogHub({ write, max }): canais, máscara de segredo, assinantes (Task 3)
  config.js       createConfig(store): configurações e pasta por squad (Task 3)
  host.js         monta os serviços do engine/src/host e roteia os comandos ui (Task 3)
  main.js         portas com Electron, janelas novas, barra de status (Tasks 4 e 5)
  app-protocol.js raiz "monaco" (Task 5)
packages/ui/shell/
  status.html/.js  barra de status (Task 4)
  log.html/.js     janela de log (Task 4)
  prefs.html/.js   janela de Configurações (Task 4)
  editor.html/.js  editor Monaco: ver (Task 5); editar, publicar, conflito (Task 6)
  shell.css        estilos das páginas novas, com as variáveis de media/styles.css (Task 4)
packages/ui/media/ui.js   ramo "notice" (Task 3)
apps/desktop/e2e/servicos.spec.js   (Tasks 4, 5 e 6)
apps/desktop/scripts/check-asar.js   (Task 5)
```

---

### Task 1 (Tarefa 1): portas, ação, status e configurações (motor)

**Implementador:** padrão (não é Electron).

**Files:**
- Create: `packages/engine/src/host/{index,ports,act,status,settings}.js`
- Test: `packages/engine/test/host-basico.test.js`
- Modify: `.github/workflows/ci.yml` (mínimo da guarda = total de testes de unidade depois desta tarefa)

**Interfaces:**
- Produces:
  - `checkPorts(ports: object, nomes: string[]) -> void`: lança `Error('Portas faltando: ui.confirm, log')` listando cada nome com ponto que não é função.
  - `createAct(engine) -> (action: string, payload?: object) => Promise<{ ok, result?, error? }>`: chama `engine.handle({ requestId: 'host', action, payload: payload || {}, stateRevision: engine.revision })` e repete **uma** vez se `error.code === 'STALE_STATE'`.
  - `statusOf(engine, { demo: boolean, now: () => Date, folder: { path, exists } | null }) -> { kind, text, tooltip }`, com `kind` em `'demo' | 'local' | 'erro' | 'push-pendente' | 'sincronizado'` (textos abaixo).
  - `SETTINGS`: objeto congelado com as 5 chaves:
    - `copilotGeneration`: boolean, padrão `true`;
    - `model`: string de 1 a 60 caracteres, padrão `'auto'`;
    - `parallelApps`: inteiro de 1 a 6, padrão `3`;
    - `chatDetail`: `'resumo'` ou `'completo'`, padrão `'resumo'`;
    - `runInChat`: boolean, padrão `true`.
    Cada chave tem `{ type, default, label, description }`, com `label` e `description` em pt-BR adaptados da v2 (sem "VS Code" nem "vscode.lm").
  - `normalizeSettings(raw) -> { values, problems: string[] }`: chave ausente ou inválida vira o padrão e acrescenta um problema `"<label>: valor inválido, usando o padrão (<padrão>)."`; chaves desconhecidas são ignoradas.
  - `validateSetting(key, value) -> string | null`: mensagem de erro ou `null`.

Textos de `statusOf`, exatos:

| kind | quando | text | tooltip |
|---|---|---|---|
| demo | `demo` | `AI-DLC: modo demo` | `Tour em andamento: nada é gravado.` |
| local | `!engine.repo \|\| !engine.connected` | `AI-DLC: só nesta máquina` | `Sem repositório da squad: os dados ficam só neste computador.` |
| erro | `engine.info.lastError` | `AI-DLC: atenção` | `engine.info.lastError` |
| push-pendente | `engine.info.pendingPush` | `AI-DLC: envio pendente` | `Commit local feito; o envio será tentado de novo.` |
| sincronizado | senão | `AI-DLC: sincronizado HH:MM` | `Sincronizado com o repositório.` |

O `HH:MM` usa `toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })` de `engine.info.lastSync`. Quando `folder` não for `null`, o tooltip ganha a linha `\nPasta de trabalho: <path>`, ou `\nPasta de trabalho não encontrada: <path>` se `exists === false`.

- [ ] **Passo 1: escrever os testes que falham**, em `host-basico.test.js`:
  - `checkPorts` lista as duas faltantes;
  - `createAct` repete uma vez em `STALE_STATE`, não repete em `VALIDATION` e não repete duas vezes, com um engine falso que conta as chamadas;
  - `statusOf` devolve cada `kind` da tabela, com o texto exato, usando um engine falso `{ repo, connected, info }`;
  - o tooltip traz a pasta e "não encontrada";
  - `normalizeSettings({ parallelApps: 99, chatDetail: 'x', model: '', extra: 1 })` devolve os padrões dessas três chaves, 3 problemas e nenhuma chave `extra`;
  - `normalizeSettings(undefined)` devolve os 5 padrões e nenhum problema;
  - `validateSetting('parallelApps', 2.5)` e `validateSetting('runInChat', 'sim')` dão mensagem; valores válidos dão `null`.
- [ ] **Passo 2:** `npm test -w @aidlc/engine` falha com "Cannot find module '../src/host'".
- [ ] **Passo 3:** implementar os cinco arquivos.
- [ ] **Passo 4:** `npm test` (raiz) passa, sem falhas nos dois pacotes. Atualizar o `min` da guarda no `ci.yml` para o novo total.
- [ ] **Passo 5:** commit `feat(engine): portas, ação, status e configurações do host`.

### Task 2 (Tarefa 2): serviço de artefatos com trava (motor)

**Implementador:** padrão.

**Files:**
- Create: `packages/engine/src/host/artifacts.js` (exportado no `index.js`)
- Test: `packages/engine/test/host-artefatos.test.js`

**Interfaces:**
- Consumes: `createAct` e `checkPorts` (Task 1); `lc.phaseOf`, `co.activeLock` e `co.me` de `../core/{lifecycle,collab}`; `failureLogDoc` de `../core/signals`.
- Produces: `createArtifactService({ engine, act, ui, now = () => new Date() })`. O serviço exige as portas `ui.notify(level, text)`, `ui.confirm(message, button) -> Promise<boolean>`, `ui.status(text, ms)`, `ui.openDocument(doc)`, `ui.showConflict(c)` e `ui.closeDocument(docId)`, e devolve:
  - `open(demandId, phaseId) -> Promise<void>`: abre a última versão só para leitura, com `doc = { docId: '<demandId>|<phaseId>', title: '<KEY> · <fileName> (v<n>)', language: 'markdown', content, readOnly: true }`. Sem fase ou sem artefato, não faz nada.
  - `onDocEffect(effect) -> Promise<void>`: para `effect.type === 'doc.open'`, abre `effect.content` só para leitura, com o título `effect.title` e `docId` `doc:<title>`. Outros tipos são ignorados.
  - `edit(demandId, phaseId) -> Promise<void>`: chama `act('artifact.lock', …)`.
    - Se falhar, `ui.notify('warn', error.message)` e nada abre.
    - Se der certo, guarda `baseVersion = lock.baseVersion`, abre com `readOnly: false` e `lock: { memberName, expiresAt }`, e chama `ui.status('AI-DLC: trava sua até HH:MM. Publique para gerar a nova versão.', 8000)`.
  - `publish(docId, content) -> Promise<{ ok: boolean }>`:
    - Se o conteúdo for igual à última versão, `ui.notify('info', 'Nada mudou no artefato desde a última versão.')` e devolve `{ ok: false }`.
    - Se a trava ativa não for sua, tenta pegá-la. Se não conseguir, vai para o conflito.
    - Chama `act('artifact.saveVersion', { demandId, phaseId, content, baseVersion, via: 'editor' })`. Se der certo, limpa a base, fecha o documento e avisa `info` com `'<KEY> · <fileName>: v<n> publicada para revisão. Trava liberada.'`.
    - Em erro, chama `ui.showConflict({ docId, title: '<fileName>: versão atual ↔ sua edição', theirs: <conteúdo da última versão>, mine: content, message: error.message })` e `ui.notify('warn', 'Sua edição não foi publicada: <message> Suas alterações estão à direita do diff; ajuste e publique de novo.')`, e devolve `{ ok: false }`.
  - `release(docId, { dirty }) -> Promise<boolean>`:
    - Se `dirty`, pergunta com `ui.confirm('Descartar as alterações não salvas e liberar a trava?', 'Descartar e liberar')`. Se a pessoa cancelar, devolve `false`.
    - Chama `act('artifact.unlock', …)`, fecha o documento e `ui.status('AI-DLC: trava liberada.', 5000)`; em erro, `ui.notify('warn', message)`. Devolve `true`.
  - `openFailureLog(demandId, phaseId) -> Promise<void>`: sem `inst.failure`, `ui.notify('info', 'AI-DLC: esta fase não tem falha registrada.')`. Com falha, abre `failureLogDoc(demand.key, def.name, inst)` só para leitura, com `docId` `falha:<demandId>|<phaseId>`.

- [ ] **Passo 1: escrever os testes que falham.** Use um Engine real com o armazenamento em memória do `managed.test.js`, `setup.fillExample` e `setup.complete`, `settings.save` com `currentMemberId: 'mb-diego'` e a fase `dm-pix-200` / `ph-quality`, que está em `review` com v1. As portas `ui` são falsas e registram cada chamada.
  - `edit` abre editável com `lock.memberName === 'Diego Reis'` e chama `status` com "trava sua até".
  - `publish` com texto novo grava v2, fecha e notifica "v2 publicada para revisão. Trava liberada.".
  - `publish` com o mesmo texto dá "Nada mudou" e não grava.
  - **Foco 1:** depois de `edit`, outra publicação direta pelo motor cria a v2. O `publish` do serviço chama `showConflict` com `theirs` igual ao conteúdo da v2 e `mine` igual ao texto da pessoa, e o estado continua na v2.
  - **Foco 2:** com uma trava da Ana (`mb-ana`) inserida no estado e vencendo daqui a 1 h, `edit` notifica `warn` com "Ana Lima está editando" e não chama `openDocument`.
  - **Foco 3:** `release(docId, { dirty: true })` com `confirm` falso devolve `false` e mantém a trava; com `confirm` verdadeiro, libera a trava e fecha.
  - `openFailureLog` sem falha dá a notificação "não tem falha registrada"; com `inst.failure` preenchido no estado, abre um documento que contém o nome da fase.
  - `onDocEffect` abre só para leitura; um efeito de outro tipo não chama nada.
  - `createArtifactService` sem `ui.showConflict` lança "Portas faltando".
- [ ] **Passo 2:** os testes falham.
- [ ] **Passo 3:** implementar `artifacts.js`.
- [ ] **Passo 4:** `npm test` passa. Atualizar o `min` da guarda.
- [ ] **Passo 5:** commit `feat(engine): serviço de artefatos com trava, publicação e conflito`.

### Task 3 (Tarefa 3): log, configuração e roteamento no host do desktop (sem Electron)

**Implementador:** padrão (módulos puros; o `main.js` fica para a Task 4).

**Files:**
- Create: `apps/desktop/src/log-hub.js`, `apps/desktop/src/config.js`
- Modify: `apps/desktop/src/host.js`, `packages/ui/media/ui.js` (só o ramo `notice`)
- Test: `apps/desktop/test/log-hub.test.js`, `apps/desktop/test/config.test.js`; acrescentar casos em `apps/desktop/test/host.test.js`

**Interfaces:**
- Consumes: Tasks 1 e 2 via `require('@aidlc/engine/src/host')`; `createJsonStore` do incremento 1.
- Produces:
  - `createLogHub({ write = () => {}, max = 2000 }) -> { log(channel, text), lines(channel?) -> Array<{ at, channel, text }>, subscribe(fn) -> unsubscribe }`.
    - Canais: `'app' | 'git' | 'execucao' | 'teams'`; um canal desconhecido vira `'app'`.
    - Antes de guardar, mascara `gh[pousr]_[A-Za-z0-9]{20,}`, `github_pat_[A-Za-z0-9_]{20,}`, `sk-ant-[A-Za-z0-9_-]{10,}` e `Bearer\s+\S+` como `«segredo»`.
    - Guarda no máximo `max` linhas e descarta as mais antigas. `write(line)` recebe a linha já mascarada; o `main.js` liga isso ao `electron-log`.
  - `createConfig(store) -> { settings() -> values, problems() -> string[], setSetting(key, value) -> string | null, folderFor(squadKey) -> { path, exists } | null, setFolder(squadKey, path) -> string | null }`.
    - O arquivo é `userData/config.json`, no formato `{ settings: {…}, folders: { [squadKey]: path } }`.
    - `setFolder` só aceita caminho absoluto de diretório que existe; `exists` é conferido a cada `folderFor`.
    - `squadKey(workspace)` é exportado: `workspace.repo` em minúsculas, sem `.git` no fim, ou então `'squad:' + workspace.name`.
  - `createHost({ stateStore, prefsStore, send, confirm, log, ui, config })`: a assinatura **ganha** `ui` e `config`, e `log` passa a ser `log(channel, text)`.
    - `onNotices` vai para o log `teams`, só se `workspace.teamsSimulation` (como a v2). `onEffect` de `doc.open` vai para `artifacts.onDocEffect`.
    - Os comandos `ui` `editArtifact`, `openArtifactFile`, `publishArtifact`, `openFailureLog` e `showTeamsLog` chamam o serviço de artefatos ou `ui.openLog('teams')`. Os dois primeiros e o `openFailureLog` recebem `msg.demandId` e `msg.phaseId` (strings), e o `publishArtifact` vem das telas sem conteúdo: abre o editor, como `editArtifact`.
    - No modo demo, esses comandos continuam com `AVISO_DEMO`.
    - Ganha `statusNow() -> { kind, text, tooltip }`, que usa `statusOf` com a pasta da squad atual.
    - Ganha `onDocument(docId, op, payload)`, com `op` em `'publish' | 'release'`, para o `main.js` encaminhar o que vem do editor.
  - `ui.js` (media): `else if (m.type === 'notice') toast(String(m.text || ''), m.level !== 'info');`

- [ ] **Passo 1: escrever os testes que falham.**
  - Log: a máscara pega os quatro formatos (o texto guardado e o passado a `write` não contêm o segredo); o anel guarda 3 com `max = 3` depois de 5 linhas; `lines('teams')` filtra; um canal estranho vira `app`; `subscribe` recebe e o retorno cancela.
  - Config, **Foco 4**: um `config.json` com `parallelApps: 99` faz `settings()` devolver o padrão e `problems()` ter 1 item. `setSetting` recusa um valor inválido com mensagem e grava um válido.
  - Pasta, **Foco 5**: `setFolder` recusa um caminho relativo e um arquivo comum. `folderFor` depois de apagar a pasta devolve `exists: false`. A pasta usada no teste é `Área de Teste/pasta x`.
  - Host:
    - `editArtifact` com a Diego como pessoa atual chama `ui.openDocument` editável;
    - `openFailureLog` sem falha chama `ui.notify('info', …)`;
    - `showTeamsLog` chama `ui.openLog('teams')`;
    - no modo demo, `editArtifact` dá `AVISO_DEMO`;
    - `codeDiff` continua com `AVISO_AINDA`;
    - `statusNow().kind === 'local'`.
- [ ] **Passo 2:** os testes falham.
- [ ] **Passo 3:** implementar. O `main.js` ainda chama `createHost` com a assinatura antiga, então acrescente lá portas `ui` provisórias com `notify`/`status` indo para o log, `openDocument`/`showConflict` fazendo nada e `confirm` com a função atual. Assim o app continua abrindo; a Task 4 troca isso pelas portas reais.
- [ ] **Passo 4:** `npm test` passa, `npm run e2e -w @aidlc/desktop` continua com 17/17, e o `min` da guarda é atualizado.
- [ ] **Passo 5:** commit `feat(desktop): log com máscara, configurações, pasta por squad e roteamento dos serviços do host`.

### Task 4 (Tarefa 4): barra de status, avisos, log, Configurações e pasta de trabalho (Electron)

**Implementador:** `electron-pro`, despachado como agente geral com a definição do usuário (`~/Downloads/electron-pro.md`) como instruções de papel (Ruling P6).

**Files:**
- Create: `packages/ui/shell/{status,log,prefs}.html`, `packages/ui/shell/{status,log,prefs}.js`, `packages/ui/shell/shell.css`
- Modify: `apps/desktop/src/main.js`, `apps/desktop/package.json` (dependência `electron-log` 5.4.4 exata), `apps/desktop/README.md`
- Test: `apps/desktop/test/shell.test.js` (CSP e estrutura das páginas novas), `apps/desktop/e2e/servicos.spec.js`

**Interfaces:**
- Consumes: `createHost`, `createLogHub` e `createConfig` (Task 3).
- Produces: as portas `ui` reais:
  - `ui.notify` manda `{ type: 'notice', level, text }` para o **painel** e grava no log `app`;
  - `ui.status(text, ms)` mostra o texto na barra de status por `ms` e depois volta ao `statusNow()`;
  - `ui.confirm` usa `dialog.showMessageBox` com os botões `[button, 'Cancelar']`, `defaultId: 1` e `cancelId: 1`;
  - `ui.openLog(channel)` abre a janela de log nesse canal.

Comandos aceitos por tipo de página (`msg.type === 'host'`); qualquer outra coisa é ignorada e vai para o log `app`:

| Página | Comandos |
|---|---|
| `status` | `statusReady`, `openLog`, `openPrefs`, `chooseFolder` |
| `log` | `logReady`, `logChannel` (`channel` em `app`, `git`, `execucao`, `teams`, `todos`) |
| `prefs` | `prefsReady`, `prefsSave` (`key`, `value`) |
| `editor` | Task 5 |

Mensagens do principal para as páginas:
- `{ type: 'status', text, tooltip, kind, transient: boolean }`
- `{ type: 'log', lines, channel }`, mais `{ type: 'log.line', line }` ao vivo
- `{ type: 'prefs', schema, values, problems, folder }`
- `{ type: 'prefs.saved', key, error }`

O que a Task faz:
- **Primeiro passo:** o registro de páginas do Ruling P11 e a função de endurecimento para toda janela nova. No mesmo passo, corrigir `e2e/smoke.spec.js:24`, que espera `app.windows().length === 2`: com a barra de status passam a ser 3, então a espera deve filtrar pela URL.
- **Layout:** a janela passa a ter três `WebContentsView`: barra lateral (360 px), painel e barra de status embaixo (24 px, largura toda). O `arranjar` atual tira 24 px da altura da barra lateral e do painel e põe a faixa de status embaixo. A pasta é conferida de novo no `focus` da janela principal (**Foco 5**).
- **Barra de status:** mostra o `text`; o `tooltip` vai no atributo `title`. Tem três botões de texto, "Log", "Configurações" e "Pasta…". Quando a pasta não existe, aparece "pasta não encontrada" com um botão "Escolher outra" (**Foco 5**). Ela atualiza a cada `onState`, ao sair do tour e quando a pasta muda.
- **Janela de log:** uma `BaseWindow` de 900×600 com uma view. Tem um seletor de canal e as linhas em `<pre>` montadas com `textContent`. Mostra as últimas 2000 linhas e acrescenta as novas ao vivo. Há uma janela só: abrir de novo foca a existente e troca o canal.
- **Configurações:** uma `BaseWindow` de 640×560 com os 5 campos do `SETTINGS`:
  - os campos são checkbox, texto, número de 1 a 6 e select;
  - cada campo salva ao mudar e mostra o erro ao lado;
  - os `problems` aparecem uma vez no topo;
  - a linha fixa do Ruling P4 diz "Estas opções passam a valer quando a execução das fases chegar ao app.";
  - a seção "Pasta de trabalho" mostra o caminho e tem o botão "Escolher…".
- **Pasta:** "Escolher…" abre `dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })`. A pasta é gravada com `setFolder(squadKey(workspace), path)`; um erro vira `notice` `warn`.
- **Menu do app:** o `{ role: 'appMenu' }` não aceita itens extras.
  - No macOS, monte o submenu à mão: sobre, separador, "Configurações…" (`Cmd+,`), serviços, ocultar, ocultar outros, mostrar tudo e sair.
  - No Windows, crie o menu "Arquivo" com "Configurações…" (`Ctrl+,`) e `role: 'quit'`.
  - ganha "Mostrar log" e "Escolher pasta de trabalho…";
  - os rótulos novos são em pt-BR.
- O `electron-log` grava em `userData/logs/main.log` (Ruling P13), recebendo as linhas do `createLogHub` já mascaradas.
- Toda janela nova reusa a mesma função de endurecimento do incremento 1 (navegação, `window.open`, permissões e `will-attach-webview`). Se essa lógica estiver inline, extraia-a para uma função.

- [ ] **Passo 1: escrever os testes que falham.**
  - Unidade (`shell.test.js`): as três páginas têm a CSP exata, só scripts `app:` e nenhum `innerHTML` nos `.js` novos.
  - e2e (`servicos.spec.js`, mesmo `AIDLC_USER_DATA` "Área de Teste" do incremento 1):
    - a barra de status mostra "AI-DLC: só nesta máquina";
    - o atalho de Configurações abre a janela com 5 campos;
    - mudar `parallelApps` para 4 grava em `config.json`;
    - um `config.json` pré-gravado com `parallelApps: 99` abre a janela com o aviso de problema (**Foco 4**);
    - "Log" abre a janela de log com pelo menos uma linha do canal `app`;
    - uma mensagem `{ type: 'host', command: 'openPrefs' }` enviada pela barra **lateral** é ignorada (nenhuma janela nova).
  - Técnicas de e2e: registre `app.waitForEvent('window', { predicate })` antes de disparar a abertura; os stubs são feitos em `dialog.*` via `app.evaluate` (o `main.js` nunca desestrutura métodos de `dialog`).
  - Para a escolha de pasta, o e2e troca `dialog.showOpenDialog` por um stub via `app.evaluate`, que devolve uma pasta temporária. O status ganha a pasta; depois de apagar a pasta e voltar a focar a janela, aparece "pasta não encontrada" (**Foco 5**).
- [ ] **Passo 2:** os testes falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npm test` e `npm run e2e -w @aidlc/desktop` passam, sem regressão dos 17 do incremento 1. Tirar uma captura da janela com a barra de status e guardar no workspace do SDD.
- [ ] **Passo 5:** README: seções "Barra de status", "Log" e "Configurações". Commit `feat(desktop): barra de status, avisos, log, configurações e pasta de trabalho`.

### Task 5 (Tarefa 5): Monaco servido, empacotado e só para leitura (Electron)

**Implementador:** `electron-pro`, despachado como agente geral com a definição do usuário (`~/Downloads/electron-pro.md`) como instruções de papel (Ruling P6).

**Files:**
- Create: `packages/ui/shell/editor.html`, `packages/ui/shell/editor.js` (modo leitura), `apps/desktop/scripts/check-asar.js`
- Modify: `apps/desktop/src/app-protocol.js` (raiz `monaco`, Ruling P9), `apps/desktop/src/main.js`, `packages/ui/package.json` (dependência `monaco-editor` 0.58.0 exata), `apps/desktop/electron-builder.yml` (Ruling P14), `.github/workflows/ci.yml` (passo novo do asar nos dois sistemas), `apps/desktop/README.md`
- Test: `apps/desktop/test/app-protocol.test.js` e `apps/desktop/test/shell.test.js` (casos novos), `apps/desktop/e2e/servicos.spec.js`

**Interfaces:**
- Consumes: `ui.openDocument` (só `readOnly: true` nesta tarefa) e `ui.closeDocument`.
- Produces:
  - `resolveAppUrl(url, uiRoot, roots = {})`: `app://ui/monaco/vs/...` resolve dentro de `roots.monaco`, a pasta `min`.
  - `editor.html` com a CSP do Ruling P7. A página carrega `<script src="../monaco/vs/loader.js">`, depois `require.config({ paths: { vs: '../monaco/vs' }, 'vs/nls': { availableLanguages: { '*': 'pt-br' } } })` e `require(['vs/editor/editor.main'], …)`. O `editor.main` acrescenta o próprio CSS.
  - Uma janela por `docId`: `BaseWindow` de 1000×720 com o título do documento. Abrir de novo o mesmo `docId` foca a janela existente.
  - Mensagem principal → editor: `{ type: 'doc', docId, title, language, content, readOnly, lock }`. Editor → principal: `docReady`.

- [ ] **Passo 1: escrever os testes que falham.**
  - Unidade:
    - `app://ui/monaco/vs/loader.js` resolve dentro de `roots.monaco`;
    - `app://ui/monaco/../package.json`, `%2e%2e` e `..%2f` dão `null`;
    - os testes antigos de `resolveAppUrl` continuam valendo;
    - o `editor.html` tem exatamente a CSP do Ruling P7, e `'unsafe-inline'` só aparece no `style-src`.
  - e2e:
    - antes de abrir qualquer editor, registrar `web-contents-created` → `console-message` num array global via `app.evaluate`;
    - `openArtifactFile` de `dm-pix-200`/`ph-quality` abre uma janela `editor.html` só para leitura, sem os botões, com o texto da v1 (lido por `monaco.editor.getModels()`);
    - `artifact.open` (efeito `doc.open`) abre só para leitura;
    - nenhuma mensagem com "Content Security Policy" ou "Could not create web worker" (Ruling P8).
- [ ] **Passo 2:** os testes falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:**
  - `npm test` e `npm run e2e -w @aidlc/desktop` passam.
  - `CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist -w @aidlc/desktop` gera o `.dmg`, e `node apps/desktop/scripts/check-asar.js` passa.
  - O `.app` instalado passa no `--smoke`.
  - Anotar o tamanho do `.dmg` antes e depois.
- [ ] **Passo 5:** commit `feat(desktop): Monaco servido pelo app:// e visualizador de artefatos`.

### Task 6 (Tarefa 6): editar, publicar, conflito, fechar e sair (Electron)

**Implementador:** `electron-pro`, despachado como agente geral com a definição do usuário (`~/Downloads/electron-pro.md`) como instruções de papel (Ruling P6).

**Files:**
- Modify: `packages/ui/shell/editor.js`, `apps/desktop/src/main.js`, `packages/ui/media/sidebar.js` (só a condição do Ruling P15, se aprovada), `apps/desktop/README.md`
- Test: `apps/desktop/e2e/servicos.spec.js` (casos novos)

**Interfaces:**
- Consumes: `ui.showConflict`; `host.onDocument(docId, 'publish' | 'release', payload)` (Task 3).
- Mensagens:
  - Principal → editor: `{ type: 'conflict', docId, title, theirs, mine, message }`.
  - Editor → principal (`type: 'host'`): `docPublish` com `content`, `docRelease` com `dirty` e `docDirty` com `dirty`. O `docId` vem do registro (Ruling P11).

O que a Task faz:
- **Editável:**
  - mostra a faixa "Trava sua até HH:MM";
  - tem os botões "Publicar nova versão" (`Ctrl/Cmd+S` também publica, pelo Ruling P12) e "Liberar trava".
- **Conflito:** a mesma janela troca para `monaco.editor.createDiffEditor`, com a versão atual à esquerda, só leitura, e a edição da pessoa à direita, editável. A faixa mostra a mensagem, e "Publicar nova versão" publica o lado direito, já com a versão atual como base (**Foco 1**).
- **Fechar e sair:** como no Ruling P10 (**Foco 3**).
- **"Editar" na barra lateral:** a condição do Ruling P15, se o usuário aprovar.

- [ ] **Passo 1: escrever os testes que falham (e2e).**
  1. Com a Diego como pessoa atual (o teste manda `settings.save` com `currentMemberId: 'mb-diego'` pela barra lateral via `window.aidlc.post`), mandar `{ type: 'ui', command: 'editArtifact', demandId: 'dm-pix-200', phaseId: 'ph-quality' }`. Abre uma janela com o Monaco editável e a faixa "Trava sua até".
  2. Focar com um clique em `.monaco-editor .view-lines`, digitar e apertar `ControlOrMeta+S`. A janela fecha, a barra lateral recebe um estado com v2 e o painel mostra o toast "v2 publicada".
  3. **Foco 1:** editar de novo, publicar uma v3 por fora (`artifact.saveVersion` pela barra lateral) e publicar no editor. Aparece o diff com a versão atual à esquerda e o texto digitado à direita.
  4. **Foco 3:** editar, digitar e fechar via `app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().find((w) => w.getTitle().includes(t)).close())`.
     - Com o stub de `dialog.showMessageBox` respondendo `response: 1` ("Cancelar"), a janela continua aberta.
     - Com `response: 0` ("Descartar e liberar"), a janela fecha e a trava é liberada.
  5. Sair do app (`app.quit` via `evaluate`) com um editor sujo e o stub em "Cancelar": o app continua aberto.
  6. Se o Ruling P15 for aprovado, o botão "Editar com trava" aparece na barra lateral para a Diego em `ph-quality`.
  7. Continua sem "Content Security Policy" e sem "Could not create web worker" no console.
- [ ] **Passo 2:** os testes falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** `npm test` e `npm run e2e -w @aidlc/desktop` passam. Tirar uma captura do diff de conflito e guardar no workspace do SDD.
- [ ] **Passo 5:** README: seção "Editar artefatos", explicando a trava, a publicação e o conflito. Commit `feat(desktop): edição com trava, publicação, conflito e saída segura`.

## Fora deste incremento

- Arquivos no clone, `git checkout` antes de publicar e `vscode.diff` contra o arquivo (incremento 3, porta `files`).
- `openExternal` só para `https:` (incremento 3, junto com os links de PR).
- Pedir texto à pessoa (`showInputBox` das pausas) e conversa (incremento 4).
- Efeito real das 5 configurações (incremento 4).
- Painel de log com busca e exportação (depois, se pedirem).
