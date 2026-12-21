# @aidlc/server: motor como serviço da squad

`aidlc-servico` roda o mesmo motor do app, sem Electron, num processo Node 22+. Ele serve à squad o que o canal de controle
do app serve à máquina da pessoa: **status**, **próximo passo**, **ler artefato** e, se ligado, **entregar artefato**.

## Como subir

```bash
# 1. Clone o repositório da squad (o mesmo dos apps) com a credencial Git desta máquina
git clone <repositório da squad> /srv/aidlc/squad

# 2. Gere um token por membro (aparece uma vez; o servico.json guarda só o SHA-256, com modo 600)
aidlc-servico token --config /srv/aidlc/servico.json --membro mb-bruno

# 3. Suba
aidlc-servico iniciar --config /srv/aidlc/servico.json --estado /srv/aidlc/state.json --repo /srv/aidlc/squad
```

Com `--repo`, o serviço lê a squad, os workflows e as demandas do clone e sincroniza a cada 60 s, como os apps. Uma entrega
pelo serviço vira commit e push no repositório da squad, e os apps a recebem na sincronização seguinte. Sem `--repo`, o serviço
usa só o arquivo de estado (copie o `state.json` de um app já configurado).

## servico.json

| Chave | Padrão | O que faz |
|---|---|---|
| `host` | `127.0.0.1` | Endereço de escuta. Fora de `127.0.0.1`, `::1` e `localhost`, o serviço exige `tls`. |
| `porta` | `7420` | Porta TCP. |
| `tls` | — | `{ "cert": "cert.pem", "key": "key.pem" }`, relativos ao `servico.json`. |
| `aceitarEntregas` | `false` | `true` permite entregar artefatos pelo serviço (o PR continua saindo só na aprovação, no app). |
| `membros` | `[]` | `{ "membro": "<id ou nome>", "tokenSha256": "…" }`, gerados por `aidlc-servico token`. |

## HTTP

`GET /v1/saude` não pede token. `POST /v1/status`, `/v1/proximo`, `/v1/ler` e `/v1/entregar` pedem
`Authorization: Bearer <token>` e um corpo JSON de até 300 KB. A resposta é `{ ok: true, result }` ou `{ ok: false, code, message }`.
Cada pedido roda em nome do dono do token, com as regras de papel e trava do app. Os pedidos rodam um por vez. Vinte tokens
errados vindos do mesmo endereço, em um minuto, bloqueiam esse endereço até o minuto acabar (HTTP 429).

## Clientes

```bash
export AIDLC_SERVIDOR=https://aidlc.exemplo.test
export AIDLC_TOKEN=<seu token>
aidlc status
aidlc mcp   # o MCP também passa a usar o serviço
```

O cliente só aceita `https://`. A exceção é `http://` para `127.0.0.1` e `localhost`.

## Fora deste incremento

- Executar fases no serviço: continua no app de quem executa, com o provedor e a credencial da pessoa.
- O app desktop usar o serviço no lugar do motor local.
- Aprovar, rejeitar e devolver pelo serviço.
