# Incremento 9: motor como serviço da squad (desenho)

> Status: **decidido em 2026-12-21** pela sessão de construção, a pedido do usuário, com autorização para seguir sem parar nos pontos de aprovação.

## 1. Intenção

O desenho da plataforma deixou "a porta aberta" para o motor como serviço (seções 2 e 4): o motor está isolado no pacote `engine`, e "o mesmo pacote vira serviço depois". Este incremento faz a primeira versão. Um processo Node sem Electron (`apps/server`, comando `aidlc-servico`) hospeda o motor para a squad. Assim, agentes, a CLI e o MCP de qualquer máquina falam com um motor compartilhado, sem depender de um app aberto.

## 2. Objetivos, não objetivos e antiobjetivos

**Objetivos**
1. Os mesmos métodos do canal de controle (status, próximo passo, ler e entregar), por HTTP(S) e com o mesmo formato de resposta.
2. Identidade por **token por membro**. O arquivo guarda só o SHA-256 e a comparação é em tempo constante. Cada pedido roda como o dono do token, com as regras de papel e trava do app.
3. Estado da squad vindo do **clone do repositório da squad** (`--repo`), com o `Engine` em modo Git: lê, sincroniza a cada 60 s e grava as entregas com commit e push. Os apps veem tudo pela sincronização de sempre.
4. A CLI `aidlc` e o MCP usam o serviço quando `AIDLC_SERVIDOR` e `AIDLC_TOKEN` estão definidos.

**Não objetivos**: executar fases no serviço, o app desktop usar o serviço no lugar do motor local, aprovar pelo serviço.

**Antiobjetivos**: token em texto aberto pela rede (fora da própria máquina, o serviço exige TLS e o cliente exige `https`); token no log ou no arquivo de configuração; regra de negócio duplicada (o serviço só monta portas para `createIntegrationService` e `Engine`).

## 3. Abordagens consideradas

| Abordagem | Troca | Escolha |
|---|---|---|
| A. Processo Node com o `Engine` em modo Git e HTTP com token por membro | Reaproveita o motor, a sincronização e o serviço de integração; os apps não mudam | **Escolhida** |
| B. Abrir o canal de controle do app para a rede | Depende de um app aberto; o canal foi feito para a própria máquina (socket, pipe) | Descartada |
| C. Banco de dados central com API nova | Duplicaria a persistência que já está no Git da squad | Descartada |

## 4. Decisões
- Entregas desligadas por padrão (`aceitarEntregas: false`). Ligadas, o dono do token é quem confirma: não existe caixa de diálogo no servidor. O PR continua saindo só na aprovação, no app.
- Os pedidos rodam um por vez. O `currentMemberId` do motor é trocado pelo dono do token antes de cada pedido.
- Vinte tokens errados por endereço em um minuto bloqueiam o endereço (HTTP 429). O corpo vai até 300 KB. Os prazos são de 10 s para os cabeçalhos e de 30 s para o pedido.
- O serviço não sobe sem squad cadastrada: precisa de um clone com `.aidlc/squad.json` ou de um `state.json` de um app configurado.
