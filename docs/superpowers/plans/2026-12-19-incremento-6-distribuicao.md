# Distribuição do AI-DLC Workbench — Incremento 6 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Preparar distribuição assinada e atualização privada, manter builds internos e completar isolamento de fases e geração de temas.

**Architecture:** O principal controla permissões, credenciais, atualização e encerramento. Um processo utilitário por execução hospeda a pipeline. A CI separa builds internos e candidatos assinados, sem publicar.

**Tech Stack:** Electron 45.8.2, electron-builder 26.18.0, Node 24, npm workspaces, node:test, Playwright. Autorizados em 19/12/2026 electron-updater 6.8.11, @electron/fuses 2.1.3 e style-dictionary 5.8.1, versões exatas com package-lock.json.

**Spec:** docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md §§3, 6.2, 6.5–6.8, 7, 8, 10. Decisão 10.2 prevalece sobre o servidor interno. Retomar D3 do plano 4.

## Global Constraints

- Base e413be4. Antes do PR, conferir integração de #7 e sincronizar com main sem perder mudanças. Commits locais por tarefa, sem push, tag ou publicação sem pedido.
- Windows x64 NSIS por usuário e macOS 13+ universal DMG. CLI/MCP via Node 22+ externo. CommonJS, scripts de build ESM quando necessário. Sem módulos nativos novos.
- Interface em pt-BR, dados fictícios, DOM e textContent, CSP estrita. Não alterar os projetos irmãos. Preservar permissões, travas, modo demo, cancelamento, logs mascarados e cofre.
- Certificados indisponíveis até confirmação. Builds internos mantêm assinatura ad hoc no Mac e Windows sem assinatura. Bloquear atualização nesses builds. Nunca pedir nem registrar credenciais. Nenhuma release real nesta execução.
- SDD com implementador e revisor distintos por tarefa, electron-pro (~/Downloads/electron-pro.md) para Electron. Caminhos relativos à raiz. Em cada tarefa criar os arquivos novos listados e modificar os existentes. Nos testes abaixo, nomes de fixtures representam auxiliares locais a criar com dublês, sem rede real.

- Usar path.join/path.resolve, caminhos com espaços e acentos, shell apenas no Windows para .cmd/.bat. Manter o PATH do shell de login, safeStorage e instruções de Gatekeeper e SmartScreen.
- Referências de implementação para T4–T7: [Electron Fuses](https://www.electronjs.org/docs/latest/tutorial/fuses) e [Auto Update](https://www.electron.build/docs/features/auto-update/).

## Review Focus

1. A conta muda durante o download. Descartar a resposta antiga e impedir instalação (T6).
2. Há edição pendente ou fase ativa ao reiniciar. Não perder estado (T7).
3. O processo da fase cai durante uma pausa. Liberar recursos e preservar outras execuções (T3).
4. Um candidato recebe assinatura ad hoc ou falta notarização. Recusar o pacote (T5).
5. Uma referência de tema quebra ou uma variável some. Falhar antes de empacotar (T2).

---

### Task 1 — Base reproduzível

**Arquivos** `packages/engine/test/host-repo.test.js`

**Interfaces** tokenEnv(token, platform) existente. Testar com ambiente restaurado em finally e sem tocar em configurações permanentes.

- [ ] Escrever a regressão e os cenários abaixo com fixtures locais.

```js
test('índice após entradas herdadas', async () => {
  assert.equal(env.GIT_CONFIG_COUNT, '4'); assert.equal(env.GIT_CONFIG_KEY_2, 'core.longpaths')
})
```

- [ ] Executar `node --test packages/engine/test/host-repo.test.js` e confirmar a falha específica antes da correção.
- [ ] Limitar a mudança ao teste. Simular duas entradas fictícias e conferir também a chave extraheader no índice 3 e as entradas preservadas. Isolar o teste antigo com zero entradas. Reproduzir primeiro a falha antiga no Codex (12 ≠ 2).
- [ ] Repetir `node --test packages/engine/test/host-repo.test.js` com zero falhas.
- [ ] Revisar o diff dos arquivos listados, fazer commit local `inc6: Base reproduzível` e solicitar revisão independente.

### Task 2 — Tokens DTCG e temas

**Arquivos** `packages/ui/tokens.json`, `packages/ui/scripts/tokens.mjs`, `packages/ui/media/styles.css`, `packages/ui/package.json`, `packages/ui/test/tokens.test.js`, `package-lock.json`, `.github/workflows/ci.yml`

**Interfaces** buildTokens(input) → Promise<string>. Instalar style-dictionary como devDependency de @aidlc/ui. Gerar somente o trecho demarcado de styles.css, sem alterar URLs ou CSP.

- [ ] Escrever a regressão e os cenários abaixo com fixtures locais.

```js
test('contrato dos dois temas', async () => {
  assert.deepEqual(keys(light), keys(dark)); assert.equal(dark['--bg'], '#0F172A'); await assert.rejects(buildTokens(brokenAlias))
})
```

- [ ] Executar `node --test packages/ui/test/tokens.test.js` e confirmar a falha específica antes da correção.
- [ ] Capturar manifesto das 32 propriedades reais de :root, incluindo fontes e aliases, em vez das 24 estimadas. Base → semântica → componente, dois modos no mesmo JSON. Preservar valores escuros e usar prefers-color-scheme: light. Verificar tokens ausentes, ciclos, CSS desatualizado e geração idempotente. Rodar tokens:check em CI e testes UI em sexto resumo. Conferir painel, sidebar, diálogos e Monaco em ambos os modos.
- [ ] Repetir `node --test packages/ui/test/tokens.test.js` com zero falhas.
- [ ] Revisar o diff dos arquivos listados, fazer commit local `inc6: Tokens DTCG e temas` e solicitar revisão independente.

### Task 3 — Isolar execuções reais

**Arquivos** `packages/engine/src/host/run-service.js`, `packages/engine/src/host/phase-runner.js`, `apps/desktop/src/host.js`, `apps/desktop/src/main.js`, `apps/desktop/src/phase-worker.js`, `apps/desktop/src/phase-bridge.js`, `apps/desktop/test/phase-bridge.test.js`, `apps/desktop/e2e/phase-worker.spec.js`

**Interfaces** Injetar runPhaseJob({state,demandId,phaseId,root,apps,concurrency},ports) → Promise do resultado atual. Adaptador local para testes do motor. createPhaseBridge({fork}) → {runPhaseJob,activeCount,dispose}.

- [ ] Escrever a regressão e os cenários abaixo com fixtures locais.

```js
test('falha isolada durante pausa', async () => {
  await assert.rejects(first, /processo da fase/); assert.equal(bridge.activeCount(), 1); assert.equal(await second, expected)
})
```

- [ ] Executar `node --test apps/desktop/test/phase-bridge.test.js packages/engine/test/host-run.test.js` e confirmar a falha específica antes da correção.
- [ ] Mover runPhase/runPerApp, tree, exists e toolsFor para o utilitário. Usar utilityProcess.fork por execução com ambiente mínimo e DTOs clonáveis. RPC permitida por job e id de pedido para resolveApp, modelo, stream com deltas e tools.invoke de volta, pausa, confirmação, aplicação e progresso. Principal conserva leases e vincula raízes resolvidas à aplicação. Validar mensagens e ignorar respostas tardias. Em cancelamento ou queda abortar chamadas e árvore de comando, rejeitar pausas, limpar listeners e encerrar só o filho desse job. Preservar erro, log e retomada. E2E com provedor falso passando pela ponte real, duas apps, pausa, crash e cancelamento.
- [ ] Repetir `node --test apps/desktop/test/phase-bridge.test.js packages/engine/test/host-run.test.js` com zero falhas e executar npm run e2e -w @aidlc/desktop com o spec novo.
- [ ] Revisar o diff dos arquivos listados, fazer commit local `inc6: Isolar execuções reais` e solicitar revisão independente.

### Task 4 — Fuses do pacote

**Arquivos** `apps/desktop/electron-builder.yml`, `apps/desktop/package.json`, `apps/desktop/scripts/check-fuses.mjs`, `apps/desktop/test/fuses.test.js`, `package-lock.json`, `.github/workflows/ci.yml`

**Interfaces** assertFuses(wire) lança em valor ausente ou ligado. @electron/fuses como devDependency desktop para ler binários. Usar electronFuses do builder antes de assinar.

- [ ] Escrever a regressão e os cenários abaixo com fixtures locais.

```js
test('recusa inspetor ou RunAsNode ativo', async () => {
  assert.throws(() => assertFuses(inspectorOn)); assert.throws(() => assertFuses(missingRunAsNode))
})
```

- [ ] Executar `node --test apps/desktop/test/fuses.test.js` e confirmar a falha específica antes da correção.
- [ ] Desligar RunAsNode, EnableNodeCliInspectArguments e EnableNodeOptionsEnvironmentVariable. Conferir binário instalado real, ambas as arquiteturas Mac em cópias temporárias. Preservar smoke de CLI, MCP e exercitar utilitário no pacote sem Playwright via inspetor.
- [ ] Repetir `node --test apps/desktop/test/fuses.test.js` com zero falhas.
- [ ] Revisar o diff dos arquivos listados, fazer commit local `inc6: Fuses do pacote` e solicitar revisão independente.

### Task 5 — Candidato assinado sem publicação

**Arquivos** `apps/desktop/scripts/release.mjs`, `apps/desktop/test/release.test.js`, `apps/desktop/electron-builder.yml`, `.github/workflows/candidate.yml`

**Interfaces** candidateConfig({platform,version,signingReady,publisher}) → configuração sobre a base interna. verifyCandidate(report) exige provas por sistema.

- [ ] Escrever a regressão e os cenários abaixo com fixtures locais.

```js
test('assinatura incompleta impede distribuição', async () => {
  assert.throws(() => verifyCandidate(adHoc)); assert.throws(() => verifyCandidate(noNotary)); assert.throws(() => candidateConfig(noCertificate))
})
```

- [ ] Executar `node --test apps/desktop/test/release.test.js` e confirmar a falha específica antes da correção.
- [ ] workflow_dispatch protegido em main, permissions contents read, sem segredos em PR. Versão estável X.Y.Z crescente fornecida ao builder via extraMetadata, sem alterar workspaces. Ler updatesEnabled de extraMetadata no package.json empacotado, valor ausente equivale a false. Perfil interno updatesEnabled=false. Candidato com forceCodeSigning e updatesEnabled=true, GitHub privado gustavoh430/aidlc-desktop, --publish never. Windows Authenticode com publisherName esperado, verificar app e NSIS com Get-AuthenticodeSignature. Mac substituir identity ad hoc por Developer ID, hardened runtime, notarizar e validar app e DMG com codesign conforme tipo, stapler e spctl. Gerar também ZIP universal do app validado. Conferir latest.yml, latest-mac.yml, arquivos referenciados, hashes e blockmaps. Sem certificados falhar antes do build, testar com dublês.
- [ ] Repetir `node --test apps/desktop/test/release.test.js` com zero falhas.
- [ ] Revisar o diff dos arquivos listados, fazer commit local `inc6: Candidato assinado sem publicação` e solicitar revisão independente.

### Task 6 — Atualizador privado

**Arquivos** `apps/desktop/src/updates.js`, `apps/desktop/test/updates.test.js`, `apps/desktop/package.json`, `package-lock.json`

**Interfaces** createUpdates({makeUpdater,getToken,enabled,clock,onState}) → {check,download,invalidate,install,dispose}. electron-updater como dependência de produção. Estados internos disabled, signedOut, idle, checking, available, downloading, ready, error.

- [ ] Escrever a regressão e os cenários abaixo com fixtures locais.

```js
test('troca de conta durante download', async () => {
  service.invalidate(); await pending; assert.equal(service.install(), false); assert.equal(fake.quitCalls, 0)
})
```

- [ ] Executar `node --test apps/desktop/test/updates.test.js` e confirmar a falha específica antes da correção.
- [ ] Instanciar por sessão com provedor github private e token do cofre em memória. Validar a API na versão fixada com transporte falso. Impedir envio de autorização a outro host em redirects. Sem variáveis de autenticação herdadas como fallback. autoDownload=false, autoInstallOnAppQuit=false, sem downgrade nem pré-release. Invalidar geração ao trocar conta, cancelar download e remover listeners. Revalidar sessão antes de instalar. Testar 401/403/404, offline, hash inválido, retorno tardio, sem rede em build interno e sem credenciais em logs. Apenas mensagens pt-BR predefinidas.
- [ ] Repetir `node --test apps/desktop/test/updates.test.js` com zero falhas.
- [ ] Revisar o diff dos arquivos listados, fazer commit local `inc6: Atualizador privado` e solicitar revisão independente.

### Task 7 — Menu e reinício seguro

**Arquivos** `apps/desktop/src/store.js` `apps/desktop/test/store.test.js` `apps/desktop/src/main.js`, `apps/desktop/src/host.js`, `apps/desktop/src/shutdown.js`, `apps/desktop/test/shutdown.test.js`, `apps/desktop/e2e/updates.spec.js`

**Interfaces** requestExit({mode,prepare,flush,finish}) → Promise<boolean>. Usar um contador no host em torno de run desde antes de availability até finally, além de activeCount de T3 e serviço de T6. Modo normal ou update.

- [ ] Escrever a regressão e os cenários abaixo com fixtures locais.

```js
test('cancelar preserva editores', async () => {
  assert.equal(await requestExit(cancelled), false); assert.equal(finishCalls, 0)
  assert.equal(openEditorsAfterSecondDeclines, 2)
  assert.equal(releasesBeforeConsent, 0)
  assert.equal(await requestExit(providerPending), false)
  await assert.rejects(store.flushChecked()) // após escrita real recusada por diretório inválido
  assert.equal(await requestExit(writeFailed), false)
})
```

- [ ] Executar `node --test apps/desktop/test/store.test.js apps/desktop/test/shutdown.test.js apps/desktop/test/host.test.js` e confirmar a falha específica antes da correção.
- [ ] Verificar ao entrar ou restaurar sessão e a cada 6h, sem concorrência. Menu Verificar atualizações… e diálogos Baixar, Reiniciar e instalar ou Agora não. Invalidar também em 401 do host. Bloquear reinício durante execução ou entrega pendente, impedir novas operações durante fechamento. Dividir liberarEditores em confirmação de todos os editores e posterior liberação, abortando se o conjunto ou conteúdo mudar. Criar store.flushChecked() que aguarda a fila e propaga falha da última gravação até nova gravação bem-sucedida, mantendo flush() compatível. Checar os três stores antes de liberar editores e após salvar estado, interromper em erro com aviso e restaurar operação normal. Só então fechar controle e bandeja uma vez. Para atualização chamar quitAndInstall sem app.exit(0) antecipado. Testar reentrada, recusa, falha de escrita, saída comum e fluxo completo com updater falso só fora do pacote.
- [ ] Repetir `node --test apps/desktop/test/store.test.js apps/desktop/test/shutdown.test.js apps/desktop/test/host.test.js` com zero falhas e executar npm run e2e -w @aidlc/desktop com o spec novo.
- [ ] Revisar o diff dos arquivos listados, fazer commit local `inc6: Menu e reinício seguro` e solicitar revisão independente.

### Task 8 — Aceite de distribuição

**Arquivos** `apps/desktop/scripts/check-asar.js`, `apps/desktop/test/check-asar.test.js`, `.github/workflows/ci.yml`, `README.md`, `docs/distribuicao.md`

**Interfaces** Estender a lista de problemas do check-asar atual. Documentar checklist de segurança, evidências e procedimento de reversão.

- [ ] Escrever a regressão e os cenários abaixo com fixtures locais.

```js
test('pacote sem worker é recusado', async () => {
  assert.ok(problemsWithoutWorker.some(x => x.includes('phase-worker.js')))
})
```

- [ ] Executar `node --test apps/desktop/test/check-asar.test.js` e confirmar a falha específica antes da correção.
- [ ] Exigir phase-worker.js, electron-updater e CSS gerado no pacote. Auditar senderFrame, ações permitidas, navegação, sandbox, contextIsolation, webSecurity, nodeIntegration desligado, CSP e exceção Monaco, cofre, MCP stdio e permissões do canal local. Manter matriz dos dois sistemas, atualizar mínimo pela contagem real, executar smoke de instalação, abertura e saída com timeout, CLI e cinco ferramentas MCP. Documentar validação futura com duas versões assinadas em ambiente privado, recusa de assinatura inválida e reinstalação manual da versão anterior sem apagar dados.
- [ ] Repetir `node --test apps/desktop/test/check-asar.test.js` com zero falhas.
- [ ] Revisar o diff dos arquivos listados, fazer commit local `inc6: Aceite de distribuição` e solicitar revisão independente.

## Fechamento

- [ ] Revisão integral de e413be4..HEAD. Repetir npm ci, npm test com o ambiente herdado e com GIT_CONFIG_COUNT=0, npm run e2e -w @aidlc/desktop, npm run dist -w @aidlc/desktop e node apps/desktop/scripts/check-asar.js. Exigir zero falhas e justificar skips. Conferir o pacote local e reservar a confirmação Windows à matriz após autorização de push.
- [ ] Separar resultados de simulação, CI interna e homologação assinada. Sem certificados e duas versões de teste, assinatura real, notarização e atualização ponta a ponta ficam pendentes. Não marcar distribuição de produção como aprovada.
- [ ] Aplicar verification-before-completion e finishing-a-development-branch. Aguardar decisão de integração.
