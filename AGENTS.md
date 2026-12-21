# AGENTS.md: como trabalhar neste repositório

Este arquivo vale para qualquer agente de código (Codex, Claude Code, Cursor…). Ele descreve as regras do projeto. O trabalho em andamento está nos planos em `docs/superpowers/plans/`.

## O projeto

O AI-DLC Workbench é um app desktop Electron (marca PACO a partir do incremento 11) com o motor da esteira AI-DLC. É um monorepo de workspaces npm, em CommonJS, que roda no Node 24 (`.nvmrc`):

| Pasta | O que é |
|---|---|
| `packages/engine` | Motor: estado, ações (`core/actions.js`), pipeline, Git, serviços do host (`src/host/`) |
| `packages/ui` | Telas em JS puro (`media/`), páginas do app com CSP (`shell/`), tokens (`tokens.json` e `scripts/tokens.mjs`) |
| `packages/providers` | Provedores de LLM: Claude, Copilot, CLI e o falso |
| `packages/mcp` | Servidor MCP e clientes do canal de controle (local e HTTP) |
| `apps/desktop` | Processo principal do Electron (`src/main.js`), ponte e worker de fase, e2e Playwright (`e2e/`) |
| `apps/cli`, `apps/server`, `apps/vscode` | CLI `aidlc`, serviço da squad `aidlc-servico`, extensão fina do VS Code |

## Comandos

```bash
npm ci                                   # uma vez por clone/worktree
npm test                                 # testes de unidade de todos os pacotes (node --test)
npm run tokens -w @aidlc/ui              # regenera o bloco de tokens em media/styles.css
npm run tokens:check -w @aidlc/ui        # falha se o CSS estiver desatualizado
npm run e2e -w @aidlc/desktop            # Playwright com Electron (provedor falso, sem rede)
npm run dist -w @aidlc/desktop           # instaladores sem assinatura
node apps/desktop/scripts/check-asar.js  # confere o pacote gerado
npm start -w @aidlc/desktop              # abre o app
```

O CI (`.github/workflows/ci.yml`) confere um número mínimo de testes. Ao adicionar testes, suba o `min=` e a conta no comentário dele.

## Regras que não se negociam

- **Segredos:** nunca peça, grave, mostre ou logue tokens, chaves ou senhas. Testes usam valores falsos gerados na hora.
- **Sem módulos nativos.** O `.dmg` é universal (x64 + arm64).
- **CSP** das páginas: `default-src 'none'; script-src app:; style-src app:; img-src app: data:; font-src app:`. Sem inline, sem rede e sem CDN. Fontes e ícones vão empacotados.
- **Telas sem framework e sem `innerHTML`:** monte o DOM com `UI.h()` e `textContent`. Texto do modelo ou da pessoa nunca vira HTML.
- **Mensagens do renderer** são validadas no principal: `remetente()`, `host.handle` e as allowlists `COMANDOS`. Toda mensagem nova ganha validação e teste em `apps/desktop/test/`.
- **As regras de negócio ficam no motor.** A tela e os serviços chamam ações e não decidem papel, trava ou vez.
- **A aprovação é humana.** Nada automatizado (chat, agente, serviço) aprova, rejeita ou reabre uma fase.
- **A pasta de dados e o `appId` não mudam** (`AI-DLC Workbench`, `com.aidlc.workbench`). A CLI, o MCP e a extensão dependem deles.
- **As âncoras de e2e se mantêm.** IDs, classes e textos de botões listados no Anexo A de `docs/superpowers/specs/2026-12-21-bancada-paco-chat-design.md` não mudam de nome.
- **Idioma:** textos da interface, mensagens de commit e documentação em pt-BR.

## Como seguir um plano

1. Leia o desenho (`docs/superpowers/specs/…-design.md`) e o plano (`docs/superpowers/plans/…md`).
2. Crie o branch indicado na tarefa, a partir da `main` atualizada.
3. Faça as tarefas em ordem. Cada uma diz os arquivos, os passos, os testes e o critério de pronto. Escreva o teste antes quando a tarefa disser.
4. Ao fim de cada tarefa, rode os testes indicados e faça um commit (`incN: <o que mudou>`).
5. Ao fim do incremento, rode `npm test`, `tokens:check`, e2e e `dist`, e abra o PR com o resumo e com o que não foi verificado.
6. Não pule a verificação. Se algo falhar, diga o quê e com qual saída.
