# Incremento 7: modo agente (plano)

Desenho: `docs/superpowers/specs/2026-12-21-incremento-7-modo-agente-design.md`. Cada tarefa segue o ciclo de TDD (teste falhando, implementação mínima, teste passando).

| # | Tarefa | Arquivos | Testes |
|---|---|---|---|
| T1 | Estágio de edições: `createEditStage` com as três ferramentas, ações relativas ao repositório, trecho único, limites, caminhos proibidos e confirmação | `packages/engine/src/edits.js` | `packages/engine/test/edits.test.js` |
| T2 | `codebase.toolsFor` com `opts.edits`: definições, sobreposição de `ler_arquivo`, `tools.edits` | `packages/engine/src/codebase.js` | `edits.test.js` |
| T3 | `upsertBlocks` com seção de destino quando não há bloco | `packages/engine/src/core/changes.js` | `edits.test.js` |
| T4 | Pipeline: ferramentas de edição com `code.agent` nos passos que aplicam código; nota de acessos; mudanças pendentes entram no rascunho depois do passo e das correções | `packages/engine/src/pipeline.js`, `host/phase-runner.js` | `host-run.test.js` |
| T5 | Serviço de execução: configuração `agentMode`, `editConfirmer`, porta `ui.confirmEdit`, evento `edit` | `host/run-service.js`, `host/settings.js`, `apps/desktop/src/host.js` | `host-run.test.js`, `host-basico.test.js` |
| T6 | Ponte e processo da fase: mensagem `confirmEdit` validada | `apps/desktop/src/phase-bridge.js`, `phase-worker.js` | `apps/desktop/test/phase-bridge.test.js` |
| T7 | Caixa nativa | `apps/desktop/src/main.js` | — (caixa nativa: verificação manual) |
| T8 | Documentação: README do pacote e do app | `packages/engine/README.md`, `apps/desktop/README.md` | — |

Aceite: `npm test` verde na raiz (guarda do CI em 671); e2e e `npm run dist -w @aidlc/desktop` passam; o PR descreve o que não foi verificado (caixa nativa e Windows só no CI ou manualmente).
