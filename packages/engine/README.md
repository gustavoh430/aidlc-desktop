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
