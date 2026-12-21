# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

> App desktop Electron (macOS universal e Windows x64), com as telas em HTML/CSS/JS sem framework, servidas por `app://`.

## Users

- **Squad de produto e engenharia** que segue a esteira AI-DLC: PO, tech lead, devs, QA e designers.
- Cada pessoa tem um papel. Ela abre o app no dia a dia para saber de quem é a vez e para executar ou revisar a fase que é dela.
- A pessoa trabalha **ao lado do editor de código** e de outras ferramentas, muitas vezes por horas. O app fica aberto o dia todo.

## Product Purpose

O AI-DLC Workbench conduz uma demanda pelas fases da esteira, por exemplo Discovery, Protótipo, Arquitetura, Specs e Tarefas:

- Agentes de IA produzem os artefatos de cada fase, e as pessoas da squad revisam e aprovam.
- O estado da squad fica num repositório Git compartilhado.
- O código sai em PR só depois da aprovação.

Sucesso, para a pessoa, é saber em segundos o que espera por ela e terminar a sua parte sem trocar de ferramenta.

## Positioning

- Uma esteira compartilhada em que **nada avança sem aprovação humana**.
- O agente trabalha com permissão por ação: arquivo, comando ou entrega.
- O app roda localmente, com o provedor e a credencial de cada pessoa.

## Operating Context

- Janela principal com a lista de demandas e o painel.
- Janelas auxiliares: editor Monaco, mudanças, log, pausa, configurações e times.
- O app convive com o VS Code (extensão fina), com a CLI `aidlc`, com o MCP e com o serviço da squad.
- Os provedores são Claude, Copilot e CLI, mais um provedor falso para testes.

## Capabilities and Constraints

- O motor é `@aidlc/engine`. Ele aplica as regras de papel, a trava de artefato e a vez.
- As ações são validadas no processo principal (allowlist `COMANDOS` e `ACTIONS`).
- A CSP é rígida: `default-src 'none'` e só `app:`, sem nada remoto. As fontes vêm empacotadas.
- Sem módulos nativos, por causa do `.dmg` universal.
- A pasta de dados do app (`AI-DLC Workbench`) é contrato com a CLI, o MCP e a extensão (`control.json`). Ela não muda com a marca.
- Os testes e2e (Playwright) dependem de IDs, de classes e de textos de botões.

## Brand Commitments

- **Marca PACO** (decisão do usuário em 2026-12-21). O app adota o nome e o símbolo PACO e a identidade do design system PACO, que fica em `Downloads/aviso`.
  - Esse design system foi extraído do portal "PACO | Agent Workspace · Esteira AIDLC" da empresa do usuário.
  - O nome interno, o `appId` e a pasta de dados continuam os mesmos.
- Só **tema claro**, fiel ao PACO. Não haverá tema escuro.
- A voz é o pt-BR direto, como no portal: "Uma conversa. Todo o caminho até a entrega."

## Evidence on Hand

- Design system: `tokens.css`, `tokens.json`, `base.css`, `components.css`, os ícones em `assets/icons/*.svg`, `assets/paco-mark.svg` (versão estática) e `preview.html`.
- **Ausente:** o símbolo PACO em alta resolução para os ícones do app (`.icns` e `.ico` de 1024 px). Não inventar. Usar o SVG estático até chegar a versão oficial.

## Product Principles

1. Nada avança sem uma pessoa aprovar. O chat que age também pede autorização e nunca aprova nem rejeita fases.
2. A vez da pessoa vem primeiro: o que espera por mim aparece antes de tudo.
3. Um só lugar de trabalho: a lista, o artefato, a conversa e o log ficam na mesma bancada, ajustável como no VS Code.
4. As regras ficam no motor. As telas não duplicam regra de negócio.

## Accessibility & Inclusion

- Todas as ações funcionam pelo teclado, com foco visível (anel no vermelho da marca).
- Contraste AA em texto e controles.
- Respeitar `prefers-reduced-motion`.
- As divisórias também se ajustam pelo teclado (setas).
