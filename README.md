# AI-DLC Workbench Desktop

App desktop do AI-DLC Workbench. Este é o incremento 0 (fundação): um monorepo com o motor e as telas copiados literalmente da v2 0.14.4, testes verdes e CI para Windows e macOS. Nenhum código novo de produto. O desenho completo está no spec: [docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md](docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md). O plano deste incremento fica em [docs/superpowers/plans/](docs/superpowers/plans/).

## Estrutura

- `packages/engine`: `@aidlc/engine`, o motor (`src/`) e seus 86 testes (`test/`). Veja o README do pacote para a origem da cópia.
- `packages/ui`: `@aidlc/ui`, as telas (`media/`).
- `apps/desktop`: `@aidlc/desktop`, o app. Por ora só declara `@aidlc/engine` e `@aidlc/ui` como dependências.

## Como rodar

Requer Node 24 (veja `.nvmrc`; o mínimo é Node 22).

```bash
npm ci
npm test
```

## Avisos

- **O CI (Windows e macOS) só roda no GitHub, depois do push** para o repositório privado; até o primeiro push, o Windows não foi verificado.
- **O Windows não foi verificado localmente.** Tudo foi testado apenas no macOS.
- A versão do Node do CI (`.nvmrc`) deve acompanhar a do Node embutido no Electron. A conferência fica para o incremento 1.
- Caminhos com espaço já são cobertos localmente. Caminhos com acento ficam para um teste do incremento 1.

## Fica para o incremento 1

- Electron e o app em `apps/desktop`.
- Jobs `e2e` e `instaladores` no CI, com `needs: testes`.
- Cache do npm (`cache: npm`) e atualização das ações do GitHub.
