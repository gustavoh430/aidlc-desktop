# DESIGN.md: PACO no app desktop

**Fonte da verdade visual:** o design system PACO (`tokens.css`, `components.css` e `assets/` do pacote entregue pelo usuário em 2026-12-21, copiados para `packages/ui/media/paco/` no incremento 11). O mapeamento para o app está no desenho, em `docs/superpowers/specs/2026-12-21-bancada-paco-chat-design.md` §5.1.

## Mundo

- **Modo:** Operate, uma ferramenta de trabalho aberta o dia todo. A ambição aparece como precisão e contenção, não como decoração.
- **Tema:** só claro. O fundo é `#F5F5F4`, quente e quase papel, e as superfícies são brancas. As linhas são finas e quentes (`#E2E2DF`).
- **Cor:** contida. O vermelho da marca (`#C7203F`) marca **só** a ação primária, a seleção atual, a "sua vez", o foco e a etapa ativa. Ele nunca serve de decoração nem de estado inativo. O sucesso é verde-musgo (`#287957`) e a espera é âmbar-ocre (`#9B6B18`).
- **Tipo:** IBM Plex Sans para tudo. A IBM Plex Mono vai em maiúsculas e espaçada para rótulos, chaves (`PIX-123`), kickers e código. A escala é fixa, de 10 a 24 px, sem `clamp()` dentro do app. Os pesos são 400, 500, 600 e 700.
- **Forma:**
  - Raios de 7 px nos botões e campos e de 12 px nos cartões.
  - Pílulas nos seletores e nas fichas.
  - 26 px no composer do chat.
  - Círculos nos botões redondos e nos nós das etapas.
- **Profundidade:** quase plana. Usar `shadow-sm` nos cartões, `shadow-composer` no composer e `shadow-float` em menus e popovers.
- **Movimento:**
  - Hover em 120 ms.
  - Entrada em 240 ms com `ease-out` e saída em 180 ms.
  - O botão de enviar escala para 0,94 ao ser pressionado.
  - Halo do acento no foco do composer.
  - Sem coreografia de abertura. Com `prefers-reduced-motion`, sem transformações.
- **Ícones:** traço de 1,65 sobre 24×24, `currentColor` e pontas redondas. Todos no mesmo estilo; os novos são desenhados nessa gramática.

## Regras de componente

1. **Uma gramática de botão:**
   - `ds-btn` (padrão), `-primary` (acento, uma por área), `-dark` (confirmar ou publicar) e `-subtle`.
   - `ds-btn-cta` para a ação de destaque da sua vez.
   - `ds-icon-btn` para as barras.
2. Todo controle tem os estados padrão, hover, foco visível (anel no acento), ativo, desabilitado, carregando e erro.
3. Os estados de fase usam `ds-badge`, e o ciclo de vida usa `ds-stepper`. "Sua vez" sempre leva o acento.
4. Os avisos são `ds-alert` em linha. Use modal só para confirmar o que não se desfaz.
5. As divisórias da bancada são linhas de 1 px que viram 2 px no acento ao arrastar. Não há alças desenhadas.
6. O chat usa o composer PACO. As respostas do agente vêm sem bolha, e as da pessoa em bolha `--bg-2`. Os cartões de ferramenta são `ds-card` compactos, com o selo de estado.

## Não fazer

- Tema escuro, gradientes decorativos ou glassmorphism.
- O vermelho em grandes áreas.
- Fonte display em rótulos.
- Barras de rolagem customizadas, que fogem do padrão do sistema.
- Duas aparências para o mesmo botão em telas diferentes.
