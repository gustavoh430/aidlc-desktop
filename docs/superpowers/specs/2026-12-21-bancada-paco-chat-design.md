# Bancada PACO: visual PACO, bancada ajustável e chat que age (desenho)

> **Status:** decidido em 2026-12-21. O usuário escolheu quatro coisas: a bancada única, o chat que age, só o tema claro e a marca PACO. Os demais pontos são decisões da sessão de construção, marcadas como **[decisão]**.
>
> **Plano:** [`docs/superpowers/plans/2026-12-21-bancada-paco-chat.md`](../plans/2026-12-21-bancada-paco-chat.md). Ele foi escrito para ser seguido em qualquer harness (Claude Code, Codex…).

## 1. Intenção

O app funciona, mas tem cara de "extensão de VS Code dentro do Electron":

- Tema escuro por padrão.
- Três áreas fixas (lista de 360 px, painel e status).
- O chat é uma janela solta, e só para a conversa de Discovery.

O usuário quer três mudanças:

1. **O visual do PACO**, o portal "Esteira AIDLC" da empresa: estilo, botões, cores e dinâmicas, seguindo o design system em `Downloads/aviso`.
2. **Um chat para falar com a LLM**, muito parecido com o Chat do VS Code, e que **também age**: executa uma fase, edita o rascunho de um artefato ou entrega, sempre com a autorização da pessoa.
3. **Blocos ajustáveis**, como no VS Code: divisórias arrastáveis e áreas que se recolhem e lembram o tamanho.

O porquê: as pessoas da squad passam o dia com o app aberto ao lado do editor. Elas precisam de uma bancada que se ajuste à tela, com a identidade da empresa, e onde a conversa com o agente aconteça no mesmo lugar do trabalho.

## 2. Objetivos, não objetivos e antiobjetivos

**Objetivos**

1. **Visual PACO** em todas as telas, incluindo as janelas auxiliares e o Monaco:
   - Só tema claro.
   - Fontes IBM Plex Sans e IBM Plex Mono, empacotadas.
   - Os componentes `ds-*` adaptados.
   - Os ícones de traço do PACO.
   - O símbolo PACO.
2. **Bancada única** na janela principal, numa só página (`workbench.html`), com estas áreas:
   - Barra de atividades.
   - Lateral principal (demandas).
   - Área central (painel).
   - Lateral secundária (chat).
   - Painel inferior (log da execução).
   - Barra de status.

   Todas são redimensionáveis por divisórias, inclusive pelo teclado. As áreas laterais e o painel inferior também se recolhem, e os tamanhos persistem.
3. **Chat** na lateral secundária:
   - Respostas em streaming do provedor configurado.
   - Histórico de conversas.
   - Contexto anexado com `#`: a demanda, a fase, um artefato ou a seleção.
   - Escolha de modelo e de modo (**Perguntar** ou **Agente**).
   - Cancelar a qualquer momento.
4. **Modo Agente** do chat: o modelo chama ferramentas que viram **ações do motor**, e cada ação que muda algo pede autorização, no próprio chat:
   - Um cartão com Permitir, Permitir nesta conversa ou Recusar.
   - As regras de papel e de trava continuam no motor.

**Não objetivos**

- Tema escuro.
- Mover o editor Monaco e a janela de mudanças para abas da área central. Ficam como janelas, e isso fica para depois.
- Arrastar áreas para outros lados (só redimensionar e recolher).
- Chat no serviço da squad ou na extensão do VS Code.
- Sessões agênticas do Claude Agent SDK. Ele continua fora, pelo executável nativo.

**Antiobjetivos** (falha, mesmo que funcione)

- O chat **aprovar, rejeitar ou devolver** uma fase, ou agir sem cartão de autorização. A aprovação é sempre de uma pessoa.
- Regra de negócio duplicada na tela ou no serviço do chat. O chat só chama `dispatch` e as ações existentes.
- Afrouxar a CSP, ou carregar fonte, script ou imagem de fora.
- Mudar o `appId` ou a pasta de dados `AI-DLC Workbench`. Isso quebraria a CLI, o MCP e a extensão, que acham o `control.json` por esse nome.
- Visual "PACO pela metade": botões de um jeito numa tela e de outro em outra.

## 3. Restrições do projeto

- **Electron sem módulos nativos.** As views usam `sandbox` e `contextIsolation`, e o preload só expõe `window.aidlc.post` e `onMessage`.
- **CSP**: `default-src 'none'; script-src app:; style-src app:; img-src app: data:; font-src app:`. Sem inline e sem rede.
- **Telas em JS puro**, sem framework e sem `innerHTML`, salvo o único caso que já existe em `ui.js`. O DOM é montado com `UI.h()` e `textContent`.
- **Tokens** gerados por `packages/ui/scripts/tokens.mjs` (Style Dictionary) a partir de `packages/ui/tokens.json`, conferidos por `tokens:check` e por `packages/ui/test/tokens.test.js`.
- **e2e**: os testes acham as janelas pela URL e dependem de IDs, de classes e de textos de botões. A lista está no Anexo A.
- **Mensagens do renderer** são validadas no principal:
  - `remetente()` identifica a página pela URL do frame.
  - As ações passam por `host.handle`.
  - Os comandos de páginas auxiliares passam pela allowlist `COMANDOS`.

## 4. Abordagens consideradas

### 4.1 Bancada ajustável

| Abordagem | Troca | Escolha |
|---|---|---|
| **A. Uma página (`workbench.html`) com CSS grid e divisórias**. `ui.js`, `sidebar.js` e `panel.js` viram módulos montáveis numa área (`UI.createApp({ root, pane })`). As mensagens levam `pane`, e o principal confere. | É o comportamento real do VS Code: recolher, teclado, persistência, um só foco e um só tema. Custa refatorar o `ui.js` (hoje singleton em `document.body`) e mudar os e2e, que contam 3 janelas. | **Escolhida (usuário)** |
| B. `workbench.html` com `<iframe>` das páginas atuais | Muda pouco nas telas, mas exige `nodeIntegrationInSubFrames` para o preload. Isso afrouxa o isolamento, e o foco e os atalhos se perdem entre frames. | Descartada |
| C. Manter as 3 `WebContentsView` e mover com `setBounds` a partir de divisórias | É a menor mudança, mas a divisória não fica sobre a fronteira de duas views. Não há recolher nem teclado, e o chat seria a 4ª view. | Descartada (usuário) |

### 4.2 Chat que age

| Abordagem | Troca | Escolha |
|---|---|---|
| **A. Ferramentas do chat = ações do motor**, por um `chat-service` no motor. Cada ferramenta mapeia para uma ação existente (`phase.run`, `artifact.saveVersion`…). Tudo o que muda algo passa por `confirmChatAction`. | Reaproveita as regras e a trava. Funciona com qualquer provedor que aceite ferramentas (o `runToolRounds` já existe). | **Escolhida [decisão]** |
| B. Sessão agêntica do provedor (Copilot SDK com ferramentas próprias) | Dependeria de um provedor. O Claude fica de fora (sem SDK agêntico sem binário nativo). | Descartada |
| C. Só texto, com o modelo sugerindo e a pessoa clicando | Não atende "conversa que também age". | Descartada (usuário) |

### 4.3 Tokens PACO

| Abordagem | Troca | Escolha |
|---|---|---|
| **A. Trocar a fonte de `packages/ui/tokens.json` pelos valores PACO** e manter os nomes curtos atuais das variáveis (`--bg`, `--surface`, `--accent`…), com um único tema claro. Os tokens novos do PACO (raios, sombras, movimento, escala tipográfica) entram no manifesto. | As 2 folhas de estilo continuam funcionando com os nomes atuais. A troca de identidade fica em um lugar, e o `tokens:check` segue valendo. | **Escolhida [decisão]** |
| B. Colar o `tokens.css` do PACO e reescrever o CSS com os nomes dele | Exige reescrever tudo de uma vez e perde a geração e a guarda. | Descartada |

## 5. Desenho

### 5.1 Visual PACO

**Tokens** (`packages/ui/tokens.json` e o manifesto em `tokens.mjs`)

As cores principais do PACO entram nos nomes atuais:

| Variável atual | Valor PACO | Papel PACO |
|---|---|---|
| `--bg` | `#F5F5F4` | `bg-primary` |
| `--surface` | `#FFFFFF` | `surface` |
| `--fg` | `#14171B` | `text-primary` |
| `--fg-muted` | `#6C7177` | `text-secondary` |
| `--border` | `#E2E2DF` | `border` |
| `--border-strong` | `#C9C9C5` | `border-strong` |
| `--accent` | `#C7203F` | `accent` |
| `--on-accent` | `#FFFFFF` | texto sobre o acento |
| `--ok` | `#287957` | `success` |
| `--warn` | `#9B6B18` | `warning` |
| `--danger` | `#B42318` | `danger` |

Mais as versões `-soft`, e `--focus` igual ao acento.

Entram também estes tokens novos:

- `--bg-2` (`#F8F8F6`), `--fg-body` (`#292B2F`), `--fg-3` (`#7A8793`), `--border-hover` (`#B5B3AB`) e `--accent-hover` (`#991B35`).
- `--inverse`, `--inverse-soft`, `--inverse-hover`, `--on-inverse` e `--on-inverse-2`.
- Os raios `--r4…r26` e `--pill`.
- As sombras `--shadow-sm|md|lg|composer|float`.
- O movimento `--dur-hover|fast|base|enter|exit` e `--ease-out|standard|pop`.
- A escala tipográfica `--t-2xs…--t-2xl`.

Não entram a escala fluida (`--text-4xl`, `--text-display`) nem as cores do login PACO, porque o app não tem login por e-mail.

**Tema:** só claro. Saem o `:root` escuro e o `@media (prefers-color-scheme: light)`.

- O contrato de "dois temas" de `tokens.test.js` passa a ser "um tema claro, sem `prefers-color-scheme`".
- O fundo nativo da janela (`FUNDO` em `main.js`) passa a `#F5F5F4`.
- O Monaco usa `vs` (claro) sempre: sai o `matchMedia` em `editor.js` e em `changes.js`.

**Fontes**

- Adicionar IBM Plex Mono 400 e 500 e IBM Plex Sans 700 (woff2, licença OFL) em `packages/ui/media/fonts/`.
- O `--mono` passa a IBM Plex Mono. O JetBrains Mono sai.
- **[decisão] Origem:** os pacotes npm `@fontsource/ibm-plex-mono` e `@fontsource/ibm-plex-sans`, subconjunto `latin` (cobre o pt-BR). Baixe com `npm pack` só para copiar os `.woff2` e a licença; eles não viram dependência. O `base.css` do PACO carrega do Google Fonts e **não** é usado.

**Componentes:** a gramática do PACO vale para todas as telas.

| Elemento do app | Componente PACO |
|---|---|
| Botão padrão, primário e sutil | `.ds-btn`, `-primary` (acento) e `-subtle`. O "escuro" (`-dark`) vira a ação principal de confirmação: "Publicar nova versão", "Entregar". Raio de 7 px. |
| Ação de destaque ("Executar fase", "Começar") | `.ds-btn-cta`, botão de texto em pílula com seta |
| Botões de ícone (toolbar, fechar, abrir) | `.ds-icon-btn` |
| Rótulos e chaves (`PIX-123`, status) | `.ds-label`, `.ds-kicker` em IBM Plex Mono, maiúsculas e espaçado |
| Selo de status da fase | `.ds-badge`: `is-success` aprovado, `is-warning` aguardando, acento na sua vez |
| Avisos e erros | `.ds-alert` (`is-error`, `is-warning`, `is-success`) |
| Toast | `.ds-toast` (fundo inverso) |
| Campos | `.ds-field` e `.ds-input` |
| Ciclo de vida das fases | `.ds-stepper` e `.ds-step` (`is-done`, `is-active` = sua vez ou atual, `is-soon` = bloqueada) |
| Artefato em revisão | `.ds-doc` e `.ds-card` |
| Navegação lateral | `.ds-nav-item` (ativo com fundo `--bg-2` e ícone no acento) |
| Caixa de mensagem do chat | `.ds-composer`, com `.ds-pill-select` de modelo e modo e `.ds-send` |
| Menus de contexto | `.ds-menu` |

**Dinâmicas** (do PACO; respeitar `prefers-reduced-motion`)

- Hover com 120 ms de duração.
- Entrada de elementos com 240 ms e `ease-out`. Saída com 180 ms.
- O botão de enviar escala para 0,94 ao ser pressionado.
- O composer ganha um halo de 4 px do acento a 7% quando recebe foco.
- A etapa ativa ganha `shadow-ring-accent`.
- Nada de animação de entrada de página: o app "abre na tarefa".

**Ícones:** usar os SVG de traço do PACO (24×24, `stroke-width` 1,65, `currentColor`) no lugar dos atuais, em `UI.icon`. Faltam ícones: desenhar os que faltarem no mesmo estilo.

- Os que o PACO já tem: `agent`, `arrow-right`, `chevron-down`, `pipeline`, `plus`, `search`, `send` e `sidebar-toggle`.
- Os que faltam: fechar, pasta, log, engrenagem, cadeado, ramo Git, lixeira, parar e anexo.

**Marca:** o título da janela, o "sobre" e o cabeçalho da barra de atividades usam "PACO", com o símbolo `paco-mark.svg`.

- O `productName` do instalador passa a "PACO".
- O `appId`, a pasta de dados (`app.setName`/`userData` forçados para `AI-DLC Workbench`) e o nome `aidlc` da CLI **não mudam**.
- **[decisão] Ícones do app:** o `paco-mark.svg` é vetorial.
  - `apps/desktop/build/icon.svg` passa a ser o símbolo sobre um quadrado claro (`#F5F5F4`, raio 225/1024).
  - `npm run icons -w @aidlc/desktop` gera os `.png`, o `.ico`, o `.icns` e os ícones da bandeja.
  - Hoje o `render-icon.js` deriva o ícone monocromático da bandeja (Template do macOS) trocando a cor `#22C55E` e tirando o `<rect>`. Com os gradientes do PACO isso não funciona, então ele passa a ler um `build/tray-template.svg` próprio: o símbolo em preto chapado.

### 5.2 Bancada (janela principal)

```
┌──┬───────────────┬──────────────────────────────────┬───────────────┐
│A │ LATERAL       │ ÁREA CENTRAL                      │ CHAT          │
│t │ (demandas,    │ (painel: onboarding, workflow,    │ (lateral      │
│i │  ciclo,       │  catálogo, configurações,         │  secundária)  │
│v │  artefatos)   │  revisão de artefato)             │               │
│i │               ├──────────────────────────────────┤               │
│d.│               │ PAINEL INFERIOR (log da execução) │               │
├──┴───────────────┴──────────────────────────────────┴───────────────┤
│ BARRA DE STATUS                                                      │
└──────────────────────────────────────────────────────────────────────┘
```

- **Página única** `packages/ui/shell/workbench.html`, carregada numa só `WebContentsView`, ou direto na janela. Ela substitui as views `sidebar`, `panel` e `status` da janela principal.
- **Barra de atividades:** 48 px, fixa, com estes botões (ícones e dica com o atalho):
  - Demandas (`Cmd/Ctrl+Shift+E`).
  - Workflows e catálogo (abre a área central).
  - Chat (`Cmd/Ctrl+Alt+I`).
  - Log (`Cmd/Ctrl+J`).
  - Configurações, no rodapé.
- **Tamanhos** (padrão, mínimo e máximo):

  | Área | Padrão | Mínimo | Máximo |
  |---|---|---|---|
  | Lateral | 300 px | 220 px | 50% |
  | Chat | 380 px | 300 px | 60% |
  | Painel inferior | 220 px | 120 px | 70% da altura |
  | Área central | — | 360 px | — |

  A barra de status tem 24 px.
- **Divisórias:** 4 px de área de toque sobre a fronteira, com uma linha de 1 px. No hover ou durante o arrasto, a linha vira 2 px no acento, após 300 ms de hover, como no VS Code.
  - O cursor é `col-resize` ou `row-resize`.
  - Duplo clique restaura o tamanho padrão.
  - A divisória é focável (`role="separator"`, `aria-orientation`, `aria-valuenow`): as setas movem 16 px e `Shift` mais as setas movem 64 px.
  - Arrastar abaixo do mínimo menos 40 px recolhe a área.
- **Recolher e mostrar:** `Cmd/Ctrl+B` recolhe a lateral, `Cmd/Ctrl+Alt+B` o chat e `Cmd/Ctrl+J` o painel inferior. O ícone ativo na barra de atividades indica a área visível.
- **Persistência:** os tamanhos e as áreas visíveis ficam em `layout.json`, junto do `window.json` (`userData`). Valores inválidos voltam ao padrão. Quando a janela encolhe, a área central é preservada e as laterais encolhem até o mínimo.
- **Janela estreita** (largura menor que 900 px): o chat vira sobreposição à direita, e a lateral também passa a sobreposição.
- **Mensagens:** o `workbench` manda `{ pane: 'sidebar'|'panel'|'status'|'log'|'chat', ... }`.
  - O principal registra o `workbench` como remetente.
  - As mensagens de `sidebar` e `panel` seguem para `host.handle(pane, msg)` como hoje.
  - As de `status`, `log` e `chat` seguem pelas allowlists próprias.
  - As respostas e o estado voltam com `pane`, e o `workbench` entrega cada uma ao módulo certo.
- **Refatoração das telas:** `ui.js` passa a exportar `UI.createApp({ root, pane, post })`, sem `document.body` e sem `acquireVsCodeApi` globais. Os toasts e diálogos vão para uma camada única da página. `sidebar.js` e `panel.js` montam com `UI.createApp` na sua área.
  - As páginas `sidebar.html` e `panel.html` continuam existindo e montando um único app, para quem ainda abre só uma delas. Assim, o código serve aos dois jeitos.
- O **log** da execução, hoje uma janela, ganha uma versão no painel inferior. A janela `log.html` continua para "abrir em janela".

### 5.3 Chat

**[decisão] Relação com a conversa de Discovery:**

- A janela `chat.html` da Discovery é o fluxo próprio do PO: perguntas, concluir e gerar. Ela **continua como está** nestes incrementos, com as suas âncoras de e2e.
- O chat novo é outra tela, com IDs e classes próprios prefixados `conversa-` (`#conversa-texto`, `#conversa-enviar`, `.conversa-msg`…), para não colidir.
- Unificar os dois fica para depois.

**Tela** (lateral secundária), no espírito do Chat do VS Code:

- **Cabeçalho:** título da conversa, "Nova conversa" (`+`), histórico (lista das conversas, com renomear e apagar) e "Mais" (limpar).
- **Mensagens:**
  - A pessoa aparece à direita, em bolha `--bg-2`. O agente aparece à esquerda, sem bolha, com o ícone `agent`.
  - O Markdown é seguro, montado por DOM: títulos, listas, ênfase, links (abrem no navegador do sistema com confirmação), código inline e blocos de código com "Copiar" e "Inserir no artefato".
  - Durante o streaming há um cursor piscando. Um indicador "pensando…" aparece até chegar o primeiro token.
- **Cartões de ferramenta** (modo Agente): mostram o nome da ação em pt-BR, os parâmetros (demanda, fase e prévia do conteúdo) e o estado.
  - Os estados são: aguardando sua autorização, executando, concluída e recusada.
  - Os botões são **Permitir**, **Permitir nesta conversa** e **Recusar**.
  - Pelo teclado, `Enter` em Permitir.
- **Composer** (`.ds-composer`):
  - `textarea` que cresce. `Enter` envia, `Shift+Enter` quebra linha e `Esc` para.
  - Fichas de contexto acima do texto. `#` abre a lista: demanda atual, fase atual, artefatos da fase e seleção do Monaco, se houver.
  - Pílulas de **modo** (Perguntar | Agente) e de **modelo** (modelos do provedor).
  - O botão Enviar vira **Parar** durante a resposta.
- **Estados:**
  - Vazio: sugestões de partida ligadas à sua vez, como "Resuma o artefato da Discovery da PIX-1" ou "O que falta para eu entregar?".
  - Sem provedor: aviso e botão para Configurações.
  - Erro de rede ou tempo: `.ds-alert is-error` com "Tentar de novo".
  - Somente leitura: modo demonstração.

**Serviço** (`packages/engine/src/host/chat-service.js`):

- Segue o padrão do `discovery-service`: pega o provedor emprestado (`leaseProvider`), escolhe o modelo, chama `asLlm(provider).stream(...)` com `signal` e devolve o provedor.
- **Conversas** ficam em `chats.json` no `userData`:
  - `{ id, title, createdAt, messages[{ role, content, toolCalls?, at }] }`.
  - Limites: 200 conversas, 200 mensagens por conversa e 8000 caracteres por mensagem da pessoa.
  - O título vem das primeiras palavras.
- **Contexto:** as fichas viram um bloco de sistema com o conteúdo lido pelo motor:
  - Leitura de artefatos pela integração `readArtifact`.
  - Status e próximo passo.
  - Teto de 60 KB de contexto por pedido, com corte avisado.
- **Modo Perguntar:** só as ferramentas de leitura: `ler_status`, `ler_proximo_passo`, `ler_artefato` e `listar_demandas`.
- **Modo Agente:** a leitura, mais as ferramentas que agem.

| Ferramenta | Ação do motor |
|---|---|
| `executar_fase` | `phase.run` |
| `cancelar_execucao` | `phase.cancel` |
| `salvar_rascunho_artefato` | `artifact.lock`, depois `artifact.saveVersion` e `artifact.unlock`, na trava da pessoa |
| `entregar_artefato` | `phase.deliver`, com o mesmo conteúdo e o limite de 200 KB da entrega |
| `criar_demanda` | `demand.create` |
| `abrir_demanda` | Navegação: sem efeito e sem autorização |

  **Nunca** entram: `phase.approve`, `phase.reject`, `phase.reopen`, `demand.cancel`, `settings.*`, `member.*`, `role.*`, `marketplace.*` e `draft.publish`.
- **Autorização:** cada ferramenta que age chama `ui.confirmChatAction({ conversationId, tool, summary, details })`.
  - O retorno é `'permitir' | 'conversa' | 'recusar'`.
  - "Permitir nesta conversa" vale para aquela ferramenta até a conversa terminar.
  - A recusa volta ao modelo como resultado ("a pessoa recusou").
- **Despacho:** a ação passa por `host.handle`/`dispatch` com a pessoa atual, então as regras de papel e de trava valem como num clique.
  - Erro de regra (`FORBIDDEN`, `LOCKED`…) volta ao modelo como resultado.
  - Cada ação feita ou recusada vai para o log do app.
- **Rodadas:** até 8 por pedido, como o `runToolRounds`. Cancelar aborta o stream e as ações pendentes de autorização.
- **[decisão] Provedor sem ferramentas:** o provedor CLI (`cli.js`) não usa ferramentas.
  - Com ele, a pílula de modo mostra "Agente indisponível com o provedor CLI" e fica em Perguntar.
  - O contexto `#` vai inline no texto.
  - Nada age sem cartão.
- **[decisão] `executar_fase` não espera a fase:** a ferramenta inicia a execução e devolve na hora: "execução iniciada; acompanhe no painel ou pergunte o status".
  - O modelo pode chamar `ler_status` depois.
  - Parar o chat **não** cancela a fase. Para isso existem `cancelar_execucao` (com cartão) e o botão do painel.
- **[decisão] Histórico para o provedor:** os provedores não guardam papéis. O Claude manda tudo como `user`, e o Copilot recebe um prompt só.
  - O serviço achata as últimas mensagens em texto rotulado: "Pessoa:", "Agente:" e "Ferramenta <nome>: <resultado resumido>", como faz o `discovery-service`.
  - Isso fica dentro do teto de contexto (60 KB), e as mensagens mais antigas saem primeiro.
- **Provedor falso:** ganha um roteiro de chat para os e2e: uma resposta em texto e uma chamada de `executar_fase`.

## 6. Testes

**Unidade (`node --test`)**

- `tokens.test.js`: tema único e claro, nomes do manifesto e geração idempotente.
- `layout`: limites, recolher ao arrastar, persistência e valores inválidos.
- `chat-service`: histórico, limites, contexto e corte, modo Perguntar sem ferramentas que agem, autorização (permitir, conversa e recusar), ações proibidas recusadas antes do modelo, cancelamento e erro de regra do motor.
- O protocolo `pane` no principal: um `pane` desconhecido é recusado.

**e2e (Playwright)**

- A janela principal passa a ser **uma** `workbench.html`. Os helpers `abrir()` dos specs esperam por ela, e `achar(app, 'panel.html')` vira o frame da área central dentro do `workbench`.
  - Na prática: `page.locator('#area-panel')`. Os IDs internos continuam os mesmos.
- Novo spec `bancada.spec.js`: arrastar a divisória, `Cmd+B`, a persistência entre aberturas e o teclado na divisória.
- Novo spec `chat.spec.js`, com o provedor falso: perguntar, ver o streaming, anexar `#` uma fase, o modo Agente com autorização (permitir e recusar) e parar no meio.

**Visual:** capturas da bancada e do chat a 1280×800 e 1600×1000 conferidas contra o `preview.html` do PACO: cores, raios, fontes e espaçamentos.

## 7. Fatiamento (incrementos)

| Inc | Entrega | Depende de |
|---|---|---|
| 11 | Visual PACO: tokens, fontes, componentes, ícones, marca, Monaco claro, janelas auxiliares. Sem mudar o layout. | — |
| 12 | Bancada única: `workbench.html`, `UI.createApp`, divisórias, recolher, atalhos, persistência, log no painel inferior, e2e migrados. | 11 |
| 13 | Chat, modo Perguntar: serviço, histórico, contexto `#`, streaming, parar, modelo. | 12 |
| 14 | Chat, modo Agente: ferramentas que agem, cartões de autorização, log e e2e. | 13 |

**[decisão] Branches:** são quatro branches empilhados, cada um com o seu PR: `incremento-11-visual-paco`, `incremento-12-bancada`, `incremento-13-chat` e `incremento-14-chat-agente`.

Este desenho, o plano, o `AGENTS.md`, o `PRODUCT.md` e o `DESIGN.md` vão num PR de documentação próprio (`plano-bancada-paco`), antes do incremento 11.

Cada incremento é um branch e um PR, e passa por `npm test`, `npm run e2e -w @aidlc/desktop`, `npm run dist -w @aidlc/desktop` e `tokens:check`.

## 8. Decisões em aberto (do usuário)

1. **Símbolo PACO oficial:** o `paco-mark.svg` entregue é vetorial e serve para gerar os ícones. Se a empresa tiver uma versão oficial para ícone de app, com margens próprias, basta trocar o `build/icon.svg`.
2. **Nome no instalador:** "PACO" ou "PACO Workbench". O plano usa "PACO" e é um ponto de troca único.
3. **Uso da marca:** confirmar que a marca é da empresa e que o uso no app interno está autorizado.

## Anexo A: âncoras de e2e a manter

- **IDs:**
  - `#status*`, `#toast`, `#linhas`, `#pasta`, `#btn-acao`, `#titulo`, `#canal`, `#canal-lista`, `#canal-titulo`, `#problemas`, `#modelos option`.
  - `#campo-*`, `#btn-entrar-github`, `#btn-sair-github`, `#btn-cancelar-login`, `#btn-copiar-codigo`, `#btn-abrir-github`, `#conta-*`.
  - `#texto`, `#btn-enviar`, `#btn-concluir`, `#btn-gerar`, `#btn-refazer`, `#btn-continuar`, `#btn-log`, `#btn-pasta`, `#btn-outra`, `#nota`, `#estado`, `#erro`, `#aviso`, `#aviso-trava`, `#arquivos button`, `#arquivos .nome`.
- **Classes e atributos:** `.chat-msg.agente`, `.toast`, `.linha`, `.erro`, `.demand-key`, `.campo`, `button.link.back`, `[data-tour]`, `[data-key]`, `dialog[open]`, `.monaco-editor .view-lines`, `h2`.
- **Textos de botões:** "Publicar nova versão", "Liberar trava", "Configurações da squad", "Criar estrutura e conectar", "Reutilizar e conectar".

As classes PACO (`ds-*`) entram **ao lado** das atuais, sem trocá-las.
