# Incremento 3 (Identidade e Git da squad): plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIO: use superpowers:subagent-driven-development (ou superpowers:executing-plans) para executar este plano tarefa por tarefa. Os passos usam caixas (`- [ ]`) para acompanhamento.

**Objetivo:** o app desktop passa a trabalhar com o repositório Git da squad, como a v2 faz hoje:
- clona o repositório num clone gerenciado, conecta e sincroniza;
- grava cada ação como commit e push;
- refaz o clone sem perder o que não foi publicado;
- ao aprovar, abre o PR no repositório da aplicação, pela API do GitHub ou pelo link de comparação.

A identidade vem do login GitHub por device flow. O token fica só no `safeStorage`.

**Arquitetura:** segue o padrão do incremento 2.
- A lógica sai da `extension.js` da v2 para serviços puros em `packages/engine/src/host/`: `github.js`, `repo-service.js` e `delivery-service.js`. Eles recebem portas (inclusive `git` e `fetch`) e são testados com repositórios Git locais (`git init --bare` em pasta temporária) e `fetch` falso.
- O `apps/desktop/src/host.js` monta esses serviços. Novos módulos sem Electron: `secrets.js`, `shell-env.js` e `git-check.js`.
- O `main.js` liga as portas ao Electron:
  - `safeStorage`, `net.fetch`, `clipboard`, `shell.openExternal` e `shell.openPath`;
  - a seção "Conta do GitHub" em Configurações;
  - a ação do aviso na barra de status;
  - a janela de mudanças de código, que é um Monaco diff de vários arquivos.

**Stack:** sem dependência nova. Electron 45.8.2, Monaco 0.58.0, electron-log 5.4.4, `git` instalado na máquina, `node:test`, Playwright 1.66.1.

**Spec:** `docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md`: seções 6.3 (`authentication.getSession`, `env.openExternal`, `workspaceFolders`), 6.5 (Git, `PATH` no macOS, segredos), 6.7, 6.8 e 8, item 3.

**Base:** branch `incremento-3-identidade-git`, criada a partir da `main` (5357e4d, com o incremento 2), no worktree `.worktrees/incremento-3`. Referência somente leitura: `V2=".../aidlc-workbench-figma/src/extension.js"`. As funções de lá são `managedRoot`, `rebindRepo`, `cloneManaged`, `cloneRepo`, `recloneRepo`, `onSalvage`, `promptConnect`, `openFolderOf`, `appCloneOf`, `resolveApp`, `codeRoot`, `deliverPr`, `deliverPerApp`, `showCodeDiff`, `openPrLink`, `logCheck`, `onRemote`, além do `onEffect` e do trecho de `activate` que liga o repositório.

## Restrições globais

- Interface em pt-BR; dados de exemplo fictícios. Montar tela só via DOM e `textContent`.
- **`packages/engine/src/core/**` não muda.** O motor ganha `packages/engine/src/host/{github,repo-service,delivery-service}.js` e testes `packages/engine/test/host-*.test.js`. Dentro de `host/` também mudam `status.js` (Task 4) e `index.js`. Os textos de `engine.js` e `git/repo.js` só mudam na Task 8 (Ruling Q5).
- **`packages/ui/media/` só muda na Task 8** (vocabulário, Ruling Q5).
- **Token nunca sai do processo principal.** Ele não entra em estado, log, `config.json`, argv de processo filho, mensagem para página, URL ou `localStorage`. Só pode estar:
  - no cofre, `userData/github.bin`, cifrado pelo `safeStorage`;
  - em memória no principal;
  - no cabeçalho `Authorization` de uma requisição à API;
  - no ambiente de um `git` filho de **rede** (`clone`, `fetch`, `pull`, `push`, `ls-remote`), como `GIT_CONFIG_KEY_n=http.https://github.com/.extraheader` e `GIT_CONFIG_VALUE_n=AUTHORIZATION: basic <base64(x-access-token:<token>)>`, onde `n` é o próximo índice depois dos `GIT_CONFIG_*` que o `gitEnv` já monta (Ruling R8).
- **URLs abertas fora do app:** `shell.openExternal` só aceita `https:` com `hostname === 'github.com'`, conferido com `new URL()`. A exceção é o `verification_uri` do device flow, que já passou pela checagem da Task 1.
- **`shell.openPath`** só abre a pasta do clone gerenciado ou a pasta de trabalho da squad, nunca um caminho vindo de página.
- O registro de páginas, a checagem de remetente, os comandos por página (P11), a CSP e o endurecimento do incremento 2 continuam valendo para as páginas novas e alteradas.
- Git em segundo plano sem prompt (`GIT_TERMINAL_PROMPT=0`, SSH `BatchMode`), como o `gitEnv` já faz. O app nunca pede senha.
- **Variáveis de ambiente de teste** (`AIDLC_E2E_*`) só valem com `!app.isPackaged`; o pacote final as ignora.
- `npm test` (raiz) roda só testes de unidade. O e2e não acessa a rede: os repositórios são locais e o GitHub é um servidor falso em `127.0.0.1`.
- **Identidade Git nos testes:** testes e e2e usam `GIT_CONFIG_GLOBAL=<tmp>/gitconfig`, com `user.name` e `user.email` fictícios. Não usar `GIT_CONFIG_COUNT` para isso.
- Commits locais na branch `incremento-3-identidade-git`. **Push só com pedido do usuário.**

## Rulings (antes da execução; Q1, Q2 e Q5 pedem decisão do usuário)

- **Ruling Q1: OAuth App (decisão do usuário).**
  - **Por que é preciso:** o device flow exige um OAuth App com "Enable Device Flow". O Client ID não é segredo, e não há client secret.
  - **Recomendação:** criar o OAuth App **na organização da empresa**. Se a organização tiver "OAuth App access restrictions", tokens de um app da conta pessoal não alcançam os repositórios privados dela até um admin aprovar.
  - Nunca reaproveitar o Client ID do VS Code ou do GitHub CLI.
  - O Client ID vai em `apps/desktop/src/github-oauth.json` (`{ "clientId": "" }` até a decisão). Fica dentro de `src/`, que o `electron-builder` já empacota, e o `check-asar.js` confere que ele existe no asar.
  - **Sem Client ID:** "Login do GitHub ainda não configurado neste build", e o app segue como a v2 sem sessão (credenciais Git da máquina e link de comparação).
  - **Alternativa para depois:** um GitHub App com device flow, com tokens finos e que expiram, mas que pede guardar o refresh token.
- **Ruling Q2: modo local até existir clone, sem perder demanda local (decisão do usuário).**
  - Sem clone, o "só nesta máquina" do incremento 2 continua, e o P15 segue valendo.
  - Com clone, vale a regra da v2 (`requireRepo`, RN-81). O host liga `engine.o.requireRepo = !!engine.repo`; o motor lê essa opção a cada ação.
  - **Risco tratado:** quando o repositório já tem `.aidlc/`, conectar substitui as demandas locais pelas do repositório (`mergeShared`), sem aviso. Por isso:
    - (a) se o estado tem demandas cujas chaves não existem no repositório, o app **não conecta sozinho**. Ele chama `ui.showRepoFlow()`, cujo diálogo já diz que "as demandas só desta máquina … são substituídas";
    - (b) antes da primeira conexão de um estado com demandas locais, o app copia `state.json` para `state.antes-da-conexao.json` e abre os artefatos dessas demandas como "(não publicado)".
  - **Alternativa:** exigir o repositório desde o cadastro, como na v2. Nesse caso o P15 perde o sentido.
- **Ruling Q3: escopo `repo`.** É o mesmo do `getSession('github', ['repo'])` da v2. O token serve:
  - para a API de PR;
  - para tentar de novo, com ele, os `git` de rede recusados pela credencial da máquina (Ruling R1);
  - mais tarde, para o `electron-updater` (incremento 6).
- **Ruling Q4: cofre.**
  - `safeStorage` disponível: token cifrado em `userData/github.bin` (modo `0o600`, gravação atômica), decifrado uma vez e guardado em memória.
  - Decifrar falha (por exemplo, a pessoa negou o acesso ao Keychain num build novo com assinatura ad-hoc): o arquivo é apagado, e o aviso diz "Sessão do GitHub perdida neste computador. Entre de novo.".
  - Sem `safeStorage` (Linux sem chaveiro, fora do alvo): só memória, e a seção mostra "O login vale só até fechar o app (sem cofre do sistema)".
  - **e2e:** `AIDLC_E2E_SECRETS=arquivo-falso` troca o `safeStorage` por uma transformação reversível gravada no mesmo `github.bin`. Assim o token sobrevive a reabrir o app (Foco 4) e o Keychain da máquina não é tocado.
- **Ruling Q5: vocabulário do desktop (decisão do usuário sobre o escopo).**
  - Textos dos fluxos que este incremento liga falam em "extensão" e "VS Code": clonar, conectar, sincronizar, clonar de novo, PR e a tela Repositório. A Task 8 troca esses textos pela tabela da própria task.
  - Os textos de chat, Copilot e tour ficam para o incremento 4.
  - O README que o motor grava no repositório da squad não muda, porque é compartilhado com quem usa a v2.
- **Ruling Q6: comandos que saem do adiado.**
  - `cloneRepo`, `recloneRepo`, `codeDiff`, `openPr` e `syncNow` passam a funcionar.
  - `addToWorkspace` e `openConfigFolder` não têm "workspace" no desktop. Com clone, os dois viram "Mostrar a pasta do clone" (`reveal(cloneRoot())`); sem clone, chamam `clone()`.
  - O login não é comando `ui`: ele vive na página `prefs`.
  - Só `openChat` continua adiado, para o incremento 4.
- **Ruling Q7: repositório da aplicação.**
  - **Fase de uma aplicação:** o `codeRoot()` é a pasta de trabalho, se tiver `.git` e não for o clone da squad. Senão, a entrega falha com: "a pasta de trabalho não é um repositório Git da aplicação; escolha a pasta em Configurações e clique em "Tentar de novo"".
  - **Fase por aplicação** (`pr.expected` + `provenance.apps`): a pasta de trabalho é usada se o `origin` bater (`sameRepo`); senão, o clone gerenciado da aplicação (`appCloneParent`), como na v2.
  - Nos dois casos o PR sai de uma worktree temporária (`worktreeBase`), e a pasta da pessoa não é tocada.
- **Ruling Q8: o editor continua no estado.** O desktop nunca edita arquivo dentro do clone; publicar chama `artifact.saveVersion`, e o motor grava o arquivo no commit.
- **Ruling Q9: `PATH` e Git na inicialização.**
  - O `createHost` continua síncrono. O `hostPronto` passa a ser:

    ```js
    (async () => {
      await aplicarPath();
      gitOk = await checkGit(...);
      return host.init({ gitOk });
    })()
    ```

    As páginas já esperam o `hostPronto`. Sem Git, o host não clona nem conecta.
  - No macOS, o `PATH` do shell de login entra **na frente** do atual (sem repetir), para `/opt/homebrew/bin` vencer `/usr/bin`.
  - "Git resolvido" é o primeiro `git` (`git.exe` no Windows) achado varrendo o `PATH` com `fs.accessSync(X_OK)`, sem abrir processo.
  - No macOS, se o resolvido for `/usr/bin/git` e `xcode-select -p` falhar, o app não chama o git, porque isso abriria o instalador.
- **Ruling R1: token em todo `git` de rede do clone da squad.**
  - O `repo-service` exporta `class TokenRepo extends Repo`. Ela sobrescreve `run(args, opts)` só para os subcomandos de rede (`fetch`, `pull`, `push`, `ls-remote`).
  - Primeiro roda com a credencial da máquina. Se a falha bater com `AUTH_RE`, o `origin` for `https://github.com/…` e `getToken()` der token, tenta de novo uma vez com o env de R8.
  - Todo clone da squad usa `TokenRepo`, nunca `new Repo(…)`.
- **Ruling R2: clonar não cria estrutura sozinho.**
  - Origin com `.aidlc/`: o `autoConnect` conecta, sujeito ao Q2 (a).
  - Origin vazio: o app chama `ui.showRepoFlow()`, e o diálogo "Criar estrutura e conectar" faz `repo.connect` com `includeLocal: true`.
- **Ruling R3: clone com fallback sem `cloneInto`.**
  - `cloneWithFallback(url, parent)` fica no `repo-service`, usa o `git` injetado e é exportado para o `delivery-service`. Ele repete o `cloneInto`:
    - pasta `parent/<nome do repo>`, como o `cloneManaged` da v2;
    - `-c core.longpaths=true` no win32;
    - `--` antes da URL;
    - apaga a pasta em falha;
    - os mesmos passos do `checkoutBranch`.
  - Se já existe um clone (`managedRoot`), ele é reaproveitado.
- **Ruling R4: ação nos avisos.**
  - `ui.notify(level, text, action?)` com `action = { label, url }`. O toast do painel mostra o texto.
  - A ação aparece por 15 s num botão `#btn-acao` da barra de status, com o `label`. A URL fica guardada no principal e nunca vai para a página.
  - O clique manda `{ type:'host', command:'noticeAction' }`, e o principal abre a URL guardada, se ainda valer.
  - `COMANDOS.status` ganha `sync` e `noticeAction`.
- **Ruling R5: `fetch` do Electron.** O principal injeta `net.fetch`, que respeita proxy e certificados da empresa, com `AbortSignal.timeout(15000)` por requisição. Os testes usam `fetch` falso.
- **Ruling R6: 401 limpa a sessão.**
  - O `delivery-service` embrulha o `fetch`: resposta 401 de `api.github.com` chama a porta `onUnauthorized()`.
  - O mesmo vale para o `whoami` na inicialização: 401 limpa a sessão; erro de rede mantém o token.
- **Ruling R7: copiar código.** O botão "Copiar código" manda `githubCopyCode`. O principal usa `clipboard.writeText(pending.userCode)`, porque as permissões das páginas estão negadas.
- **Ruling R8: índice do `GIT_CONFIG`.** Calcule `n = Number(gitEnv(platform).GIT_CONFIG_COUNT) || 0`, ponha `GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n` e `GIT_CONFIG_COUNT = n + 1`, sem apagar o `core.longpaths` do Windows nem o que já existir no ambiente.
- **Ruling R9: barra de status.**
  - `pendingPush` vem antes de `lastError` no `statusOf`, então um push recusado mostra "AI-DLC: envio pendente", com o erro no tooltip.
  - O `repo-service` liga `engine.info.checking` durante o `syncNow`, e o texto fica "AI-DLC: sincronizando…".
- **Ruling R10: stubs do e2e.** `shell.openExternal`, `shell.openPath`, `clipboard.writeText` e `dialog.showMessageBox` são trocados pelo e2e via `app.evaluate`, como no incremento 2. O `main` sempre chama por propriedade (`shell.openExternal(...)`), nunca desestruturado. Não há caminho de produção só para teste.

## Foco da revisão

1. **`git` recusado por credencial:**
   - Com login: clone, fetch e push tentam de novo com o token só no ambiente do `git` filho. Nada fica no clone (`git config --get-all http.https://github.com/.extraheader` vazio), em `config.json`, `main.log` ou `github.bin` em claro.
   - Sem login: o aviso diz para entrar no GitHub ou configurar a credencial da máquina.
   - Nunca pede senha (Tasks 2, 5 e 6).
2. **Clonar de novo com edições não publicadas:** nada some. Cada item abre numa janela só leitura com "(não publicado)" no título (Tasks 2 e 6).
3. **A equipe publicou, ou o push falhou:**
   - O aviso STALE_STATE diz que a tela foi atualizada.
   - Um push que falha mostra "envio pendente" e, quando volta a funcionar, "sincronizado HH:MM".
   - O clique na barra sincroniza (Tasks 2, 4 e 6).
4. **Login revogado ou expirado** (401 na inicialização ou no PR): o token é apagado do cofre, o aviso pede para entrar de novo e o PR cai no link de comparação (Tasks 1, 3, 4 e 5).
5. **Demandas locais e repositório com estrutura:** nada some sem a pessoa ver. O app não conecta sozinho, mostra o diálogo e guarda `state.antes-da-conexao.json` (Tasks 2 e 6).

---

## Estrutura de arquivos

| Arquivo | Task | Papel |
|---|---|---|
| `packages/engine/src/host/github.js` | 1 | Device flow e `whoami` |
| `packages/engine/src/host/repo-service.js` | 2 | `TokenRepo`, `cloneWithFallback`, clone gerenciado, religar, clonar de novo, sincronizar, Q2 |
| `packages/engine/src/host/delivery-service.js` | 3 | `pr.open` para PR, link do PR, dados do diff de código |
| `packages/engine/src/host/{index,status}.js` | 1–4 | Reexporta; R9 e "Invalid Date" |
| `apps/desktop/src/{secrets,shell-env,git-check}.js` | 4 | Cofre, `PATH` do shell, Git instalado |
| `apps/desktop/src/host.js` | 4 | Monta os serviços e roteia os comandos |
| `apps/desktop/src/github-oauth.json` | 5 | `{ "clientId": "" }` (Q1) |
| `apps/desktop/src/main.js` | 4–7 | Portas Electron |
| `packages/ui/shell/prefs.{html,js}` | 5 | Seção "Conta do GitHub" |
| `packages/ui/shell/status.{html,js}` | 6 | Clique para sincronizar e `#btn-acao` (R4) |
| `packages/ui/shell/changes.{html,js}` | 7 | Lista de arquivos e Monaco diff só leitura |
| `apps/desktop/e2e/{login,repositorio,entrega}.spec.js`, `apps/desktop/e2e/fake-github.js` | 5–7 | e2e |
| `packages/ui/media/{ui,panel,sidebar}.js`, `packages/engine/src/{engine.js,git/repo.js}` | 8 | Vocabulário (Q5) |

---

### Task 1 (Tarefa 1): login GitHub por device flow (motor)

**Arquivos:** criar `packages/engine/src/host/github.js` e `packages/engine/test/host-github.test.js`; reexportar em `host/index.js`.

**Interfaces (produz):**
- `createGithubAuth({ fetch, clientId, web = 'https://github.com', api = 'https://api.github.com', sleep = (ms, signal) => Promise, now = () => Date.now() })` → `{ configured, start(), whoami(token) }`.
- `start()`:
  - Faz `POST ${web}/login/device/code`, form `client_id=<id>&scope=repo`, `Accept: application/json`.
  - Devolve `{ userCode, verificationUri, expiresAt, poll(signal) }`, com `expiresAt = now() + expires_in*1000`.
  - `verification_uri` só é aceito se o protocolo for `https:` e o host for `new URL(web).host` ou `github.com`; senão, `BAD_RESPONSE`.
- `poll(signal)`:
  - Faz `POST ${web}/login/oauth/access_token`, form `client_id`, `device_code` e `grant_type=urn:ietf:params:oauth:grant-type:device_code`, depois de `sleep(interval*1000, signal)`.
  - O GitHub responde **HTTP 200 com campo `error`** nos casos abaixo:
    - `authorization_pending`: segue.
    - `slow_down`: usa o `interval` devolvido, se houver, senão soma 5.
    - `expired_token`: `EXPIRED`.
    - `access_denied`: `DENIED`.
    - `device_flow_disabled` ou `incorrect_client_credentials`: `NOT_CONFIGURED`.
    - `incorrect_device_code`, `unsupported_grant_type` ou outro: `BAD_RESPONSE`.
  - `access_token` presente devolve `{ token }`.
  - `signal` abortado (inclusive durante o `sleep`) dá `CANCELED`. `fetch` que lança dá `NETWORK`. Passar de `expiresAt` dá `EXPIRED`.
- `whoami(token)`:
  - Faz `GET ${api}/user`, com `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28` e `User-Agent: aidlc-workbench`.
  - Devolve `{ login }`. 401 dá `UNAUTHORIZED`; outro erro, `NETWORK`.
- `class GithubAuthError extends Error { code }` e `messageOf(code)`, com estes textos exatos:
  - `NOT_CONFIGURED`: "Login do GitHub ainda não configurado neste build."
  - `EXPIRED`: "O código expirou. Comece o login de novo."
  - `DENIED`: "O acesso foi negado no GitHub."
  - `CANCELED`: "Login cancelado."
  - `NETWORK`: "Sem conexão com o GitHub. Confira a rede e tente de novo."
  - `UNAUTHORIZED`: "A sessão do GitHub expirou ou foi revogada. Entre de novo."
  - `BAD_RESPONSE`: "O GitHub respondeu de um jeito inesperado. Tente de novo."
- `start()` sem `clientId` lança `NOT_CONFIGURED`.

- [ ] **Passo 1: testes que falham** (`fetch` falso que registra as chamadas; `sleep` que registra o tempo e resolve na hora):
  - O corpo de `start` tem `client_id` e `scope=repo`; o retorno tem `expiresAt` certo.
  - `verification_uri` `http:` ou de outro host dá `BAD_RESPONSE`.
  - `poll`:
    - pending, pending, token devolve o token, e o corpo tem os três campos;
    - `slow_down` com `interval: 10` faz o `sleep` seguinte receber 10000; sem `interval`, recebe o intervalo anterior + 5000;
    - `access_denied`, `expired_token` e `device_flow_disabled` dão os códigos da tabela;
    - abortar dá `CANCELED`; `fetch` que lança dá `NETWORK`.
  - `whoami`: 200 e 401.
  - O token nunca aparece em URL registrada.
- [ ] **Passo 2:** `node --test packages/engine/test/host-github.test.js` FALHA (módulo ausente).
- [ ] **Passo 3:** implementar. **Passo 4:** os testes passam; `min` do CI atualizado.
- [ ] **Passo 5:** commit `feat(engine): login GitHub por device flow (host)`.

### Task 2 (Tarefa 2): clone gerenciado com token, religar, clonar de novo e sincronizar (motor)

**Arquivos:** criar `packages/engine/src/host/repo-service.js` e `packages/engine/test/host-repo.test.js`; reexportar.

**Interfaces:**
- Consome: `Repo`, `cloneUrlOf`, `managedParents`, `git`, `gitEnv` e `sameRepo`, de `../git/repo`; `checkPorts` e `createAct`.
- Produz:
  - `class TokenRepo extends Repo` (R1);
  - `tokenEnv(token, platform)` → objeto de env (R8);
  - `createRepoService({ engine, act, ui, log, storageDir, platform, getToken, git = repoMod.git })`.
    - `ui`: `notify(level, text, action?)`, `confirm(message, button)`, `status(text, ms)`, `openSalvaged(items, reason)`, `showRepoFlow()`.
    - `log(text)`: escreve no canal `git`.
- O serviço devolve:
  - `managedRoot(repo)` e `cloneRoot()`
  - `cloneWithFallback(url, parent)` → `{ ok, dir?, error? }` (R3)
  - `bindFromState()`: liga o clone existente sem rede, para o `init`
  - `rebind()`: a cada estado, se `workspace.repo` mudou
  - `clone()` → `{ ok, error? }`
  - `reclone()` → `boolean`
  - `autoConnect()`
  - `syncNow()` → `{ ok }`
  - `onSalvage(items, reason)`
  - `connectPolicy()` → `'auto' | 'ask'` (Q2 a)

**Comportamento:**
- **`clone()`:**
  1. Sem `workspace.repo`: `notify('warn', 'Cadastre o repositório de artefatos da squad em Configurações e equipe.')`.
  2. Um clone por vez.
  3. Reaproveita `managedRoot` se existir; senão, `cloneWithFallback(url, managedParents(repo,{storageDir,platform})[0])`.
  4. Em falha, notifica: "Não foi possível clonar <repo>: <erro>. O app usa as credenciais Git desta máquina ou o login do GitHub; ele nunca pede senha." Com `AUTH_RE` e sem token, acrescenta: " Entre no GitHub em Configurações → Conta do GitHub."
  5. Em sucesso: `engine.setRepo(new TokenRepo(dir, { managed: true, ... }))`, `engine.o.requireRepo = true`.
  6. Se `connectPolicy()` for `'ask'`, ou o origin não tiver `.aidlc/` (R2): `ui.showRepoFlow()`.
  7. Senão: `await engine.autoConnect()`, e com sucesso `ui.status('AI-DLC: <repo> clonado e conectado.', 6000)`.
- **Q2 (b):** antes do primeiro `repo.connect` com demandas locais, o host copia `state.json` (Task 4). O serviço só expõe `localOnlyKeys()` → chaves de demandas do estado que não existem no repositório (lidas com `repo.read()`).
- **`rebind()`:** troca o clone ou faz `setRepo(null)` e acerta `requireRepo` (Q2). Com clone e política `'auto'`, chama `autoConnect`.
- **`reclone()`:**
  1. Sem clone, faz `clone()`.
  2. Senão: `confirm('Clonar de novo apaga o clone do app e baixa o repositório outra vez. Edições não publicadas abrem antes numa janela. Continuar?', 'Clonar de novo')`.
  3. Dentro de `engine.exclusive(...)`: `salvageAndReset()`, `onSalvage(...)`, `setRepo(null)` e apagar a pasta-mãe.
  4. Depois, `clone()`.
- **`onSalvage(items, reason)`:**
  - Sem itens: `notify('info', 'AI-DLC: o clone do app foi restaurado a partir do remoto (<reason>). Não havia edição pendente.')`.
  - Com itens: `notify('warn', 'AI-DLC: o clone do app foi restaurado a partir do remoto (<reason>). Abri <n> item(ns) não publicado(s) para você copiar o que quiser.')` e `ui.openSalvaged(items, reason)`.
- **`syncNow()`:**
  - Sem clone: `clone()`.
  - Sem conexão: `ui.showRepoFlow()`.
  - Conectado: `engine.info.checking = true`, `act('repo.sync')`, `checking = false` e `status('AI-DLC: sincronizado.', 4000)`, ou o erro.
- O `log` nunca recebe o token. O `log` das linhas do `git` filtra os argumentos `extraheader`, como o `delivery.js`.

- [ ] **Passo 1: testes que falham.** Origin bare local em pasta com espaço e acento (`Área de Teste`); `GIT_CONFIG_GLOBAL` temporário.
  - Origin vazio: `clone` chama `showRepoFlow`; depois, `act('repo.connect', { includeLocal: true })` cria `.aidlc/` no origin.
  - Origin com estrutura e estado sem demandas locais: `clone` conecta sozinho e chama `status`.
  - Origin com estrutura e o estado com uma demanda que o repositório não tem: não conecta; `showRepoFlow`; `localOnlyKeys()` devolve a chave.
  - Sem `workspace.repo`: o aviso exato.
  - `rebind` liga e desliga `requireRepo`.
  - `reclone` com `.aidlc/demands/X/artefatos/a.md` alterado: `openSalvaged` recebe o item; cancelar no `confirm` não apaga nada.
  - `git` falso que recusa (`fatal: Authentication failed`) a primeira chamada de rede, com origin `https://github.com/acme/sq.git`:
    - o clone e um `push` de `TokenRepo` repetem uma vez com `GIT_CONFIG_KEY_<n>` = `http.https://github.com/.extraheader`, sendo `n` o `GIT_CONFIG_COUNT` do `gitEnv`;
    - nenhum argumento e nenhuma linha de log contém o token;
    - um `commit` nunca recebe o env do token.
  - `syncNow` conectado chama `repo.sync`, e `checking` volta a `false`.
- [ ] **Passo 2:** os testes falham. **Passo 3:** implementar. **Passo 4:** os testes passam; `min` do CI atualizado.
- [ ] **Passo 5:** commit `feat(engine): clone gerenciado com login, clonar de novo e sincronizar (host)`.

### Task 3 (Tarefa 3): entrega, PR e diff de código (motor)

**Arquivos:** criar `packages/engine/src/host/delivery-service.js` e `packages/engine/test/host-entrega.test.js`; reexportar.

**Interfaces:**
- Consome:
  - `delivery.openPullRequest`, `delivery.linkRelated` e `multiapp.pool`;
  - `../core/apps`: `splitParts`, `slugOfRepo`, `filesByApp` e `summaryAll`;
  - `lc.phaseOf`, e `lc.setPullRequest` via `engine.internal((s, ctx) => …, 'phase.pr')`;
  - `appCloneParent`, `worktreeBase`, `cloneUrlOf` e `sameRepo`;
  - `codebase.currentOf`;
  - `cloneWithFallback`, do repo-service.
- Produz: `createDeliveryService({ engine, act, ui, log, storageDir, platform, getToken, onUnauthorized, workFolder, fetch, git, cloneWithFallback })`.
  - `ui`: `notify(level, text, action?)`, `status`, `openExternal(url)`, `showChanges(payload)`, `openLog(channel)`.
- O serviço devolve:
  - `onEffect(ef)`
  - `deliver(demandId, phaseId)`
  - `openPr(demandId, phaseId, repo?)`
  - `changesOf(demandId, phaseId)`
  - `codeRoot()`
  - `resolveApp(repo, inst)`

**Comportamento:**
- `codeRoot()` e `resolveApp()` seguem o Q7. O `resolveApp` usa um lock por URL. Execução nova parte da branch padrão atualizada (`fetch`, `origin/HEAD`, `checkout -B`), só se o clone estiver limpo.
- `deliver`: segue o `deliverPr` e o `deliverPerApp` da v2.
  - `workDir` fica em `worktreeBase`, com `getToken` da porta.
  - O `fetch` é embrulhado: 401 de `api.github.com` chama `onUnauthorized()` uma vez (R6).
  - Avisos exatos:
    - PR aberto: `'AI-DLC: PR #<n> aberto[ como rascunho] em <repo> (<branch> → <base>).'`, `info`, com a ação `{ label: 'Abrir PR', url }`.
    - Link de comparação: `'AI-DLC: branch <branch> enviada para <repo>. ' + (apiError ? 'A API do GitHub recusou o PR (<apiError>). ' : 'Sem login do GitHub. ') + 'Abra a página para criar o PR.'`, com a ação `{ label: 'Abrir página do PR', url: compareUrl }`.
    - Outro host: `'AI-DLC: branch <branch> enviada para <repo>. Abra o PR pela interface do seu Git.'`.
    - Falha: `'AI-DLC: não foi possível abrir o PR de <label>: <msg>.'`, `warn`. Na v2, "Tentar de novo" e "Ver detalhes" eram botões; no desktop, a falha acrescenta " Use "Tentar de novo" na fase ou veja o log Git.", e a sidebar já tem o `pr.retry`.
    - Por aplicação, todos ok: `'AI-DLC: <label>: <n> PR(s) abertos (<slugs>).'`.
    - Por aplicação, alguma falha: `'AI-DLC: <label>: <x> de <y> PR(s) não abriram (<repo>: <erro> · …).'`, com no máximo 300 caracteres.
- `openPr`: só URL vinda do estado (`pr.url || pr.compareUrl`) com `https:` e `hostname === 'github.com'`.
- `changesOf`: segue o `showCodeDiff` da v2 e devolve `{ title, files: [{ path, label, before, after, action }] }`.
  - `before`: com `meta.workspace.base`, é o `git show base:path` na raiz; senão, o arquivo atual da raiz; sem raiz, `''`.
  - `after`: o conteúdo proposto, ou `''` quando `action === 'remover'`.
  - Sem arquivos de código: `notify('info', 'AI-DLC: o artefato desta fase ainda não tem arquivos de código.')` e devolve `null`.
  - O título termina com `' (sem a pasta de alguma aplicação: comparado com vazio)'` quando faltou alguma raiz.

- [ ] **Passo 1: testes que falham.** Use a demanda **por aplicação** do `multiapp.test.js` para os casos com clone da aplicação.
  - Uma aplicação, `origin` local:
    - aprovar envia a branch `aidlc/<key>-…` e mostra o aviso de "outro host";
    - a pasta de trabalho fica na mesma branch, limpa;
    - sem pasta de trabalho Git, aparece a falha do Q7.
  - Por aplicação:
    - a pasta de trabalho com outro `origin` não é usada: o clone vai para `appCloneParent`;
    - o aviso-resumo sai certo.
  - Remoto `https://github.com/acme/app.git` (`git` falso finge o push):
    - token nulo dá `compareUrl` e "Sem login do GitHub";
    - token com `fetch` 201 dá `url`, `number` e a ação "Abrir PR";
    - `fetch` 401 dá "A API do GitHub recusou o PR", e `onUnauthorized` é chamado uma vez.
  - `openPr` com `https://evil.test/x` ou `http:` no estado não chama `openExternal`.
  - `changesOf`: `before` e `after` certos para criar, alterar e remover.
- [ ] **Passo 2:** os testes falham. **Passo 3:** implementar. **Passo 4:** os testes passam; `min` do CI atualizado.
- [ ] **Passo 5:** commit `feat(engine): entrega com PR, link do PR e diff de código (host)`.

### Task 4 (Tarefa 4): cofre, PATH, Git e roteamento no host do desktop (sem Electron)

**Arquivos:** criar `apps/desktop/src/{secrets,shell-env,git-check}.js` e os testes; modificar `apps/desktop/src/host.js`, `apps/desktop/src/main.js` (portas provisórias), `packages/engine/src/host/status.js`, `apps/desktop/test/host.test.js` e `packages/engine/test/host-basico.test.js`.

**Interfaces (produz):**
- `createSecretStore({ safeStorage, file, fs = require('fs') })` → `{ persistent, get(), set(token), clear() }` (Q4).
  - Grava de forma atômica, com modo `0o600`; mantém cache em memória.
  - Decifrar falha: apaga o arquivo e `get()` dá `null`, com a flag `lost = true` lida uma vez por `takeLost()`.
- `loginShellPath({ platform, env, shell, exec })` → `Promise<string|null>`.
  - Só no darwin. O shell é `env.SHELL || os.userInfo().shell`.
  - Roda `exec(shell, ['-ilc', cmd], { timeout: 5000, stdio: ['ignore','pipe','pipe'] })`, com `cmd = 'printf "__AIDLC__%s__AIDLC__" "$PATH"'`. No fish, `cmd = 'printf "__AIDLC__%s__AIDLC__" (string join : $PATH)'`.
  - Devolve o trecho entre o **primeiro** par de marcadores; em falha, `null`.
- `mergePath(loginPath, current, sep)`: as entradas do shell de login primeiro, depois as do atual que faltarem (Q9).
- `resolveGit({ platform, env, fs })`: primeiro executável no `PATH`.
- `checkGit({ platform, env, exec, fs, gitBin })` → `{ ok, version?, message? }`, com estas mensagens:
  - darwin, resolvido `/usr/bin/git` e `xcode-select -p` falhando, sem chamar o git: `'Instale as ferramentas de linha de comando da Apple: abra o Terminal e rode xcode-select --install.'`
  - win32 sem git: `'Instale o Git for Windows (git-scm.com) e abra o app de novo.'`
  - outros: `'Instale o Git e abra o app de novo.'`
  - `gitBin` permite ao e2e passar um binário inexistente (Task 6).
- **`host.js`:**
  - `createHost({ …, secrets, github, openExternal, reveal, storageDir, platform, git })`.
  - Monta o repo-service e o delivery-service, com `getToken = () => secrets.get()` e `onUnauthorized = () => { secrets.clear(); ui.notify('warn', messageOf('UNAUTHORIZED')); }`.
  - Opções do `Engine`: `onSalvage: (items, reason) => repoService.onSalvage(items, reason)`; `onEffect` com `pr.open` indo para `delivery.onEffect`; `onRemote` virando `ui.notify('info', 'AI-DLC · equipe: <msg>')`, com a mensagem montada como na v2.
  - Comandos `ui`:
    - `cloneRepo`, `recloneRepo`, `syncNow`, `codeDiff` (`ui.showChanges(changesOf(...))` quando não for `null`) e `openPr`;
    - `addToWorkspace` e `openConfigFolder` seguem o Q6.
  - `ADIADOS = new Set(['openChat'])`. No tour, os comandos novos dão `AVISO_DEMO`.
  - `init({ gitOk })`:
    1. depois do estado válido, `bindFromState()`;
    2. com `gitOk`, em segundo plano, o `autoConnect`;
    3. depois, se o setup estiver completo, sem conexão e com `gitOk`, o aviso do `promptConnect` (textos da Task 8).
  - Quando o host recebe `repo.connect` do painel com demandas locais (`localOnlyKeys()` não vazio), ele copia `state.json` para `state.antes-da-conexao.json` (via `stateStore`) e abre os artefatos dessas demandas por `ui.openSalvaged`, **antes** de repassar a ação (Q2 b).
  - Inicialização com token: `github.whoami` dá `UNAUTHORIZED`, então `secrets.clear()` e o aviso. `NETWORK` mantém o token. `secrets.takeLost()` dá o aviso do Q4.
  - `host.account()` → `{ configured, persistent, login|null }`. O `login` chega depois; o host chama `ui.accountChanged()` quando ele resolve.
- **`status.js`:** a ordem do R9; `lastSync` inválido não mostra hora; `checking` dá "AI-DLC: sincronizando…".

- [ ] **Passo 1: testes que falham.**
  - `secrets`: ida e volta; corrompido gera `takeLost()` e apaga o arquivo; sem `safeStorage`, nada no disco.
  - `shell-env`: lixo em volta dos marcadores, fish, tempo esgotado; win32 não chama `exec`.
  - `mergePath`: a ordem.
  - `git-check`: os três textos; no darwin com xcode ausente o `exec` do git não é chamado.
  - `host`:
    - `cloneRepo` no tour dá `AVISO_DEMO`; `openChat` dá `AVISO_AINDA`;
    - `openConfigFolder` sem clone chama `clone`, e com clone chama `reveal`;
    - `pr.open` chega ao delivery;
    - `repo.connect` com demanda local grava o arquivo de cópia antes;
    - 401 apaga o token; `NETWORK` mantém;
    - `init({ gitOk:false })` não chama `autoConnect`.
  - `status`: `lastSync: 'x'` sem "Invalid"; `pendingPush` + `lastError` dá "envio pendente".
- [ ] **Passo 2:** os testes falham. **Passo 3:** implementar. As portas provisórias no `main.js` satisfazem o `checkPorts` e mantêm o e2e verde (40 passam, 1 pulado).
- [ ] **Passo 4:** os testes passam; `min` do CI atualizado.
- [ ] **Passo 5:** commit `feat(desktop): cofre do token, PATH do shell, checagem do Git e comandos do repositório`.

### Task 5 (Tarefa 5): Electron: inicialização, cofre real e conta do GitHub (electron-pro)

**Arquivos:** modificar `apps/desktop/src/main.js`, `packages/ui/shell/prefs.{html,js}`, `apps/desktop/scripts/check-asar.js` (com o teste dele) e `apps/desktop/test/shell.test.js`; criar `apps/desktop/src/github-oauth.json`, `apps/desktop/e2e/fake-github.js` e `apps/desktop/e2e/login.spec.js`.

- Inicialização como no Q9: `createHost` síncrono, `hostPronto` assíncrono com `aplicarPath` e `checkGit`; sem Git, `notify('warn', message)`.
- Portas:
  - `secrets` (Q4, com `arquivo-falso` no e2e);
  - `github` com `net.fetch` (R5) e o `clientId` do JSON. `web` e `api` só podem ser trocados por `AIDLC_E2E_GITHUB=http://127.0.0.1:<porta>`;
  - `openExternal` e `reveal` pelas regras globais, chamando `shell.*` por propriedade (R10).
- **Seção "Conta do GitHub" em Configurações:**
  - **Sem login:** botão "Entrar com o GitHub". Ao clicar, a tela mostra:
    - o `userCode` em fonte grande;
    - "Copiar código" (R7);
    - "Abrir github.com/login/device" (`openExternal(verificationUri)`);
    - "Aguardando a confirmação no GitHub…" com "Cancelar".
  - Em sucesso: "Conectado como @<login>" e o botão "Sair". Em erro: a mensagem de `messageOf`.
  - **Sem `clientId`:** a mensagem `NOT_CONFIGURED` e nenhum botão. **Sem cofre:** a linha do Q4.
  - **Sair:** `confirm('Sair do GitHub neste computador? O app volta a usar só as credenciais Git da máquina.', 'Sair')`, depois `secrets.clear()`.
  - Comandos da página `prefs`: `githubLogin`, `githubCancel`, `githubCopyCode`, `githubLogout`. A página recebe só `{ type: 'account', configured, persistent, login, pending?: { userCode, verificationUri, expiresAt }, error? }`; o token nunca.
  - Menu: "Entrar no GitHub…" abre Configurações nessa seção.
- O `check-asar.js` confere que `src/github-oauth.json` está no asar.

- [ ] **Passo 1 (e2e `login.spec.js`):** servidor falso em `127.0.0.1` com `fake-github.js`.
  - Ele responde: device code com `verification_uri: 'https://github.com/login/device'`; duas respostas `authorization_pending` em HTTP 200; o token `gho_falso123`; `/user` → `{ login: 'diego-reis' }`.
  - Use `AIDLC_E2E_SECRETS=arquivo-falso` e um Client ID fictício por `AIDLC_E2E_GITHUB_CLIENT_ID`.
  - Casos:
    - Entrar mostra o código; "Abrir…" chama o `shell.openExternal` trocado com a URL; "Copiar código" chama o `clipboard.writeText` trocado com o código.
    - O app mostra "Conectado como @diego-reis".
    - `main.log`, `config.json` e `github.bin` **não** contêm `gho_falso123` nem `base64('x-access-token:gho_falso123')`.
    - Reabrir o app com `/user` em 401 apaga `github.bin` e mostra o aviso (Foco 4).
    - Sair pede confirmação.
    - Sem Client ID, a seção mostra `NOT_CONFIGURED`.
- [ ] **Passo 2:** implementar até passar; unidade, e2e e `dist` verdes; `min` do CI atualizado.
- [ ] **Passo 3:** commit `feat(desktop): login GitHub com cofre do sistema e PATH do shell`.

### Task 6 (Tarefa 6): Electron: repositório da squad, barra de status e itens salvos (electron-pro)

**Arquivos:** modificar `apps/desktop/src/main.js`, `packages/ui/shell/status.{html,js}` e `apps/desktop/test/shell.test.js`; criar `apps/desktop/e2e/repositorio.spec.js`.

- Portas:
  - `ui.openSalvaged(items, reason)`: cada item abre no editor só leitura do incremento 2, com título `'<nome> (não publicado: <reason>)'` e docId `salvo|<Date.now()>-<n>`.
  - `ui.showRepoFlow()`: envia `{ type: 'repoFlow' }` à barra lateral, que o `ui.js` já trata.
  - `ui.accountChanged()`: reenvia `account` às Configurações abertas.
- **Barra de status:** clique no texto manda `sync`; o `#btn-acao` segue o R4; `COMANDOS.status` ganha `sync` e `noticeAction`.
- `AIDLC_E2E_GIT_BIN` (só sem pacote) vira o `gitBin` do `checkGit`.

- [ ] **Passo 1 (e2e `repositorio.spec.js`):** `origin.git` bare num temporário com acento; `GIT_CONFIG_GLOBAL` temporário; o cadastro aponta `repo` para o caminho local.
  - "Clonar repositório" com origin vazio abre o diálogo; "Criar estrutura e conectar" conecta. A barra vai a "AI-DLC: sincronizado HH:MM", e criar uma demanda gera commit no origin (`git log` no bare).
  - Commit direto no origin seguido de ação na tela gera o aviso "Chegaram mudanças da equipe" (Foco 3).
  - Push falhando: renomeie `origin.git` e crie uma demanda; a barra mostra "AI-DLC: envio pendente". Devolva o nome e clique na barra; ela mostra "sincronizado HH:MM" (Foco 3).
  - "Clonar de novo" com arquivo alterado no clone abre a janela "(não publicado: …)" (Foco 2).
  - Com uma demanda local e origin com estrutura, clonar não conecta sozinho. O diálogo aparece, e conectar grava `state.antes-da-conexao.json` (Foco 5).
  - `AIDLC_E2E_GIT_BIN=nao-existe-git`: o aviso aparece, e o app abre no modo local.
  - Ação do aviso: um `ui.notify` com `action` mostra `#btn-acao`; o clique chama o `shell.openExternal` trocado com a URL.
- [ ] **Passo 2:** implementar até passar; unidade, e2e e `dist` verdes; `min` do CI atualizado.
- [ ] **Passo 3:** commit `feat(desktop): repositório da squad, sincronização na barra de status e itens não publicados`.

### Task 7 (Tarefa 7): Electron: entrega, link do PR e mudanças de código (electron-pro)

**Arquivos:** criar `packages/ui/shell/changes.{html,js}` e `apps/desktop/e2e/entrega.spec.js`; modificar `main.js` (registro `{ kind:'changes' }`, `COMANDOS.changes = {changesReady}`, URL exata) e `apps/desktop/test/shell.test.js` (CSP).

- **Janela "Mudanças de código"** (`ui.showChanges(payload)`):
  - Uma por `demandId|phaseId`, 1100×760, título = `payload.title`.
  - À esquerda, a lista de arquivos (`label` e ação); à direita, `createDiffEditor` só leitura (`before` ↔ `after`).
  - CSP igual à do `editor.html` (P7); mesmo carregamento do Monaco e do pt-br.
- `openPr` e a ação do aviso usam o `openExternal` da Task 5.

- [ ] **Passo 1 (e2e `entrega.spec.js`):** fase de PR com artefato de código aprovado, montada pelas ações do motor como no `pr.test.js`.
  - Uma aplicação: a pasta de trabalho é um clone de um `origin` local. Aprovar envia a branch ao origin, e a pasta continua na mesma branch, limpa.
  - "Ver mudanças" abre a janela com os arquivos certos, e o diff mostra `after`.
  - Por aplicação, com a pasta de trabalho apontando para outro repositório: o PR sai do clone da aplicação (Q7).
  - `openPr` com `compareUrl` semeado no estado (`https://github.com/acme/app/compare/main...aidlc/x`) chama o `shell.openExternal` trocado. Com `https://evil.test/x`, não chama.
- [ ] **Passo 2:** implementar; unidade, e2e e `dist` verdes; `min` do CI atualizado.
- [ ] **Passo 3:** commit `feat(desktop): entrega com PR e janela de mudanças de código`.

### Task 8 (Tarefa 8): vocabulário do desktop nos fluxos do repositório (Q5)

**Arquivos:**
- `packages/ui/media/ui.js`: fluxo do repositório, `repoBadge` e `repoBanner`, linhas ~457–545.
- `packages/ui/media/panel.js`: tela Repositório, linhas ~970–1000.
- `packages/ui/media/sidebar.js`: linhas ~529 e ~584–612.
- `packages/engine/src/engine.js`: linhas 169, 179, 206, 243, 244 e 458.
- `packages/engine/src/git/repo.js`: textos do `check`, linhas 257–286.
- Os textos do `promptConnect` no `apps/desktop/src/host.js`.
- Os testes que conferem esses textos, entre eles `managed.test.js` (`/pasta dela/`, `/Clone da extensão/`).

**Tabela (aplicar só nesses trechos):**

| Antes | Depois |
|---|---|
| "a extensão" / "da extensão" (sujeito do clone, do PR e da gravação) | "o app" / "do app" |
| "Clone da extensão" | "Clone do app" |
| "Clonar usa o Git do VS Code e as credenciais desta máquina (ex.: login do GitHub). A extensão nunca pede senha…" | "Clonar usa o Git e as credenciais desta máquina, ou o login do GitHub em Configurações. O app nunca pede senha…" |
| "no VS Code você abre o repositório que quiser" | "a pasta de trabalho pode ser o repositório que você quiser" |
| "abrem antes como documentos não salvos" | "abrem antes numa janela só leitura" |
| "O clone não aparece no explorador. Para o Copilot Agent…" (frase inteira) | "Use "Mostrar a pasta do clone" para ver os arquivos." |
| "pasta aberta no VS Code" / "repositório aberto no VS Code" / "repositório aberto" | "pasta de trabalho" / "repositório da pasta de trabalho" |
| "Outra janela do VS Code gravou neste repositório…" | "Outra cópia do app gravou neste repositório…" (mesma frase no resto) |
| "Adicionar artefatos ao workspace" e "Abrir numa nova janela" | um botão só: "Mostrar a pasta do clone" (`U.ui('openConfigFolder')`) |
| "Ver mudanças (diff no editor)" | "Ver mudanças" |
| "Abra no VS Code a pasta do clone…" | "Clone o repositório da squad em Configurações e equipe." |
| `promptConnect`, sem clone | "AI-DLC: o app ainda não tem o clone de <repo>. Ele guarda o clone numa pasta própria; a pasta de trabalho continua livre." |
| `promptConnect`, com clone | "AI-DLC: o repositório <repo> ainda não está conectado. Demandas e artefatos não estão sendo versionados no Git." |

- [ ] **Passo 1:** `grep -n "VS Code\|extensão"` nos trechos listados: toda ocorrência desses trechos está na tabela. Se surgir uma que não está, aplique a regra da primeira linha e registre no relatório.
- [ ] **Passo 2:** aplicar. Rodar `npm test` e o e2e; corrigir as asserções de texto.
- [ ] **Passo 3:** em `repositorio.spec.js`, a tela Repositório não contém "VS Code" nem "extensão".
- [ ] **Passo 4:** commit `chore(ui): vocabulário do desktop nos fluxos do repositório`.

## Fora deste incremento

- Chat, Copilot e o tour falando em "VS Code" (incremento 4).
- Execução de fases pelos provedores (incremento 4); aqui o PR vale para artefatos aprovados.
- `aidlc://`, MCP, bandeja (incremento 5).
- `electron-updater` com o token do login (incremento 6); GitHub App com refresh token (Q1, alternativa).
- GitHub Enterprise Server (`web`/`api` próprios): a porta já aceita; a tela de escolha fica para quando pedirem.
