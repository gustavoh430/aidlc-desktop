# Incremento 8: modo agente, parte 2 (desenho)

> Status: **decidido em 2026-12-21** pela sessão de construção, a pedido do usuário ("faça a implementação" dos itens depois do incremento 6), com a autorização para seguir sem parar nos pontos de aprovação.

## 1. Intenção

No incremento 7, o agente edita arquivos por ferramentas, mas só roda os comandos da lista da skill (`executar_comando`). Para trabalhar como agente de verdade, ele precisa verificar o que escreveu: rodar os testes, um linter ou um `git status`. Este incremento cria o **comando livre**, escrito pelo modelo e autorizado pela pessoa.

## 2. Objetivos e limites

- Ferramenta `executar_comando_livre { comando }`, só com o **Modo agente** ligado e só nos passos que aplicam código.
- Cada comando diferente abre a caixa "Executar" / "Cancelar" (o padrão), com o texto "escrito pelo agente". O comando aprovado vale para o resto daquela execução, como os comandos da skill.
- Antes de rodar, as mudanças pendentes do passo entram no rascunho e são gravadas na branch `aidlc/…` (`applyLocal`), para o comando ver o código atual.
- Um comando livre que falha **não** marca o passo como falha (o agente usa o resultado para corrigir). Ele aparece em `commands`, com `free: true`, e no log.
- O formato é conferido três vezes, no processo da fase, na ponte e no serviço: uma linha só, sem caracteres de controle e com até 2000 caracteres.
- A pasta e o tempo seguem os comandos da skill: raiz do repositório, 15 minutos, saída limitada a 10 MB e cancelamento que mata a árvore do processo.

## 3. Sessões agênticas dos SDKs: decisão

| SDK | Situação |
|---|---|
| Copilot (`@microsoft/copilot-sdk`) | O provedor já roda uma **sessão do SDK** com as nossas ferramentas e recusa as ferramentas próprias da CLI (`RECUSA` em `copilot.js`). Com o modo agente, essa sessão recebe as ferramentas de edição e o comando livre. Não há mais nada a ligar. |
| Claude Agent SDK | **Não entra.** O pacote traz o executável nativo do Claude Code por plataforma, o que quebra a regra "nenhum módulo nativo" do `.dmg` universal (desenho 6.5). Ele também gravaria no disco fora da branch e da conferência. O provedor Claude (`@anthropic-ai/sdk`) usa o mesmo laço de ferramentas e já tem as mesmas capacidades. |

## 4. Abordagens consideradas para o comando livre

| Abordagem | Troca | Escolha |
|---|---|---|
| A. Ferramenta nova, com a mesma caixa e o mesmo executor dos comandos da skill, e gravação do pendente antes | Reaproveita o executor, o cancelamento e os limites; o comando vê o código atual | **Escolhida** |
| B. Liberar qualquer texto em `executar_comando` | Mistura comando declarado com comando do modelo; a falha do comando decidiria o passo | Descartada |
| C. Rodar o comando sem gravar o pendente | O comando veria o código antigo | Descartada |
