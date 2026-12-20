# Distribuição do AI-DLC Workbench

Este documento descreve como o app é empacotado, o que a CI confere, a auditoria de segurança do incremento 6 (com evidências no código), a diferença entre build interno e candidato assinado, e como validar, recusar e reverter atualizações. Nenhuma release real foi publicada: os certificados continuam indisponíveis e a publicação exige pedido explícito.

## 1. Build interno e candidato assinado

| | Build interno | Candidato assinado |
|---|---|---|
| Como gerar | `npm run dist -w @aidlc/desktop` (local e job `instaladores` do CI) | fluxo manual `.github/workflows/candidate.yml` (só na `main`, Environment `candidato`) |
| macOS | DMG universal, assinatura ad hoc (`identity: "-"`), sem notarização | Developer ID, notarizado e grampeado (`stapler`) |
| Windows | NSIS x64 por usuário, sem assinatura | NSIS assinado (`WIN_PUBLISHER_NAME`) |
| Atualização | desligada: `extraMetadata.updatesEnabled: false` em `apps/desktop/electron-builder.yml` | ligada: `updatesEnabled: true` na configuração gerada por `apps/desktop/scripts/release.mjs` |
| Publicação | nenhuma (`--publish never`) | nenhuma (`--publish never`); o artefato fica no run |
| Fusíveis | RunAsNode, NODE_OPTIONS e inspetor desligados | idem (mesma base, via `extends`) |

O arquivo `apps/desktop/electron-builder.candidate.json` é gerado por `release.mjs config` e está no `.gitignore`: não deve ser versionado.

Um candidato é recusado (`release.mjs verify`) se a assinatura for ad hoc ou se faltar a notarização.

## 2. Passos da pessoa administradora no GitHub

Sem estes passos, o GitHub cria um Environment sem proteção no primeiro uso e o fluxo não tem acesso aos segredos.

1. Em **Settings > Environments**, crie o Environment `candidato`.
2. Em **Deployment branches and tags**, restrinja-o à branch `main`.
3. Guarde nele, como segredos do Environment (não do repositório), os seguintes nomes. Os valores nunca vão para o código, para este documento nem para o chat:
   - `CSC_LINK`
   - `CSC_KEY_PASSWORD`
   - `CSC_NAME`
   - `WIN_PUBLISHER_NAME`
   - `APPLE_API_KEY` (conteúdo do arquivo `.p8`)
   - `APPLE_API_KEY_ID`
   - `APPLE_API_ISSUER`
4. Opcional e recomendado: exigir aprovação de revisores no Environment.

O passo `preflight` do fluxo informa só os nomes que faltam, nunca os valores.

## 3. Verificações de empacotamento (CI)

Matriz: `windows-latest` e `macos-latest` em todos os jobs de `.github/workflows/ci.yml`.

- **testes:** `npm run tokens:check -w @aidlc/ui`, `npm test` e a guarda de contagem. A guarda exige pelo menos 6 resumos de testes, nenhuma falha e soma mínima `min=645` (212 engine + 10 mcp + 68 providers + 10 cli + 338 desktop + 7 ui). Ao acrescentar testes, atualize `min` para a contagem real.
- **e2e:** Playwright dos temas e do Electron.
- **instaladores:** `npm run dist -w @aidlc/desktop`, depois:
  1. `check-fuses.mjs` no binário empacotado (macOS lê as duas arquiteturas). A guarda de entrada do script falha fechado: sem caminho, o script sai com 1.
  2. Fumaça (`--smoke`) com limite de tempo (`AIDLC_SMOKE_TIMEOUT_MS=90000`) e pasta de dados com acento e espaço: no macOS, monta o DMG, copia o app, confere universal e assinatura ad hoc e abre; no Windows, instala em silêncio (`/S`), abre e sai. A fumaça confirma que as duas telas receberam o estado e que o processo utilitário da fase responde, e então encerra o app (código 0), ou falha por tempo.
  3. `check-asar.js`: exige o loader do Monaco (`min`), nenhum `esm`/`dev` do Monaco, `src/github-oauth.json`, provedores, `assets/tray/`, `src/phase-worker.js`, os arquivos de `electron-updater` que `src/updates.js` carrega por caminho (`package.json`, `out/main.js`, `out/electronHttpExecutor.js`, `out/providers/PrivateGitHubProvider.js`) e `builder-util-runtime`, o `styles.css` de `@aidlc/ui` com o bloco gerado dos temas (`/* tokens:start */` ... `/* tokens:end */`, com variáveis), `app.asar.unpacked` com o comando `aidlc`, o MCP e o fechamento de dependências, e nenhum módulo nativo.
  4. Comando `aidlc --version` e MCP por stdio no pacote: `initialize`, `initialized`, `tools/list` devolve as cinco ferramentas (`aidlc_status`, `aidlc_proximo_passo`, `aidlc_ler_artefato`, `aidlc_entregar_passo`, `aidlc_abrir`).

Para rodar localmente depois de `npm run dist -w @aidlc/desktop`:

```bash
node apps/desktop/scripts/check-asar.js
node apps/desktop/scripts/check-fuses.mjs "apps/desktop/release/mac-universal/AI-DLC Workbench.app/Contents/MacOS/AI-DLC Workbench"
AIDLC_SMOKE_TIMEOUT_MS=90000 "apps/desktop/release/mac-universal/AI-DLC Workbench.app/Contents/MacOS/AI-DLC Workbench" --smoke
```

## 4. Checklist de segurança, com evidência

Auditoria feita por leitura do código em 20/12/2026. Caminhos relativos à raiz do repositório.

| Item | Situação | Evidência |
|---|---|---|
| Validação do `senderFrame` | OK. A mensagem só vale se o `webContents` estiver registrado, o quadro for o `mainFrame` e a URL for exatamente `app://ui/shell/<tipo>.html`. | `apps/desktop/src/main.js:1119-1125` (`remetente`), usado em `main.js:1127-1131` |
| Ações permitidas | OK. Sidebar e painel só chegam ao `host.handle`, nunca com `type: 'host'`; a ação precisa estar em `ACOES` (ações do motor, sem `phase.deliver`, mais `repo.*`); as outras páginas passam por `tratarShell` com comandos próprios. | `main.js:1135-1139`, `apps/desktop/src/host.js:27` e `host.js:355-357`, `main.js:1000` |
| Navegação | OK. `will-navigate`, `will-frame-navigate`, `will-redirect` e `will-attach-webview` são cancelados e `window.open` é negado, em todo `webContents` (`web-contents-created`). Links externos passam por `ui.openExternal`. | `main.js:1169-1176` |
| Sandbox | OK (`sandbox: true`). | `main.js:1205` |
| `contextIsolation` | OK (`true`); o preload expõe só `post` e `onMessage` e nunca entrega o `event`. | `main.js:1204`, `apps/desktop/src/preload.js:5-12` |
| `webSecurity` | OK (`true`). | `main.js:1207` |
| `nodeIntegration` | OK (`false`). | `main.js:1206` |
| Permissões de página | OK. Pedidos e verificações de permissão da sessão padrão são negados. | `main.js:1461-1462` |
| Protocolo `app://` | OK. Só serve `shell`, `media` e `monaco`, recusa `..`, separadores e `\0`, e confere que o alvo fica dentro da raiz; respostas com `nosniff`. | `apps/desktop/src/app-protocol.js:5-39`, `main.js:1148-1162` |
| CSP | OK. Todas as páginas usam `default-src 'none'; script-src app:`, sem `unsafe-eval` nem script inline. | `packages/ui/shell/*.html:5` |
| Exceção do Monaco | Restrita a `editor.html` e `changes.html`: `style-src app: 'unsafe-inline'` (estilos que o Monaco injeta) e `worker-src blob:` (workers do editor). Nenhuma outra página tem a exceção; scripts continuam só `app:`. | `packages/ui/shell/editor.html:5`, `packages/ui/shell/changes.html:5` |
| Cofre | OK. O token do GitHub é cifrado pelo `safeStorage`, gravado com modo 600 em arquivo temporário e renomeado; sem `safeStorage`, vale só em memória; falha de decifragem apaga o arquivo. O cofre falso (XOR) só existe fora do pacote (`!app.isPackaged`) e no e2e. | `apps/desktop/src/secrets.js:7-45`, `main.js:1435-1442` |
| MCP stdio | OK. `stdout` é só do protocolo (`console.log` redirecionado para `stderr`); o MCP nunca lê credenciais, só fala com o app pelo canal local. | `packages/mcp/src/server.js:31-35`, `packages/mcp/src/protocol.js:69` |
| Canal de controle local | OK. Socket Unix (macOS, modo 600) ou pipe nomeado (Windows), sem porta TCP; token aleatório de 32 bytes em `control.json` (modo 600), comparado com `timingSafeEqual`; pedido sem token válido é recusado e a conexão é encerrada; método fora da lista e linha grande demais são recusados. | `apps/desktop/src/control-server.js:25-31`, `:45-47`, `:51-57`, `:73-78`, `:104-113` |
| Processo das fases | OK. O `utilityProcess` é criado com ambiente mínimo (no Windows, só `SystemRoot`, na fumaça) e os fusíveis impedem `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` e inspetor. | `main.js:151`, `apps/desktop/src/phase-bridge.js:20`, `apps/desktop/electron-builder.yml` (`electronFuses`) |

Observações não bloqueantes (sem defeito real encontrado):

- As CSPs não declaram `base-uri` nem `form-action`, que `default-src` não cobre. Não há `<base>` nem formulários com envio, e a navegação é cancelada, então o risco é baixo; vale acrescentar `base-uri 'none'; form-action 'none'` em um incremento futuro.
- No Windows, o acesso ao pipe nomeado depende do descritor padrão do sistema; a defesa efetiva é o token.

## 5. Validação futura com duas versões assinadas (ambiente privado)

Pré-requisito: o Environment `candidato` configurado (seção 2) e um repositório de atualização privado acessível pela conta do usuário (o atualizador usa a sessão GitHub da conta ativa; ver `apps/desktop/src/updates.js`).

1. Gere o candidato N (por exemplo 0.1.0) com o fluxo `candidate.yml`, instale-o em uma máquina limpa de cada sistema e confirme que abre, que **Verificar atualizações…** mostra "atualizado" e que a assinatura é válida (macOS: `codesign --verify --deep --strict --verbose=2` e `spctl --assess --type execute -vv`; Windows: `Get-AuthenticodeSignature` com `Valid`).
2. Gere o candidato N+1 (versão maior), publique-o **manualmente** no ambiente privado (a CI nunca publica) e, no app N, use **Verificar atualizações…**: deve baixar, validar e oferecer reiniciar. Confirme o reinício seguro: com edição pendente ou fase ativa, o app pergunta antes e não perde o estado.
3. Confirme que, depois da atualização, a versão exibida é N+1 e que os dados continuam (projetos, preferências, login).
4. Troque de conta durante o download: a resposta antiga deve ser descartada e a instalação não deve ocorrer.

### Recusa de assinatura inválida

Repita o passo 2 com um instalador N+1 cuja assinatura foi invalidada (por exemplo, o arquivo alterado depois de assinar, ou assinado com outro certificado). O esperado é que o atualizador recuse a instalação (no Windows, o publisher precisa coincidir com `WIN_PUBLISHER_NAME`; no macOS, a assinatura e a notarização são validadas pelo sistema), o app continue na versão N e mostre um aviso de falha, sem apagar nada. Registre o resultado.

## 6. Reinstalar a versão anterior sem apagar dados

O app não faz rollback automático. Para voltar de N+1 para N, baixe o instalador N e instale por cima; **não** apague a pasta de dados. Os dados do usuário (preferências, `config.json`, `window.json`, login cifrado, `control.json`) ficam em `userData`, separados do app:

| Sistema | Pasta de dados (`userData`) |
|---|---|
| macOS | `~/Library/Application Support/AI-DLC Workbench` |
| Windows | `%APPDATA%\AI-DLC Workbench` |

Passos:

1. Feche o app (inclusive a bandeja).
2. macOS: arraste o app N para Aplicativos e escolha **Substituir**. Windows: execute o instalador N (instalação por usuário) sobre a instalação atual.
3. Abra o app. Se a versão N não entender dados gravados pela N+1, o app ignora o que não conhece; em caso de dúvida, faça uma cópia da pasta de dados antes de instalar.
4. Para uma reinstalação do zero, remova só o app, nunca a pasta de dados.

## 7. Gatekeeper e SmartScreen

- **Candidato assinado e notarizado:** abre sem avisos no macOS; no Windows, o SmartScreen pode avisar enquanto o certificado ainda não tem reputação, e basta **Mais informações > Executar assim mesmo**.
- **Build interno (ad hoc / sem assinatura):**
  - macOS 13 ou 14: clique com o botão direito no app, escolha **Abrir** e confirme.
  - macOS 15 ou mais novo: tente abrir, depois **Ajustes do Sistema > Privacidade e Segurança > Abrir Mesmo Assim**. Alternativa: `xattr -dr com.apple.quarantine "/Applications/AI-DLC Workbench.app"`.
  - Windows: na tela "O Windows protegeu o computador", clique em **Mais informações** e em **Executar assim mesmo**.

Builds internos nunca se atualizam sozinhos (`updatesEnabled: false`).
