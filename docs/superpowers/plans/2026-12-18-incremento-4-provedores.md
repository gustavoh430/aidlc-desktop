# Incremento 4 — Provedores de execução: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** as fases rodam de verdade no app, com o provedor que a pessoa escolher (Copilot SDK, Claude ou uma CLI), com escolha do modelo, cancelamento, pausas e confirmação de comandos, e a conversa de discovery com o PO numa janela do próprio app.

**Architecture:** um pacote novo `packages/providers` implementa a interface `Provider` da spec (6.4) e um adaptador `asLlm(provider)` que entrega à pipeline exatamente a interface `llm` de hoje (`pickModel`, `stream(model, messages, onChars, isCanceled, timeoutMs, tools)`). A orquestração da execução real (`runPipeline`, `commandRunner`, pausas da `extension.js` da v2) é **extraída** para `packages/engine/src/host/run-service.js`, com portas para o que era VS Code. O desktop liga o provedor escolhido em Configurações, abre janelas para a pausa e para a conversa, e usa o canal de log `execucao` que já existe.

**Tech Stack:** Node 22 CommonJS; Electron 45.8.2; `@anthropic-ai/sdk` (versão estável mais recente na data); `@microsoft/copilot-sdk` (antes `@github/copilot-sdk`; versão estável mais recente); `node:test`; Playwright `_electron`.

**Spec:** `docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md` (seções 6.2, 6.3, 6.4, 6.5, 6.7, 8 e 10).

## Global Constraints

- Interface única do provedor (spec 6.4): `Provider { id, label, available(): Promise<{ ok, motivo? }>, pickModel(preferencia): Promise<{ name }>, stream(model, messages, onChars, { signal }): Promise<string> }`.
- Modo modelo (spec 6.4): "devolve texto, e o motor aplica blocos, compila e corrige, exatamente como hoje". O modo agente fica para depois.
- `pipeline.js` sem mudar a interface `llm` (spec 8, incremento 4). `packages/engine/src/core/**`, `pipeline.js`, `multiapp.js`, `codebase.js` e `delivery.js` não mudam.
- "Agentes externos só pelos caminhos oficiais (SDKs, CLIs, MCP)" (spec 3). Nada de fluxo interno de token do Copilot (spec 2, antiobjetivos).
- Claude (spec 10.3): "O app nunca recebe nem guarda a chave em arquivo aberto". Credencial = `ant auth login` (perfil do Console) ou `ANTHROPIC_API_KEY`, resolvidos pelo próprio SDK. O app nunca lê, mostra, registra nem grava a chave.
- "Nunca pedir, receber, gravar ou mostrar tokens ou chaves" (regra do usuário). Token do GitHub só no processo principal (incremento 3).
- "Módulos nativos: Nenhum (nada de `keytar` ou `better-sqlite3`). Eles quebram o build universal do macOS" (spec 6.5). O `.dmg` continua universal.
- "Processos filhos com `shell: true` só no Windows, por causa de `.cmd` e `.bat`" (spec 6.5).
- Interface em pt-BR; dados de exemplo fictícios. Telas montadas só com DOM e `textContent`; CSP estrita; sem `innerHTML`.
- IPC: um canal, validando quem envia, aceitando só ações conhecidas (spec 6.7). Janela nova só pelas rotas do app (`app://`), navegação bloqueada.
- Modelo padrão do provedor Claude: `claude-opus-5-5` (pensamento adaptativo; não mandar `thinking: disabled`, que dá 400 nesse modelo).
- Testes não acessam a rede nem SDK real: cada provedor recebe a fábrica do cliente por injeção; o e2e usa o provedor falso (`AIDLC_E2E_PROVIDER=falso`, só com `!app.isPackaged`).
- Commits em pt-BR, estilo convencional, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push.

## Decisões a confirmar com o usuário antes de executar

- **D1 — Downloads.** A autorização da spec (10.5) cita npm, Electron, electron-builder e Playwright. Este incremento precisa de `@anthropic-ai/sdk` e `@microsoft/copilot-sdk`. Recomendado: autorizar os dois.
- **D2 — Runtime do Copilot.** O SDK traz um runtime nativo por plataforma (`@microsoft/copilot-sdk-<plataforma>`, carregado no processo por padrão). Isso fere a regra "nenhum módulo nativo" e o `.dmg` universal. Recomendado **(a)**: o app empacota só o JavaScript do SDK e usa o runtime da **Copilot CLI instalada pela pessoa** (`RuntimeConnection.forSpawnedStdio({ path })`, processo filho por stdio), achado no `PATH` como o Git. Sem a CLI, o provedor diz como instalar. Alternativa (b): empacotar o runtime e trocar o `.dmg` universal por dois (x64 e arm64).
- **D3 — `utilityProcess`.** A spec 6.2 põe cada execução num `utilityProcess`. A execução precisa de muitas portas do principal (pausa, confirmação de comando, Git, aplicar no workspace). Recomendado: neste incremento a execução fica no principal, assíncrona e cancelável; o que pode travar já roda fora dele (runtime do Copilot e CLI são processos filhos; Claude é HTTP). O `utilityProcess` volta no incremento 6, se ainda fizer falta.
- **D4 — CLI.** A documentação da CLI do Cursor não pôde ser lida (as páginas redirecionam para outro produto). Recomendado: um provedor CLI genérico, com um comando editável em Configurações e predefinições (Cursor, Codex, Copilot CLI) que a pessoa confere; o prompt vai pelo stdin.

## Review Focus

1. **Cancelar no meio** (do texto em streaming, de uma leitura de código ou de um comando): a execução para em até 2 s, a fase volta a pronta (a regra do motor) e não sobra processo filho (CLI e runtime do Copilot), inclusive no Windows (`taskkill /T`).
2. **Provedor sem login, sem assinatura ou sem créditos:** mensagem em pt-BR com o que fazer (`ant auth login`, instalar ou entrar na Copilot CLI, comprar créditos). A fase fica "Falhou" com o motivo, sem exceção no principal.
3. **Modelo da configuração que o provedor não tem** (ex.: `gpt-4.1` com Claude): usa o automático do provedor e registra a troca no log da execução; nunca falha só por isso.
4. **Segredos:** chave, token ou credencial nunca aparecem em log, argv, `state.json`, `config.json` ou mensagem para a tela; o prompt da CLI vai pelo stdin (também evita o limite de argv do Windows).
5. **Sem rede ou tempo esgotado:** "tempo esgotado esperando o modelo (N s)" ou erro de rede explicado; a pausa aberta é liberada ao cancelar; a janela de pausa fechada sem decisão pergunta de novo, como na v2.

---

## Estrutura de arquivos

```text
packages/providers/                ← novo workspace @aidlc/providers
  package.json
  src/index.js        createProvider(id, deps), PROVIDERS, asLlm, rankModels, isAutoName
  src/llm.js          asLlm(provider): adapta para a interface llm da pipeline
  src/tool-rounds.js  limites de leitura compartilhados (MAX_TOOL_ROUNDS, TOOL_BUDGET)
  src/fake.js         provedor falso (testes, prévia e e2e)
  src/claude.js       @anthropic-ai/sdk
  src/copilot.js      @microsoft/copilot-sdk + Copilot CLI da pessoa
  src/cli.js          comando externo, prompt pelo stdin
  test/*.test.js
packages/engine/src/host/run-service.js        execução real (extraída da extension.js)
packages/engine/src/host/discovery-service.js  conversa de discovery (extraída do chat.js)
packages/engine/src/host/settings.js           + provider, cliCommand
packages/ui/shell/pause.{html,js}              decisão da pausa
packages/ui/shell/chat.{html,js}               conversa de discovery
apps/desktop/src/providers.js                  monta o provedor escolhido (portas reais)
apps/desktop/src/host.js, main.js              ligações
```

---

### Task 1: Pacote de provedores, provedor falso e adaptador para a pipeline

**Files:**
- Create: `packages/providers/package.json` (`"name": "@aidlc/providers"`, `"test": "node --test \"test/*.test.js\""`), `src/index.js`, `src/llm.js`, `src/tool-rounds.js`, `src/fake.js`
- Create: `packages/providers/test/llm.test.js`, `test/fake.test.js`
- Modify: `apps/desktop/package.json` (dependência `"@aidlc/providers": "0.0.0"`)

**Interfaces:**
- Produces:
  - `asLlm(provider, { onFallback? }) → { pickModel(family): Promise<model>, stream(model, messages, onChars, isCanceled, timeoutMs, tools): Promise<string>, label(model): string }`. Converte `isCanceled` (consultado a cada 300 ms) e `timeoutMs` (padrão 180000) num `AbortSignal`; erro por tempo vira `Error('tempo esgotado esperando o modelo (N s)')`, por cancelamento `Error('cancelada')`, os textos que a pipeline já reconhece.
  - `provider.stream(model, messages, onChars, { signal, tools }) → Promise<string>`: `messages` é `string[]` (cada item é uma fala do usuário, como hoje); `tools` = `{ defs: [{ name, description, inputSchema }], invoke(name, input) → string|Promise<string>, onCall?, onResult? }`.
  - `provider.listModels() → Promise<Array<{ id, name }>>`; `provider.complete(model, prompt, { signal }) → Promise<string>` (sem ferramentas; usado pela conversa).
  - `runToolRounds({ call(round, last) → Promise<{ text, calls: [{ id, name, input }] }>, tools, onChars })`: o laço comum com `MAX_TOOL_ROUNDS = 16` e `TOOL_BUDGET = 300 * 1024` caracteres, os mesmos de `packages/engine/src/copilot.js`, inclusive a mensagem "Limite de leituras do repositório atingido. Escreva agora a resposta final com o que já leu." e o corte "… (limite de leitura atingido)"; `executar_comando` não conta no orçamento; chamadas em sequência.
  - `rankModels(models)` e `isAutoName(v)`: as mesmas regras de `packages/engine/src/copilot.js` (que não pode ser importado: exige `vscode`).
  - `createFakeProvider({ script? })`: `id: 'falso'`, `label: 'Simulado'`; `available()` → `{ ok: true }`; responde a cada mensagem com o texto do roteiro ou, sem roteiro, com um artefato mínimo que passa nas seções obrigatórias (usar o mesmo esqueleto do modo simulado do motor); chama uma ferramenta quando o roteiro pede; respeita o `signal`.

- [ ] **Step 1: testes que falham** em `test/llm.test.js`:
  - `asLlm: cancelar pelo isCanceled aborta o stream em até 500 ms e lança "cancelada"`
  - `asLlm: tempo esgotado lança "tempo esgotado esperando o modelo (1 s)"` (timeoutMs 1000, provedor que nunca responde)
  - `asLlm: pickModel("gpt-4.1") num provedor sem esse modelo devolve o automático e chama onFallback uma vez` (Review Focus 3)
  - `runToolRounds: chama a ferramenta, devolve o resultado ao modelo e para no texto final; passa do orçamento e corta com o aviso`
  - `runToolRounds: executar_comando não conta no orçamento e as chamadas rodam em sequência`
  - em `test/fake.test.js`: `falso: sem roteiro gera um artefato que a pipeline aceita` — rodar `pipeline.runPhase(asLlm(createFakeProvider()), state, …)` com o estado de exemplo (`buildFixture`) numa fase sem código e conferir `r.content` não vazio e sem erro de seções.
- [ ] **Step 2:** `npm test -w @aidlc/providers` → FAIL (módulos não existem).
- [ ] **Step 3:** implementar os quatro arquivos com as assinaturas acima.
- [ ] **Step 4:** `npm test -w @aidlc/providers` → PASS; `npm test` na raiz continua verde.
- [ ] **Step 5: Commit** `feat(providers): pacote de provedores, provedor falso e adaptador para a pipeline`.

---

### Task 2: Provedor Claude

**Files:**
- Create: `packages/providers/src/claude.js`, `test/claude.test.js`
- Modify: `packages/providers/package.json` (dependência `@anthropic-ai/sdk`, versão exata estável), `src/index.js` (registrar `claude`)

**Interfaces:**
- Consumes: `runToolRounds`, `isAutoName` (Task 1).
- Produces: `createClaudeProvider({ makeClient = () => new Anthropic(), log })` → `Provider` com `id: 'claude'`, `label: 'Claude'`.
  - `makeClient()` sem argumentos: o SDK resolve a credencial sozinho (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, perfil do `ant auth login`). O provedor nunca lê essas variáveis nem arquivos de credencial.
  - `stream`: `client.messages.stream({ model, max_tokens: 64000, messages, tools? })`; texto por `stream.on('text', …)`; `await stream.finalMessage()`; com `stop_reason === 'tool_use'`, executa as ferramentas pelo `runToolRounds` e devolve **todos** os `tool_result` numa única mensagem do usuário, anexando antes o `content` inteiro da resposta (blocos de pensamento incluídos, sem alterar). `stop_reason === 'refusal'` vira `Error('o modelo recusou o pedido')`. Ferramentas: `{ name, description, input_schema: def.inputSchema }`. O `signal` chama `stream.abort()`.
  - Falha do modelo em `claude-opus-5-5` por recusa: enviar `fallbacks: "default"` com o beta `server-side-fallback-2026-07-01` (endpoint `client.beta.messages.stream`) — padrão do SDK para esse modelo.
  - `pickModel(pref)`: automático ou modelo ausente → `claude-opus-5-5`; nome presente em `listModels()` → ele.
  - `listModels()`: `client.models.list()` → `{ id, name: display_name }`.
  - `available()`: uma chamada a `models.list` (não cobra tokens). Erros, com classes do SDK (sem comparar texto, exceto o de créditos, que chega como 400):
    - `Anthropic.AuthenticationError` → `{ ok: false, motivo: 'Claude: entre com "ant auth login" (conta do Console) ou defina ANTHROPIC_API_KEY antes de abrir o app.' }`
    - 400 com "credit balance" → `'Claude: a organização do Console está sem créditos.'`
    - `Anthropic.APIConnectionError` → `'Claude: sem conexão com a API.'`
- [ ] **Step 1: testes que falham** (cliente falso injetado, sem rede):
  - `claude: stream junta os deltas, chama onChars e devolve o texto`
  - `claude: tool_use executa a ferramenta e devolve o tool_result com o mesmo id, numa só mensagem, preservando os blocos de pensamento`
  - `claude: abortar o signal chama stream.abort e lança "cancelada"` (Review Focus 1)
  - `claude: available traduz AuthenticationError, créditos e conexão nos textos exatos` (Review Focus 2)
  - `claude: pickModel("auto") e pickModel("gpt-4.1") dão claude-opus-5-5; pickModel de um id listado dá ele` (Review Focus 3)
  - `claude: nada de chave em log` — `log` recebe só modelo e tamanhos; nenhuma linha contém `sk-ant` nem o valor de `process.env.ANTHROPIC_API_KEY` definido no teste (Review Focus 4).
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar → PASS.
- [ ] **Step 5: Commit** `feat(providers): provedor Claude com ferramentas, cancelamento e mensagens de credencial`.

---

### Task 3: Provedor Copilot SDK

**Files:**
- Create: `packages/providers/src/copilot.js`, `test/copilot.test.js`
- Modify: `packages/providers/package.json` (dependência `@microsoft/copilot-sdk`), `src/index.js`

**Interfaces:**
- Consumes: `runToolRounds` não se aplica (o SDK roda o laço das ferramentas); `rankModels`, `isAutoName` (Task 1).
- Produces: `createCopilotProvider({ sdk = require('@microsoft/copilot-sdk'), findCli, env, log })` → `Provider` `id: 'copilot'`, `label: 'GitHub Copilot'`.
  - D2(a): `findCli()` devolve o caminho do executável `copilot` (`COPILOT_CLI_PATH`, senão o `PATH`, com `copilot.exe`/`.cmd` no Windows; reaproveitar a busca de `apps/desktop/src/git-check.js` `resolveGit`, generalizada para receber o nome). Sem CLI → `available()` = `{ ok: false, motivo: 'GitHub Copilot: instale a Copilot CLI (npm install -g @github/copilot) e entre com "copilot login".' }` (conferir no README do SDK o nome do pacote da CLI e o comando de login na hora de implementar; o texto final vai no teste).
  - Cliente único e preguiçoso: `new sdk.CopilotClient({ mode: 'empty', runtime: sdk.RuntimeConnection.forSpawnedStdio({ path, env }), github: { useLoggedInUser: true }, observability: { logLevel: 'error' } })` e `await client.start()`; `env` inclui `COPILOT_TELEMETRY_DISABLED=true` e o `PATH` já mesclado do shell de login. `mode: 'empty'` porque não queremos as ferramentas do agente (conferir nos tipos do pacote que `empty` existe e não traz ferramentas; se não, usar `coding-agent` com `tools.availableTools: []`).
  - `stream`: uma sessão por chamada, `createSession({ model: model.id, systemMessage: { mode: 'replace', content: <primeira mensagem> }, tools: { definitions: tools ? tools.defs.map(defineTool) : [], availableTools: [] }, events: { streaming: true }, permissions: { onRequest: () => negar } })`; texto pelos eventos `assistant.message_delta` (`deltaContent`); fim em `session.idle`; ferramenta via `defineTool(name, { description, parameters: inputSchema, handler })` com o `handler` chamando `tools.invoke` e respeitando o orçamento de `tool-rounds.js`; `signal` → `session.abort()`; sempre `session.disconnect()` no fim. As mensagens restantes vão concatenadas em `send({ prompt })`.
  - Nenhum token passa pelo app: `useLoggedInUser: true` usa a credencial da própria Copilot CLI (ou do `gh`). O token do login do GitHub do incremento 3 **não** é repassado neste incremento.
  - `listModels()` → `client.listModels()` → `{ id, name: id }`; `pickModel` usa `rankModels`.
  - `available()`: CLI achada, cliente inicia e `listModels()` responde. Sem assinatura ou sem login → `'GitHub Copilot: a conta da Copilot CLI não tem acesso ao Copilot. Entre com "copilot login" usando uma conta com assinatura.'`
  - `dispose()`: `client.stop()`; chamado ao sair do app e ao trocar de provedor.
- [ ] **Step 1: testes que falham** com um `sdk` falso (objeto com `CopilotClient`, `RuntimeConnection`, `defineTool` que gravam as chamadas):
  - `copilot: sem a CLI, available explica como instalar e não cria cliente`
  - `copilot: stream usa availableTools [] e só as ferramentas da fase; junta os deltas até session.idle`
  - `copilot: abortar chama session.abort e sempre desconecta a sessão` (Review Focus 1)
  - `copilot: o handler da ferramenta chama tools.invoke e respeita o orçamento de leitura`
  - `copilot: o env do runtime tem COPILOT_TELEMETRY_DISABLED e nenhum GITHUB_TOKEN/GH_TOKEN herdado vai em log` (Review Focus 4)
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(providers): provedor GitHub Copilot pelo SDK, com o runtime da Copilot CLI da pessoa`.

---

### Task 4: Provedor CLI

**Files:**
- Create: `packages/providers/src/cli.js`, `test/cli.test.js`, `test/fixtures/fake-agent.js` (um "agente" em Node que lê o stdin e responde)
- Modify: `src/index.js`

**Interfaces:**
- Produces: `createCliProvider({ command, cwdFor, spawn = child_process.spawn, platform = process.platform, log })` → `Provider` `id: 'cli'`, `label: 'CLI: <primeira palavra do comando>'`.
  - `command`: texto da configuração `cliCommand` (Task 5), com `{modelo}` opcional, trocado pelo modelo escolhido. Partido em argumentos respeitando aspas; nunca recebe o prompt.
  - `CLI_PRESETS = { cursor: 'cursor-agent -p --output-format text --model {modelo}', codex: 'codex exec --model {modelo} -', 'copilot-cli': 'copilot -p - --model {modelo}' }` — ponto de partida editável; o teste fixa só que existem e contêm `{modelo}`. A tela mostra "confira as opções na ajuda da sua CLI".
  - `stream`: junta as mensagens com uma linha em branco, escreve no stdin e fecha; stdout em UTF-8 vai para `onChars`; código ≠ 0 → `Error('a CLI terminou com código N: <última linha do stderr, até 300 caracteres>')`. `shell: true` só no Windows (spec 6.5). `cwd`: `cwdFor()` (a raiz do código da fase quando houver; senão uma pasta temporária vazia).
  - Ferramentas: a CLI lê a pasta sozinha; `tools` é ignorado e o log da execução registra "o provedor CLI não usa as ferramentas do app; a CLI lê a pasta da aplicação por conta própria".
  - Cancelar: `SIGTERM`, e após 2 s `SIGKILL`; no Windows `taskkill /PID <pid> /T /F` (via o `spawn` injetado).
  - `available()`: o executável (primeira palavra) existe no `PATH` → `{ ok: true }`; senão `{ ok: false, motivo: 'CLI: o comando "<nome>" não foi encontrado. Confira o caminho em Configurações.' }`.
  - `listModels()` → `[]`; `pickModel(pref)` → `{ id: isAutoName(pref) ? '' : pref, name: pref || 'padrão da CLI' }` (vazio tira `--model {modelo}` do comando).
- [ ] **Step 1: testes que falham** usando `fake-agent.js` (chamado via `process.execPath`, sem rede):
  - `cli: o prompt vai pelo stdin, nunca no argv; a saída volta inteira e em UTF-8 (acentos)` (Review Focus 4)
  - `cli: código 3 vira erro com a última linha do stderr`
  - `cli: cancelar mata o processo em até 2 s e não deixa filho vivo` (Review Focus 1; no win32, conferir a chamada a `taskkill /T` pelo `spawn` falso)
  - `cli: modelo automático remove "--model {modelo}"; modelo dado entra no lugar`
  - `cli: comando inexistente → available com o texto exato`
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(providers): provedor CLI com prompt pelo stdin e cancelamento que mata a árvore`.

---

### Task 5: Configurações — provedor, comando da CLI e lista de modelos

**Files:**
- Modify: `packages/engine/src/host/settings.js`, `packages/engine/test/host-basico.test.js` (os testes de `normalizeSettings` e `validateSetting`), `packages/ui/shell/prefs.js`, `apps/desktop/test/shell.test.js` ("monta 5 campos" passa a 7)

**Interfaces:**
- Produces, em `SETTINGS`:
  - `provider: { type: 'enum', default: 'copilot', values: ['copilot', 'claude', 'cli'], label: 'Provedor de IA', description: 'Quem executa as fases e a conversa: GitHub Copilot (Copilot CLI instalada e logada), Claude (ant auth login ou ANTHROPIC_API_KEY) ou uma CLI (comando abaixo).' }`
  - `cliCommand: { type: 'string', default: CLI_PRESETS.cursor, min: 1, max: 300, label: 'Comando da CLI', description: 'Usado com o provedor "cli". O prompt vai pela entrada padrão; {modelo} é trocado pelo modelo escolhido. Confira as opções na ajuda da sua CLI.' }`
  - A descrição de `model` passa a citar os três provedores; `runInChat` muda o rótulo para "Abrir o log da execução" e a descrição para "Ao executar uma fase, abrir a janela de log no canal da execução, com cada passo, leitura e comando." (o comportamento é a Task 7).
  - Prefs: o campo `model` ganha um `<datalist>` preenchido pelo comando novo `listModels` (resposta `{ type: 'models', models: [{ id, name }] }`), pedido ao abrir e ao mudar o provedor; falha → lista vazia, sem erro.
- [ ] **Step 1: testes que falham:** `normalizeSettings: provider inválido volta a copilot com o problema`; `cliCommand vazio é inválido`; `prefs.js: monta 7 campos; o datalist de modelos vem só por mensagem "models" e é montado com textContent`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** `npm test` PASS.
- [ ] **Step 5: Commit** `feat(settings): escolha do provedor, comando da CLI e lista de modelos`.

---

### Task 6: Serviço de execução (extraído da `extension.js`)

**Files:**
- Create: `packages/engine/src/host/run-service.js`, `packages/engine/test/host-run.test.js`
- Modify: `packages/engine/src/host/index.js` (exportar), `packages/engine/src/host/ports.js` (portas novas no `checkPorts`)

**Interfaces:**
- Consumes: `asLlm`, um `Provider` (Tasks 1–4), `delivery-service.resolveApp(repo, inst)` e `codeRoot()` (incremento 3), `workspace.applyToWorkspace`, `multiapp.runPerApp`, `pipeline.runPhase`/`buildSteps`, `codebase`, `build.shellCommand`.
- Produces: `createRunService({ engine, getProvider, settings, ui, log, git, delivery, platform, exec })` → `{ run(state, demandId, phaseId, hooks): Promise<result>, decidePause(id, action, note), pendingPauses(): Array<{ id, label, name, applied }>, realRuns(): boolean }`.
  - `run` é a `runPipeline` da v2 (linhas 254–360 de `aidlc-workbench-figma/src/extension.js`), com estas trocas: `copilot` → `asLlm(getProvider())` (com `onFallback` registrando a troca de modelo); `runLog` → `log('execucao', linha)`; `emit` → `ui.runEvent(ev)` (mesma forma de evento da v2: `plan`, `step`, `text`, `tool`, `stepDone`, `note`, `applied`, `pause`, `command`, `app`, `done`, `error`); `vscode.workspace.getConfiguration` → `settings.get`; o aviso final de falha → `ui.notify('warning', texto, { label: 'Ver o log completo', command: 'openFailureLog', demandId, phaseId })` (fora do modo cancelado).
  - `commandRunner(root, label, lg, ev)` como na v2, com `ui.confirmCommand({ label, command, root }) → Promise<boolean>` no lugar do aviso modal; `exec(build.shellCommand(cmd, platform), { cwd: root, timeout: 15 * 60 * 1000, maxBuffer: 10 * 1024 * 1024 })`.
  - Pausa como na v2, com `ui.askPause({ id, label, name, applied }) → void` no lugar de `askPause` e `decidePause` público; cancelar a execução rejeita a pausa com `cancelada` e chama `ui.closePause(id)`.
  - `realRuns()` = `settings.get('copilotGeneration') !== false`. Provedor indisponível → `run` rejeita com `Error(motivo)` de `available()` (a fase fica "Falhou" com o motivo; Review Focus 2). `available()` é guardado por 60 s.
- [ ] **Step 1: testes que falham** (provedor falso com roteiro; estado de exemplo; Git em pasta temporária com acento):
  - `run: fase sem código gera o artefato com o provedor falso e registra os passos no canal execucao`
  - `run: provedor indisponível rejeita com o motivo e não chama stream` (Review Focus 2)
  - `run: comando recusado na confirmação não executa e o modelo recebe "A pessoa não autorizou"`
  - `run: pausa → decidePause("redo", "nota") roda o passo de novo com a nota; "stop" encerra; cancelar rejeita e fecha a pausa` (Review Focus 5)
  - `run: modelo da configuração que o provedor não tem → usa o automático e registra a troca` (Review Focus 3)
  - `run: falha mostra o aviso com "Ver o log completo" e o log da falha vai em e.log`
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS e `npm test` verde.
- [ ] **Step 5: Commit** `feat(engine): serviço de execução real com provedor, comandos confirmados e pausas`.

---

### Task 7: Desktop — provedor ligado, janela de pausa e log da execução

**Files:**
- Create: `apps/desktop/src/providers.js`, `packages/ui/shell/pause.html`, `pause.js`, `apps/desktop/test/providers.test.js`, `apps/desktop/e2e/execucao.spec.js`
- Modify: `apps/desktop/src/host.js` (`pipeline: runService.run`, `realRuns: runService.realRuns`), `apps/desktop/src/main.js` (portas `confirmCommand`, `askPause`, `closePause`, `runEvent`; comando `listModels`; `dispose` do provedor no `before-quit`), `apps/desktop/src/app-protocol.js` (rotas `pause.html`), `apps/desktop/test/shell.test.js`, `apps/desktop/check-asar.js` e seu teste

**Interfaces:**
- Consumes: Tasks 1–6.
- Produces:
  - `createProviderRegistry({ settings, env, findCli, log, e2e })` → `{ current(): Provider, dispose() }`: cria o provedor do `settings.provider` na primeira chamada e o recria quando a configuração muda (descartando o anterior). `e2e === 'falso'` (só com `!app.isPackaged && process.env.AIDLC_E2E_PROVIDER === 'falso'`) → provedor falso. O `require` dos SDKs é preguiçoso (só ao criar aquele provedor).
  - `confirmCommand` → `dialog.showMessageBox` modal com botões `Executar` / `Cancelar`, título "AI-DLC · <label> quer executar um comando na pasta da aplicação." e detalhe "Comando: …\nPasta: …\n\nO comando foi declarado na definição da skill/agente (chave "comandos"). Ele roda com as permissões do seu usuário." (texto da v2).
  - `askPause` → abre `pause.html` (uma janela por pausa), que pede `pauseReady` e recebe `{ type: 'pause', id, label, name, applied }`; botões `Continuar`, `Refazer com nota` (exige texto no campo), `Parar` mandam `pauseDecide { id, action, note }`; fechar a janela sem decidir reabre a mesma pausa (como a v2).
  - `runEvent` → linhas no canal `execucao`; com `runInChat` ligado, o primeiro evento `plan` de cada execução abre a janela de log no canal `execucao`.
  - CSP da `pause.html` igual à de `prefs.html`; sem `innerHTML`.
- [ ] **Step 1: testes que falham:**
  - unidade: `registry: troca de provedor descarta o anterior; e2e=falso só fora do pacote`; `pause.js: monta com textContent e manda só pauseReady/pauseDecide`; `página pause: CSP exata`
  - e2e (`AIDLC_E2E_PROVIDER=falso`): `executar uma fase gera o artefato pelo provedor falso e o log da execução abre no canal execucao`; `cancelar durante o passo volta a fase a pronta em até 2 s`; `pausa: Refazer com nota sem texto não envia; Continuar segue`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** `npm test` e `npm run e2e -w @aidlc/desktop` PASS.
- [ ] **Step 5: Commit** `feat(desktop): fases com o provedor escolhido, janela de pausa e log da execução`.

---

### Task 8: Conversa de discovery na janela do app

**Files:**
- Create: `packages/engine/src/host/discovery-service.js`, `packages/engine/test/host-discovery.test.js`, `packages/ui/shell/chat.html`, `chat.js`, `apps/desktop/e2e/conversa.spec.js`
- Modify: `apps/desktop/src/host.js` (`openChat` sai de `ADIADOS`), `apps/desktop/src/main.js` (janela `chat`), `packages/ui/media/sidebar.js` (rótulo "Conversar no chat @aidlc" → "Conversar com o agente", nas duas ocorrências), `apps/desktop/test/shell.test.js`

**Interfaces:**
- Consumes: `asLlm(provider).pickModel` e `provider.complete` (Task 1); `act` do host.
- Produces: `createDiscoveryService({ engine, act, getProvider, log })` → `{ open(demandKey): view, send(demandId, text): view, complete(demandId): result, reopen(demandId): view }`, onde `view = { demandKey, title, messages: [{ role: 'po'|'agent', text }], status, canComplete, error? }`.
  - Lógica do `discovery()` e do `nextQuestion()` de `packages/engine/src/chat.js` (linhas 178–273), sem o `stream` do VS Code: mesmas ações do motor (`discovery.answer`, `discovery.ask`, `discovery.complete`, `discovery.reopen`), mesma regra de permissão (`perm.check(state, def, 'execute')`), mesmo prompt e o roteiro como reserva se o provedor falhar.
  - `openChat { query }`: tira a chave de `@aidlc /discovery <CHAVE>` (a tela continua mandando esse formato) e abre a janela `chat.html` daquela demanda; uma janela por demanda.
  - `chat.html`: lista das mensagens, campo de texto, `Enviar`, `Concluir conversa` (habilitado com `canComplete`) e, concluída, `Gerar <artefato>` (manda `phase.run` pelo canal comum). Comandos: `chatReady`, `chatSend { text }`, `chatComplete`, `chatReopen`.
- [ ] **Step 1: testes que falham:**
  - `discovery: primeira abertura pergunta o item 1 do roteiro; resposta do PO é registrada e vem a próxima pergunta do provedor`
  - `discovery: provedor falhando usa o roteiro` (Review Focus 2)
  - `discovery: quem não é executor recebe o motivo e nada é gravado`
  - `discovery: "concluir" com respostas suficientes conclui e libera Gerar`
  - `página chat: CSP exata, sem innerHTML, só comandos chat*`
  - e2e: `Conversar com o agente abre a janela, a pergunta aparece, responder grava no estado`
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(desktop): conversa de discovery com o PO numa janela do app`.

---

### Task 9: Empacotamento, CI e documentação

**Files:**
- Modify: `apps/desktop/electron-builder.yml` (incluir `@aidlc/providers`; D2(a): excluir `node_modules/@microsoft/copilot-sdk-*` do pacote), `apps/desktop/check-asar.js` e teste (exige `providers/src/index.js`, `claude.js`, `copilot.js`, `cli.js`; recusa qualquer `copilot-sdk-<plataforma>` e qualquer `.node`), `.github/workflows/ci.yml` (`min=` = total real), `README.md` (seção "Provedores de IA": como entrar em cada um — `ant auth login` primeiro e chave de API depois; `copilot login`; a CLI e o comando)
- [ ] **Step 1: teste que falha:** `check-asar: pacote com copilot-sdk-darwin-arm64 ou um .node é erro; sem providers/src/claude.js é erro`.
- [ ] **Step 2:** FAIL. **Step 3:** implementar. **Step 4:** `npm test`, `npm run e2e -w @aidlc/desktop` e `npm run dist -w @aidlc/desktop` + `node apps/desktop/check-asar.js` passam.
- [ ] **Step 5: Commit** `build(desktop): provedores no pacote, sem runtime nativo do Copilot; CI e README`.
