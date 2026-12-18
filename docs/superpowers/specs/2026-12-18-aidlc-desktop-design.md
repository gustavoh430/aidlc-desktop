# AI-DLC Desktop: desenho da plataforma

> Status: **aprovado em 2026-12-18** (decisões na seção 10). Pelo processo do superpowers, nada foi construído antes desta aprovação. Depois da aprovação, cada incremento da seção 8 vira um plano de implementação em `docs/superpowers/plans/`.

## 1. Intenção e motivo

O AI-DLC Workbench v2 (extensão do VS Code, versão 0.14.4) funciona, mas recebeu uma crítica central: está **preso à IDE**. Cada IDE usada pelas squads (VS Code, IntelliJ, Cursor…) exigiria uma extensão própria, mantida para sempre.

Queremos um **app desktop independente**, para Windows e macOS, que:
- conduza o ciclo AI-DLC (fases, skills, artefatos, aprovações, Git da squad) fora da IDE;
- use os agentes que as pessoas já têm (Copilot, Claude, Codex, Cursor) como executores;
- se conecte a qualquer harness por MCP, sem extensão por IDE.

O app nasce do código que já existe. A maior parte do produto (regras, pipeline, Git, telas) já roda fora do VS Code hoje: o servidor de prévia (`dev/preview-server.js`) prova isso.

## 2. Objetivos, não objetivos e antiobjetivos

**Objetivos**
1. Mesmas funcionalidades da v2 0.14.4 num app desktop: as telas (barra lateral e painel), os 10 tours, as fases, as skills, os artefatos, a pipeline com `compilar`, as várias aplicações, o Git da squad e as entregas com PR.
2. Rodar e ser instalado no **Windows 10/11 (x64)** e no **macOS 12+ (Intel e Apple Silicon)**.
3. Executar as fases com o agente escolhido: **Copilot SDK primeiro**, Claude em seguida, e a CLI do Cursor como alternativa. Todos atrás de uma única interface de provedor.
4. Expor o motor por **MCP**, para qualquer harness acionar o AI-DLC.
5. Visual trocável por **tokens**, sem mexer nas telas (ver seção 6.6).

**Não objetivos (por enquanto)**
- Linux (a arquitetura não impede; fica fora do escopo de testes e instaladores).
- Integração real com o Teams: continua simulada.
- Servidor central da squad (motor como serviço): o desenho deixa a porta aberta; o app roda local.
- Modo autônomo, em que o agente executa sozinho sem a pessoa: fica para depois do incremento 6.

**Antiobjetivos (o que não vamos fazer)**
- Reescrever as telas em React ou em outro framework agora.
- Duplicar regras de negócio entre o app, a extensão e a CLI: existe um único motor.
- Guardar tokens ou segredos em arquivo aberto, ou usar o fluxo interno de token do Copilot.
- Alterar a v1 (`aidlc-workbench/`) ou a versão IntelliJ.

## 3. Restrições

| Restrição | Origem |
|---|---|
| Reaproveitar o máximo do que já existe | Pedido do usuário |
| Windows e macOS | Pedido do usuário |
| Construção com o plugin **superpowers** (spec → plano → execução por subagentes, TDD, worktrees) | Pedido do usuário |
| Interface em pt-BR; dados de exemplo fictícios | Regra do projeto |
| Montar a tela só via DOM e `textContent`; CSP estrita | Regra do projeto |
| JavaScript em CommonJS hoje; TypeScript entra aos poucos (`allowJs`) | Decisão da stack |
| Baixar o Electron (~100 MB) e outras dependências exige autorização explícita do usuário | Regra do projeto |
| Agentes externos só pelos caminhos oficiais (SDKs, CLIs, MCP) | Decisão de arquitetura |

## 4. Abordagens consideradas (já decididas em conversa)

| Decisão | Opções avaliadas | Escolhida | Por quê |
|---|---|---|---|
| Tecnologia do app | Electron · Tauri · web local com navegador | **Electron** | Reaproveita 100% do Node e do HTML atuais; é o padrão das ferramentas de dev (VS Code, Cursor, GitHub Desktop) |
| Integração com agentes | MCP · gateway de modelos · CLI · SDK | **SDK como principal, CLI como alternativa, MCP como complemento** | O SDK é o mais rápido (roda no mesmo processo, sessão persistente, permissões na nossa tela); a CLI cobre quem não tem SDK; o MCP dá acesso a todos os harnesses |
| Onde roda o motor | Local · serviço da squad · híbrido | **Local agora, com o motor isolado num pacote** | Entrega mais rápida; o mesmo pacote vira serviço depois |
| Identidade | Login com papel · só identidade | **Só identidade (login GitHub)** | O papel continua no cadastro da squad, no Git |
| Telas | Reescrever em React · manter | **Manter as telas atuais** | Já funcionam fora do VS Code; só troca o canal de mensagens |

## 5. O que reaproveitamos (medido no código da v2 0.14.4)

| Parte | Linhas | Depende do VS Code? | Destino |
|---|---|---|---|
| `src/core/*` (regras: fases, manifest, artefatos, ações, sinais, tours…) | 5.344 | Não | `packages/engine/src/core`, **sem alteração** |
| `src/engine.js`, `pipeline.js`, `delivery.js`, `codebase.js`, `multiapp.js`, `tour.js`, `workspace.js`, `git/` | 2.320 | Não | `packages/engine/src`, **sem alteração** |
| `media/*` (telas, estilos, fontes, tours visuais) | 2.941 | Só o objeto de `acquireVsCodeApi()` (`postMessage`, `getState`, `setState`) | `packages/ui`, trocando esse objeto por um adaptador |
| `test/*` (12 arquivos; `npm test` conta 86 testes) | 2.848 | Não | Acompanham o pacote `engine`; devem continuar passando |
| `dev/preview-server.js` | 144 | Não | Referência para o processo principal; não tem estado real nem pipeline real |
| `src/extension.js` | 1.136 | **Sim** | Dividido em duas partes (abaixo) |
| `src/chat.js`, `copilot.js` | 734 | **Sim** | Substituídos pelo painel de conversa e pelos provedores (6.3 e 6.4) |

**Cerca de 85% do código (10.605 de 12.475 linhas, fora os testes) entra sem alteração.** O ponto que mais ajuda: o motor já recebe tudo de fora (injeção de dependências):
- `new Engine({ load, save, repo, pipeline, onState, onProgress, … })`;
- `runPhase(llm, state, demanda, fase, hooks)`, em que `llm` tem só `pickModel` e `stream`, e `hooks.code` tem `runCommand`, `tree`, `exists` e `toolsFor`.

Ou seja, o "provedor de execução" e o "host" já existem como portas; o app desktop só precisa de novos adaptadores.

**Atenção: a `extension.js` não é só "cola" com o VS Code.** Cerca de 560 linhas dela são lógica real que o app precisa e que **não pode ser perdida**:
- **pipeline real:** `runPipeline`, `commandRunner`, as pausas (`askPause`, `decidePause`);
- **Git da squad:** clone gerenciado (`cloneManaged`, `rebindRepo`, `managedRoot`) e `broadcastState`, que religa o repositório quando o cadastro muda;
- **entregas:** `deliverPr`, `deliverPerApp`, `resolveApp`, `appCloneOf`;
- **robustez das ações:** a nova tentativa de `act()` quando o estado está desatualizado, e a fila de navegação pendente até a tela ficar pronta (`afterReady`, `pendingNavigate`);
- **artefatos:** trava, edição e publicação (linhas 810 a 950).

Essa lógica é **extraída** (não reescrita) para `packages/engine/src/host/`. O que ela pede ao VS Code passa a ser uma porta (`confirm`, `notify`, `progress`, `openExternal`, `pickFolder`, `gitAuth`), implementada pelo desktop e, se um dia voltar, pela extensão fina. Só a parte que é cola de fato (registro de views e comandos, `html()` com CSP e nonce, barra de status) é reescrita no Electron.

## 6. Decisões de desenho

### 6.1 Estrutura do repositório

Novo repositório Git `aidlc-desktop/`, um monorepo com workspaces do npm:

```text
packages/
  engine/    ← src/ da v2 com a mesma estrutura interna (core/, git/, engine.js, pipeline.js…)
             + src/host/ (lógica extraída da extension.js) + test/ da v2
  ui/        ← media/ da v2 + adaptador de canal (vscode | electron | http)
  providers/ ← provedores de execução: copilot-sdk, claude, cli, falso (testes)
  mcp/       ← servidor MCP do AI-DLC
apps/
  desktop/   ← Electron: processo principal, preload, serviços do host, empacotamento
  cli/       ← comando aidlc (incremento 5)
```

O `core` fica **dentro** do pacote `engine` com a mesma estrutura de pastas da v2: assim todos os `require('./core/…')` continuam valendo e a cópia do incremento 0 é literal. Separar o `core` num pacote próprio fica para quando houver um segundo consumidor (a CLI ou o serviço da squad).

A v2 (`aidlc-workbench-figma/`) fica **congelada em 0.14.4**: recebe só correções até o app substituí-la. Uma extensão fina do VS Code, se ainda for útil, vira `apps/vscode` usando os mesmos pacotes (fora do escopo deste documento).

### 6.2 Processos do Electron

| Processo | O que roda |
|---|---|
| Principal | Motor (`Engine`), Git, serviços do host, servidor MCP, provedores de execução |
| Utilitário (`utilityProcess`) | Cada execução de fase, isolada: um travamento não congela a janela, e "Cancelar" encerra só a execução |
| Janela (renderer) | As telas atuais, sem Node e sem acesso ao disco |
| Preload (`contextBridge`) | Expõe `window.aidlc = { post(msg), onMessage(cb) }` com a mesma forma de mensagem de hoje (`requestId`, `action`, `payload`, `stateRevision`) |

**Janela e páginas**
- Uma janela com duas áreas (`WebContentsView`): a barra lateral, com 360 px, e o painel. É o mesmo arranjo da prévia, que usa dois iframes.
- As páginas saem de um protocolo próprio `app://`, registrado como privilegiado antes de o app ficar pronto (`app.ready`).
- Cada página é um `index.html` estático, com a CSP declarada nela. Hoje o HTML é montado pela `html()` da extensão, com nonce e `cspSource`.
- A CSP libera `app:` em `style-src`, `font-src` e `img-src`, e `data:` para o SVG embutido no CSS.

**Adaptador do canal (`packages/ui`)**
- Substitui o objeto de `acquireVsCodeApi()` pelos mesmos três métodos: `postMessage`, `getState` e `setState`. O estado da tela vai para o `sessionStorage`.
- Entrega as mensagens do motor como eventos `message` da `window`, que é o que o `ui.js` já escuta.
- O canal é escolhido em tempo de execução: `acquireVsCodeApi` (extensão), `window.aidlc` (desktop) ou SSE/HTTP (prévia). As telas não mudam.

**Preload com sandbox**
- Um único arquivo, que só usa `contextBridge` e `ipcRenderer`. Com `sandbox: true`, o preload não pode carregar outros módulos.

**Instância e estado**
- Uma só instância do app (`requestSingleInstanceLock`).
- Tamanho e posição da janela lembrados entre aberturas.
- Estado em `userData/state.json`, gravado de forma atômica: escreve num arquivo temporário e depois renomeia.

### 6.3 Serviços do host (substituem a API do VS Code)

| Uso hoje na `extension.js` | Ocorrências | Equivalente no desktop |
|---|---|---|
| `showWarning/Information/ErrorMessage` | 44 | Avisos dentro do app (o componente Toast já existe) e `dialog.showMessageBox` para confirmações |
| `commands.executeCommand` | 19 | Chamadas diretas a funções do motor |
| `openTextDocument` / `showTextDocument` / `ViewColumn` | 22 | Visualizador e editor de artefatos com **Monaco**, incluindo a edição com trava |
| `setStatusBarMessage` / `withProgress` | 9 | Barra de status e progresso no próprio app |
| `globalState` | — | Arquivo JSON na pasta de dados do app (`app.getPath('userData')`) |
| `workspaceFolders` / `updateWorkspaceFolders` | 4 | Pasta de trabalho escolhida pela pessoa (`dialog.showOpenDialog`), lembrada por squad |
| `getConfiguration` | 3 | Tela de Configurações (as 5 configurações atuais) |
| `createOutputChannel` | 3 | `electron-log` + painel de log |
| `authentication.getSession` | 2 | Login GitHub com código no navegador (device flow); token no `safeStorage` |
| `env.openExternal` | 2 | `shell.openExternal`, só para URLs `https:` |
| `chat.createChatParticipant` + `chat.js` | — | Painel de conversa no app (discovery com o PO), usando o mesmo provedor |
| `vscode.lm` (`copilot.js`) | — | Provedor Copilot SDK (6.4) |

### 6.4 Provedores de execução

Interface única, compatível com a que a pipeline já usa:

```text
Provider {
  id, label
  available(): Promise<{ ok, motivo? }>   // SDK instalado? login feito? licença?
  pickModel(preferencia): Promise<{ name }>
  stream(model, messages, onChars, { signal }): Promise<string>
}
```

| Provedor | Pacote | Licença | Incremento |
|---|---|---|---|
| Falso (testes e prévia) | — | — | 1 |
| **Copilot SDK** | `@github/copilot-sdk` | Assinatura Copilot de cada pessoa (login GitHub) | 4 |
| Claude | `@anthropic-ai/sdk` (modo modelo); Claude Agent SDK no modo agente | Conta da empresa (API, Bedrock, Vertex ou Foundry) | 4 |
| CLI (Cursor, Codex, Copilot CLI) | Processo filho, sem interação | Da pessoa | 4 |

Nos incrementos 1 a 6 o provedor funciona no **modo modelo**: devolve texto, e o motor aplica blocos, compila e corrige, exatamente como hoje. O **modo agente**, em que o SDK edita arquivos com permissões controladas pela nossa tela, fica para depois.

### 6.5 Windows e macOS

| Tema | Decisão |
|---|---|
| Instaladores | electron-builder: NSIS `.exe` (Windows x64) e `.dmg` universal (macOS Intel + Apple Silicon) |
| Assinatura | Windows: certificado Authenticode da empresa. macOS: Developer ID + notarização. Sem assinatura nos incrementos 1 a 5 (só uso interno) |
| Atualização automática | `electron-updater` apontando para um servidor interno (macOS exige app assinado) |
| Comandos | `build.js` já traduz `./mvnw` → `mvnw.cmd`. Processos filhos com `shell: true` só no Windows, por causa de `.cmd` e `.bat` |
| Caminhos | Sempre `path.join` e `path.resolve`; testes com caminhos que têm espaço e acento |
| Fim de linha | `.gitattributes` com `* text=auto eol=lf` nos repositórios gerados pelo app |
| Git | Exige `git` instalado (Git for Windows). O app verifica na primeira execução e explica como instalar. No macOS sem as Command Line Tools, `/usr/bin/git` abre um diálogo de instalação: a verificação precisa tolerar isso |
| `PATH` no macOS | Aberto pelo Finder ou pelo Dock, o app não herda o `PATH` do terminal, e `git`, `mvn` e `node` "somem". Na inicialização, o app lê o `PATH` do shell de login da pessoa |
| Módulos nativos | Nenhum (nada de `keytar` ou `better-sqlite3`). Eles quebram o build universal do macOS; para segredos, o `safeStorage` já basta |
| Builds sem assinatura | Documentar como liberar no Gatekeeper (macOS 15+) e no SmartScreen; o teste de fumaça do CI abre o build sem assinatura |
| Segredos | `safeStorage` (DPAPI no Windows, Keychain no macOS) |
| Link `aidlc://` | `app.setAsDefaultProtocolClient`, com tratamento separado para Windows (`second-instance`) e macOS (`open-url`) |
| CI | GitHub Actions com matriz `windows-latest` + `macos-latest`: testes unitários, Playwright e geração dos instaladores |

### 6.6 Visual trocável

- As 24 variáveis de `styles.css` passam a ser geradas de um arquivo de tokens (`tokens.json`, formato W3C/DTCG) via **Style Dictionary**.
- Os tokens ficam em três camadas: base, semântica e componente.
- Trocar o padrão visual da empresa passa a significar trocar `tokens.json`.
- Tema claro: um segundo conjunto de tokens.

### 6.7 Segurança do Electron

- Janela com `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` e `webSecurity: true`.
- CSP estrita: só arquivos do próprio app.
- Navegação e janelas novas bloqueadas.
- IPC: um único canal, validando quem envia (`event.senderFrame`) e aceitando só as ações conhecidas pelo motor.
- `@electron/fuses` no pacote final: desligar `RunAsNode` e o inspetor de Node.
- MCP escutando só em `127.0.0.1` ou por stdio.

### 6.8 Testes

| Nível | Ferramenta | Onde roda |
|---|---|---|
| Unidade e motor | `node:test` (os 86 atuais + novos) | CI, Windows e macOS |
| Provedores | `node:test` com o provedor falso e contratos gravados | CI |
| App ponta a ponta | Playwright para Electron; os 10 tours viram roteiros | CI, Windows e macOS |
| Instalador | Instalar, abrir e fechar (smoke) | CI, nos incrementos 1 e 6 |

## 7. Como o superpowers conduz a construção

1. **Este documento** (brainstorming) → aprovação do usuário.
2. **Um plano por incremento** (`superpowers:writing-plans`), salvo em `docs/superpowers/plans/AAAA-MM-DD-incremento-N-<nome>.md`. Cada tarefa segue o ciclo de TDD: teste falhando, implementação mínima, teste passando, commit.
3. **Execução** com `superpowers:subagent-driven-development`:
   - trabalho em worktree (`superpowers:using-git-worktrees`), nunca direto na `main`;
   - um subagente implementador por tarefa e um revisor por tarefa, com revisão do branch inteiro no fim;
   - o agente **electron-pro** implementa as tarefas do Electron; o motor e as telas ficam com o implementador padrão;
   - o processo só para nos casos previstos: ações irreversíveis, segurança, publicar ou enviar algo, ou um plano quebrado.
4. **Fechamento** com `superpowers:verification-before-completion` e `superpowers:finishing-a-development-branch`: o push e o PR só acontecem com o seu pedido.

Pré-requisitos:
- o plugin superpowers precisa estar carregado na sessão que vai construir (nesta sessão ele não carregou: abra uma sessão nova na pasta `aidlc-desktop/`);
- o repositório `aidlc-desktop/` precisa ser criado com `git init` (primeira tarefa do incremento 0).

## 8. Incrementos

Cada incremento termina com algo que roda nos dois sistemas e com os testes verdes no CI.

| # | Incremento | Entrega verificável | Reaproveitamento |
|---|---|---|---|
| **0** | **Fundação** | `git init`; monorepo com `engine` (incluindo `core` e os testes) e `ui` copiados literalmente da v2 0.14.4; os 86 testes passam; CI com matriz Windows + macOS | Total |
| **1** | **Casca desktop** | O app Electron abre as telas atuais (barra lateral + painel) com o motor no processo principal, via preload + IPC e `app://`; estado salvo em arquivo; **modo demonstração e os 10 tours funcionam, ainda sem repositório real**; instaladores `.exe` e `.dmg` sem assinatura; teste Playwright de fumaça nos dois sistemas | `preview-server.js` como referência; telas sem alteração |
| **2** | **Serviços do host** | Lógica real da `extension.js` extraída para `engine/src/host` com portas e testes; avisos, confirmações, progresso, log, Configurações, escolha da pasta de trabalho, visualizador e editor de artefatos com Monaco (com trava) | ~560 linhas da `extension.js`; regras de trava e artefatos do `core` |
| **3** | **Identidade e Git da squad** | Login GitHub (device flow) com token no `safeStorage`; cadastro da squad; repositório gerenciado; entregas e PR por link de comparação, como hoje | `git/repo.js`, `delivery.js` |
| **4** | **Provedores de execução** | Fases rodando com Copilot SDK, Claude e CLI do Cursor; escolha do modelo; cancelamento; conversa de discovery com o PO no app | `pipeline.js` (sem mudar a interface `llm`), prompts e skills |
| **5** | **Integrações** | Servidor MCP (`aidlc_status`, `aidlc_proximo_passo`, `aidlc_entregar_passo`…); comando `aidlc` na linha de comando; link `aidlc://`; ícone na bandeja e notificação "Sua vez"; Teams simulado | Motor e ações |
| **6** | **Distribuição** | Assinatura e notarização; atualização automática a partir do servidor interno; fuses; checklist de segurança; tokens visuais com Style Dictionary | — |

Depois do incremento 6: modo agente (SDK edita arquivos com permissões), motor como serviço da squad e extensão fina do VS Code.

## 9. Fica para quem constrói

- Nomes internos de módulos e arquivos dentro de cada pacote, respeitando a estrutura da seção 6.1.
- Como dividir cada incremento em tarefas (definido nos planos).
- Versões exatas das dependências: a mais recente estável na data do plano.
- O desenho do painel de log e da barra de status, seguindo os componentes que já existem no Figma.

## 10. Decisões do usuário (2026-12-18)

| # | Tema | Decisão |
|---|---|---|
| 1 | Certificados de assinatura | **Em aberto**: o usuário não sabe se a empresa tem. Até o incremento 6, os builds saem sem assinatura, com o passo a passo para liberar no SmartScreen e no Gatekeeper |
| 2 | Onde publicar instaladores e atualizações | **GitHub Releases em repositório privado.** Repositório privado exige token para baixar atualizações: o `electron-updater` usa o token do login GitHub da pessoa (incremento 3), nunca um token embutido no app |
| 3 | Claude | **Conta pessoal na máquina do usuário (testes) e conta de API da empresa (uso real).** Uma assinatura pessoal do claude.ai não serve de credencial para o app: para testar, o usuário entra com `ant auth login` (conta do Console) ou uma chave de API, e quem roda o comando é ele. O app nunca recebe nem guarda a chave em arquivo aberto |
| 4 | Repositório | **Repositório novo e privado na conta GitHub do usuário.** O push só acontece com o pedido dele |
| 5 | Download do Electron e das dependências | **Autorizado** para o incremento 0 em diante (npm, Electron, electron-builder, Playwright) |
| 6 | Extensão v2 | **Congelada em 0.14.4** |
| 7 | Escopo do incremento 1 | **Aprovado**: só o modo demonstração e os tours, sem repositório real; cadastro da squad e clone no incremento 3 |
| 8 | Nome e ícone | Nome **"AI-DLC Workbench"**. **Ícone novo**, criado no incremento 1: SVG de origem, mais `.ico` (Windows), `.icns` (macOS) e PNGs. Deve representar o ciclo de desenvolvimento com IA e usar as cores dos tokens (fundo `#0F172A`, destaque `#22C55E`) |

O usuário respondeu às perguntas e pediu a construção com o superpowers: **desenho aprovado**, com o item 1 em aberto.
