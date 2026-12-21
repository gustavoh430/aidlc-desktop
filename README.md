# AI-DLC Workbench Desktop

App desktop (Electron) do AI-DLC Workbench. Este é o incremento 1 (casca desktop): o app abre a barra lateral e o painel atuais com o motor no processo principal, guarda o estado em arquivo, tem o modo demonstração e os tours, e gera instaladores `.exe` (Windows x64) e `.dmg` (macOS universal) **sem assinatura**. O desenho completo está no spec: [docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md](docs/superpowers/specs/2026-12-18-aidlc-desktop-design.md). Os planos ficam em [docs/superpowers/plans/](docs/superpowers/plans/).

## Estrutura

- `packages/engine`: `@aidlc/engine`, o motor (`src/`) e seus testes (`test/`). Veja o README do pacote para a origem da cópia.
- `packages/ui`: `@aidlc/ui`, as telas (`media/`) e as páginas do app com CSP e o adaptador de canal (`shell/`).
- `packages/providers`: `@aidlc/providers`, os provedores de execução (Claude, Copilot, CLI e o falso), sem importar o motor.
- `packages/mcp`: `@aidlc/mcp`, o servidor MCP e o cliente do canal de controle. Veja [packages/mcp/README.md](packages/mcp/README.md).
- `apps/cli`: `@aidlc/cli`, o comando `aidlc`.
- `apps/desktop`: `@aidlc/desktop`, o app Electron. Veja [apps/desktop/README.md](apps/desktop/README.md).
- `apps/server`: `@aidlc/server`, o motor como serviço da squad (`aidlc-servico`, incremento 9). Veja [apps/server/README.md](apps/server/README.md).
- `apps/vscode`: a extensão fina do VS Code (incremento 10). Veja [apps/vscode/README.md](apps/vscode/README.md).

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

## Distribuição

Build interno (sem assinatura, sem atualização) e candidato assinado, a matriz de CI para Windows e macOS, a auditoria de segurança, o procedimento de reversão sem apagar dados e as instruções de Gatekeeper e SmartScreen estão em [docs/distribuicao.md](docs/distribuicao.md).

## Provedores de IA

As fases rodam de verdade com o provedor escolhido em Configurações. O app nunca pede, lê, mostra nem grava chave ou token: cada provedor usa a credencial dele. O detalhe das predefinições de CLI está em [packages/providers/README.md](packages/providers/README.md).

- **Claude:** rode `ant auth login` primeiro (conta do Console, separada da do claude.ai). A chave de API (`ANTHROPIC_API_KEY`) é a segunda opção; no macOS ela só vale se o app for aberto pelo terminal, porque apps abertos pelo Finder não herdam o ambiente do shell.
- **Copilot:** instale a Copilot CLI e entre com `/login` dentro do `copilot`. Nenhum token passa pelo app, que usa o runtime da CLI instalada e não empacota o runtime nativo do SDK.
- **CLI:** um comando externo editável em Configurações, que recebe o prompt pelo stdin. Há predefinições para `cursor` (`cursor-agent --mode ask`) e `codex` (`codex --sandbox read-only`), sempre com a opção somente leitura. Essas opções ainda **não foram verificadas** em uma CLI instalada: confira no `--help` antes de usar. Não há predefinição para a Copilot CLI (ela só recebe o prompt pelo argv); use o provedor Copilot.

Sem provedor disponível, a fase falha com o motivo; desligue "Geração com IA" em Configurações para simular.

## Integrações

O app aberto escuta um canal local (socket Unix no macOS, pipe nomeado no Windows; nenhuma porta TCP). O comando `aidlc` e o servidor MCP são clientes finos desse canal: toda regra (papel, trava, estado, Git) continua no app. Nada sai da máquina e nenhum token aparece em comando, log ou tela.

**Requisito:** o comando e o MCP rodam no **Node 22 ou mais novo** da sua máquina (não no Node embutido do app). O app procura o `node` no PATH e usa o caminho absoluto dele. Nada depende de `RunAsNode`, que o incremento 6 desliga. Se não houver Node 22+, o app avisa e nada é instalado.

### Comando `aidlc`

No menu do app (**AI-DLC Workbench** no macOS, **Arquivo** no Windows), escolha **Instalar o comando aidlc no terminal…**. Não precisa de administrador:

- macOS: grava `~/.local/bin/aidlc`. Se a pasta não estiver no PATH, o diálogo mostra a linha para acrescentar ao `~/.zprofile` (o app não edita arquivos do shell).
- Windows: grava `aidlc.cmd` em `%LOCALAPPDATA%\AI-DLC Workbench\bin` e acrescenta a pasta ao PATH do usuário.

Abra um terminal novo e, com o app aberto:

```bash
aidlc --version
aidlc status                      # situação das fases; marca "Sua vez"
aidlc proximo AB-123              # o que espera por você na demanda
aidlc entregar AB-123 requisitos requisitos.md   # entrega o artefato (use - para ler da entrada padrão; até 200 KB)
```

`aidlc entregar` só cria o artefato: o app pede a sua confirmação antes de gravar (sem resposta em 2 minutos, recusa) e a fase vai para "Em revisão". O PR sai na aprovação, como sempre. Com o app fechado, o comando responde em até 5 segundos que o AI-DLC Workbench não está aberto (código de saída 1). Outros subcomandos: `aidlc ler`, `aidlc abrir` e `aidlc --help`.

### MCP para agentes (Claude Code, VS Code, Cursor)

O servidor MCP (`aidlc mcp`, por stdio) oferece `aidlc_status`, `aidlc_proximo_passo`, `aidlc_ler_artefato`, `aidlc_entregar_passo` e `aidlc_abrir`. Veja [packages/mcp/README.md](packages/mcp/README.md). No menu do app:

1. Escolha **Copiar configuração do MCP (Claude Code e Cursor)** ou **Copiar configuração do MCP (VS Code)**.
2. Cole o JSON copiado no arquivo de MCP do agente: `.mcp.json` do projeto no Claude Code, `~/.cursor/mcp.json` no Cursor, `.vscode/mcp.json` no VS Code. Se preferir a linha de comando do Claude Code, use só o objeto interno: `claude mcp add-json aidlc '<o objeto de "aidlc" do JSON copiado>'`.

### Links `aidlc://`

`aidlc://demanda/<CHAVE>` abre o app na demanda (por exemplo `aidlc://demanda/AB-123`); `aidlc://abrir` só traz o app para a frente. Um link nunca abre URL nem arquivo: chave inexistente, formato inválido ou host desconhecido são ignorados com um aviso.

### Bandeja e "Sua vez"

O app põe um ícone na bandeja (Windows) ou na barra de menus (macOS) e avisa com uma notificação quando chega a sua vez em uma fase (no máximo 3 por sincronização, mais um "e mais N"). Ao abrir o app não há notificação, e nada é avisado no modo demonstração nem durante um tour. Fechar a janela mantém o app na bandeja; **Sair** fica no menu da bandeja e no menu do app. Desligue **Manter na bandeja ao fechar** em Configurações para que fechar encerre o app.

### Teams simulado

**Mostrar Teams simulado** (menu do app: **AI-DLC Workbench** no macOS, **Arquivo** no Windows; não está no menu da bandeja, que tem Abrir, Sua vez e Sair) abre uma janela própria com o canal da squad e as mensagens diretas. É uma simulação: nenhuma mensagem é enviada a lugar nenhum.

## Problemas comuns

- **O app abre como Node (erro com `require('electron')`, sem janela):** remova `ELECTRON_RUN_AS_NODE` do ambiente. O terminal do VS Code define essa variável. `npm start` já a remove; se chamar o binário direto, use `env -u ELECTRON_RUN_AS_NODE ...` (macOS) ou `Remove-Item Env:ELECTRON_RUN_AS_NODE` (PowerShell).

## O que o app ainda não faz

- Repositório real (clonar, abrir, publicar).
- Git da squad.

Isso vem nos próximos incrementos. Os comandos correspondentes mostram um aviso na tela em vez de agir.

## Avisos

- **O CI (Windows e macOS) só roda no GitHub:** em pull requests, em pushes para `main` e manualmente (`workflow_dispatch`, disponível só depois que o `ci.yml` estiver na branch padrão). Enviar apenas uma branch de trabalho, sem abrir pull request, não executa nada. Até lá, o Windows (app, e2e e instalador NSIS) não foi verificado; tudo foi testado apenas no macOS.
