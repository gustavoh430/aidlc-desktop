# Incremento 7: modo agente (desenho)

> Status: **decidido em 2026-12-21** pela sessão de construção, com a autorização do usuário para seguir sem parar nos pontos de aprovação (memória `aidlc-sem-aprovacao`). As escolhas abaixo são da sessão e podem ser revistas pelo usuário no PR.

## 1. Intenção

O desenho da plataforma (seção 8) termina no incremento 6 e lista o que vem depois, nesta ordem: **modo agente**, motor como serviço da squad e extensão fina do VS Code. Este incremento faz a primeira fatia do modo agente (seção 6.4): *"o SDK edita arquivos com permissões controladas pela nossa tela"*.

Até o incremento 6, o agente de uma fase que aplica código (`ao-concluir: aplicar-no-workspace`) escreve o conteúdo completo de cada arquivo no próprio artefato, no formato de mudança de código (`### \`caminho\` (criar|alterar|remover)` + bloco). A pipeline lê esses blocos, confere com o repositório, grava numa branch `aidlc/…`, compila e corrige. O modelo só **lê** o código por ferramentas.

Com o modo agente, o modelo **edita** o código por ferramentas durante o passo: escreve um arquivo, troca um trecho ou remove um arquivo. A pessoa autoriza cada arquivo numa caixa do app.

## 2. Objetivos, não objetivos e antiobjetivos

**Objetivos**
1. Três ferramentas novas no laço do modo modelo: `escrever_arquivo`, `editar_arquivo` (troca exata de um trecho) e `remover_arquivo`.
2. Permissão por arquivo na nossa tela: **Permitir**, **Permitir todos nesta execução** ou **Recusar** (padrão). Recusar devolve um texto ao modelo, que segue sem a mudança.
3. Ligado e desligado em Configurações (**Modo agente**, desligado por padrão).
4. Nenhuma regra nova de gravação: o que o agente edita vira bloco no artefato e segue pelo mesmo caminho de hoje (conferência, branch `aidlc/…`, compilação, correção, pausa, PR).
5. Funciona com qualquer provedor que já faz o laço de ferramentas (Claude, Copilot SDK, falso). A CLI ignora ferramentas e continua no formato de texto.

**Não objetivos (por enquanto)**
- Sessões agênticas dos SDKs (Claude Agent SDK, sessões do Copilot com ferramentas próprias). O laço continua sendo o nosso.
- Comandos livres: `executar_comando` continua limitado à lista do item.
- Visualizar o diff na caixa de permissão: ela mostra caminho, ação e tamanho. O diff completo continua na pausa e no PR.
- Sobrepor as mudanças pendentes em `listar_arquivos` e `buscar_no_codigo`: só `ler_arquivo` vê o que o agente já escreveu no passo.

**Antiobjetivos**
- Gravar no disco fora do caminho atual: o agente nunca escreve no repositório durante o passo. As mudanças ficam pendentes na memória do processo da fase até o fim do passo.
- Liberar escrita em `.git`, em arquivos de segredo ou fora da raiz.
- Mudar o comportamento de quem não liga o modo agente.

## 3. Abordagens consideradas

| Abordagem | Como funciona | Troca | Escolha |
|---|---|---|---|
| **A. Ferramentas de edição no nosso laço** | O modelo pede `escrever_arquivo`/`editar_arquivo`/`remover_arquivo`; o motor guarda a mudança pendente; no fim do passo ela vira bloco no artefato e segue pelo caminho atual | Reaproveita toda a segurança de gravação, compilação e PR; vale para todos os provedores com ferramentas; o modelo ainda não roda comandos livres | **Escolhida** |
| B. Sessão agêntica do SDK (`canUseTool`) | O Claude Agent SDK ou a sessão do Copilot edita o disco direto, e o app responde aos pedidos de permissão | Edição real no disco, fora da branch e da conferência; uma integração por provedor; difícil de testar sem rede | Fica para depois |
| C. CLI no modo de escrita | Trocar `--sandbox read-only` por um modo que escreve | Sem permissão por arquivo, sem rastro no artefato | Descartada |

A abordagem A cumpre o antiobjetivo do desenho original ("um único motor, sem duplicar regras") e mantém o artefato como o registro do que mudou.

## 4. Desenho

### 4.1 Motor (`packages/engine`)
- `src/edits.js` (novo): `createEditStage({ root, exists, confirm })` guarda as mudanças pendentes de um passo.
  - A ação é sempre relativa ao repositório antes da fase: um arquivo que não existe vira `criar`; um que existe vira `alterar`; `remover` de um arquivo criado no próprio passo apaga a mudança pendente.
  - Valida o caminho com `changes.badPath` e `codebase.resolveInside` (fora da raiz, `.git` e arquivos de segredo são recusados), limita a 40 arquivos (`MAX_FILES`) e a 400 KB no total.
  - `editar_arquivo` exige que `trecho_atual` apareça **exatamente uma vez** no conteúdo atual (pendente ou do disco).
  - Antes de aceitar cada mudança, chama `confirm({ path, action, lines, bytes })`. Uma resposta diferente de `true` vira o texto "A pessoa não autorizou…" para o modelo.
  - `read(path)` devolve o conteúdo pendente, que `ler_arquivo` usa; `drain()` devolve e limpa as mudanças do passo.
- `codebase.toolsFor`: com `opts.edits`, publica as três definições, sobrepõe `ler_arquivo` e expõe `tools.edits`.
- `pipeline.js`:
  - Com `code.agent` ligado, os passos com `aplicar-no-workspace` ganham as ferramentas de edição; a nota de acessos explica que as mudanças viram blocos no artefato.
  - Depois de cada chamada ao modelo (passo, correção do código e correção da compilação), as mudanças pendentes entram no rascunho por `changes.upsertBlocks`. Quando ainda não há bloco, elas entram no fim da seção de código do artefato.
- `run-service.js`: `editConfirmer` (como o `commandRunner`) pergunta `ui.confirmEdit`, guarda o "todos nesta execução" (por aplicação), registra no log da execução e emite o evento `edit`. Sem a porta `ui.confirmEdit`, o modo fica desligado. O app exige a porta na montagem (`host.js`).
- `settings.js`: `agentMode` (booleano, padrão `false`).

### 4.2 App (`apps/desktop`)
- `phase-worker.js`: o gancho `confirmEdit` pede ao principal.
- `phase-bridge.js`: a mensagem `confirmEdit` só vale se a execução liga o modo agente e aplica código, e se o pedido tem caminho válido, ação conhecida e números inteiros.
- `main.js`: `confirmarEdicao` abre uma caixa nativa com os botões "Permitir", "Permitir todos nesta execução" e "Recusar" (padrão e cancelamento). Com `.github/workflows`, a caixa avisa que o arquivo roda no CI. No e2e fora do pacote, `AIDLC_E2E_CONFIRM=gravar` permite sem caixa, como na entrega.
- O log da execução recebe as linhas "edição autorizada" e "edição recusada" pelo próprio serviço; `run-events.js` não muda.

### 4.3 Testes
- Unidade do `edits.js` (ações, trecho único, limites, segredos, recusa, sobreposição da leitura).
- Serviço de execução com provedor falso que chama as ferramentas (`host-run.test.js`): os arquivos editados aparecem nas seções de código e de testes do artefato e são gravados na branch `aidlc/…`; a recusa não grava; com o modo desligado, nada muda.
- Serviço de execução: confirmação por arquivo, "todos nesta execução" e cancelamento durante a caixa.
- Ponte: aceita `confirmEdit` válido e recusa o que vem sem modo agente ou com caminho inválido.

## 5. Fica para quem constrói
- Textos exatos das mensagens ao modelo e da caixa.
- Onde o bloco entra quando o artefato não tem seção de código (no fim do documento).
