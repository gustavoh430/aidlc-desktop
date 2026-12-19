# @aidlc/providers

Provedores de execução (falso, Claude, Copilot, CLI). Não importa o motor.

## Provedor CLI: predefinições somente leitura

O prompt vai pelo stdin; o comando é editável em Configurações. Nenhuma predefinição libera escrita ou execução.
"Conferida" diz se a opção foi lida no `--help` de uma CLI instalada (nenhuma estava instalada ao implementar; confirme antes de liberar).

| Predefinição | Executável | Opção somente leitura | Conferida |
|---|---|---|---|
| `cursor` | `cursor-agent` | `--mode ask` | não |
| `codex` | `codex` | `--sandbox read-only` | não |
| `copilot-cli` | `copilot` | `--deny-tool shell --deny-tool write` (nunca `--allow-all-tools`) | não |
