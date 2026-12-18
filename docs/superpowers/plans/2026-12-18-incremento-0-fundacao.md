# Incremento 0 (Fundação): plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIO: use superpowers:subagent-driven-development (ou superpowers:executing-plans) para executar este plano tarefa por tarefa. Os passos usam caixas (`- [ ]`) para acompanhamento.

**Objetivo:** criar o monorepo `aidlc-desktop` com o motor (`packages/engine`) e as telas (`packages/ui`) copiados literalmente da v2 0.14.4, com `npm test` verde (os mesmos 86 testes) e um CI do GitHub Actions para Windows e macOS, já com a forma que o Electron vai precisar no incremento 1.

**Arquitetura:** workspaces do npm na raiz (`packages/*`, `apps/*`). `packages/engine` recebe `src/` (com `core/` e `git/` dentro, para nenhum `require` mudar) e `test/` da v2. `packages/ui` recebe `media/`. `apps/desktop` nasce com um `package.json` que já declara `@aidlc/engine` e `@aidlc/ui` como dependências: o electron-builder só põe no instalador o que está em `dependencies`. Nenhum código novo de produto neste incremento.

**Stack:** Node 24 (local: v24.15.0; npm 11.12.1), JavaScript CommonJS, `node:test`, GitHub Actions. Nenhuma dependência npm externa.

**Spec:** `docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md` (seções 5, 6.1, 6.5, 6.7, 6.8, 8 e 10).

**Origem da cópia (somente leitura, nunca alterar):** caminho **absoluto**, porque o trabalho roda dentro de um worktree:
`V2="/Users/gustavohenriquedeoliveiragodinho/Claude Code/UI UX Pro Max skill installation/aidlc-workbench-figma"`.
Também não tocar em `../aidlc-workbench/` (v1, verificada por hash) nem em `../aidlc-workbench-intellij/`.

**Revisão de Electron:** o plano foi revisado pelo agente `electron-pro`, pensando no incremento 1. As recomendações dele estão incorporadas: dependências de `apps/desktop`, `files`, `.nvmrc`, `concurrency`/`timeout`/`shell: bash` no CI, `.gitattributes` desde o primeiro commit e o worktree no Passo 0.

## Restrições globais

- Interface e textos em pt-BR; dados de exemplo fictícios.
- Cópia **literal**: nenhum arquivo copiado é alterado, exceto o que um `Ruling:` deste plano autoriza.
- `src/extension.js` **não** é copiado (será extraído no incremento 2).
- Nada de tokens, chaves ou segredos em arquivo, log ou saída.
- Trabalho na branch `incremento-0-fundacao`, num worktree em `.worktrees/incremento-0`, nunca direto na `main`.
- Commits locais são esperados; **push nunca** sem pedido explícito do usuário. O CI só roda depois que o usuário fizer push.
- Sem módulos nativos (spec 6.5).
- Node: `.nvmrc` com `24`, usado pelo CI; `"engines": { "node": ">=22" }` (o `node --test` com glob precisa do Node 21+). A versão do Node do CI deve acompanhar a do Node embutido no Electron, o que será conferido no incremento 1.
- Ações do GitHub fixadas em `actions/checkout@v5` e `actions/setup-node@v5`. A atualização fica para o incremento 1.

## Rulings (decisões sobre a cópia)

- **Ruling R1: `chat.js` e `copilot.js` são copiados também.** O pedido era deixá-los de fora, mas três testes os carregam com um `vscode` falso (`Module._load`): `models-paths.test.js` carrega `../src/copilot`; `pr.test.js` e `samedir.test.js` carregam `../src/chat`. Sem eles, os 86 testes não passam. A solução mínima é copiar os dois **literalmente** para `packages/engine/src/`. Nenhum outro arquivo do motor depende deles (só `extension.js`, que não vem). Eles saem no incremento 4, junto com os testes que os usam, quando os provedores os substituírem. O `README.md` do pacote registra isso.
- **Ruling R2: uma linha de `tour.test.js` muda.** A linha 15 lê as telas em `path.join(__dirname, '..', 'media', f)`, ou seja, `packages/engine/media`, que não existe. Ela passa a ler `path.join(__dirname, '..', '..', 'ui', 'media', f)`. É a única linha alterada em toda a cópia.

(Os dois Rulings foram validados num rascunho em 2026-12-18: 86 de 86 testes passando, inclusive com `GIT_CONFIG_GLOBAL=/dev/null TZ=UTC LANG=en_US.UTF-8`.)

## Foco da revisão

Situações que o spec implica, que nenhum teste da v2 cobre, e que podem quebrar no primeiro push:

1. **Fim de linha no Windows:** o checkout do runner Windows converte para CRLF, e os testes que leem texto (como o `tour.test.js`, que lê as telas) podem falhar. Esperado: `.gitattributes` com `* text=auto eol=lf` desde o primeiro commit, e todos os arquivos de texto com LF no índice (Tarefas 1 e 3).
2. **Glob no `cmd.exe`:** no Windows, o npm roda os scripts no `cmd.exe`, que não expande `test/*.test.js`. Esperado: o padrão fica entre aspas no `package.json` e o próprio Node o expande nos dois sistemas (Tarefa 1, Passo 3; Tarefa 2, Passo 7).
3. **Runner sem identidade Git global:** os testes de Git fazem commits. Esperado: passam sem `user.name` e `user.email` globais. Prova local: `GIT_CONFIG_GLOBAL=/dev/null` (Tarefa 2).
4. **Fuso e idioma do runner (UTC, en-US):** esperado: os testes não dependem do fuso nem do idioma da máquina. Prova local: `TZ=UTC LANG=en_US.UTF-8` (Tarefa 2).
5. **Desvio da cópia literal:** esperado: o `diff -r` contra a v2 mostra só `extension.js` faltando e a linha do Ruling R2. Também nada do repositório aponta para `aidlc-workbench-figma` (Tarefas 1 e 2).

---

## Estrutura de arquivos

```text
aidlc-desktop/
  package.json            raiz: workspaces, script test, engines
  package-lock.json       gerado pelo npm install (sem dependências externas)
  .nvmrc                  24
  .gitattributes          * text=auto eol=lf (+ binários)
  .gitignore              já existe; ganha release/, test-results/, playwright-report/, *.log
  README.md               como rodar; o CI só roda após push
  .github/workflows/ci.yml
  packages/
    engine/
      package.json        @aidlc/engine, files: [src], test: node --test "test/*.test.js"
      README.md           origem da cópia, Rulings R1 e R2
      src/                cópia de V2/src sem extension.js (core/, git/ dentro)
      test/               cópia de V2/test (12 arquivos)
    ui/
      package.json        @aidlc/ui, files: [media]
      media/              cópia de V2/media
  apps/
    desktop/
      package.json        @aidlc/desktop, dependencies: @aidlc/engine, @aidlc/ui
```

---

### Passo 0: worktree

O commit inicial já existe na `main` (`4629172`, com o spec e o `.gitignore`).

- [ ] Commitar este plano na `main`: `git add docs/superpowers/plans && git commit -m "docs: plano do incremento 0"`.
- [ ] Criar o worktree: `git worktree add .worktrees/incremento-0 -b incremento-0-fundacao`. Todo o resto roda **dentro** de `.worktrees/incremento-0`.
- [ ] Conferir: `git -C .worktrees/incremento-0 branch --show-current` imprime `incremento-0-fundacao`.

### Task 1 (Tarefa 1): esqueleto do monorepo, fim de linha e pacote `ui`

**Arquivos:**
- Criar: `package.json`, `.nvmrc`, `.gitattributes`, `packages/engine/package.json`, `packages/ui/package.json`, `apps/desktop/package.json`
- Alterar: `.gitignore`
- Copiar: `V2/media/` → `packages/ui/media/`

**Interfaces:**
- Produz: os workspaces `@aidlc/engine`, `@aidlc/ui` e `@aidlc/desktop`; o script raiz `npm test`, que roda `npm test --workspaces --if-present`; `packages/ui/media/` com os arquivos que a Tarefa 2 lê (`sidebar.js`, `panel.js`, `ui.js`, `tour.js`); o link `node_modules/@aidlc/*`, que o incremento 1 usa a partir de `apps/desktop`.

- [ ] **Passo 1: confirmar que ainda não há o que testar.** Rodar `npm test` na raiz do worktree. Esperado: erro `ENOENT ... package.json`.
- [ ] **Passo 2: fim de linha e ignorados, antes de qualquer arquivo copiado.**
  - `.gitattributes`:
    ```text
    * text=auto eol=lf
    *.woff2 binary
    *.woff binary
    *.ttf binary
    *.png binary
    *.ico binary
    *.icns binary
    *.asar binary
    ```
  - `.gitignore`: acrescentar `release/`, `test-results/`, `playwright-report/` e `*.log`.
  - `.nvmrc`: `24`.
- [ ] **Passo 3: criar os `package.json`.** Todos com `"private": true`, `"version": "0.0.0"`, `"license": "UNLICENSED"`:
  - raiz: `"name": "aidlc-desktop"`, `"workspaces": ["packages/*", "apps/*"]`, `"engines": { "node": ">=22" }`, `"scripts": { "test": "npm test --workspaces --if-present" }`;
  - `packages/engine`: `"name": "@aidlc/engine"`, `"main": "src/engine.js"`, `"files": ["src"]`, `"scripts": { "test": "node --test \"test/*.test.js\"" }` (padrão entre aspas: quem expande é o Node, igual nos dois sistemas). Sem `exports`, para não bloquear os `require('@aidlc/engine/src/...')` do incremento 1;
  - `packages/ui`: `"name": "@aidlc/ui"`, `"files": ["media"]`, sem `scripts`;
  - `apps/desktop`: `"name": "@aidlc/desktop"`, `"dependencies": { "@aidlc/engine": "0.0.0", "@aidlc/ui": "0.0.0" }`, sem `main` e sem `scripts` (o incremento 1 acrescenta o `main`, o Electron e o electron-builder).
- [ ] **Passo 4: copiar as telas.** `rsync -a --exclude .DS_Store "$V2/media/" packages/ui/media/`.
- [ ] **Passo 5: verificar a cópia.** `diff -r -x .DS_Store "$V2/media" packages/ui/media`. Esperado: nenhuma saída.
- [ ] **Passo 6: gerar o lockfile.** `npm install`. Esperado: `package-lock.json` criado, `node_modules/@aidlc/{engine,ui,desktop}` como links, "found 0 vulnerabilities" e nenhum pacote externo.
- [ ] **Passo 7: rodar `npm test`.** Esperado: o workspace `@aidlc/engine` falha porque `test/` ainda não existe (é o "teste falhando" da Tarefa 2); `ui` e `desktop` são pulados.
- [ ] **Passo 8: provar o LF.** `git add -A && git ls-files --eol | grep -v "i/lf\|i/-text\|i/none"`. Esperado: nenhuma saída.
- [ ] **Passo 9: commit.** `git commit -m "chore: monorepo com workspaces e pacote ui copiado da v2 0.14.4"`.

### Task 2 (Tarefa 2): pacote `engine` copiado e os 86 testes verdes

**Arquivos:**
- Copiar: `V2/src/` (sem `extension.js`) → `packages/engine/src/`; `V2/test/` → `packages/engine/test/`
- Alterar (Ruling R2): `packages/engine/test/tour.test.js`, linha 15
- Criar: `packages/engine/README.md`

**Interfaces:**
- Consome: `packages/ui/media/*.js` (Tarefa 1); o script `test` de `@aidlc/engine` (Tarefa 1).
- Produz: `require('@aidlc/engine')` → `src/engine.js` (exporta `Engine`); o mesmo caminho interno da v2 para tudo (`src/core/*`, `src/git/repo`, `src/pipeline`, `src/tour`…), que o incremento 1 vai usar.

- [ ] **Passo 1: copiar os testes primeiro.** `rsync -a --exclude .DS_Store "$V2/test/" packages/engine/test/`.
- [ ] **Passo 2: ver os testes falharem.** `npm test`. Esperado: FAIL com `Cannot find module '../src/...'`.
- [ ] **Passo 3: copiar o código (Ruling R1 incluído).** `rsync -a --exclude .DS_Store --exclude extension.js "$V2/src/" packages/engine/src/`.
- [ ] **Passo 4: rodar e ver só o `tour.test.js` falhar.** `npm test`. Esperado: falhas apenas em `tour.test.js`, com `ENOENT` em `packages/engine/media/...`. Se falhar qualquer outro arquivo, pare e investigue com superpowers:systematic-debugging antes de alterar algo: a cópia deveria bastar.
- [ ] **Passo 5: aplicar o Ruling R2.** Em `test/tour.test.js`, linha 15, trocar `path.join(__dirname, '..', 'media', f)` por `path.join(__dirname, '..', '..', 'ui', 'media', f)`. Nada mais.
- [ ] **Passo 6: rodar a suíte inteira.** `npm test`. Esperado: `ℹ tests 86`, `ℹ pass 86`, `ℹ fail 0`.
- [ ] **Passo 7: provas do Foco da revisão (itens 2, 3 e 4).** Rodar, dentro de `packages/engine`:
  - `node --test "test/*.test.js"`;
  - `GIT_CONFIG_GLOBAL=/dev/null npm test`;
  - `TZ=UTC LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 npm test`.

  Esperado nos três: `ℹ pass 86`, `ℹ fail 0`. Se algum falhar, isso é um bug real que o CI vai encontrar: registre no `README.md` do pacote e corrija da forma mínima, com um novo `Ruling:` neste plano, antes de seguir.
- [ ] **Passo 8: provas da cópia literal (Foco da revisão, item 5).**
  - `diff -r -x .DS_Store "$V2/src" packages/engine/src`. Esperado: só `Only in .../src: extension.js`.
  - `diff -r -x .DS_Store "$V2/test" packages/engine/test`. Esperado: só a linha 15 de `tour.test.js`.
  - `grep -rn "aidlc-workbench-figma" packages apps package.json`. Esperado: nenhuma saída, a não ser o `README.md` do pacote, que cita a origem.
- [ ] **Passo 9: escrever o `packages/engine/README.md`.** Em pt-BR, curto: origem (v2 0.14.4, cópia literal em 2026-12-18); o que ficou de fora (`extension.js`, para o incremento 2); os Rulings R1 e R2; e `npm test` como forma de rodar.
- [ ] **Passo 10: commit.** `git add packages/engine && git commit -m "feat(engine): motor e testes copiados literalmente da v2 0.14.4 (86 testes)"`.

### Task 3 (Tarefa 3): CI para Windows e macOS e README (implementador: `electron-pro`)

Esta tarefa fica com o agente `electron-pro`, porque o workflow é a base dos jobs `e2e` e `instaladores` do incremento 1.

**Arquivos:**
- Criar: `.github/workflows/ci.yml`, `README.md`

**Interfaces:**
- Consome: `.nvmrc`, `npm ci` e `npm test` na raiz (Tarefas 1 e 2).
- Produz: o workflow `CI`, com o job `testes` (nome estável) em matriz `os: [windows-latest, macos-latest]`. O incremento 1 acrescenta os jobs `e2e` e `instaladores`, ambos com `needs: testes`.

- [ ] **Passo 1: criar `.github/workflows/ci.yml`.** Requisitos:
  - `name: CI`; gatilhos `push` (todas as branches) e `pull_request`;
  - `permissions: contents: read`; nenhum segredo usado;
  - `concurrency: { group: ci-${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: true }`;
  - job `testes`: `timeout-minutes: 15`, `strategy.fail-fast: false`, `matrix.os: [windows-latest, macos-latest]`, `runs-on: ${{ matrix.os }}`, `defaults.run.shell: bash` (o Windows roda os mesmos comandos que o macOS);
  - passos: `actions/checkout@v5`; `actions/setup-node@v5` com `node-version-file: .nvmrc`, **sem** `cache: npm` (não há dependências para guardar em cache; ele volta no incremento 1); `npm ci`; `npm test`.
- [ ] **Passo 2: conferir a estrutura do YAML sem baixar nada.** Uma leitura com `node -e` que confira, no texto do arquivo, a presença de `windows-latest`, `macos-latest`, `node-version-file: .nvmrc`, `npm ci`, `npm test`, `shell: bash` e `cancel-in-progress: true`, e a ausência de tabulações. Esperado: `ok`. (Isso não valida o workflow de verdade: ele só roda no GitHub, depois do push do usuário.)
- [ ] **Passo 3: simular o CI localmente no macOS.** `rm -rf node_modules && npm ci && npm test`. Esperado: `ℹ pass 86`, `ℹ fail 0`.
- [ ] **Passo 4: escrever o `README.md` da raiz.** Em pt-BR:
  - o que é o projeto (link para o spec) e a estrutura dos pacotes;
  - `npm ci` e `npm test`;
  - um aviso claro de que **o CI (Windows e macOS) só roda depois que o usuário fizer push** para o repositório privado, e de que o Windows não foi verificado localmente;
  - que a versão do Node do CI (`.nvmrc`) deve acompanhar a do Node embutido no Electron (conferência no incremento 1);
  - que caminhos com espaço já são cobertos localmente, mas caminhos com acento ficam para um teste do incremento 1.
- [ ] **Passo 5: commit.** `git add .github README.md && git commit -m "ci: matriz Windows + macOS com os testes do motor"`.

---

## Fora deste incremento (anotado pelo electron-pro para o incremento 1)

- Electron (versão fixada, sem `^`) e electron-builder em `devDependencies` de `apps/desktop`; conferir `process.versions.node` do Electron contra o `.nvmrc`.
- Conferir com `asar list` que `@aidlc/*` entraram como diretórios reais e que `test/` ficou de fora.
- Servir `media/` via `app://`, resolvendo o caminho com `require.resolve('@aidlc/ui/package.json')`.
- Jobs `e2e` (Playwright) e `instaladores` (o `.dmg` universal no macOS); `cache: npm` de volta; revisar as versões das ações.
- Teste com caminho que tenha espaço e acento (por exemplo, `Área de Teste`).
- Extração da `extension.js` para `src/host/`: incremento 2. Remoção de `chat.js` e `copilot.js` (Ruling R1): incremento 4.
