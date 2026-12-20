# @aidlc/mcp

Servidor MCP do AI-DLC Workbench e o cliente do canal de controle local. Não tem motor: cada ferramenta pede ao app aberto (socket Unix no macOS, pipe nomeado no Windows) e o app aplica as regras de papel, trava, estado e Git. Depende de `@modelcontextprotocol/sdk` 1.32.3 e `zod` 4.6.7 (versões exatas, só JavaScript).

## Como usar

O servidor roda por stdio, pelo comando `aidlc mcp` (pacote `@aidlc/cli`), no Node 22 ou mais novo da máquina. No app, use o menu **Copiar configuração do MCP (Claude Code e Cursor)** ou **(VS Code)** e cole no arquivo de MCP do agente. A configuração aponta para o caminho absoluto do `node` e do comando. O formato é este (os caminhos mudam):

```json
{
  "mcpServers": {
    "aidlc": { "command": "/caminho/do/node", "args": ["/caminho/do/cli.js", "mcp"] }
  }
}
```

No VS Code a chave raiz é `servers` e o item leva `"type": "stdio"`.

## Ferramentas

| Ferramenta | O que faz |
| --- | --- |
| `aidlc_status` | Estado das demandas e de quem é a vez em cada fase. |
| `aidlc_proximo_passo` | Próximo passo pendente (fase, papel e entradas). |
| `aidlc_ler_artefato` | Lê o artefato (Markdown) de uma fase, em uma versão ou na mais recente. |
| `aidlc_entregar_passo` | Entrega o artefato de uma fase (até 200 KB). O app pede confirmação à pessoa antes de gravar; a fase vai para "Em revisão". |
| `aidlc_abrir` | Abre o app na demanda indicada. |

Um agente externo nunca leva código ao GitHub sem revisão humana: a entrega só cria o artefato, e o PR sai na aprovação, no app.

## Segurança

- O canal é local; não há porta TCP. Cada pedido leva um token aleatório, que fica em um arquivo da pasta de dados legível só pelo usuário. O token não vai para log, argv nem saída.
- Com o app fechado, travado ou com arquivo de controle velho, as ferramentas respondem em até 5 segundos que o app não está aberto.

## Testes

```bash
npm test -w @aidlc/mcp
```
