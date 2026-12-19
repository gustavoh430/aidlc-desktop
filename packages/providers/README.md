# @aidlc/providers

Provedores de execução (falso, Claude, Copilot, CLI). Não importa o motor.

## Provedor CLI: predefinições somente leitura

O prompt vai pelo stdin; o comando é editável em Configurações. Nenhuma predefinição libera escrita ou execução.
"Conferida" diz se a opção foi lida no `--help` de uma CLI instalada (nenhuma estava instalada ao implementar; confirme antes de liberar).

| Predefinição | Executável | Opção somente leitura | Conferida |
|---|---|---|---|
| `cursor` | `cursor-agent` | `--mode ask` | não |
| `codex` | `codex` | `--sandbox read-only` | não |

Cursor: conferir no `cursor-agent --help` se o prompt é aceito pelo stdin (o `-p` pode esperá-lo como argumento). Não há predefinição para a Copilot CLI: ela só roda sem interação com `-p <prompt>` (prompt no argv, proibido); o provedor Copilot (SDK) cobre esse caso.
