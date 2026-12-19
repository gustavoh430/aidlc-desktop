# Incremento 5 — Integrações: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** o AI-DLC Workbench conversa com o resto da máquina: um servidor MCP para agentes externos, o comando `aidlc` no terminal, links `aidlc://`, ícone na bandeja com a notificação "Sua vez" e o Teams simulado numa janela própria.

**Architecture:**
- **Uma porta só para fora.** O app aberto escuta um **canal de controle local**: socket Unix no macOS, pipe nomeado no Windows. Cada pedido leva um token aleatório, que fica num arquivo da pasta de dados legível só pelo usuário.
- **Clientes finos.** O comando `aidlc` e o servidor MCP (`aidlc mcp`, por stdio) não têm motor: falam com o app pelo canal de controle. Toda regra (papel, trava, estado, Git) continua no motor do app.
- **Lógica sem Electron.** O que cada pedido faz fica em `packages/engine/src/host/integration-service.js`. A "vez" de cada fase passa para o `core` (`core/turns.js`), porque a bandeja, as notificações, o Teams e o MCP precisam dela fora da tela. O Electron só cola: socket, bandeja, notificação, protocolo `aidlc://`.

**Tech Stack:** Node 22 CommonJS; Electron 45.8.2; `@modelcontextprotocol/sdk` 1.32.3 e `zod` (as duas com versão exata); `node:test`; Playwright `_electron`. O comando `aidlc` e o MCP rodam no **Node 22+ da pessoa** (D5).

**Spec:** `docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md` (seções 6.1, 6.5, 6.7, 8 e 10).

**Base:** branch `incremento-5-integracoes`, criada de `incremento-4-provedores` (os PRs dos incrementos 3 e 4 ainda não entraram na `main`).

## Global Constraints

- Entrega da spec (8): "Servidor MCP (`aidlc_status`, `aidlc_proximo_passo`, `aidlc_entregar_passo`…); comando `aidlc` na linha de comando; link `aidlc://`; ícone na bandeja e notificação "Sua vez"; Teams simulado". Reaproveitamento: "Motor e ações".
- Estrutura (spec 6.1): o servidor MCP fica em `packages/mcp/`; o comando em `apps/cli/`.
- "Módulos nativos: Nenhum" (spec 6.5). O `.dmg` continua universal.
- Regra do usuário: "Nunca pedir, receber, gravar ou mostrar tokens ou chaves". O token do GitHub fica só no processo principal. O token do canal de controle nunca vai para log, argv, tela ou saída do comando.
- Nada sai da máquina: o canal de controle é local (socket/pipe), sem porta TCP. O Teams continua simulado (nenhuma mensagem é enviada).
- Spec 6.7: "`@electron/fuses` no pacote final: desligar `RunAsNode` e o inspetor de Node" e "MCP escutando só em `127.0.0.1` ou por stdio". Nada deste incremento depende de `RunAsNode` (D5).
- Um agente externo nunca leva código ao GitHub sem revisão humana: a entrega externa só cria o artefato; o PR sai na aprovação, como hoje.
- Tamanho do artefato: 200 KB = 204 800 bytes UTF-8, em toda parte (motor, serviço, CLI). A linha do canal aceita até 2 MiB.
- pt-BR. Telas montadas só com DOM e `textContent`; CSP igual à de `prefs.html`; sem `innerHTML`.
- IPC (spec 6.7): cada página tem a sua lista em `COMANDOS`. Ids e chaves vêm do registro da janela, nunca da mensagem.
- `shell.openExternal` só para `https:` (spec 6.3). Um link `aidlc://` nunca abre URL nem arquivo: só navega dentro do app.
- Testes sem rede. O e2e liga ganchos de teste só com `!app.isPackaged`.
- Commits em pt-BR, estilo convencional, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Sem push.

## Decisões (confirmadas pelo usuário em 2026-12-19: D1–D4 antes da revisão do plano; D5 depois)

- **D1 — SDK do MCP: autorizado.** `@modelcontextprotocol/sdk` 1.32.3 (MIT), versão exata. Ele traz express, hono e outras dependências JavaScript para o pacote; nenhuma é nativa.
- **D2 — `aidlc_entregar_passo` grava o artefato da fase.** O agente externo manda o Markdown; o motor confere o estado da fase, o papel de quem executa, a trava, as entradas e as seções obrigatórias do tipo. A fase vai para "Em revisão", como numa execução no app.
  - Ruling deste plano: **o app pede confirmação** antes de gravar ("O agente <cliente> quer entregar o artefato de <fase> da <chave>."), como faz com comandos. Motivo: o pedido vem de um agente que pode ter lido texto malicioso. Sem resposta em 2 minutos, recusa.
- **D3 — Bandeja: fechar a janela mantém o app na bandeja.** "Sair" fica no menu da bandeja e no menu do app. Configuração nova "Manter na bandeja ao fechar" (padrão ligado). Com ela desligada, fechar encerra como hoje.
- **D4 — Comando `aidlc`: item de menu, sem administrador.** "Instalar o comando aidlc no terminal…" grava um lançador na pasta do usuário:
  - macOS: `~/.local/bin/aidlc` (script `sh`). Se `~/.local/bin` não estiver no PATH do shell de login, o diálogo diz a linha a acrescentar no `~/.zprofile`; o app não edita arquivos do shell.
  - Windows: `%LOCALAPPDATA%\AI-DLC Workbench\bin\aidlc.cmd`, e essa pasta entra no PATH **do usuário** (via `powershell -NoProfile -Command [Environment]::SetEnvironmentVariable('Path', …, 'User')`, nunca `setx`, que corta em 1024 caracteres).
- **D5 — O comando e o MCP rodam no Node 22+ da pessoa** (decidido em 2026-12-19, depois da revisão do plano). Assim o fuse `RunAsNode` pode ser desligado no incremento 6, como a spec 6.7 manda.
  - O pacote leva `@aidlc/cli`, `@aidlc/mcp` e as dependências deles **fora** do `app.asar` (`asarUnpack`), porque o Node comum não lê asar.
  - Ao instalar o comando, o app procura o `node` no PATH (no macOS, o PATH do shell de login já mesclado) e confere a versão. Sem Node 22+: "O comando aidlc precisa do Node 22 ou mais novo. Instale em https://nodejs.org e tente de novo." (o link só aparece no texto; nada é aberto).
  - O lançador e a configuração do MCP usam o **caminho absoluto** do `node` encontrado (agentes abertos pelo Dock não herdam o PATH do terminal).

## Review Focus

1. **App fechado, travado ou `control.json` velho** (o app caiu): `aidlc` e o MCP respondem em até 5 s "O AI-DLC Workbench não está aberto. Abra o app e tente de novo." (código de saída 1). Nada fica pendurado. Ao abrir, o app sobrescreve o arquivo velho; uma segunda instância nunca toca no arquivo da primeira.
2. **Entregar quando não pode:** fase que não está pronta, papel de aprovador, trava de outra pessoa, modo demonstração, conteúdo vazio, maior que 200 KB ou sem seção obrigatória. Resposta com o motivo do motor; nada é gravado e nenhum diálogo abre antes das conferências que não dependem da pessoa.
3. **Link `aidlc://` estranho:** chave inexistente, formato inválido, `..`, `%2e`, mais de 200 caracteres ou outro host. O link é ignorado com um aviso; nunca abre URL nem arquivo. Um link que chega antes da janela estar pronta (macOS abrindo o app pelo link) é guardado e aplicado depois.
4. **Enxurrada de "Sua vez":** ao abrir o app não há notificação (a primeira leitura é a base). Uma sincronização que traz muitas vezes novas mostra no máximo 3 notificações e uma quarta "e mais N". Nada no modo demonstração nem durante um tour.
5. **Windows:** pasta do app com espaços, acentos e `%` no lançador; PATH do usuário longo (mais de 1024 caracteres) preservado inteiro, com as entradas `%VAR%` sem expandir; pipe nomeado diferente para a versão de desenvolvimento e a instalada.

## Estrutura de arquivos

```text
packages/engine/src/core/turns.js                 ← de quem é a vez (puro)
packages/engine/src/core/lifecycle.js             ← + deliverExternal (fase.entregar)
packages/engine/src/host/integration-service.js   ← status, próximo passo, ler, entregar, abrir
packages/engine/src/host/turn-watch.js            ← diferença entre leituras de vez (notificações, Teams)
packages/mcp/                                     ← @aidlc/mcp: protocolo do canal, cliente, ferramentas, servidor stdio
apps/cli/                                         ← @aidlc/cli: comando aidlc
apps/desktop/src/control-server.js                ← canal de controle (socket/pipe + token)
apps/desktop/src/cli-install.js                   ← lançador e PATH (puro, com fs/exec injetados)
apps/desktop/src/deep-link.js                     ← leitura de aidlc://
apps/desktop/src/tray.js                          ← bandeja e notificações (cola Electron)
packages/ui/shell/teams.html, teams.js            ← janela do Teams simulado
```

---

### Task 1: Vez no core e entrega externa da fase

**Files:**
- Create: `packages/engine/src/core/turns.js`, `packages/engine/test/turns.test.js`
- Modify: `packages/engine/src/core/lifecycle.js`, `packages/engine/src/core/actions.js`, `packages/engine/src/core/permissions.js`

**Interfaces (Produces):**
- **`turnsFor(state) → Turn[]`** em `core/turns.js`. `Turn = { demandId, demandKey, demandTitle, phaseId, phaseKey, phaseName, kind: 'execute'|'approve', mine: boolean, open: boolean, roleKey, people: string[] }`.
  - Mesma regra de `turnOf` em `packages/ui/media/ui.js:562`: `ready`/`running` → `execute`; `review` → `approve`; os outros estados não têm vez. `mine` = `check(state, def, kind).ok && !unstaffed`; `open` = ninguém tem o papel. `people` = primeiro nome de quem tem o papel.
  - Só demandas ativas (não concluídas nem canceladas). Ordem: demandas na ordem do estado, fases na ordem do workflow.
- **`deliverExternal(state, demandId, phaseId, { content, source }, ctx) → artifact`** em `lifecycle.js`.
  - Usa as mesmas conferências de `startRun` (estado `ready` ou `failed`, conversa concluída, entradas aprovadas, artefatos consumidos). Extrair essas conferências para `assertRunnable(state, x)` e chamar dos dois lugares, sem mudar as mensagens.
  - `content`: texto não vazio de até 204 800 bytes UTF-8 (`Buffer.byteLength`), senão `VALIDATION` "O conteúdo do artefato precisa ter de 1 byte a 200 KB.".
  - Com tipo de artefato na fase (`caps.phaseCaps(state, def).type`): `artifacts.validate(content, type)`; faltando seção obrigatória → `VALIDATION` "Faltam seções obrigatórias: <títulos separados por ", ">.".
  - Cria o artefato como `completeRun` faz no caminho de sucesso (versão nova, anteriores em rascunho viram `superseded`, `toFix` → `provenance.fixes`, `clearReturns`, status `review`, evento `phase.review`), com `provenance: { workflowVersion, phaseKey, agent: 'externo', skills: [], simulated: false, external: { source }, produces? }` (`produces: pc.produces` quando existir, como `completeRun`).
  - Apaga `inst.failure`, `inst.resume` e `inst.run` (a entrega pode vir de uma fase "falhou").
  - **Nunca** chama `requestPullRequest`: numa fase "pull-request: ao-concluir", o PR sai em `approve` (`lifecycle.js:439`), depois da revisão humana.
  - `source`: sem caracteres de controle nem quebras de linha, até 60 caracteres; vazio vira "agente externo". Esse texto vai para o evento e para a mensagem do commit.
  - Evento: "<chave> · <fase>: artefato <arquivo> v<n> entregue por <source> (agente externo) e pronto para revisão.".
- **Ação `phase.deliver`** `{ demandId, phaseId, content, source }`: em `HANDLERS` com `co.assertNotLockedByOther` antes; em `ACTION_KIND` como `'execute'`; fora de `LOCAL_ONLY`. Devolve `{ version }`. **As telas não podem mandá-la:** tirar `phase.deliver` da lista de ações aceitas das páginas no host (`ACOES`); só o serviço de integração a chama.

- [ ] **Step 1: testes que falham** em `turns.test.js`:
  - `turnsFor: pronta → execute do executor; em revisão → approve do aprovador; aprovada → sem vez`
  - `turnsFor: mine segue o membro atual; papel sem ninguém → open e mine false`
  - `turnsFor: demanda concluída ou cancelada fica de fora`
  - `turnsFor no estado de exemplo (buildFixture): a tabela de vezes esperada, escrita à mão a partir das regras de turnOf (ui.js:562)`
  - `phase.deliver: fase pronta vira "review" com o artefato externo, provenance.external.source e o evento "entregue por"`
  - `phase.deliver: aprovador recebe RN-86; fase bloqueada recebe INVALID_TRANSITION; conteúdo vazio e 200 KB + 1 recebem VALIDATION`
  - `phase.deliver: fase com tipo e sem seção obrigatória recebe "Faltam seções obrigatórias: …"; com as seções, passa`
  - `phase.deliver: trava de outra pessoa recebe o erro da trava`
  - `phase.deliver: fase ao-concluir não gera o efeito pr.open; aprovar depois gera`
  - `phase.deliver: a partir de "falhou", o resultado não tem failure, resume nem run; toFix vira provenance.fixes; produces copiado`
  - `phase.deliver: source com quebra de linha e 100 caracteres vira uma linha de 60`
  - `startRun continua com as mesmas mensagens depois de assertRunnable` (os testes atuais de `core.test.js` cobrem; rodar)
- [ ] **Step 2:** `npm test -w @aidlc/engine` → FAIL.
- [ ] **Step 3:** implementar.
- [ ] **Step 4:** `npm test -w @aidlc/engine` → PASS (179 antigos + os novos).
- [ ] **Step 5: Commit** `feat(engine): vez de cada fase no core e entrega do artefato por agente externo`.

---

### Task 2: Serviço de integração no host

**Files:**
- Create: `packages/engine/src/host/integration-service.js`, `packages/engine/src/host/turn-watch.js`, `packages/engine/test/host-integracao.test.js`
- Modify: `packages/engine/src/host/index.js` (exportar)

**Interfaces:**
- Consumes: `turnsFor`, ação `phase.deliver` (Task 1); `createAct` de `host/act.js` (repete uma vez em `STALE_STATE`).
- **`createIntegrationService({ engine, act, dispatch, makeCtx, confirmDelivery, isDemo, focus, log, timeoutMs = 120000 }) → { status(p), nextStep(p), readArtifact(p), deliver(p), open(p) }`**. Cada método devolve `{ ok: true, ... }` ou `{ ok: false, code, message }`; nunca lança.
  - Resolução: `demanda` = chave (sem diferenciar maiúsculas) ou id; `fase` = `key` da fase, ou nome sem diferenciar maiúsculas nem acentos. Não achou → `NOT_FOUND` "Demanda <x> não encontrada." / "Fase <x> não encontrada em <chave>.". Sem squad cadastrada → `SETUP_REQUIRED` "Cadastre a squad no app antes."
  - `status({ demanda? })` → `{ squad, demands: [{ key, title, workflow, progress, phases: [{ key, name, status, statusLabel, turn }] }] }` (com `demanda`, só ela). `statusLabel` em pt-BR como `STATUS_PT` de `engine.js`.
  - `nextStep({ demanda? })` → `{ items: [...] }`: primeiro as vezes `mine`, depois as outras. Fase `running` aparece como "em execução no app", sem o `how`. Para cada `execute` meu numa fase `ready` ou `failed`: `{ demandKey, phaseKey, phaseName, kind, artifact: { fileName, sections: [{ title, required, guidance }] }, guidance, inputs: [{ phaseName, fileName, version }], how: 'Gere o artefato em Markdown com as seções acima e chame aidlc_entregar_passo com demanda, fase e conteudo.' }`.
  - `readArtifact({ demanda, fase, versao? })` → `{ fileName, version, state, content }` (o aprovado mais recente; sem aprovado, o último). Sem artefato → `NOT_FOUND` "A fase <x> ainda não tem artefato.".
  - `deliver({ demanda, fase, conteudo, cliente })`:
    - Modo demonstração → `DEMO` "No modo demonstração não dá para entregar artefatos.".
    - Já há uma entrega esperando confirmação → `BUSY` "Já há uma entrega esperando confirmação.".
    - **Ensaio antes do diálogo:** `dispatch(engine.state, 'phase.deliver', payload, makeCtx())` (o `dispatch` trabalha numa cópia e não grava). Qualquer erro (estado, papel, trava, entradas, conversa, seções, tamanho) volta com o código e a mensagem do motor, sem diálogo.
    - Diálogo: `confirmDelivery({ message, detail, signal })` com `signal = AbortSignal.timeout(timeoutMs)`. `message`: "Um agente que se identifica como \"<cliente>\" quer entregar o artefato de <fase> da <chave> (<n> KB). Gravar e mandar para revisão?". `detail`: os títulos `##` e as 10 primeiras linhas do conteúdo; se a fase grava código, mais "Esta fase gera código; o PR só abre quando a fase for aprovada.". Recusa ou prazo → `DECLINED` "A pessoa não aceitou a entrega.".
    - Então `act('phase.deliver', ...)`.
  - `open({ demanda? })` → chama `focus(demandId|null)` e devolve `{ ok: true }`.
- **`createTurnWatch() → { update(turns): { added: Turn[], removed: Turn[] }, reset() }`**: chave `demandId|phaseId|kind`. A primeira chamada depois de `reset()` só grava a base e devolve listas vazias.

- [ ] **Step 1: testes que falham** em `host-integracao.test.js` (motor real com `buildFixture()`, portas falsas):
  - `status: lista as demandas com o status em pt-BR e a vez; com demanda, só ela`
  - `nextStep: minhas vezes primeiro; execute traz seções do tipo, entradas aprovadas e o "how"`
  - `readArtifact: o aprovado mais recente; sem artefato → NOT_FOUND`
  - `deliver: confirma e grava (fase em revisão); recusar → DECLINED e nada muda`
  - `deliver: modo demo, fase bloqueada, aprovador e conteúdo grande não abrem o diálogo`
  - `deliver: confirmDelivery que não responde no prazo → DECLINED` (`timeoutMs` pequeno no teste)
  - `deliver: trava de outra pessoa, seção faltando e entrada não aprovada não abrem o diálogo`
  - `deliver: segunda entrega com uma pendente → BUSY`
  - `nextStep: fase em execução aparece sem o how`
  - `resolução: chave minúscula, nome da fase sem acento; inexistentes → NOT_FOUND com o texto exato`
  - `turnWatch: base sem added; nova vez aparece em added; vez que some vai para removed`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** rodar → PASS.
- [ ] **Step 5: Commit** `feat(engine): serviço de integração (status, próximo passo, ler e entregar)`.

---

### Task 3: Pacote `@aidlc/mcp` — canal, cliente e servidor MCP

**Files:**
- Create: `packages/mcp/package.json` (`@aidlc/mcp`, dependência `@modelcontextprotocol/sdk` 1.32.3 exata), `packages/mcp/src/protocol.js`, `packages/mcp/src/client.js`, `packages/mcp/src/tools.js`, `packages/mcp/src/server.js`, `packages/mcp/test/*.test.js`
- Modify: `package.json` da raiz (workspace), `package-lock.json`

**Step 0 — conferir o SDK instalado antes de escrever código** (como na Task 3 do incremento 4). Registrar no plano, numa seção "Verificação do SDK do MCP": o caminho do `require` em CommonJS (esperado, com `.js`: `@modelcontextprotocol/sdk/server/mcp.js`, `…/server/stdio.js`, `…/client/index.js`, `…/inMemory.js`); a assinatura de `registerTool` com `inputSchema` em zod; o formato do resultado `{ content: [{ type: 'text', text }], structuredContent?, isError }`; o nome do cliente em `mcp.server.getClientVersion()?.name`. `zod` entra como dependência direta, com versão exata compatível com o peer do SDK. Se algo divergir, vale o que o pacote instalado faz.

#### Verificação do SDK do MCP

Conferido no pacote instalado (`@modelcontextprotocol/sdk` 1.32.3, `zod` 4.6.7), com testes passando:

- `require` em CommonJS funciona com `.js`, como esperado: `@modelcontextprotocol/sdk/server/mcp.js` (`McpServer`), `…/server/stdio.js` (`StdioServerTransport`), `…/client/index.js` (`Client`), `…/inMemory.js` (`InMemoryTransport.createLinkedPair()`). O pacote traz `dist/cjs` e `dist/esm`.
- `registerTool(name, { title, description, inputSchema, outputSchema?, annotations?, _meta? }, cb)`. `inputSchema` é um **objeto de formas zod** (`{ demanda: z.string() }`), não um `z.object`. O callback recebe `(args, extra)`.
- Resultado: `{ content: [{ type: 'text', text }], structuredContent?, isError? }`. `structuredContent` sem `outputSchema` é aceito e chega ao cliente. Entrada inválida (string maior que 200, `conteudo` acima de 200 KB) volta como `isError: true`, sem chamar o callback.
- Nome do cliente: `mcp.server.getClientVersion()?.name` (preenchido depois do `initialize`).
- `zod`: peer do SDK é `^3.25 || ^4.0`; entra direta com `4.6.7` exata, a mesma já usada pelos SDKs dos provedores (uma cópia só na árvore).

**Interfaces (Produces):**
- **Protocolo do canal (`protocol.js`).** Uma linha JSON por mensagem, UTF-8, terminada em `\n`.
  - Linha de no máximo 2 MiB.
  - Pedido: `{ v: 1, id, token, method, params }`. Resposta: `{ v: 1, id, ok: true, result }` ou `{ v: 1, id, ok: false, code, message }`.
  - `method` ∈ `status`, `nextStep`, `readArtifact`, `deliver`, `open`, `ping`.
  - `controlFilePath({ platform, env, homedir })`: `env.AIDLC_CONTROL_FILE` se definido; senão `~/Library/Application Support/AI-DLC Workbench/control.json` (darwin) ou `%APPDATA%\AI-DLC Workbench\control.json` (win32).
  - `encode(obj)`, `createLineDecoder(onMessage, { maxBytes })`.
- **`createClient({ controlFile, net?, fs?, timeoutMs = 5000 }) → { call(method, params): Promise<result> }`** (`client.js`).
  - Lê `control.json` `{ v: 1, path, token, pid }`. Arquivo ausente, conexão recusada (`ENOENT`, `ECONNREFUSED`) ou sem resposta no prazo de conexão → erro com `code: 'APP_CLOSED'` e a mensagem exata "O AI-DLC Workbench não está aberto. Abra o app e tente de novo.".
  - Antes de qualquer método, um `ping` com prazo de 5 s (app travado que aceita a conexão também vira `APP_CLOSED`). Os métodos têm prazo de 15 s; `deliver`, de 150 s (o diálogo espera a pessoa).
  - Resposta `ok: false` → erro com o `code` e a `message` do app. O token nunca entra na mensagem de erro.
- **Ferramentas (`tools.js`)** — `TOOLS`, uma lista de `{ name, title, description, input, method }`, em pt-BR:
  - `aidlc_status` `{ demanda?: string }` → `status`.
  - `aidlc_proximo_passo` `{ demanda?: string }` → `nextStep`.
  - `aidlc_ler_artefato` `{ demanda: string, fase: string, versao?: number }` → `readArtifact`.
  - `aidlc_entregar_passo` `{ demanda: string, fase: string, conteudo: string }` → `deliver`, com `cliente` = nome do cliente MCP informado no `initialize` (`clientInfo.name`).
  - `aidlc_abrir` `{ demanda?: string }` → `open`.
  - Strings com no máximo 200 caracteres, exceto `conteudo` (200 KB em bytes UTF-8).
  - Resultado: texto pt-BR legível **e** o JSON (`structuredContent`), quando o SDK permitir. Erro do app → `isError: true` com a mensagem.
- **`createMcpServer({ client, version }) → McpServer`** e **`runStdio({ client })`** (`server.js`). Nome do servidor: `aidlc`. Nada escrito em `stdout` além do protocolo; logs em `stderr`.

- [ ] **Step 1: testes que falham:**
  - `protocol: decoder junta linhas partidas e recusa linha acima de 2 MiB`
  - `protocol: controlFilePath por plataforma e AIDLC_CONTROL_FILE`
  - `client: sem control.json, conexão recusada, servidor mudo e servidor que aceita e não responde ao ping → APP_CLOSED em até 5 s com o texto exato`
  - `client: manda o token e devolve o result; ok:false vira erro com code e message; token fora da mensagem`
  - `mcp: lista as 5 ferramentas com os nomes exatos` (SDK `Client` + `InMemoryTransport`)
  - `mcp: aidlc_entregar_passo repassa demanda, fase, conteudo e o nome do cliente; erro do app vira isError`
  - `mcp: nada vai para stdout fora do protocolo` (servidor por stdio num processo filho com cliente falso)
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** `npm test -w @aidlc/mcp` → PASS.
- [ ] **Step 5: Commit** `feat(mcp): canal de controle, cliente e servidor MCP do AI-DLC`.

---

### Task 4: Canal de controle no app

**Files:**
- Create: `apps/desktop/src/control-server.js`, `apps/desktop/test/control-server.test.js`, `apps/desktop/e2e/integracoes.spec.js`
- Modify: `apps/desktop/src/main.js`, `apps/desktop/src/host.js`, `apps/desktop/package.json` (dependência `@aidlc/mcp`)

**Interfaces:**
- Consumes: `protocol.js` (Task 3), `createIntegrationService` (Task 2).
- **`createControlServer({ userData, platform, net, fs, crypto, handler, log }) → { start(): Promise<{ path }>, stop(): Promise<void> }`**.
  - Caminho, com sufixo aleatório novo a cada abertura (16 bytes hex; o cliente lê o caminho do `control.json`): macOS `<userData>/s-<rand>.sock`; se passar de 100 bytes, `os.tmpdir()/aidlc-<uid>-<rand>.sock`. Windows `\\.\pipe\aidlc-<sha256(userData) 16 hex>-<rand>` (dev e instalado ficam diferentes). Se o `listen` falhar, não grava `control.json` e registra o motivo.
  - `start`: apaga o socket velho do `control.json` anterior (macOS), escuta, faz `chmod 600` no socket, gera token de 32 bytes (hex) e grava `control.json` `{ v: 1, path, token, pid }` com modo `0o600` (gravação atômica, como `store.js`), sobrescrevendo um arquivo velho.
  - O `main.js` chama `start()` depois de `hostPronto` e `stop()` no `before-quit`, antes do `app.exit(0)`.
  - Cada pedido: token conferido com `crypto.timingSafeEqual` (comparar os tamanhos antes, porque ele lança com tamanhos diferentes); token errado → `UNAUTHORIZED` e fecha a conexão; `method` desconhecido → `UNKNOWN_METHOD`; linha acima de 2 MiB → fecha. No máximo 8 conexões; inatividade de 30 s fecha.
  - `stop` (no `before-quit`): fecha e apaga `control.json` só se o `pid` for o deste processo.
  - O token nunca vai para log.
- **Portas novas em `ui`** (entram no `checkPorts`; atualizar os `ui` falsos dos testes de host nesta task):
  - `showWindow()`: mostra e foca a janela principal (no macOS, `app.focus({ steal: true })`), inclusive quando ela está escondida na bandeja.
  - `confirmDelivery({ message, detail, signal }) → Promise<boolean>`: `showWindow()` e depois `dialog.showMessageBox` modal com `signal`, botões "Gravar" e "Cancelar" (padrão Cancelar).
- **`host`**: monta `createIntegrationService` com `act`, `dispatch` e `makeCtx` do motor, `confirmDelivery`, `isDemo` = modo demonstração/tour, `focus` = `showWindow()` e navega a barra lateral para `{ screen: 'lifecycle', params: { demandId } }` (sem demanda, só mostra a janela). Exporta `integration`.
- **e2e (só fora do pacote):** `AIDLC_USER_DATA` temporário; o teste lê `control.json` e usa `createClient` de `@aidlc/mcp`. Com `!app.isPackaged && AIDLC_E2E_CONFIRM=gravar`, o diálogo de entrega responde "Gravar" sozinho (registrado no log).

- [ ] **Step 1: testes que falham:**
  - `control: token certo responde; errado → UNAUTHORIZED e fecha; método desconhecido → UNKNOWN_METHOD`
  - `control: control.json com modo 600 e sem o token em log; stop apaga só o próprio arquivo`
  - `control: caminho longo no macOS vai para o tmpdir; Windows usa pipe com hash da pasta de dados e sufixo aleatório que muda a cada start`
  - `control: control.json e socket velhos são sobrescritos no start; listen que falha não grava control.json`
  - `control: token de tamanho diferente → UNAUTHORIZED sem exceção`
  - e2e `integracoes: uma segunda instância sai sem mudar o control.json da primeira`
  - `control: linha acima de 2 MiB fecha a conexão; nona conexão é recusada`
  - e2e `integracoes: status pelo canal lista as demandas do exemplo; open navega para a demanda`
  - e2e `integracoes: deliver abre o diálogo; o gancho de teste responde "Gravar" e a fase vai para revisão`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** `npm test` e `npm run e2e -w @aidlc/desktop` → PASS.
- [ ] **Step 5: Commit** `feat(desktop): canal de controle local com token para o comando e o MCP`.

---

### Task 5: Comando `aidlc`

**Files:**
- Create: `apps/cli/package.json` (`@aidlc/cli`, `bin: { aidlc: 'src/cli.js' }`, dependência `@aidlc/mcp`), `apps/cli/src/cli.js`, `apps/cli/src/format.js`, `apps/cli/test/cli.test.js`
- Modify: `package.json` da raiz (workspace), `apps/desktop/package.json` (dependência `@aidlc/cli`, para ir no pacote)

**Interfaces:**
- Consumes: `createClient`, `controlFilePath`, `runStdio` (Task 3).
- **`main(argv, { stdout, stderr, stdin, env, client? }) → Promise<exitCode>`**; o arquivo só chama `main` quando é o programa principal.
- Comandos (ajuda em pt-BR em `aidlc --help`):
  - `aidlc status [demanda]`
  - `aidlc proximo [demanda]`
  - `aidlc ler <demanda> <fase> [--versao N]`
  - `aidlc entregar <demanda> <fase> <arquivo|->` (`-` = entrada padrão; mais de 204 800 bytes recusado antes de conectar)
  - `aidlc abrir [demanda]`
  - `aidlc mcp` (servidor MCP por stdio)
  - `aidlc --version`, `aidlc --help`
  - `--json` em `status`, `proximo` e `ler`: imprime o `result` como JSON.
- Códigos de saída: 0 ok; 1 erro do app ou app fechado; 2 uso errado (com a ajuda curta em `stderr`).
- Node mais antigo que 22 → `stderr` "O comando aidlc precisa do Node 22 ou mais novo (encontrado: <versão>)." e saída 1, antes de qualquer `require` do SDK.
- `format.js`: texto legível para `status` e `proximo` (uma linha por fase, com "Sua vez" marcado), sem cores quando `stdout` não é TTY.
- `entregar` manda `cliente: 'aidlc (terminal)'`.

- [ ] **Step 1: testes que falham** (cliente falso injetado; um teste com servidor de controle real numa pasta temporária):
  - `cli: status imprime uma linha por fase com "Sua vez"; --json imprime o result`
  - `cli: entregar lê o arquivo e "-" lê a entrada padrão; acima de 200 KB sai com 2 sem conectar`
  - `cli: app fechado → stderr com o texto exato e saída 1`
  - `cli: comando desconhecido e argumentos faltando → saída 2 com a ajuda curta`
  - `cli: --version imprime a versão do package.json`
  - `cli: mcp inicia o servidor stdio` (processo filho responde a `initialize`)
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** `npm test -w @aidlc/cli` → PASS.
- [ ] **Step 5: Commit** `feat(cli): comando aidlc (status, próximo, ler, entregar, abrir, mcp)`.

---

### Task 6: Instalar o comando e configurar o MCP pelo app

**Files:**
- Create: `apps/desktop/src/cli-install.js`, `apps/desktop/test/cli-install.test.js`
- Modify: `apps/desktop/src/main.js` (menu)

**Interfaces:**
- **`findNode({ platform, env, exec }) → Promise<{ path, version } | null>`**: primeiro `node` do PATH (usar o `which` de `@aidlc/providers`), versão por `node --version`; `null` se não achar ou se a versão for menor que 22.
- **`launcherFor({ platform, nodePath, cliPath, controlFile, dev }) → { file, content }`**:
  - darwin: arquivo `~/.local/bin/aidlc`, conteúdo `#!/bin/sh` + `exec '<nodePath>' '<cliPath>' "$@"` (aspas simples escapadas). Com `dev`, antes do `exec`: `AIDLC_CONTROL_FILE='<controlFile>'; export AIDLC_CONTROL_FILE`.
  - win32: arquivo `%LOCALAPPDATA%\AI-DLC Workbench\bin\aidlc.cmd`, gravado em UTF-8 sem BOM e CRLF: `@echo off`, `chcp 65001 >nul`, `setlocal`, (só com `dev`: `set "AIDLC_CONTROL_FILE=<controlFile>"`), `"<nodePath>" "<cliPath>" %*`. Caminhos que começam com a pasta de `%LOCALAPPDATA%` ou `%APPDATA%` são escritos com a variável; todo `%` restante vira `%%`.
  - `cliPath` = `require.resolve('@aidlc/cli/src/cli.js')` trocando `app.asar` por `app.asar.unpacked` no pacote.
- **`installCli({ platform, env, homedir, fs, exec, execPath, cliPath, controlFile, dev }) → Promise<{ file, nodePath, pathOk, pathHint }>`**:
  - Sem Node 22+ (`findNode`) → erro com o texto da D5; nada é gravado.
  - macOS: `execPath` em `/Volumes/` ou com `/AppTranslocation/` → erro "Mova o AI-DLC Workbench para Aplicativos e abra de novo antes de instalar o comando.".
  - Grava o lançador (modo 755 no macOS).
  - macOS: `pathOk` = `~/.local/bin` está no PATH do shell de login (`loginShellPath` de `shell-env.js`); senão `pathHint` com a linha e o arquivo pelo `$SHELL`: zsh `~/.zprofile` (`export PATH="$HOME/.local/bin:$PATH"`), bash `~/.bash_profile` (a mesma linha), fish `~/.config/fish/config.fish` (`fish_add_path $HOME/.local/bin`).
  - Windows: lê o PATH cru do usuário com PowerShell `(Get-Item 'HKCU:\Environment').GetValue('Path', '', 'DoNotExpandEnvironmentNames')`; se a pasta faltar (comparação sem diferenciar maiúsculas, sem barra final), grava com `Set-ItemProperty -Path 'HKCU:\Environment' -Name Path -Type ExpandString -Value ...` e avisa o sistema com `[Environment]::SetEnvironmentVariable('AIDLC_PATH_REFRESH', $null, 'User')`. A pasta vai para o PowerShell pela variável de ambiente `AIDLC_BIN`, nunca interpolada no comando. Nunca `setx`.
- **`mcpConfig({ nodePath, cliPath, controlFile, dev, flavor }) → string`** (JSON com 2 espaços), sem depender do lançador nem do shell:
  - `flavor: 'mcpServers'` (Claude Code, Cursor): `{ "mcpServers": { "aidlc": { "command": nodePath, "args": [cliPath, "mcp"] } } }`.
  - `flavor: 'servers'` (VS Code): `{ "servers": { "aidlc": { "type": "stdio", "command": nodePath, "args": [cliPath, "mcp"] } } }`.
  - Com `dev`, `"env": { "AIDLC_CONTROL_FILE": controlFile }` no item.
- **Menu do app** (macOS: menu do app; Windows: Arquivo): "Instalar o comando aidlc no terminal…" (diálogo com o resultado e o `pathHint`), "Copiar configuração do MCP (Claude Code e Cursor)" e "Copiar configuração do MCP (VS Code)". Os dois últimos procuram o Node como o primeiro, copiam o JSON para a área de transferência e avisam "Configuração do MCP copiada. Cole no arquivo de MCP do seu agente.".

- [ ] **Step 1: testes que falham:**
  - `launcher: macOS com aspas simples no caminho; Windows com espaços, acentos e %, chcp 65001, CRLF, %LOCALAPPDATA% e %*`
  - `launcher: AIDLC_CONTROL_FILE só com dev`
  - `install: sem Node 22+ não grava nada e dá o texto exato`
  - `install: macOS grava 755; pathHint segue o $SHELL (zsh, bash, fish)`
  - `install: macOS em /Volumes/ ou AppTranslocation recusa com o texto exato`
  - `install: Windows acrescenta a pasta uma vez só; PATH de 1500 caracteres volta inteiro; %USERPROFILE%\\x volta cru e o tipo é ExpandString; a pasta vai por AIDLC_BIN; nunca chama setx`
  - `mcpConfig: os dois formatos com nodePath e args [cliPath, "mcp"]; env só com dev`
  - CI (só Windows, job de testes): gerar o `.cmd` numa pasta temporária com acento e rodar `aidlc --version` por ele
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** `npm test` → PASS.
- [ ] **Step 5: Commit** `feat(desktop): instalar o comando aidlc e copiar a configuração do MCP`.

---

### Task 7: Links `aidlc://`

**Files:**
- Create: `apps/desktop/src/deep-link.js`, `apps/desktop/test/deep-link.test.js`
- Modify: `apps/desktop/src/main.js`, `apps/desktop/electron-builder.yml` (`protocols: [{ name: 'AI-DLC Workbench', schemes: ['aidlc'] }]`), `apps/desktop/e2e/integracoes.spec.js`

**Interfaces:**
- **`parseDeepLink(raw) → { kind: 'open' } | { kind: 'demand', key } | null`**:
  - Aceita só `aidlc://abrir` e `aidlc://demanda/<CHAVE>`, com `CHAVE` casando `^[A-Z][A-Z0-9]{0,9}-\d{1,6}$` (sem diferenciar maiúsculas; devolve em maiúsculas). Barra final opcional.
  - Recusa: outro esquema ou host, mais de 200 caracteres, `..`, qualquer `%`, query ou fragmento, caminho com mais partes.
- **`main.js`**:
  - `app.setAsDefaultProtocolClient('aidlc')` **só com `app.isPackaged`** (em dev, só com `AIDLC_DEV_PROTOCOL=1`; nunca no e2e), para não tirar o esquema do app instalado nem sujar o registro do CI.
  - macOS: `app.on('open-url')` registrado **antes** do `ready`. Nas duas plataformas, procurar no `argv` da primeira abertura e do `second-instance` o primeiro item que começa com `aidlc:`.
  - **`createLinkQueue({ apply }) → { push(raw), ready() }`** (em `deep-link.js`, puro): guarda os links até `ready()` (chamado depois de `hostPronto`) e depois aplica na hora.
  - Aplicar: mostra a janela; `demand` → `integration.open({ demanda: key })`; chave que não existe → aviso "Link do AI-DLC: a demanda <CHAVE> não existe nesta squad."; link inválido → aviso "Link do AI-DLC inválido." e log sem o link inteiro (só os 80 primeiros caracteres).

- [ ] **Step 1: testes que falham:**
  - `deepLink: abrir e demanda/PIX-123 (também pix-123 e com barra final)`
  - `deepLink: recusa http:, aidlc://outro, ../, %2e, query, fragmento, chave inválida e 201 caracteres`
  - `linkQueue: links antes de ready ficam guardados e saem em ordem; depois de ready saem na hora`
  - e2e `integracoes: uma segunda abertura com aidlc://demanda/<chave do exemplo> navega para a demanda; chave inexistente mostra o aviso` (segunda instância iniciada com `spawn(electron, ['.', 'aidlc://…'])`, como em `smoke.spec.js`)
  - e2e `integracoes: a primeira abertura com o link no argv navega depois que o host fica pronto`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** `npm test` e o e2e → PASS.
- [ ] **Step 5: Commit** `feat(desktop): links aidlc:// abrem o app na demanda`.

---

### Task 8: Bandeja, "Sua vez" e manter na bandeja

**Files:**
- Create: `apps/desktop/src/tray.js`, `apps/desktop/src/turn-notices.js`, `apps/desktop/test/turn-notices.test.js`, `apps/desktop/assets/tray/` (gerados de `build/icon.svg` pelo script de ícones: `tray.png` e `tray@2x.png` coloridos para o Windows; `trayTemplate.png` e `trayTemplate@2x.png` monocromáticos para o macOS — o nome precisa terminar em `Template`)
- Modify: `packages/engine/src/host/settings.js`, `apps/desktop/src/main.js`, `apps/desktop/src/host.js`, `apps/desktop/scripts/render-icon.js` (ou script novo), testes de prefs (7 → 9 campos), `apps/desktop/electron-builder.yml` (incluir `assets/`)

**Interfaces:**
- Consumes: `turnsFor` (Task 1), `createTurnWatch` (Task 2), `integration.open` (Task 4).
- **Configurações novas** em `SETTINGS`:
  - `notifyTurn`: `{ type: 'boolean', default: true, label: 'Avisar quando for sua vez', description: 'Mostra uma notificação do sistema quando uma fase passa a esperar por você (executar ou revisar).' }`
  - `closeToTray`: `{ type: 'boolean', default: true, label: 'Manter na bandeja ao fechar', description: 'Fechar a janela deixa o app na bandeja (Windows) ou na barra de menus (macOS) para avisar quando for sua vez. Use Sair para encerrar.' }`
- **`planTurnNotices(added, { max = 3 }) → [{ title, body, demandId }]`** (`turn-notices.js`, puro): só `mine`; título "Sua vez · <chave>"; corpo "<fase>: executar" ou "<fase>: revisar"; acima de `max`, as 3 primeiras e uma "Sua vez em mais N fases" (sem `demandId`).
- **`host`**: a cada `onState`, calcula `turnsFor(engine.state)` e passa ao `turnWatch`. Os `added` vão para a porta nova `ui.turnsChanged({ added, removed, turns })`, que entra no `checkPorts` (atualizar os testes de host com `ui` falso nesta task). Modo demonstração, tour ativo ou antes do `init` terminar → `reset()` e nada é emitido.
- **`tray.js`** — `createTray({ Tray, Menu, nativeImage, Notification, iconDir, platform, onOpen, onDemand, onQuit }) → { update(turns), notify(items), dispose() }`:
  - Tooltip "AI-DLC Workbench" ou "AI-DLC Workbench · Sua vez em N fases".
  - Menu: "Abrir o AI-DLC Workbench"; "Sua vez" (submenu com até 10 itens "<chave> · <fase> (executar|revisar)"; vazio fica desabilitado com "Nada esperando por você"); separador; "Sair".
  - Clique no ícone (Windows) mostra a janela.
  - `notify` usa `Notification` só se `Notification.isSupported()` e `notifyTurn` ligado; clique na notificação → `onDemand(demandId)`. Cada `Notification` fica guardada num `Set` até `click` ou `close` (senão o coletor de lixo perde o clique).
  - Windows: `app.setAppUserModelId(<appId do electron-builder.yml>)` no início, para as notificações saírem com o nome do app.
- **Fechar:** com `closeToTray` ligado e sem estar saindo, o `close` da janela principal vira `win.hide()`. Desligar o computador ou sair da sessão não pode ficar preso: marcar a saída no começo do `before-quit` e em `app.on('session-end')` (Windows). A regra atual do editor editável continua antes. `window-all-closed` não encerra quando a bandeja existe. macOS: `activate` (clique no Dock) mostra a janela. "Sair" (bandeja e menu) passa pelo `before-quit` de hoje.

- [ ] **Step 1: testes que falham:**
  - `turnNotices: só as minhas; executar/revisar; 5 vezes → 3 + "Sua vez em mais 2 fases"`
  - `host: abrir o app não notifica; nova vez depois de uma ação notifica uma vez; modo demo não notifica`
  - `settings: notifyTurn e closeToTray com padrão ligado; prefs monta 9 campos`
  - `tray: menu com "Nada esperando por você" sem vezes; com vezes, um item por vez (até 10)` (Electron falso)
  - e2e `integracoes: com closeToTray, fechar a janela esconde e o app continua respondendo pelo canal`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** `npm test` e o e2e → PASS.
- [ ] **Step 5: Commit** `feat(desktop): ícone na bandeja, notificação "Sua vez" e manter na bandeja ao fechar`.

---

### Task 9: Teams simulado numa janela

**Files:**
- Create: `packages/ui/shell/teams.html`, `packages/ui/shell/teams.js`, `apps/desktop/test/teams-page.test.js`
- Modify: `apps/desktop/src/main.js` (janela, `COMANDOS.teams = ['teamsReady']`), `apps/desktop/src/host.js` (`onNotices` e mensagens diretas), `packages/ui/media/ui.js` (texto do `localBanner`: "Teams simulado · as mensagens aparecem na janela Teams simulado"), `apps/desktop/e2e/integracoes.spec.js`

**Interfaces:**
- Consumes: `turnWatch` / `ui.turnsChanged` (Task 8).
- **Mensagens diretas simuladas.** Para cada vez nova (de qualquer pessoa, não só minha), o host registra no canal de log `teams` "[Teams simulado → mensagem direta para <nomes>] Sua vez: <chave> · <fase> (executar|revisar)." e guarda até 100 mensagens diretas em memória (somem ao fechar o app).
- **Janela "Teams simulado"** (shell, como `log.html`): duas seções.
  - "Canal <canal da squad>": os eventos com `simulatedTeams` do estado, mais novos primeiro, até 100, com hora e texto.
  - "Mensagens diretas": as guardadas acima.
  - Rodapé: "Simulado: nada é enviado ao Teams."
  - A página só manda `teamsReady`; o principal responde `{ type: 'teams', channel, messages, direct }` e manda de novo quando o estado muda.
- **Onde abre:** menu "Mostrar Teams simulado"; o comando `showTeamsLog` (faixa do Teams nas telas) passa a abrir esta janela.

- [ ] **Step 1: testes que falham:**
  - `página teams: CSP exata, só scripts app:, sem inline e sem innerHTML; manda só teamsReady`
  - `teams.js: mostra canal e diretas com textContent; lista vazia mostra "Nenhuma mensagem ainda."`
  - `host: nova vez gera mensagem direta para as pessoas do papel e linha no log teams`
  - e2e `integracoes: aprovar uma fase mostra a mensagem no canal da janela Teams simulado`
- [ ] **Step 2:** rodar → FAIL. **Step 3:** implementar. **Step 4:** `npm test` e o e2e → PASS.
- [ ] **Step 5: Commit** `feat(desktop): janela do Teams simulado com canal e mensagens diretas`.

---

### Task 10: Empacotamento, CI e documentação

**Files:**
- Modify: `apps/desktop/scripts/check-asar.js` (+ teste), `.github/workflows/ci.yml`, `README.md`, `packages/mcp/README.md` (novo), `apps/desktop/electron-builder.yml`

**Interfaces / entregas:**
- `electron-builder.yml`: `asarUnpack` com `@aidlc/cli`, `@aidlc/mcp` e o fechamento das dependências deles (SDK, zod e o que o SDK traz). Lista escrita no `yml`.
- `check-asar`:
  - exige em `app.asar.unpacked`: `node_modules/@aidlc/cli/src/cli.js`, `node_modules/@aidlc/mcp/src/server.js` e **cada** pacote do fechamento de dependências de `@aidlc/cli` (calculado pelos `package.json` instalados). Um pacote novo fora da lista falha com o nome dele;
  - exige `assets/tray/` no pacote;
  - a regra "sem módulo nativo" vale também para `app.asar.unpacked`.
- CI (macOS, depois do `dist`): rodar `node <app>/Contents/Resources/app.asar.unpacked/node_modules/@aidlc/cli/src/cli.js --version` e conferir a versão.
- CI: o guarda de contagem passa a exigir **5 resumos** (engine, providers, mcp, cli, desktop) e o novo mínimo = soma real depois das Tasks 1–9 (atualizar o comentário com a conta).
- README, seção "Integrações":
  - instalar o comando pelo menu; exemplos de `aidlc status`, `aidlc proximo`, `aidlc entregar`;
  - configurar o MCP no Claude Code, no VS Code e no Cursor (colar a configuração copiada);
  - links `aidlc://demanda/<CHAVE>`;
  - bandeja e "Sua vez"; Teams simulado;
  - o comando e o MCP precisam do Node 22+ na máquina (D5); nada depende de `RunAsNode`, que o incremento 6 desliga.
- Verificação manual no macOS com o `.dmg` gerado, com o app copiado para Aplicativos: instalar o comando pelo menu, rodar `aidlc --version` e `aidlc status` num terminal novo, abrir `aidlc://abrir` pelo `open`. Registrar o resultado no relatório da task.

- [ ] **Step 1:** testes do `check-asar` para as regras novas → FAIL. **Step 2:** implementar. **Step 3:** `npm test`, `npm run e2e -w @aidlc/desktop`, `npm run dist -w @aidlc/desktop` e `node apps/desktop/scripts/check-asar.js` → PASS.
- [ ] **Step 4: Commit** `build: comando aidlc e MCP no pacote, CI e README das integrações`.
