# AI-DLC Workbench Desktop

App desktop (Electron) do AI-DLC Workbench. Este é o incremento 1 (casca desktop): o app abre a barra lateral e o painel atuais com o motor no processo principal, guarda o estado em arquivo, tem o modo demonstração e os tours, e gera instaladores `.exe` (Windows x64) e `.dmg` (macOS universal) **sem assinatura**. O desenho completo está no spec: [docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md](docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md). Os planos ficam em [docs/superpowers/plans/](docs/superpowers/plans/).

## Estrutura

- `packages/engine`: `@aidlc/engine`, o motor (`src/`) e seus testes (`test/`). Veja o README do pacote para a origem da cópia.
- `packages/ui`: `@aidlc/ui`, as telas (`media/`) e as páginas do app com CSP e o adaptador de canal (`shell/`).
- `packages/providers`: `@aidlc/providers`, os provedores de execução (Claude, Copilot, CLI e o falso), sem importar o motor.
- `apps/desktop`: `@aidlc/desktop`, o app Electron. Veja [apps/desktop/README.md](apps/desktop/README.md).

Requer Node 24 (veja `.nvmrc`, o mesmo major do Node embutido no Electron). Antes de tudo:

```bash
npm ci
```

## Rodar o app

```bash
npm start -w @aidlc/desktop
```

## Testes

```bash
npm test                          # testes de unidade (motor, provedores e app), sem abrir o Electron
npm run e2e -w @aidlc/desktop     # teste de fumaça com Playwright (abre o Electron)
```

## Gerar instaladores

```bash
npm run dist -w @aidlc/desktop
```

Os arquivos saem em `apps/desktop/release/`. O `.dmg` (`AI-DLC-Workbench-<versão>-universal.dmg`) só é gerado no macOS e o `.exe` (`AI-DLC-Workbench-<versão>-x64.exe`) só no Windows. O CI gera os dois e guarda cada um como artefato por 7 dias. Nada é publicado.

## Instalar sem assinatura

Os instaladores não têm certificado de desenvolvedor. No macOS, o app tem só assinatura ad-hoc (necessária para rodar no Apple Silicon); por isso o sistema avisa na primeira abertura.

- **macOS 13 ou 14:** o app exige macOS 13 (Ventura) ou mais novo. Arraste o app para Aplicativos, clique nele com o botão direito, escolha **Abrir** e confirme em **Abrir**.
- **macOS 15 ou mais novo:** arraste o app para Aplicativos e tente abri-lo. Quando o aviso aparecer, vá em **Ajustes do Sistema › Privacidade e Segurança** e clique em **"Abrir Mesmo Assim"**. Alternativa para quem sabe o que faz:

  ```bash
  xattr -dr com.apple.quarantine "/Applications/AI-DLC Workbench.app"
  ```

- **Windows (SmartScreen):** na tela "O Windows protegeu o computador", clique em **"Mais informações"** e depois em **"Executar assim mesmo"**. O instalador pergunta se a instalação é **"Somente para mim"** ou para **"Todos os usuários"** (esta exige permissão de administrador) e deixa escolher a pasta.

## Provedores de IA

As fases rodam de verdade com o provedor escolhido em Configurações. O app nunca pede, lê, mostra nem grava chave ou token: cada provedor usa a credencial dele. O detalhe das predefinições de CLI está em [packages/providers/README.md](packages/providers/README.md).

- **Claude:** rode `ant auth login` primeiro (conta do Console, separada da do claude.ai). A chave de API (`ANTHROPIC_API_KEY`) é a segunda opção; no macOS ela só vale se o app for aberto pelo terminal, porque apps abertos pelo Finder não herdam o ambiente do shell.
- **Copilot:** instale a Copilot CLI e entre com `/login` dentro do `copilot`. Nenhum token passa pelo app, que usa o runtime da CLI instalada e não empacota o runtime nativo do SDK.
- **CLI:** um comando externo editável em Configurações, que recebe o prompt pelo stdin. Há predefinições para `cursor` (`cursor-agent --mode ask`) e `codex` (`codex --sandbox read-only`), sempre com a opção somente leitura. Essas opções ainda **não foram verificadas** em uma CLI instalada: confira no `--help` antes de usar. Não há predefinição para a Copilot CLI (ela só recebe o prompt pelo argv); use o provedor Copilot.

Sem provedor disponível, a fase falha com o motivo; desligue "Geração com IA" em Configurações para simular.

## Problemas comuns

- **O app abre como Node (erro com `require('electron')`, sem janela):** remova `ELECTRON_RUN_AS_NODE` do ambiente. O terminal do VS Code define essa variável. `npm start` já a remove; se chamar o binário direto, use `env -u ELECTRON_RUN_AS_NODE ...` (macOS) ou `Remove-Item Env:ELECTRON_RUN_AS_NODE` (PowerShell).

## O que o app ainda não faz

- Repositório real (clonar, abrir, publicar).
- Git da squad.

Isso vem nos próximos incrementos. Os comandos correspondentes mostram um aviso na tela em vez de agir.

## Avisos

- **O CI (Windows e macOS) só roda no GitHub:** em pull requests, em pushes para `main` e manualmente (`workflow_dispatch`, disponível só depois que o `ci.yml` estiver na branch padrão). Enviar apenas uma branch de trabalho, sem abrir pull request, não executa nada. Até lá, o Windows (app, e2e e instalador NSIS) não foi verificado; tudo foi testado apenas no macOS.
