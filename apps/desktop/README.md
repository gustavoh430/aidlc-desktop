# @aidlc/desktop: AI-DLC Workbench

App Electron que abre a barra lateral e o painel (`packages/ui`) com o motor (`packages/engine`) no processo principal.

```bash
npm start -w @aidlc/desktop              # abre o app
npm start -w @aidlc/desktop -- --smoke   # sai com 0 quando as duas telas recebem o estado (1 depois de 30 s)
npm run e2e -w @aidlc/desktop            # teste de fumaça com Playwright (abre o Electron)
```

- `AIDLC_USER_DATA=<pasta>` troca a pasta de dados (`state.json`, `prefs.json`, `config.json`, `window.json`, `logs/main.log`).
- **Terminal do VS Code:** ele herda `ELECTRON_RUN_AS_NODE=1`, que faz o Electron subir como Node puro (sem janela).
  `npm start` usa `scripts/electron.js`, que remove essa variável no macOS e no Windows. Se chamar o binário
  do Electron direto, remova antes: `env -u ELECTRON_RUN_AS_NODE npx electron .`
- `npm test` (raiz) roda só testes de unidade, sem abrir o Electron.

## Barra de status

Faixa de 24 px embaixo da janela (uma terceira `WebContentsView`, `shell/status.html`). Mostra o texto do `statusOf` do motor
("AI-DLC: só nesta máquina", "AI-DLC: sincronizado 14:05"...) e, no `title`, o tooltip, que inclui a pasta de trabalho.
Atualiza a cada estado novo, ao sair do tour, ao mudar a pasta e quando a janela principal volta a ter foco. Botões: "Log",
"Configurações" e "Pasta…". Se a pasta escolhida sumiu (apagada, disco externo desconectado), aparece "pasta não encontrada" com
"Escolher outra"; nada quebra. Avisos (`ui.notify`) vão como `{ type: 'notice' }` para o painel (toast) e para o log `app`.

## Log

"Log" (barra de status, menu "Mostrar log") abre uma janela de 900x600 com seletor de canal (`app`, `git`, `execucao`, `teams`,
`todos`), as últimas 2000 linhas e linhas novas ao vivo. Há uma janela só: abrir de novo foca e troca o canal. As linhas passam
por `src/log-hub.js`, que mascara tokens (`gh*_`, `github_pat_`, `sk-ant-`, `Bearer`, cabeçalhos `Authorization`, `token <valor>`)
e credenciais em URLs antes de guardar e de gravar em `<dados>/logs/main.log` (`electron-log`).

## Configurações

Menu "Configurações…" (`Cmd+,` no macOS, `Ctrl+,` no Windows; arquivo `config.json`). Cinco campos (geração com IA, modelo,
aplicações em paralelo de 1 a 6, detalhe da execução, execução com acompanhamento); cada um salva ao mudar e mostra o erro ao
lado. Valores inválidos num `config.json` editado à mão voltam ao padrão da chave e viram um aviso. As opções só passam a valer
quando a execução das fases chegar ao app. A seção "Pasta de trabalho" (também "Escolher pasta de trabalho…" no menu) guarda a
pasta por squad. Cada tipo de página só aceita os seus comandos (`status`, `log`, `prefs`); a barra lateral e o painel nunca
aceitam `type: 'host'`.

## Modo agente (incremento 7)

Configurações → **Modo agente** (desligado por padrão). Ligado, as fases que aplicam código (`ao-concluir: aplicar-no-workspace`)
ganham as ferramentas `escrever_arquivo`, `editar_arquivo` e `remover_arquivo`. Cada arquivo abre uma caixa nativa com
"Permitir", "Permitir todos nesta execução" e "Recusar" (o padrão; fechar a caixa ou cancelar a execução também recusa). Nada vai
para o disco durante o passo: as mudanças ficam pendentes no processo da fase e, no fim do passo, entram no artefato como blocos
de arquivo e seguem o caminho de sempre (branch `aidlc/…`, compilação, pausa e PR). A ponte só aceita o pedido `confirmEdit` numa
execução em que o principal ligou o modo e que aplica código. No e2e fora do pacote, `AIDLC_E2E_CONFIRM=gravar` permite sem caixa.
Desenho: `docs/superpowers/specs/2026-12-21-incremento-7-modo-agente-design.md`.

Incremento 8: no modo agente, o agente também tem `executar_comando_livre`. Cada comando diferente abre a caixa de comando, com o
aviso "escrito pelo agente"; o padrão é Cancelar. Antes de rodar, as mudanças pendentes são gravadas na branch `aidlc/…`. Um comando
livre que falha não marca o passo como falha. Desenho: `docs/superpowers/specs/2026-12-21-incremento-8-comandos-livres-design.md`.

## Editor de documentos (somente leitura)

"Abrir arquivo" de um artefato, `artifact.open` e o log de falha abrem uma janela de 1000x720 por documento (`shell/editor.html`,
Monaco 0.58.0). Abrir de novo o mesmo documento foca a janela. O Monaco é servido por `app://ui/monaco/vs/...`, que resolve dentro
da pasta `min` do pacote (`resolveAppUrl(url, uiRoot, { monaco })`; qualquer `..` é recusado). A CSP do `editor.html` é a única
com `'unsafe-inline'` (só em `style-src`), mais `font-src data:` (codicon embutido) e `worker-src blob:`; o worker padrão do Monaco
é um `blob:` que importa `app://ui/monaco/vs/assets/editorWebWorkerMain-*.js`. Os textos em pt-BR vêm de `vs/nls/lang/pt-br.js`, carregado por
`<script>` (não é módulo AMD: usar `availableLanguages` no loader trava o `require`).

## Editar artefatos

"Editar" e "Editar com trava" (barra lateral) pegam a trava do artefato e abrem o editor Monaco editável, com a faixa "Trava sua até HH:MM",
"Publicar nova versão" (também `Ctrl/Cmd+S`, comando do próprio Monaco) e "Liberar trava". Publicar gera a nova versão e libera a trava.
Sem repositório clonado os botões aparecem mesmo assim (Ruling P15): o artefato fica salvo no estado.

- **Conflito:** se outra versão foi publicada enquanto você editava, nada é publicado. A mesma janela mostra o diff com a versão atual
  à esquerda (só leitura) e a sua edição à direita (editável); publicar de novo usa a versão atual como base.
- **Fechar e sair:** fechar a janela do editor, "Liberar trava" ou sair do app com alterações pergunta antes ("Descartar e liberar" solta a
  trava; "Cancelar" mantém tudo). Editor sem alterações solta a trava ao fechar. Abrir "Editar" de novo com a janela suja só a foca.

Empacotamento: `electron-builder.yml` deixa só `monaco-editor/min` (sem `esm`, `dev`, `monaco.d.ts`, `marked`, `dompurify`,
`@vscode/diff`). Depois de `npm run dist -w @aidlc/desktop`, `node apps/desktop/scripts/check-asar.js` confere o `app.asar`
(loader presente e nenhum caminho `/esm/`); o CI roda esse passo nos dois sistemas.

## Chat na bancada PACO

Abra Chat pela barra de atividades. Escolha Perguntar para consultar demandas e artefatos, ou Agente para solicitar ações. O histórico fica local em chats.json. Digite # para selecionar contexto e use Enter para enviar ou Shift+Enter para nova linha. Parar interrompe a resposta.

No modo Agente, cada ferramenta de execução, cancelamento, criação de demanda ou alteração de artefato pede autorização. Permitir nesta conversa vale para a ferramenta e a pessoa atual durante a sessão. O motor continua validando os papéis e as travas. Aprovação de fases e publicação de workflows permanecem nas telas próprias. Provedores CLI não oferecem o modo Agente.
