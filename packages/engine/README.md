# @aidlc/engine

Motor do AI-DLC Workbench, sem dependência de editor.

## Origem

Cópia literal de `src/` e `test/` da v2 0.14.4 (aidlc-workbench-figma), feita em 2026-12-18.

## O que ficou de fora

- `src/extension.js`: será extraído no incremento 2.

## Rulings

- **R1: `chat.js` e `copilot.js` foram copiados também.** Três testes os carregam com um `vscode` falso (`models-paths.test.js` carrega `../src/copilot`; `pr.test.js` e `samedir.test.js` carregam `../src/chat`). Sem eles, os 86 testes não passam. Saem no incremento 4, junto com os testes que os usam, quando os provedores os substituírem.
- **R2: uma linha de `test/tour.test.js` mudou.** A linha 15 lê as telas em `packages/ui/media` (`path.join(__dirname, '..', '..', 'ui', 'media', f)`) em vez de `packages/engine/media`. É a única linha alterada em toda a cópia.

## Como rodar os testes

```
npm test
```

Resultado esperado: 86 testes, 0 falhas.

## Modo agente (incremento 7)

`src/edits.js` guarda as mudanças que o modelo pede por ferramenta (`escrever_arquivo`, `editar_arquivo`, `remover_arquivo`) num
passo que aplica código. A ação é relativa ao repositório antes da fase; caminhos fora da raiz, `.git` e arquivos de segredo são
recusados; no máximo 40 arquivos e 400 KB por passo. Cada mudança passa por `confirm`. Com `code.agent`, a pipeline liga as
ferramentas e, depois de cada chamada ao modelo, põe as mudanças pendentes no rascunho (`changes.upsertBlocks` com a seção de
código do passo). Daí em diante vale o caminho do formato de texto. `run-service` pergunta pela porta `ui.confirmEdit`
(`'permitir' | 'todos' | 'recusar'`) quando a configuração `agentMode` está ligada.

## Chat

O serviço de chat do host guarda as conversas localmente, limita o contexto a 60 KiB e empresta o provedor para streaming e cancelamento. O modo Perguntar oferece somente consultas de status, próximos passos, demandas e artefatos. O modo Agente exige decisão antes de executar ou cancelar fase, salvar rascunho, entregar artefato ou criar demanda. O despacho utiliza o membro atual e as validações do motor. A autorização na conversa é limitada à ferramenta e ao membro. Ações de aprovação, rejeição, cancelamento da demanda e administração não estão expostas.
