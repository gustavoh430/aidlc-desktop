# Incremento 10: extensão fina do VS Code (desenho)

> Status: **decidido em 2026-12-21** pela sessão de construção, a pedido do usuário, com autorização para seguir sem parar nos pontos de aprovação.

## 1. Intenção

A crítica que originou o app foi a extensão "presa à IDE" (desenho, seção 1). Depois do app, do canal de controle (inc 5) e do serviço da squad (inc 9), o VS Code pode voltar como uma extensão **fina**: sem motor, sem regra de negócio e sem tela própria. Ela só mostra a vez da pessoa e lê e entrega artefatos onde o código é escrito.

## 2. Objetivos, não objetivos e antiobjetivos

**Objetivos**
1. Barra de status com "N na sua vez", atualizada em intervalo configurável.
2. Comandos: próximo passo (com o esqueleto do artefato a partir das seções da fase), ler artefato, entregar o arquivo aberto (confirmação modal, até 200 KB, só em fases da pessoa para executar), status da squad e abrir no app.
3. Duas origens com a mesma interface `call(method, params)`: o app aberto (canal de controle local) ou o serviço da squad (`aidlc.servidor`, com o token no `SecretStorage`).
4. Testável sem VS Code: `createExtension(vscode, context, deps)`.

**Não objetivos**: executar fases, aprovar, editar artefatos com trava, as telas do app dentro do VS Code e a publicação no Marketplace.

**Antiobjetivos**: duplicar regra do motor (a extensão só chama o canal ou o serviço); token nas configurações do VS Code; depender do SDK do MCP no `.vsix`.

## 3. Abordagens consideradas

| Abordagem | Troca | Escolha |
|---|---|---|
| A. Cliente do canal de controle e do serviço, reaproveitando o `@aidlc/mcp` | Sem motor; a mesma regra do MCP e da CLI | **Escolhida** |
| B. Trazer o motor para dentro da extensão (como a v2) | É o que a plataforma quis deixar para trás | Descartada |
| C. Só configurar o MCP para o Copilot do VS Code | Já existe (menu do app); não mostra a vez nem entrega pelo editor | Complemento, não substitui |

## 4. Empacotamento

`scripts/pack.js` monta o `.vsix`: copia `src/` e só os arquivos do `@aidlc/mcp` que a extensão usa (`protocol`, `client`, `http-client`, `format`) para `vendor/mcp` e chama o `@vscode/vsce` sem dependências. A extensão procura `vendor/mcp` primeiro e cai no workspace no repositório.
