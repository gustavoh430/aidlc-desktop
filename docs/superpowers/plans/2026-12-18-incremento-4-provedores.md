# Incremento 4 — Provedores de execução: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** as fases rodam de verdade no app, com o provedor que a pessoa escolher (Copilot SDK, Claude ou uma CLI), com escolha do modelo, cancelamento, pausas e confirmação de comandos, e a conversa de discovery com o PO numa janela do próprio app.

**Architecture:**
- **Provedores.** Um pacote novo, `packages/providers`, sem nenhuma importação do motor, implementa a interface `Provider` da spec (6.4). O adaptador `asLlm(provider)` entrega à pipeline exatamente a interface `llm` de hoje.
- **Execução.** A orquestração da execução real (`runPipeline`, `commandRunner` e as pausas da `extension.js` da v2) é **extraída** para `packages/engine/src/host/run-service.js`, com portas onde antes havia a API do VS Code. O `asLlm` e o provedor chegam por injeção.
- **Desktop.** Liga o provedor escolhido em Configurações, abre janelas para a pausa e para a conversa (no padrão de registro de janelas dos editores) e usa o canal de log `execucao`, que já existe.

**Tech Stack:** Node 22 CommonJS; Electron 45.8.2; `@anthropic-ai/sdk`; `@microsoft/copilot-sdk` (antes `@github/copilot-sdk`); `node:test`; Playwright `_electron`. Versões exatas: a estável mais recente na data, gravada no `package.json`.

**Spec:** `docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md` (seções 6.2, 6.3, 6.4, 6.5, 6.7, 8 e 10).

## Global Constraints

- Interface única do provedor (spec 6.4): `Provider { id, label, available(): Promise<{ ok, motivo? }>, pickModel(preferencia): Promise<{ name }>, stream(model, messages, onChars, { signal }): Promise<string> }`.
- Modo modelo (spec 6.4): o provedor "devolve texto, e o motor aplica blocos, compila e corrige, exatamente como hoje". Nenhum provedor edita arquivos nem roda comandos por conta própria; o modo agente fica para depois.
- `pipeline.js` sem mudar a interface `llm` (spec 8). Não mudam: `packages/engine/src/core/**`, `pipeline.js`, `multiapp.js`, `codebase.js`, `delivery.js` e `workspace.js`.
- Agentes externos só pelos caminhos oficiais (spec 3). Nada do fluxo interno de token do Copilot (spec 2).
- Claude (spec 10.3): "O app nunca recebe nem guarda a chave em arquivo aberto". O SDK resolve a credencial sozinho (`ant auth login` ou `ANTHROPIC_API_KEY`); o app nunca lê, mostra, registra nem grava a chave.
- Regra do usuário: "Nunca pedir, receber, gravar ou mostrar tokens ou chaves". O token do GitHub fica só no processo principal (incremento 3).
- "Módulos nativos: Nenhum" (spec 6.5). O `.dmg` continua universal.
- `shell: true` só no Windows (spec 6.5). Nesse caso, todo argumento vindo de dado (o modelo) é validado e colocado entre aspas.
- pt-BR. Telas montadas só com DOM e `textContent`; CSP igual à de `prefs.html`; sem `innerHTML`.
- IPC (spec 6.7): cada página tem a sua lista em `COMANDOS`. Ids e chaves vêm do registro da janela (Ruling P11), nunca da mensagem.
- Modelo padrão do Claude: `claude-opus-5-5`. Nunca mandar `thinking` nem `tool_choice` forçado (os dois dão 400).
- Testes sem rede e sem SDK real: as fábricas dos clientes chegam por injeção. O e2e usa o provedor falso, ligado por `AIDLC_E2E_PROVIDER=falso` e só com `!app.isPackaged`.
- Commits em pt-BR, estilo convencional, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push.

## Decisões (confirmadas pelo usuário em 2026-12-18: D1 autorizado, D2(a), D3, D4, D5(a))

- **D1 — Downloads.** A autorização da spec (10.5) cita npm, Electron, electron-builder e Playwright. Este incremento precisa de `@anthropic-ai/sdk` e `@microsoft/copilot-sdk`.
  - Recomendado: autorizar os dois.
- **D2 — Runtime do Copilot.** O SDK traz um runtime nativo por plataforma (`@microsoft/copilot-sdk-<plataforma>`), carregado dentro do processo por padrão. Isso fere a regra "nenhum módulo nativo" e o `.dmg` universal.
  - Recomendado (a): o app empacota só o JavaScript do SDK e usa o runtime da **Copilot CLI instalada pela pessoa**, como processo filho por stdio.
  - Custo de (a): a pessoa precisa ter a CLI. No Windows, ela costuma ser um atalho `.cmd` do npm, que o SDK talvez não consiga iniciar. A Task 3 começa com uma verificação curta que confirma ou derruba (a) antes de qualquer código.
  - Alternativa (b): empacotar o runtime e trocar o `.dmg` universal por dois (x64 e arm64).
- **D3 — `utilityProcess`.** A spec 6.2 põe cada execução num `utilityProcess`. A execução, porém, depende de muitas portas do processo principal: pausa, confirmação de comando, Git, aplicar no workspace.
  - Recomendado: neste incremento, a execução fica no principal, assíncrona e cancelável. Já rodam fora dele o runtime do Copilot e a CLI (processos filhos) e o Claude (HTTP).
  - Custo: as leituras do código (`codebase.tree` e `ler_arquivo`) são síncronas e rodam no principal. Em repositórios grandes, a interface pode engasgar durante a execução. O `utilityProcess` volta no incremento 6.
- **D4 — CLI.** A documentação da CLI do Cursor não pôde ser lida: as páginas redirecionam para outro produto.
  - Recomendado: um provedor CLI genérico, com um comando editável em Configurações e predefinições (Cursor, Codex, Copilot CLI).
  - Cada predefinição precisa fixar o modo **somente leitura, sem ferramentas** da CLI, porque uma CLI agêntica pode editar arquivos sozinha (modo agente). As opções exatas são conferidas no `--help` de cada CLI na hora de implementar. Se uma CLI não tiver modo só leitura, a predefinição dela sai.
- **D5 — Login do Copilot.**
  - Recomendado (a): usar a credencial da própria Copilot CLI (`copilot login`), sem o token do app.
  - Alternativa (b): repassar ao SDK o token do login do GitHub feito no app (incremento 3), só no processo principal. Assim, uma só entrada basta. Mas o Client ID do app ainda está vazio, e não há confirmação de que um token de OAuth App de terceiros acessa o Copilot.
- **Mudança de comportamento.** Hoje, com "Geração com IA" ligada (o padrão), as fases são simuladas no app. Depois deste incremento, elas rodam de verdade e, sem provedor disponível, falham com o motivo e a dica "ou desligue Geração com IA em Configurações".

## Review Focus

1. **Cancelar no meio** (do texto em streaming, de uma leitura, de um comando ou da confirmação de um comando): a execução para em até 2 s, a fase volta a pronta e não sobra processo filho daquela execução, inclusive no Windows (`taskkill /T /F`). O runtime do Copilot, que é compartilhado entre execuções, só para no `dispose()`.
2. **Provedor sem login, sem assinatura ou sem créditos:** mensagem em pt-BR com o que fazer. A fase fica "Falhou" com o motivo, sem exceção no principal.
3. **Modelo da configuração ou do agente que o provedor não tem:** usa o automático do provedor e registra a troca no log da execução.
4. **Segredos e injeção:** chave, token ou credencial nunca aparecem em log, argv, `state.json`, `config.json` ou mensagem para a tela. O prompt da CLI vai pelo stdin. Um nome de modelo com caracteres de shell nunca vira comando.
5. **Sem rede ou tempo esgotado:** mensagem clara. A pausa aberta é liberada ao cancelar. A janela de pausa fechada sem decisão volta, como na v2.

---

## Estrutura de arquivos

```text
packages/providers/                ← novo workspace @aidlc/providers (não importa o motor)
  src/index.js        createProvider(id, deps), CLI_PRESETS, asLlm, rankModels, isAutoName
  src/llm.js          asLlm(provider)
  src/tool-rounds.js  laço e limites de leitura
  src/fake.js         provedor falso
  src/claude.js       @anthropic-ai/sdk
  src/copilot.js      @microsoft/copilot-sdk + Copilot CLI da pessoa
  src/cli.js          comando externo, prompt pelo stdin
  src/which.js        acha um executável no PATH (PATHEXT no Windows)
packages/engine/src/host/run-service.js        execução real (extraída da extension.js)
packages/engine/src/host/discovery-service.js  conversa de discovery (extraída do chat.js)
packages/engine/src/host/settings.js           + provider, cliCommand
packages/ui/shell/pause.{html,js}, chat.{html,js}
apps/desktop/src/providers.js                  registro do provedor ativo
apps/desktop/src/host.js, main.js              ligações
```

---

### Task 1: Pacote de provedores, provedor falso e adaptador para a pipeline

**Files:**
- Create: `packages/providers/package.json` (`"name": "@aidlc/providers"`, script `test`: `node --test "test/*.test.js"`, sem dependência do motor). Create também `src/index.js`, `src/llm.js`, `src/tool-rounds.js`, `src/fake.js`, `src/which.js`, `test/llm.test.js`, `test/fake.test.js` e `test/which.test.js`.
- Create: `apps/desktop/test/fake-pipeline.test.js`. O desktop depende dos dois pacotes, então é ali que o falso e a pipeline se encontram.
- Modify: `apps/desktop/package.json` (dependência `"@aidlc/providers": "0.0.0"`).

**Interfaces (Produces):**
- **`asLlm(provider, { onFallback? })`**
  - Devolve `{ pickModel(family), stream(model, messages, onChars, isCanceled, timeoutMs, tools), label(model) }`.
  - Consulta `isCanceled` a cada 300 ms e converte isso, mais o `timeoutMs` (padrão 180000), num `AbortSignal`.
  - Por tempo esgotado, lança `Error('tempo esgotado esperando o modelo (N s)')`. Por cancelamento, `Error('cancelada')`.
  - `pickModel(family)`: se o nome não existe em `listModels()` (e a lista não está vazia), usa o automático e chama `onFallback(pedido, escolhido)`.
- **`provider.stream(model, messages, onChars, { signal, tools })`**
  - `messages` é `string[]`, como a pipeline manda hoje.
  - `tools = { defs: [{ name, description, inputSchema }], invoke, onCall?, onResult? }`.
- **Demais métodos do provedor:** `provider.listModels() → Promise<Array<{ id, name }>>`, `provider.complete(model, prompt, { signal })` (sem ferramentas) e `provider.dispose?()`.
- **`runToolRounds({ call(round, last) → Promise<{ text, calls: [{ id, name, input }] }>, push(text, calls, results), tools, onChars })`**
  - Limites `MAX_TOOL_ROUNDS = 16` e `TOOL_BUDGET = 300 * 1024`, os mesmos de `packages/engine/src/copilot.js`.
  - Mesmos textos: "Limite de leituras do repositório atingido. Escreva agora a resposta final com o que já leu." e "… (limite de leitura atingido)".
  - `executar_comando` fica fora do orçamento. As chamadas rodam em sequência.
  - Exporta também `budgetGuard()`, que o Copilot usa dentro dos handlers.
- **`rankModels(models)` e `isAutoName(v)`:** as regras de `packages/engine/src/copilot.js`, copiadas porque aquele arquivo exige `vscode`. Essa é a única duplicação aceita neste pacote.
- **`which(name, { platform, env })`**
  - Procura no `PATH` do `env`. No Windows, tenta cada extensão do `PATHEXT`; tira aspas das entradas; devolve o caminho e a extensão.
  - Generaliza o `resolveGit` de `apps/desktop/src/git-check.js`, que passa a usá-lo.
- **`createFakeProvider({ script? })`**
  - `id: 'falso'`, `label: 'Simulado'`, sempre disponível.
  - Com roteiro, responde o texto dele e chama a ferramenta pedida.
  - Sem roteiro, monta um artefato com os títulos `## ` listados no próprio prompt (seção "Formato de saída" da pipeline) e responde também à mensagem de reparo das seções.
  - Respeita o `signal`.

- [ ] **Step 1: testes que falham.**
  - `asLlm: cancelar pelo isCanceled aborta em até 500 ms e lança "cancelada"`
  - `asLlm: tempo esgotado lança "tempo esgotado esperando o modelo (1 s)"`
  - `asLlm: modelo que o provedor não lista → automático e onFallback uma vez`
  - `runToolRounds: chama a ferramenta, devolve o resultado e para no texto final; passa do orçamento e corta com o aviso`
  - `runToolRounds: executar_comando fora do orçamento; chamadas em sequência`
  - `which: no win32 acha copilot.cmd pelo PATHEXT e tira aspas do PATH`
  - Em `apps/desktop/test/fake-pipeline.test.js`: `falso + pipeline: a fase Discovery do estado de exemplo (buildFixture) gera um artefato sem erro de seções`.
- [ ] **Step 2:** rodar `npm test -w @aidlc/providers` e `npm test -w @aidlc/desktop` → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** rodar `npm test` → PASS (o teste do `resolveGit` continua passando).
- [ ] **Step 5: Commit** `feat(providers): pacote de provedores, provedor falso e adaptador para a pipeline`.

---

### Task 2: Provedor Claude

**Files:** Create `packages/providers/src/claude.js` e `test/claude.test.js`. Modify `package.json` (adicionar `@anthropic-ai/sdk`) e `src/index.js`.

**Interfaces:**
- **Consumes:** `runToolRounds` e `isAutoName`.
- **Produces:** `createClaudeProvider({ makeClient, fetch, platform, log })`, com `id: 'claude'` e `label: 'Claude'`.
- **Cliente:** `makeClient` tem como padrão `() => new Anthropic({ fetch })`. No desktop, o `fetch` passado é o `net.fetch` do Electron, para valer o proxy da empresa. Sem chave nos argumentos: o SDK resolve a credencial.
- **Requisição:** `client.beta.messages.stream({ model, max_tokens: 64000, system: messages[0], messages: [o resto como falas do usuário], tools?, output_config: { effort: 'high' } })`.
  - `betas: ['server-side-fallback-2026-07-01']` e `fallbacks: 'default'` vão só para estes modelos: `claude-opus-5-5`, `claude-opus-5`, `claude-fable-5-1`, `claude-fable-5-2` e `claude-sonnet-5-5`.
  - Nunca mandar `thinking` nem `tool_choice`.
- **Streaming:** texto por `stream.on('text')`; a resposta completa por `await stream.finalMessage()`.
- **`stop_reason`:**
  - `tool_use`: anexar o `content` inteiro da resposta, sem alterar (o pensamento vai junto), e mandar **todos** os `tool_result` numa só mensagem do usuário.
  - `refusal`: `Error('o modelo recusou o pedido')`.
  - `max_tokens`: `Error('a resposta passou do limite de tamanho do modelo')`.
- **Ferramentas:** cada uma vira `{ name, description, input_schema }`. O `signal` chama `stream.abort()`.
- **Modelos:**
  - `pickModel`: automático ou ausente → `claude-opus-5-5`.
  - `listModels`: `client.models.list()` → `{ id, name: display_name }`.
- **`available()`:** faz um `models.list`. Erros, identificados pelas classes do SDK:
  - `AuthenticationError`:
    - `'Claude: entre com "ant auth login" (conta do Console). Uma chave em ANTHROPIC_API_KEY só vale se o app for aberto pelo terminal.'` no darwin;
    - `'Claude: entre com "ant auth login" (conta do Console) ou defina ANTHROPIC_API_KEY.'` nos demais.
  - Status 400 com "credit balance" na mensagem: `'Claude: a organização do Console está sem créditos.'`
  - `APIConnectionError`: `'Claude: sem conexão com a API.'`

- [ ] **Step 1: testes que falham** (cliente falso injetado).
  - `claude: junta os deltas e devolve o texto; a primeira mensagem vai em system`
  - `claude: tool_use → tool_result com o mesmo id numa só mensagem, preservando o pensamento`
  - `claude: fallbacks só nos modelos da lista; sem thinking nem tool_choice`
  - `claude: abortar chama stream.abort e lança "cancelada"`
  - `claude: max_tokens e refusal viram os erros exatos`
  - `claude: available com os textos exatos (darwin e win32)`
  - `claude: pickModel auto/ausente → claude-opus-5-5`
  - `claude: nenhuma linha de log contém sk-ant nem o valor de ANTHROPIC_API_KEY definido no teste`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar → PASS.
- [ ] **Step 5: Commit** `feat(providers): provedor Claude com ferramentas, cancelamento e mensagens de credencial`.

---

### Task 3: Provedor Copilot SDK

**Files:** Create `packages/providers/src/copilot.js`, `test/copilot.test.js` e `test/copilot-contract.test.js`. Modify `package.json` (adicionar `@microsoft/copilot-sdk`), `src/index.js` e a seção "Verificação do SDK" deste plano.

- [ ] **Step 0: verificação do SDK (sem código do app).** Instalar o pacote e ler os `.d.ts`. Registrar neste plano, numa seção "Verificação do SDK":
  1. se é CJS ou ESM, e se `require()` funciona no Node do Electron 45;
  2. se `require()` funciona **sem** os pacotes `copilot-sdk-<plataforma>` (teste com `npm install --omit=optional` numa pasta temporária) — é a premissa de D2(a);
  3. as assinaturas reais de `CopilotClient`, `RuntimeConnection.forSpawnedStdio`, `createSession`, `defineTool`, dos eventos e de `listModels`;
  4. o que `mode: 'empty'` e `tools.availableTools` fazem de fato: se `availableTools` é uma lista de permitidos, ela precisa conter os nomes das ferramentas da fase;
  5. o nome do pacote da Copilot CLI, o comando de login e se `forSpawnedStdio` aceita `args` (para iniciar um `.cmd` do npm como `node <pacote>/index.js`).

  Se o item 2 falhar, parar e voltar ao usuário com a alternativa D2(b).

**Interfaces (Produces):** `createCopilotProvider({ sdk, findCli, env, token, log })`, com `id: 'copilot'` e `label: 'GitHub Copilot'`. As assinaturas abaixo são o ponto de partida; vale o que o Step 0 encontrar, e as diferenças vão para o plano.
- **`findCli()`:**
  - Procura em `COPILOT_CLI_PATH`; senão, usa `which('copilot')`.
  - No Windows, `.exe` tem prioridade. Um `.cmd` do npm é resolvido para `node <pacote>` (se o Step 0 confirmar `args`); se não der, `available()` explica.
  - Sem CLI: `{ ok: false, motivo: 'GitHub Copilot: instale a Copilot CLI (<pacote do Step 0>) e entre com "<login do Step 0>".' }`.
- **Cliente:**
  - Único e criado na primeira chamada, com `runtime: forSpawnedStdio({ path, env })`.
  - O `env` leva o `PATH` mesclado e `COPILOT_TELEMETRY_DISABLED=true`, e não leva `GITHUB_TOKEN`, `GH_TOKEN` nem `COPILOT_GITHUB_TOKEN` herdados.
  - `github: { useLoggedInUser: true }` (D5a), ou `{ useLoggedInUser: false, token }` se o usuário escolher D5b.
- **Uma sessão por `stream`:**
  - Sem as ferramentas do agente: só as da fase (`defineTool` sobre `tools.defs`).
  - Toda permissão pedida pelo runtime é negada. Streaming ligado.
  - O texto vem do evento de delta e o fim, de `session.idle`. O `signal` chama `session.abort()`; `disconnect()` roda sempre.
  - Dentro do handler, `budgetGuard()` corta a leitura. Passado o limite, o handler devolve o texto cortado mais "Escreva agora a resposta final com o que já leu."
  - As mensagens: a primeira vai em `systemMessage` com `mode: 'replace'` e as demais, juntas, em `send`.
- **Modelos e disponibilidade:**
  - `listModels()` vem de `client.listModels()`; `pickModel` usa `rankModels`.
  - `available()`: a CLI foi achada, o cliente inicia e `listModels()` responde. Sem acesso: `'GitHub Copilot: a conta da Copilot CLI não tem acesso ao Copilot. Entre com uma conta com assinatura.'`
- **`dispose()`:** `client.stop()`.

- [ ] **Step 1: testes que falham.**
  - `copilot-contract: o pacote instalado exporta CopilotClient, RuntimeConnection.forSpawnedStdio e defineTool` (sem rede e sem iniciar nada).
  - Com um `sdk` falso que segue as assinaturas do Step 0:
    - `sem CLI → motivo exato, nenhum cliente criado`
    - `stream só com as ferramentas da fase; deltas até session.idle`
    - `abortar → session.abort e disconnect sempre`
    - `handler da ferramenta chama tools.invoke e corta pelo orçamento com a instrução final`
    - `env do runtime sem tokens herdados e com telemetria desligada`
    - `dispose para o cliente; uma segunda execução depois do dispose cria outro`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar → PASS.
- [ ] **Step 5: Commit** `feat(providers): provedor GitHub Copilot pelo SDK, com o runtime da Copilot CLI da pessoa`.

---

## Verificação do SDK (Task 3, Step 0)

Feita em 2026-12-18 com `@microsoft/copilot-sdk@2.0.16` (a `latest` do npm; gravada exata em `packages/providers/package.json`). Nada foi iniciado contra a rede, a Copilot CLI não foi instalada e não houve login.

**Resultado: D2(a) é viável.** O SDK é carregado e usado sem o pacote nativo da plataforma, com o runtime da Copilot CLI da pessoa como processo filho por stdio.

1. **CJS ou ESM.** O pacote é `"type": "module"`, mas o `exports` tem a condição `require` (`dist/cjs/index.js`). `require('@microsoft/copilot-sdk')` funciona no Node local (24.15) e no Node do Electron 45.8.2 (`ELECTRON_RUN_AS_NODE=1`, Node 24.24.0): `CopilotClient`, `RuntimeConnection.forSpawnedStdio` e `defineTool` são funções. `engines`: `^20.19.0 || >=22.12.0`.
2. **Sem os pacotes de plataforma.** Numa pasta temporária, `npm install --omit=optional` instala só `@microsoft/copilot-sdk`, `koffi` (só o JavaScript), `zod`, `lossless-json` e `vscode-jsonrpc`. O `require()` funciona, `new CopilotClient({ runtime: forSpawnedStdio({ path }) })` funciona, e `start()` com caminho inexistente falha com "Copilot CLI not found at …" (com `/usr/bin/false`, "CLI server exited with code 1"). Nenhum `.node` nem `koffi` entra no `require.cache`: o `koffi` (FFI nativo) só é carregado por `import()` dinâmico no modo `forInProcess`, e o pacote nativo só é procurado quando não há `path`.
   - **Para a Task 9:** além de `@microsoft/copilot-sdk-*` (264 MB no darwin-arm64), o pacote do app precisa excluir `@koromix/koffi-*` (traz um `.node`). O `koffi` em si pode ficar (só JS).
3. **Assinaturas reais** (diferem do ponto de partida do plano):
   - `new CopilotClient(options)`: `mode: 'empty' | 'coding-agent'` é **obrigatório**; `runtime`, `github: { useLoggedInUser?, token?, clientId? }`, `observability`. Métodos: `start()`, `stop(): Promise<Error[]>`, `forceStop()`, `createSession(config)`, `listModels(): Promise<Model[]>` (com cache), `getAuthStatus(): Promise<{ isAuthenticated, authType?, login?, statusMessage? }>`.
   - `RuntimeConnection.forSpawnedStdio({ path?, args?, env?, workingDirectory?, baseDirectory? })`. `env` **substitui** o ambiente herdado (o SDK só tira `NODE_DEBUG` e acrescenta as variáveis dele). Sem `path`, usa `COPILOT_CLI_PATH` do `env`; sem os dois, procura o runtime empacotado (o pacote nativo).
   - O SDK inicia o filho com `spawn(path, [...args, '--headless', '--no-auto-update', '--stdio', ...])`, sem `shell`. Se `path` termina em `.js`, usa `spawn(process.execPath, [path, ...])` — no Electron, `process.execPath` é o próprio Electron, então o provedor nunca passa um `.js` como `path`.
   - `createSession(config)`: as opções são **aninhadas**: `model`, `systemMessage: { mode: 'replace', content }`, `tools: { definitions, availableTools, excludedTools, manageScheduleEnabled }`, `permissions: { onRequest }`, `events: { streaming, onEvent }`, `github: { telemetryEnabled }`, `instructions`, `skills`, `hooks`, `git`, `state`, `agents`, `mcp`, `enableConfigDiscovery` (padrão `false`).
   - `CopilotSession`: `send({ prompt }) → Promise<messageId>` (volta quando o pedido é aceito), `on(handler) → unsubscribe`, `abort()`, `disconnect()`.
   - `defineTool(name, { description, parameters (JSON Schema ou Zod), handler(args, invocation), skipPermission, ... })` devolve `{ name, ...config }`. O retorno do handler pode ser string.
   - Eventos (`{ type, data, agentId? }`): `assistant.message_delta` (`data.deltaContent`, `data.messageId`, só com `events.streaming: true`), `assistant.message` (`data.content`), `session.idle` (`data.aborted?`), `session.error` (`data.errorType`: authentication, authorization, quota, rate_limit…; `data.message`). Eventos com `agentId` vêm de subagentes.
   - `Model`: `{ id, name, capabilities: { limits: { max_prompt_tokens?, max_context_window_tokens? } }, policy?: { state: 'enabled' | 'disabled' | 'unconfigured' } }`.
   - Permissão negada: o handler devolve `{ kind: 'reject', feedback? }`. Ferramentas próprias também pedem permissão (tipo `custom-tool`) se não tiverem `skipPermission: true`.
4. **`mode: 'empty'` e `availableTools`:**
   - `availableTools` é uma **lista de permitidos**: só as ferramentas que casam ficam disponíveis (aceita `custom:<nome>`, `builtin:<nome>`, `mcp:<nome>` ou o nome puro; `'*'` sozinho é recusado). Lista vazia = nenhuma ferramenta. Então a lista tem os nomes das ferramentas da fase, como `custom:<nome>`, para nunca casar com uma ferramenta embutida.
   - `mode: 'empty'` exige `baseDirectory` (vira `COPILOT_HOME` do filho) e `availableTools` em toda sessão, e põe `COPILOT_DISABLE_KEYTAR=1` no filho. Com isso a CLI não acha o login da pessoa (fica no chaveiro do sistema e em `~/.copilot`), o que derruba D5(a).
   - **Decisão desta tarefa:** `mode: 'coding-agent'`, com as mesmas travas que o `empty` aplicaria, passadas explicitamente na sessão: `availableTools` só com as da fase, `systemMessage` em `replace`, toda permissão recusada, `enableConfigDiscovery: false`, `instructions: { skipCustomInstructions: true, onDemandDiscovery: false }`, `skills: { enabled: false }`, `hooks: { enableRepositoryHooks: false }`, `git: { enableHostGitOperations: false, coauthorEnabled: false }`, `state: { memory: { enabled: false }, enableCrossSessionStore: false }`, `agents: { localDiscoveryOnly: true }`, `mcp: { oauthTokenStorage: 'in-memory' }`, `tools.manageScheduleEnabled: false` e `github.telemetryEnabled: false`.
   - Custo: em `coding-agent` o SDK põe `COPILOT_RUNTIME_PROCESS_FILE_LOGGING=1` no filho (a CLI grava log em `~/.copilot/logs`, como já faz quando a pessoa a usa), e o filho escreve o stderr dele no stderr do app com o prefixo `[CLI subprocess]`.
   - Não existe `COPILOT_TELEMETRY_DISABLED` no SDK; o provedor põe a variável no `env` (pedido do plano) e desliga a telemetria de fato com `github.telemetryEnabled: false` em cada sessão.
5. **Copilot CLI:**
   - Pacote `@github/copilot` (1.0.129, a mesma versão que o SDK 2.0.16 declara em `COPILOT_CLI_VERSION`); `bin: { copilot: 'npm-loader.js' }`. Também vem por `winget install GitHub.Copilot` (Windows, `.exe`), `brew install copilot-cli` e o script de instalação.
   - Login: abrir `copilot` e usar o comando `/login` (o README não documenta um subcomando `copilot login`).
   - `forSpawnedStdio` aceita `args`, e eles vão **antes** das opções do SDK. Então um `copilot.cmd` do npm vira `path: <node.exe do PATH>`, `args: [<pasta do .cmd>\node_modules\@github\copilot\npm-loader.js]` (o caminho é lido do próprio `.cmd`). Sem `node.exe` no PATH ou sem o script, `available()` explica.
   - `useLoggedInUser: true` (D5a): o app não passa token. `github.token` faria o SDK pôr o token no `env` do filho (`COPILOT_SDK_AUTH_TOKEN`), por isso não é usado.

---

### Task 4: Provedor CLI

**Files:** Create `packages/providers/src/cli.js`, `test/cli.test.js` e `test/fixtures/fake-agent.js` (lê o stdin e responde; com um argumento, sai com código 3 ou fica parado). Modify `src/index.js`.

**Interfaces (Produces):** `createCliProvider({ command, cwdFor, spawn, platform, env, log })`, com `id: 'cli'` e `label: 'CLI: <executável>'`.
- **`CLI_PRESETS`:**
  - Um comando por CLI (`cursor`, `codex`, `copilot-cli`), cada um com `{modelo}` e com a opção somente leitura ou sem ferramentas daquela CLI, conferida no `--help` durante a implementação (D4).
  - O README lista a opção usada em cada um. Uma CLI sem modo só leitura fica sem predefinição.
- **Modelo:**
  - Antes de substituir `{modelo}`, o nome tem de casar com `^[A-Za-z0-9._:/-]{1,60}$`. Se não casar, usa-se o padrão da CLI e o log registra.
  - Automático ou inválido: sai o token `{modelo}` e, se o token anterior começar com `-`, ele também. Em `--model={modelo}`, sai o token inteiro.
- **Argumentos e processo:**
  - O comando é partido respeitando aspas.
  - No Windows, com `shell: true`, cada argumento vai entre aspas para o `cmd.exe`. Se o executável for `.exe`, roda sem shell.
  - `env` leva o `PATH` mesclado.
  - `cwd` vem de `cwdFor()`: a raiz do código da fase ou uma pasta temporária vazia, apagada no fim.
- **Entrada e saída:**
  - O prompt são as mensagens juntas com uma linha em branco, escritas no stdin, que depois é fechado. Nunca vai no argv.
  - O stdout é lido em UTF-8 e vai para `onChars`. No Windows, a página de código do console é forçada para UTF-8 (`chcp 65001>nul &&` antes do comando, com shell).
  - Código diferente de 0: `Error('a CLI terminou com código N: <última linha do stderr, até 300 caracteres>')`.
- **Ferramentas:** `tools` é ignorado. O log registra "o provedor CLI não usa as ferramentas do app; a CLI lê a pasta da aplicação em modo somente leitura".
- **Cancelar:** `SIGTERM` e, depois de 2 s, `SIGKILL`. No Windows, `taskkill /PID <pid> /T /F`.
- **`available()`:** usa `which` no executável. Se não achar: `'CLI: o comando "<nome>" não foi encontrado. Confira o caminho em Configurações.'`
- **Modelos:** `listModels()` devolve `[]`. `pickModel(pref)` devolve `{ id: válido ? pref : '', name: pref || 'padrão da CLI' }`.

- [ ] **Step 1: testes que falham.**
  - `cli: prompt pelo stdin, nunca no argv; saída com acentos intacta`
  - `cli: modelo "x & calc" não entra no comando (vai o padrão) e o win32 põe aspas nos argumentos`
  - `cli: auto remove "--model {modelo}", "-m {modelo}" e "--model={modelo}"`
  - `cli: código 3 vira erro com a última linha do stderr`
  - `cli: cancelar mata em até 2 s; no win32 chama taskkill /T /F`
  - `cli: cada predefinição tem {modelo} e a opção somente leitura registrada`
  - `cli: comando inexistente → motivo exato`
  - `cli: a pasta temporária é apagada`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar → PASS.
- [ ] **Step 5: Commit** `feat(providers): provedor CLI somente leitura, com prompt pelo stdin e cancelamento que mata a árvore`.

---

### Task 5: Configurações — provedor, comando da CLI e lista de modelos (página)

**Files:** Modify `packages/engine/src/host/settings.js`, `packages/engine/test/host-basico.test.js`, `packages/ui/shell/prefs.js` e `apps/desktop/test/shell.test.js` (a contagem de campos passa de 5 para 7). Add `apps/desktop/test/settings-preset.test.js`.

**Interfaces (Produces):**
- **Novos campos em `SETTINGS`:**
  - `provider`: `{ type: 'enum', default: 'copilot', values: ['copilot', 'claude', 'cli'], label: 'Provedor de IA', description: 'Quem executa as fases e a conversa: GitHub Copilot (Copilot CLI instalada e logada), Claude (ant auth login) ou uma CLI (comando abaixo).' }`.
  - `cliCommand`: `{ type: 'string', default: <o texto de CLI_PRESETS.cursor, copiado aqui para o motor não depender do pacote de provedores>, min: 1, max: 300, label: 'Comando da CLI', description: 'Usado com o provedor "cli". O prompt vai pela entrada padrão; {modelo} é trocado pelo modelo escolhido. Use o modo somente leitura da sua CLI.' }`. O teste `settings-preset.test.js` confere que esse padrão é igual a `CLI_PRESETS.cursor`.
- **Campos que mudam de texto:**
  - `model`: a descrição passa a citar os três provedores.
  - `runInChat`: o rótulo passa a ser "Abrir o log da execução" e a descrição "Ao executar uma fase, abrir a janela de log no canal da execução.".
  - `chatDetail`: a descrição passa a ser "resumo: uma linha por passo; completo: também o texto gerado, no log da execução.". Quem lê essa configuração é a Task 6.
- **Prefs:**
  - O campo `model` ganha um `<datalist>`, preenchido só pela mensagem `{ type: 'models', models: [{ id, name }] }`.
  - A página manda `listModels` ao abrir e ao mudar o provedor. Quem responde é a Task 7a; aqui só se testa a página.

- [ ] **Step 1: testes que falham.**
  - `provider inválido volta a copilot com o problema`
  - `cliCommand vazio é inválido`
  - `prefs.js: 7 campos; datalist só via "models", montado com textContent; manda listModels ao abrir e ao mudar o provedor`
  - `o cliCommand padrão é igual a CLI_PRESETS.cursor`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(settings): escolha do provedor, comando da CLI e lista de modelos`.

---

### Task 6: Serviço de execução (extraído da `extension.js`)

**Files:** Create `packages/engine/src/host/run-service.js` e `packages/engine/test/host-run.test.js`. Modify `packages/engine/src/host/index.js`.

**Interfaces:**
- **Consumes:** `delivery.resolveApp(repo, inst)` e `delivery.codeRoot()` (incremento 3), `workspace.applyToWorkspace`, `multiapp.runPerApp`, `pipeline.runPhase`/`buildSteps`, `codebase`, `build.shellCommand`, `appsMod`, `lc.phaseOf`.
- **Produces:** `createRunService({ engine, asLlm, getProvider, settings, ui, log, git, delivery, platform, spawnCommand })`, que devolve `{ run(state, demandId, phaseId, hooks), decidePause(id, action, note), realRuns() }`.

`run` é a `runPipeline` da v2 (`aidlc-workbench-figma/src/extension.js`, linhas 229–360). Trocas exigidas, uma a uma:
- **Modelo:**
  - `llm = asLlm(getProvider(), { onFallback: (p, e) => lg('modelo "' + p + '" indisponível no provedor; usando ' + e) })`.
  - `onStepStart` usa `llm.label(model)`.
- **Log e eventos:**
  - `runLog.appendLine` vira `log('execucao', linha)`; `gitLog` vira `log('git', linha)`.
  - `emit(ev)` vira `ui.runEvent({ demandId, phaseId, ...ev })`, com os mesmos tipos de evento da v2.
  - Eventos `text` só com `chatDetail === 'completo'`.
- **`hooksFor(root, appRepo, codeLabel)`:**
  - Igual ao da v2: `codebase.tree(root)`, `exists`, `toolsFor` com `onCall`, prefixo `[tag]`, `applyLocal` com `workspace.applyToWorkspace({ root, ...o }, { git, log: (l) => log('git', '  ' + l) })` e `pause`.
  - O rótulo do código passa a ser `"<pasta> (pasta de trabalho)"`.
- **Por aplicação:**
  - `multiapp.runPerApp` com `concurrency: Math.max(1, Math.min(6, settings.get('parallelApps') || 3))`.
  - `resolve: (app) => delivery.resolveApp(app.repo, xx.inst)`.
  - `onApp` com os textos da v2, trocando "(clone da extensão)" por "(clone do app)".
  - `root` (fase sem aplicações) vem de `delivery.codeRoot()`.
- **Comandos (`commandRunner(root, label, lg, ev, isCanceled)`):**
  - Pede `await ui.confirmCommand({ label, command, root, signal })` e confere `isCanceled()` de novo depois da resposta.
  - Executa com `spawnCommand(build.shellCommand(cmd, platform), { cwd: root, timeout: 15 * 60 * 1000 })`, com saída limitada a 10 MB.
  - Cancelar mata a árvore do processo: `taskkill /T /F` no win32, o grupo do processo nos demais.
- **Pausa:**
  - `ui.askPause({ id, label, name, applied })` e `decidePause` com `action ∈ {continue, redo, stop}`; `redo` exige `note` (texto até 2000 caracteres).
  - Cancelar rejeita com `cancelada` e chama `ui.closePause(id)`.
- **Falha:**
  - `r.log` em `r.failure`; `e.log` e `e.problems` como na v2.
  - Fora do cancelamento, `ui.notify('warn', 'AI-DLC: a execução de <label> falhou…', { label: 'Ver o log completo', command: 'openFailureLog', demandId, phaseId })`. A retomada continua pelos botões de falha que a tela já mostra (`phase.run` com `resume`).
- **Mensagens da pipeline:** as que citam o VS Code (`pipeline.js` não muda) são traduzidas antes de ir para o aviso e para o log. "nesta janela do VS Code" vira "como pasta de trabalho"; "Entre no GitHub Copilot no VS Code" vira "Confira o provedor em Configurações".
- **`realRuns()`:** `settings.get('copilotGeneration') !== false`.
- **Provedor indisponível:** `run` rejeita com `Error(motivo + ' Ou desligue "Geração com IA" em Configurações.')`. O guardado em cache são só os resultados `ok` de `available()`, por 60 s.

- [ ] **Step 1: testes que falham** (provedor falso injetado; Git numa pasta temporária com acento no caminho).
  - `run: fase sem código gera o artefato e registra os passos no canal execucao`
  - `run: fase que aplica código grava na branch aidlc/… e emite "applied"`
  - `run: por aplicação com 2 aplicações e parallelApps=1 roda uma de cada vez e junta as partes`
  - `run: retomar (resume) continua do passo guardado`
  - `run: provedor indisponível rejeita com o motivo + a dica e não chama stream`
  - `run: available falho não fica em cache; o seguinte, ok, fica`
  - `run: comando recusado não roda; cancelar durante a confirmação não roda depois do "Executar"; cancelar durante o comando mata a árvore`
  - `run: pausa redo com nota repete o passo; stop encerra; cancelar rejeita e fecha a pausa; redo sem nota é recusado`
  - `run: modelo indisponível → automático e a troca no log`
  - `run: falha → aviso "warn" com a ação openFailureLog e e.log preenchido; mensagem do VS Code traduzida`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(engine): serviço de execução real com provedor, comandos confirmados e pausas`.

---

### Task 7a: Desktop — provedor ligado, portas e log da execução

**Files:** Create `apps/desktop/src/providers.js` e `apps/desktop/test/providers.test.js`. Modify `apps/desktop/src/host.js` e `apps/desktop/src/main.js`, os testes de host que usam `ui` falso (portas novas) e `apps/desktop/test/host.test.js`.

**Interfaces (Produces):**
- **`createProviderRegistry({ settings, env, net, log, e2e, factories })`**
  - Devolve `{ current(), listModels(), dispose() }`.
  - Cria o provedor de `settings.provider` na primeira chamada e o recria (com `dispose` do anterior) quando `provider` ou `cliCommand` mudam.
  - `e2e === 'falso'` só quando `!app.isPackaged && process.env.AIDLC_E2E_PROVIDER === 'falso'`.
  - O `require` de cada SDK acontece só ao criar aquele provedor.
- **`createHost`:**
  - Ganha `getProvider` e `spawnCommand`.
  - Monta o `runService` depois do `Engine`, com ligação tardia: `pipeline: (...a) => runService.run(...a)` e `realRuns: () => runService.realRuns()`.
- **Portas novas em `ui`**, que entram no `checkPorts`. Os testes de host que usam `ui` falso são atualizados nesta mesma task.
  - `confirmCommand`: `dialog.showMessageBox` modal, com `signal`, botões `Executar` e `Cancelar`, e os textos da v2. Título: "AI-DLC · <label> quer executar um comando na pasta da aplicação.". Detalhe: "Comando: …\nPasta: …\n\nO comando foi declarado na definição da skill/agente (chave "comandos"). Ele roda com as permissões do seu usuário.".
  - `runEvent`: vai para o canal `execucao`. Com `runInChat` ligado, o evento `plan` de cada execução abre a janela de log nesse canal.
  - `askPause` e `closePause`: nesta task, ficam como função vazia que registra no log. A janela vem na Task 7b.
- **Avisos com ação de comando:**
  - `mostrarAcao` e `usarAcaoAviso` aceitam, além de `{ label, url }`, a forma `{ label, command: 'openFailureLog', demandId, phaseId }`.
  - Essa forma é executada por `host.handle` e nenhuma outra é aceita.
- **Comando `listModels`:** entra em `COMANDOS.prefs` e responde com `{ type: 'models', models }`.
- **`before-quit`:** chama `registry.dispose()`.

- [ ] **Step 1: testes que falham.**
  - `registry: trocar o provedor descarta o anterior; e2e=falso só fora do pacote; SDK só carregado ao criar`
  - `host: o pipeline usa o provedor do registry (falso) e a fase ganha o artefato`
  - `host: aviso com command openFailureLog executa só esse comando; outro command é ignorado`
  - `prefs listModels responde "models"`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(desktop): fases com o provedor escolhido, confirmação de comandos e log da execução`.

---

### Task 7b: Janela de pausa e e2e da execução

**Files:** Create `packages/ui/shell/pause.html`, `pause.js` e `apps/desktop/e2e/execucao.spec.js`. Modify `apps/desktop/src/main.js` e `apps/desktop/test/shell.test.js`.

**Interfaces:**
- **Janela de pausa:**
  - `askPause` cria a janela com `criarView('pause', { pauseId, label, name, applied })`, uma por pausa, no padrão de `editores` e `mudancas`.
  - O `id` vem de `info.pauseId`. `closePause(id)` fecha a janela daquela pausa.
- **Comandos:**
  - `COMANDOS.pause = { pauseReady, pauseDecide }`.
  - `pauseDecide { action, note }` é validado com `action ∈ {continue, redo, stop}` e `note` em texto de até 2000 caracteres, obrigatório em `redo`.
- **Fechar sem decidir:** se a janela é fechada e a pausa continua aberta, ela é reaberta (comportamento da v2).
- **e2e:**
  - A pausa usa uma definição de skill com `ao-concluir: pausar-para-aprovacao`, gravada pelo teste no catálogo do estado-semente.
  - O provedor é o falso (`AIDLC_E2E_PROVIDER=falso`).

- [ ] **Step 1: testes que falham.**
  - `página pause: CSP exata, sem innerHTML; manda só pauseReady/pauseDecide`
  - e2e:
    - `executar uma fase gera o artefato pelo provedor falso e abre o log no canal execucao`
    - `cancelar durante o passo volta a fase a pronta em até 2 s`
    - `pausa: Refazer com nota sem texto não envia; Continuar segue; fechar a janela sem decidir reabre`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar `npm test` e `npm run e2e -w @aidlc/desktop` → PASS.
- [ ] **Step 5: Commit** `feat(desktop): janela de pausa e e2e da execução real`.

---

### Task 8: Conversa de discovery na janela do app

**Files:** Create `packages/engine/src/host/discovery-service.js`, `packages/engine/test/host-discovery.test.js`, `packages/ui/shell/chat.html`, `chat.js` e `apps/desktop/e2e/conversa.spec.js`. Modify `apps/desktop/src/host.js` (`openChat` sai de `ADIADOS`), `apps/desktop/src/main.js`, `packages/ui/media/sidebar.js` (o rótulo "Conversar no chat @aidlc" vira "Conversar com o agente", nas duas ocorrências) e `apps/desktop/test/shell.test.js`.

**Interfaces:**
- **Consumes:** `provider.complete` e `pickModel` (pelo `asLlm` injetado), mais o `act` do host.
- **Produces:**
  - `createDiscoveryService({ engine, act, asLlm, getProvider, log })` devolve `{ view(demandId), send(demandId, text), complete(demandId), reopen(demandId) }`.
  - Formato da `view`: `{ demandKey, title, messages: [{ role, text }], status, canComplete, artifactTitle, error? }`.
- **Lógica:** `resolveDemand`, `convPhase`, `strip`, `DONE_WORDS`, `nextQuestion` e o fluxo de `discovery()` de `packages/engine/src/chat.js` (linhas 19–55 e 178–273) são copiados, porque `chat.js` exige `vscode`. Mesmas ações do motor, mesma regra `perm.check(…, 'execute')`, mesmo prompt; o roteiro serve de reserva quando o provedor falha.
- **`openChat { query }`:**
  - Tira a chave de `@aidlc /discovery <CHAVE>` e abre `criarView('chat', { demandId })`, uma janela por demanda. O `demandId` sai sempre de `info`.
  - No modo demo, continua mostrando `AVISO_DEMO`.
- **Comandos:** `COMANDOS.chat = { chatReady, chatSend { text }, chatComplete, chatReopen, chatGenerate }`. O `chatGenerate` (sem payload) vira `host.handle('panel', { action: 'phase.run', payload: { demandId: info.demandId, phaseId }, stateRevision: engine.revision })`.

- [ ] **Step 1: testes que falham.**
  - `discovery: a abertura pergunta o item 1; a resposta do PO é gravada e vem a próxima pergunta`
  - `discovery: o prompt é igual ao de chat.js para a mesma conversa`
  - `discovery: provedor falhando → roteiro`
  - `discovery: quem não é executor recebe o motivo e nada é gravado`
  - `discovery: concluir com respostas suficientes libera Gerar`
  - `openChat no demo → AVISO_DEMO`
  - `página chat: CSP exata, sem innerHTML, só comandos chat*`
  - e2e: `Conversar com o agente abre a janela; responder grava no estado; Gerar dispara a execução`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar → PASS.
- [ ] **Step 5: Commit** `feat(desktop): conversa de discovery com o PO numa janela do app`.

---

### Task 9: Empacotamento, CI e documentação

**Files:** Modify `apps/desktop/electron-builder.yml`, `apps/desktop/check-asar.js` e seu teste, `.github/workflows/ci.yml` e `README.md`.
- **`electron-builder.yml`:** inclui `@aidlc/providers`. Com D2(a), exclui `node_modules/@microsoft/copilot-sdk-*`.
- **`check-asar.js`:**
  - Exige `providers/src/{index,claude,copilot,cli}.js`.
  - Recusa qualquer `copilot-sdk-<plataforma>` e qualquer `.node`. Esta última é a regra nomeada "sem módulo nativo (spec 6.5)", que vale também para dependências futuras.
- **`ci.yml`:** o `min=` passa a ser o total real de testes, com o comentário mostrando a divisão por pacote.
- **`README.md`:** nova seção "Provedores de IA".
  - Claude: `ant auth login` primeiro e chave de API depois (só com o app aberto pelo terminal no macOS).
  - Copilot: a CLI e o login.
  - CLI: o comando, as predefinições e a opção somente leitura de cada uma.

- [ ] **Step 1: teste que falha:** `check-asar: copilot-sdk-darwin-arm64 ou um .node no pacote é erro ("sem módulo nativo"); sem providers/src/claude.js é erro`.
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar.
- [ ] **Step 4:** rodar `npm test`, `npm run e2e -w @aidlc/desktop` e `npm run dist -w @aidlc/desktop`, mais `node apps/desktop/check-asar.js` → tudo passa.
- [ ] **Step 5: Commit** `build(desktop): provedores no pacote, sem runtime nativo; CI e README`.
