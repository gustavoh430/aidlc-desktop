# @aidlc/desktop: AI-DLC Workbench

App Electron que abre a barra lateral e o painel (`packages/ui`) com o motor (`packages/engine`) no processo principal.

```bash
npm start -w @aidlc/desktop              # abre o app
npm start -w @aidlc/desktop -- --smoke   # sai com 0 quando as duas telas recebem o estado (1 depois de 30 s)
npm run e2e -w @aidlc/desktop            # teste de fumaça com Playwright (abre o Electron)
```

- `AIDLC_USER_DATA=<pasta>` troca a pasta de dados (`state.json`, `prefs.json`, `window.json`).
- **Terminal do VS Code:** ele herda `ELECTRON_RUN_AS_NODE=1`, que faz o Electron subir como Node puro (sem janela).
  `npm start` usa `scripts/electron.js`, que remove essa variável no macOS e no Windows. Se chamar o binário
  do Electron direto, remova antes: `env -u ELECTRON_RUN_AS_NODE npx electron .`
- `npm test` (raiz) roda só testes de unidade, sem abrir o Electron.
