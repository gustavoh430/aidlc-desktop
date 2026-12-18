'use strict';
// 0.13.0 (RN-129 a RN-132) e 0.14.0 (RN-133, tours de configuração): biblioteca de tours por funcionalidade, com capítulos, e a escolha de cada pessoa.
// Não depende de vscode. Cada passo diz em que tela fica (view + nav), o que destacar (anchor, seletor CSS com os
// atributos data-tour das telas) e o texto. `wait(state)` = o passo só segue quando a pessoa faz a ação;
// `auto(state)` = o que o botão "Faça por mim" executa (só no modo demo); `enter(state)` = o que muda na demo ao
// chegar no passo (ex.: Ana abre a trava). O teste confere que cada anchor existe nas telas.
const D = require('./demo');

const TOUR_VERSION = 2;

// ---------- leitura do estado ----------
const ws = (s) => (s && s.workspace) || {};
const st = (key) => (s) => { const i = D.phase(s, key); return i ? i.status : null; };
const is = (key, ...statuses) => (s) => statuses.includes(st(key)(s));
const ids = (key) => (s) => D.phaseIds(s, key);
const run = (key) => (s) => ({ action: 'phase.run', payload: ids(key)(s) });
const approve = (key) => (s) => ({ action: 'phase.approve', payload: ids(key)(s) });

const LIFE = { screen: 'lifecycle', demand: true };
const art = (phase) => ({ screen: 'artifact', demand: true, phase });

// =====================================================================
// A1 · Cadastrar a squad (modo guia nas telas reais no primeiro acesso; demo depois)
// =====================================================================
const CADASTRO = [{
  id: 'cadastro', title: 'Cadastrar a squad', scenario: 'pending',
  steps: [
    { id: 'bloqueado', view: 'sidebar', nav: { screen: 'demands' }, anchor: '[data-tour="locked-tabs"]',
      title: 'Tudo começa pelo cadastro', body: 'Demandas, Lifecycle, Artefatos e Agente ficam bloqueadas, e o menu do painel também. Elas só aparecem liberadas depois que a squad estiver cadastrada.' },
    { id: 'cadastrar', anchor: '[data-tour="cadastrar"]',
      title: 'Cadastrar squad', body: 'O cadastro abre no painel ao lado e tem três passos. Clique em Próximo e o tour abre o painel para você.' },
    { id: 'passos', view: 'panel', nav: { screen: 'onboarding', obStep: 1 }, anchor: '[data-tour="ob-stepper"]',
      title: 'Três passos', body: '1 Squad, 2 Equipe e papéis, 3 Revisar e concluir. O que você salva fica guardado: dá para parar e voltar depois.' },
    { id: 'exemplo', anchor: '[data-tour="ob-fill"]',
      title: 'Squad de exemplo', body: 'Preenche tudo com uma squad fictícia e vai direto para a revisão. Serve para experimentar; para usar de verdade, preencha com os dados da sua squad.' },
    { id: 'nome', anchor: '[data-tour="ob-name"]',
      title: 'Nome e workflow padrão', body: 'O nome aparece no cabeçalho e nos avisos, e dá a sigla das demandas (Squad Pix → PIX-1). O workflow padrão já vem escolhido em cada demanda nova; dá para trocar na hora de criar.' },
    { id: 'repos', anchor: '[data-tour="ob-repos"]',
      title: 'Repositório de artefatos', body: 'É o repositório Git da squad: guarda as demandas, os artefatos e as definições de agentes e skills (pasta .aidlc). A extensão clona numa pasta dela, então você abre no VS Code o código que quiser. Harness e OKF são opcionais.' },
    { id: 'teams', anchor: '[data-tour="ob-teams"]',
      title: 'Branch e Teams', body: 'A branch é onde a extensão grava (main por padrão). O canal do Teams recebe os avisos, e quem tem a vez recebe uma mensagem pessoal. Na PoC o Teams é simulado.' },
    { id: 'salvar1', anchor: '[data-tour="ob-save1"]',
      title: 'Salvar e continuar', body: 'Os campos com * são obrigatórios. Se faltar algo, o erro aparece embaixo do campo.',
      wait: (s) => (ws(s).setupStep || 1) >= 2, waitText: 'Preencha e clique em Salvar e continuar.', auto: () => ({ action: 'setup.fillExample', payload: {} }) },
    { id: 'membros', nav: { screen: 'onboarding', obStep: 2 }, anchor: '[data-tour="ob-members"]', place: 'above', // o balão não cobre "Adicionar membro"
      title: 'Equipe', body: 'Cada linha é uma pessoa: nome, papel, usuário do GitHub e e-mail. Na PoC, use dados fictícios.' },
    { id: 'adicionar', anchor: '[data-tour="ob-add-member"]',
      title: 'Adicionar membro', body: 'Clique para abrir uma linha nova na tabela e preencha nome, papel, GitHub e e-mail. O X no fim da linha remove a pessoa. Quando terminar, clique em Próximo.' },
    { id: 'papeis', anchor: '[data-tour="ob-roles"]',
      title: 'Por que o papel importa', body: 'Cada fase do workflow tem um papel que executa e outro que aprova. O papel decide quem vê "Sua vez", quem recebe o aviso no Teams e quem pode publicar workflows (TL). Se ninguém da squad tem o papel de uma fase, qualquer membro pode agir nela.' },
    { id: 'voce', anchor: '[data-tour="ob-you"]',
      title: 'Quem é você', body: 'Marque a sua linha na coluna Você: é assim que a extensão sabe o que você pode fazer nesta máquina. O checklist pede ao menos um membro, um TL e quem é você.' },
    { id: 'salvar2', anchor: '[data-tour="ob-save2"]',
      title: 'Salvar e continuar', body: 'Com o checklist completo, salve a equipe.',
      wait: (s) => (ws(s).setupStep || 1) >= 3, waitText: 'Clique em Salvar e continuar.', auto: () => ({ action: 'setup.fillExample', payload: {} }) },
    { id: 'revisar', nav: { screen: 'onboarding', obStep: 3 }, anchor: '[data-tour="ob-review"]',
      title: 'Revisar', body: 'A squad e a equipe num só lugar, como ficaram salvas.' },
    { id: 'voltar', anchor: '[data-tour="ob-back"]',
      title: 'Voltar para corrigir', body: 'Voltar abre o passo anterior com o que você já preencheu. Editar, em cada bloco, vai direto ao passo daquele bloco. Nada se perde.' },
    { id: 'concluir', anchor: '[data-tour="ob-complete"]',
      title: 'Concluir', body: 'Os requisitos ficam verdes quando está tudo certo. Concluir libera as abas e o menu.',
      wait: (s) => !!ws(s).setupCompletedAt, waitText: 'Clique em Concluir cadastro.', auto: () => ({ action: 'setup.complete', payload: {} }) },
    { id: 'liberado', view: 'sidebar', nav: { screen: 'demands' }, anchor: '[data-tour="sb-tabs"]',
      title: 'Abas liberadas', body: 'Pronto: Demandas, Lifecycle, Artefatos e Agente estão liberadas. O próximo tour mostra cada parte desta tela.' },
  ],
}];

// =====================================================================
// A2 · Conhecer a tela inicial
// =====================================================================
const INICIO = [{
  id: 'inicio', title: 'Conhecer a tela inicial', scenario: 'inicio',
  steps: [
    { id: 'cabecalho', view: 'sidebar', nav: { screen: 'demands' }, anchor: '[data-tour="sb-head"]',
      title: 'Barra lateral', body: 'É onde fica o trabalho do dia a dia. No alto ficam o nome do produto, o chip do repositório e os atalhos.' },
    { id: 'chip', anchor: '[data-tour="repo-chip"]',
      title: 'Repositório da squad', body: 'Mostra se a extensão está ligada ao repositório da squad. Clique para conectar, sincronizar ou ver onde está o clone. Aqui aparece DEMO.' },
    { id: 'atalhos', anchor: '[data-tour="sb-shortcuts"]',
      title: 'Atalhos', body: 'Abrem o painel ao lado: configuração (Workflows, Catálogo, Marketplace), configurações da squad e o ?, que abre a Ajuda com todos os tours.' },
    { id: 'abas', anchor: '[data-tour="sb-tabs"]',
      title: 'As quatro abas', body: 'Demandas: a lista. Lifecycle: estágios e fases da demanda aberta. Artefatos: o que cada fase gerou, com as versões. Agente: o agente e as skills da fase. Lifecycle e Agente liberam ao abrir uma demanda; Artefatos, quando já existe artefato.' },
    { id: 'faixa', anchor: '[data-tour="sb-banner"]',
      title: 'Faixas de aviso', body: 'Avisam o que está simulado ou pendente: o Teams simulado, o repositório desconectado, o modo demo.' },
    { id: 'filtros', anchor: '[data-tour="demand-filters"]',
      title: 'Buscar e filtrar', body: 'Busque pela chave ou pelo título; filtre por workflow e por status (em andamento, concluídas ou todas).' },
    { id: 'card', anchor: `[data-tour="demand-${D.DEMO_KEY}"]`,
      title: 'Card da demanda', body: 'Chave, workflow e versão; o estágio atual; cada fase com o status (o ⚠ é uma advertência); o progresso; e com quais papéis a demanda está agora.' },
    { id: 'suavez', anchor: `[data-tour="demand-${D.DEMO_KEY2}"]`,
      title: 'Sua vez', body: 'O selo Sua vez aparece quando a próxima ação é do seu papel. Você também recebe o aviso no Teams.' },
    { id: 'nova', anchor: '[data-tour="new-demand"]',
      title: 'Nova demanda', body: 'Cria uma demanda a partir de um workflow publicado. O tour "Uma demanda do início ao fim" mostra o resto.' },
    { id: 'painel', view: 'panel', nav: { screen: 'workflows' }, anchor: '[data-tour="panel-nav"]',
      title: 'O painel', body: 'A configuração da squad: Workflows (estágios, fases, agentes e skills), Catálogo, Marketplace, Configurações e equipe, e a Ajuda.' },
    { id: 'ajuda', nav: { screen: 'help' }, anchor: '[data-tour="help-search"]',
      title: 'Ajuda', body: 'Todos os tours ficam aqui, separados por funcionalidade. Busque pelo que quer fazer ("pular uma fase", "membros"); os capítulos podem ser abertos sozinhos.' },
  ],
}];

// =====================================================================
// B · Uma demanda do início ao fim (Demandas, Lifecycle, Artefatos e Agente)
// Cada capítulo tem `finish`: o efeito dele na demo, para montar o ponto de partida do próximo.
// =====================================================================
const DEMANDA = [
  { id: 'criar', title: 'Criar a demanda', scenario: 'ready', finish: (s) => D.createDemand(s, D.DEMO_TITLE),
    steps: [
      { id: 'nova', view: 'sidebar', nav: { screen: 'demands' }, anchor: '[data-tour="new-demand"]',
        title: 'Criar a demanda', body: 'Toda entrega começa como uma demanda. Ela segue um workflow: estágios, fases, quem executa e quem aprova.' },
      { id: 'titulo', nav: { screen: 'new', newDemand: true }, anchor: '[data-tour="nd-title"]',
        title: 'Título', body: 'Diga o que a squad vai entregar. Já deixamos um exemplo preenchido.' },
      { id: 'workflow', anchor: '[data-tour="nd-wf"]',
        title: 'Workflow e versão', body: 'A demanda fica fixada na versão publicada de hoje. Se o workflow ganhar versão nova, você decide se migra. A prévia mostra os estágios, as fases em paralelo e as opcionais.' },
      { id: 'criar', anchor: '[data-tour="nd-create"]',
        title: 'Criar demanda', body: `A demanda ganha a chave ${D.DEMO_KEY} e é registrada no repositório da squad (na demo, só na memória).`,
        wait: (s) => !!D.demoDemand(s), waitText: 'Clique em Criar demanda.', auto: () => ({ action: 'demand.create', payload: { title: D.DEMO_TITLE, workflowId: D.DEMO_WF } }) },
      { id: 'estagios', view: 'sidebar', nav: LIFE, anchor: '[data-tour="stage-1"]',
        title: 'Lifecycle', body: 'A demanda abre no Lifecycle: os estágios em ordem, cada um com as suas fases. Só o estágio atual fica liberado; o próximo libera quando todas as fases deste forem aprovadas ou puladas.' },
      { id: 'papeis', anchor: '[data-tour="phase-discovery"]',
        title: 'Quem faz o quê', body: 'Cada fase diz quem executa e quem aprova. "Sua vez" aparece quando é com você. Ninguém na squad é TL, então qualquer membro pode aprovar esta fase.' },
    ] },
  { id: 'conversa', title: 'Conversa com o PO', finish: (s) => D.completeConversation(D.answerAll(s)),
    steps: [
      { id: 'conversacional', view: 'sidebar', nav: LIFE, anchor: '[data-tour="actions-discovery"]',
        title: 'Fase conversacional', body: 'Antes de gerar a história, o agente faz um roteiro de perguntas ao PO. Dá para responder pelo chat @aidlc ou pelo questionário. Executar só libera depois da conversa.' },
      { id: 'chat', anchor: '[data-tour="chat-discovery"]',
        title: 'Chat @aidlc', body: `No chat do VS Code, "@aidlc /discovery ${D.DEMO_KEY}" faz as perguntas uma a uma e aprofunda as respostas vagas. No modo demo o chat fica desligado; vamos pelo questionário.` },
      { id: 'questionario', nav: { screen: 'discovery', demand: true, phase: 'discovery' }, anchor: '[data-tour="disc-questions"]',
        title: 'Questionário', body: 'As mesmas perguntas numa página. Responda ao menos três e salve.',
        wait: (s) => D.poAnswers(s, 'discovery') >= 3, waitText: 'Responda e clique em Salvar respostas, ou use Faça por mim.',
        auto: (s) => ({ action: 'discovery.answers', payload: D.answersPayload(s) }) },
      { id: 'concluir', anchor: '[data-tour="disc-complete"]',
        title: 'Concluir a conversa', body: 'Com o mínimo de respostas, o PO conclui a conversa. Depois ainda dá para reabrir e complementar.',
        wait: (s) => { const i = D.phase(s, 'discovery'); return !!(i && i.conversation && i.conversation.status === 'complete'); },
        waitText: 'Clique em Concluir conversa.', auto: (s) => ({ action: 'discovery.complete', payload: ids('discovery')(s) }) },
    ] },
  { id: 'executar', title: 'Executar e acompanhar', finish: (s) => D.runPhase(s, 'discovery'),
    steps: [
      { id: 'gerar', view: 'sidebar', nav: { screen: 'lifecycle', demand: true, expand: 'discovery' }, anchor: '[data-tour="run-discovery"]',
        title: 'Gerar a história', body: 'Agora a fase pode rodar. Clique em Gerar história: o agente e as skills rodam um depois do outro.',
        wait: is('discovery', 'running', 'review'), waitText: 'Clique em Gerar história.', auto: run('discovery') },
      { id: 'acompanhar', anchor: '[data-tour="drill-discovery"]',
        title: 'Acompanhar', body: 'O detalhamento mostra o agente e cada skill, com o progresso. A ordem das skills é a prioridade.',
        wait: is('discovery', 'review'), waitText: 'Aguarde a fase terminar…' },
      { id: 'revisao', anchor: '[data-tour="phase-discovery"]',
        title: 'Em revisão', body: 'A fase terminou e o artefato está em revisão. Quem aprova recebe o aviso no Teams.' },
    ] },
  { id: 'revisar', title: 'Revisar e validar o artefato', finish: (s) => D.approvePhase(s, 'discovery'),
    steps: [
      { id: 'origem', view: 'sidebar', nav: art('discovery'), anchor: '[data-tour="art-prov"]',
        title: 'De onde veio', body: 'Agente, skills, versão do workflow e origem. A linha Tipo é a validação: o artefato tem as seções obrigatórias do tipo (ok) ou mostra o que falta.' },
      { id: 'conteudo', anchor: '[data-tour="art-content"]',
        title: 'O artefato', body: 'O texto gerado. "Abrir no editor" mostra o arquivo. Com o repositório conectado, "Editar com trava" permite ajustar antes de aprovar.' },
      { id: 'decidir', anchor: '[data-tour="art-decision"]',
        title: 'Aprovar ou rejeitar', body: 'Rejeitar pede uma nota e devolve só esta fase para pronta. Aprovar fecha a fase e libera o próximo estágio. Aprove.',
        wait: is('discovery', 'approved'), waitText: 'Clique em Aprovar.', auto: approve('discovery') },
    ] },
  { id: 'trava', title: 'Advertência e trava de edição',
    finish: (s) => D.approvePhase(D.anaPublishes(D.lockByAna(D.runPhase(s, 'solution-design'))), 'solution-design'),
    steps: [
      { id: 'sd', view: 'sidebar', nav: { screen: 'lifecycle', demand: true, expand: 'solution-design' }, anchor: '[data-tour="run-solution-design"]',
        title: 'Solution Design', body: 'O estágio 2 foi liberado. Execute o Solution Design.',
        wait: is('solution-design', 'review'), waitText: 'Clique em Executar e aguarde.', auto: run('solution-design') },
      { id: 'atencao', anchor: '[data-tour="phase-solution-design"] .warn-sign',
        title: 'Advertência (⚠)', body: 'A skill Avaliar riscos achou riscos altos sem mitigação. A advertência não bloqueia: passe o mouse no ⚠ para ver quem avisou e por quê. Quando cada skill avisa é definido na própria skill.' },
      { id: 'trava', enter: D.lockByAna, anchor: '[data-tour="lock-solution-design"]',
        title: 'Trava de edição', body: 'Ana abriu o artefato com "Editar com trava". Enquanto ela edita, ninguém aprova nem rejeita, para ninguém decidir sobre um texto que está mudando. A trava expira em 2 horas.' },
      { id: 'bloqueado', nav: art('solution-design'), anchor: '[data-tour="art-lock"]',
        title: 'Aprovar bloqueado', body: 'Na revisão, a decisão some e fica o aviso de quem está editando. Ao salvar, Ana publica uma nova versão do artefato, que volta para revisão.' },
      { id: 'nova-versao', enter: D.anaPublishes, nav: art('solution-design'), anchor: '[data-tour="art-history"]',
        title: 'Nova versão', body: 'Ana publicou a v2 e a trava saiu. O histórico guarda as versões; a decisão vale para a última.' },
      { id: 'aprovar', anchor: '[data-tour="approve"]',
        title: 'Aprovar mesmo com ⚠', body: 'A lista de advertências continua no topo do artefato. Aqui, aprove para seguir.',
        wait: is('solution-design', 'approved'), waitText: 'Clique em Aprovar.', auto: approve('solution-design') },
    ] },
  { id: 'devolver', title: 'Devolver uma fase',
    finish: (s) => D.approvePhase(D.runPhase(D.reopenPhase(s, 'solution-design', 'PO pediu para incluir o limite por horário.'), 'solution-design'), 'solution-design'),
    steps: [
      { id: 'devolver', view: 'sidebar', nav: LIFE, anchor: '[data-tour="reopen-solution-design"]',
        title: 'Devolver', body: 'O PO pediu para incluir o limite por horário. Quem aprova pode devolver uma fase aprovada: o estágio dela volta a ser o atual e os seguintes voltam a bloqueados. Clique em Devolver.',
        dialog: { anchor: '#reopen-reason', body: 'Escreva o motivo: ele vai para o histórico e para o aviso no Teams. Depois, clique em Devolver fase.' },
        wait: is('solution-design', 'ready'), waitText: 'Clique em Devolver e confirme.',
        auto: (s) => ({ action: 'phase.reopen', payload: Object.assign({ reason: 'PO pediu para incluir o limite por horário.' }, ids('solution-design')(s)) }) },
      { id: 'reaberto', anchor: '[data-tour="stage-2"]',
        title: 'O estágio reabriu', body: 'O Solution Design está pronto para refazer e Engineering voltou a bloqueado. O artefato anterior fica no histórico como devolvido.' },
      { id: 'refazer', nav: { screen: 'lifecycle', demand: true, expand: 'solution-design' }, anchor: '[data-tour="run-solution-design"]',
        title: 'Refazer', body: 'Execute de novo: o agente recebe o motivo da devolução.',
        wait: is('solution-design', 'review'), waitText: 'Clique em Executar e aguarde.', auto: run('solution-design') },
      { id: 'reaprovar', nav: art('solution-design'), anchor: '[data-tour="approve"]',
        title: 'Aprovar a nova versão', body: 'Confira e aprove para liberar a Implementação.',
        wait: is('solution-design', 'approved'), waitText: 'Clique em Aprovar.', auto: approve('solution-design') },
    ] },
  { id: 'falha', title: 'Falha e execução de novo',
    finish: (s) => D.approvePhase(D.runPhase(D.runPhase(s, 'implementacao'), 'implementacao'), 'implementacao'),
    steps: [
      { id: 'impl', view: 'sidebar', nav: { screen: 'lifecycle', demand: true, expand: 'implementacao' }, anchor: '[data-tour="run-implementacao"]',
        title: 'Implementação', body: 'Execute a Implementação. Nesta demo, a skill Validar build vai falhar de propósito.',
        wait: is('implementacao', 'failed'), waitText: 'Clique em Executar e aguarde.', auto: run('implementacao') },
      { id: 'falhou', anchor: '[data-tour="phase-implementacao"]',
        title: 'Falhou: o estágio fica preso', body: 'O build terminou com código 1. A fase fica "Falhou", as skills seguintes não rodam e o próximo estágio não é liberado.' },
      { id: 'log', nav: art('implementacao'), anchor: '[data-tour="art-fail"]',
        title: 'O log da falha', body: 'O comando, o código de saída e o fim do log. É isso que o agente recebe como "Falha a corrigir" na próxima execução.' },
      { id: 'de-novo', nav: LIFE, anchor: '[data-tour="rerun-implementacao"]',
        title: 'Executar de novo', body: 'Clique em Executar de novo.',
        wait: is('implementacao', 'review'), waitText: 'Clique em Executar de novo e aguarde.', auto: run('implementacao') },
      { id: 'aprovar', nav: art('implementacao'), anchor: '[data-tour="art-decision"]',
        title: 'Aprovar abre o PR', body: 'A nova versão diz o que corrigiu. Ao aprovar, a extensão abre o pull request no repositório da aplicação (na demo, simulado).',
        wait: is('implementacao', 'approved'), waitText: 'Clique em Aprovar.', auto: approve('implementacao') },
      { id: 'pr', nav: LIFE, anchor: '[data-tour="phase-implementacao"] .pr-line',
        title: 'Pull request', body: 'A branch aidlc/… e o PR em rascunho ficam ligados à fase. "Abrir PR" leva ao GitHub (desligado na demo).' },
    ] },
  { id: 'abas', title: 'Abas Agente e Artefatos',
    steps: [
      { id: 'agente', view: 'sidebar', nav: { screen: 'agent', demand: true, phase: 'implementacao' }, anchor: '[data-tour="agent-card"]',
        title: 'Aba Agente', body: 'O agente da fase, a versão travada no workflow e a origem (local ou marketplace).' },
      { id: 'skills', anchor: '[data-tour="agent-skills"]',
        title: 'Skills', body: 'Em ordem: a ordem é a prioridade sugerida. Para mudar, edite o workflow no painel.' },
      { id: 'entradas', anchor: '[data-tour="agent-inputs"]',
        title: 'Entradas e orientação', body: 'Os artefatos de outras fases que esta fase consome (obrigatórios ou opcionais) e a orientação para quem executa.' },
      { id: 'artefatos', nav: art('solution-design'), anchor: '[data-tour="sb-tabs"]',
        title: 'Aba Artefatos', body: 'Abre o artefato da fase escolhida. O histórico de versões fica embaixo: clique numa versão para ver o texto dela.' },
    ] },
  { id: 'fim', title: 'Paralelo, pular, migrar e cancelar',
    steps: [
      { id: 'paralelo', view: 'sidebar', nav: LIFE, anchor: '[data-tour="stage-4"]',
        title: 'Fases em paralelo', body: 'Validação tem duas fases ao mesmo tempo (PARALELO). O estágio fecha quando todas forem aprovadas ou puladas.' },
      { id: 'pular', anchor: '[data-tour="skip-security-review"]',
        title: 'Pular uma fase opcional', body: 'Security Review é opcional. Pular pede uma justificativa, que fica no histórico. Clique em Pular.',
        dialog: { anchor: '#skip-reason', body: 'Escreva a justificativa e clique em Pular fase.' },
        wait: is('security-review', 'skipped'), waitText: 'Clique em Pular e confirme.',
        auto: (s) => ({ action: 'phase.skip', payload: Object.assign({ reason: 'Sem dado sensível novo nesta mudança.' }, ids('security-review')(s)) }) },
      { id: 'versao', enter: D.publishV2, anchor: '[data-tour="migrate-note"]',
        title: 'Versão nova do workflow', body: 'Alguém publicou a v2 do workflow. A demanda continua na v1 até você decidir.' },
      { id: 'muda', nav: { screen: 'migrate', demand: true }, anchor: '[data-tour="migrate-changes"]',
        title: 'O que muda', body: 'Fases novas, alteradas, movidas ou removidas. Nada já feito se perde. A migração fica bloqueada se uma fase feita sumir ou ficar à frente de fases não feitas.' },
      { id: 'manter', anchor: '[data-tour="migrate-actions"]',
        title: 'Migrar ou manter', body: 'Manter na v1 é sempre possível. Migrar não pode ser desfeito.' },
      { id: 'eventos', nav: LIFE, anchor: '[data-tour="events"]',
        title: 'Últimos eventos', body: 'Tudo o que aconteceu com a demanda, em ordem. Os mesmos avisos vão para o Teams.' },
      { id: 'cancelar', anchor: '[data-tour="cancel-zone"]',
        title: 'Cancelar a demanda', body: 'Apaga a demanda do repositório da squad e pede que você digite a chave para confirmar. Branches e PRs nas aplicações continuam onde estão.' },
      { id: 'pronto', nav: { screen: 'demands' }, anchor: null,
        title: 'Pronto', body: 'Esse é o ciclo de uma demanda. O próximo tour mostra como a squad monta o workflow que a demanda segue. Todos os tours ficam na Ajuda.' },
    ] },
];

// =====================================================================
// C · Configuração (0.14.0, RN-133): workflow, agentes, skills, comportamento, artefatos e equipe. Tudo no painel.
// =====================================================================
const wfNew = (s) => D.tourWorkflow(s);
const draftP = (wf, key) => (s) => { const x = D.draftPhase(s, wf, key); return x ? x.phase : null; };
const has = (kind, key) => (s) => !!D.item(s, kind, key);
const versions = (wfId) => (s) => { const w = D.wfById(s, wfId); return w ? w.versions.length : 0; };
const EDITOR = (sel, extra) => Object.assign({ screen: 'editor', wf: 'demo', sel: sel || null, picker: false }, extra || {});
const CAT = (tab, item) => ({ screen: 'catalog', tab, item: item || null });
const FORM = (kind, key) => ({ screen: 'createItem', form: [kind, key] });
const PUB = { anchor: '#pub-log', body: 'O diálogo mostra o que muda em relação à versão anterior. Escreva o changelog, confira o TL responsável e clique em Publicar.' };

const C_WORKFLOW = [{
  id: 'c-workflow', title: 'Criar um workflow novo', scenario: 'config',
  steps: [
    { id: 'lista', view: 'panel', nav: { screen: 'workflows' }, anchor: '[data-tour="wf-list"]',
      title: 'Workflows da squad', body: 'Cada linha mostra a versão publicada, o rascunho em edição, estágios e fases, as demandas ativas e qual é o padrão. Versão publicada não muda: toda edição acontece num rascunho.' },
    { id: 'criar', anchor: '[data-tour="wf-create"]',
      title: 'Criar workflow', body: 'Clique em Criar workflow.',
      dialog: { anchor: '#cw-base', body: 'Dê um nome. Em "Começar de", copiar o Tour AI-DLC traz os estágios e as fases prontos; "Em branco" começa com um estágio vazio. Depois, clique em Criar e abrir rascunho.' },
      wait: (s) => !!wfNew(s), waitText: 'Clique em Criar workflow, preencha e confirme.',
      auto: () => ({ action: 'workflow.create', payload: { name: D.NEW_WF, description: 'Derivado do Tour AI-DLC para as features do PIX.', templateWorkflowId: D.DEMO_WF } }) },
    { id: 'rascunho', nav: EDITOR(null, { wf: 'new' }), anchor: '[data-tour="ed-head"]',
      title: 'O rascunho', body: 'O selo diz de onde o rascunho veio. "Salvo localmente" confirma cada mudança: o rascunho fica nesta máquina até ser publicado. Descartar apaga só o rascunho.' },
    { id: 'estagios', anchor: '[data-tour="ed-stages"]',
      title: 'Estágios e fases', body: 'Os estágios rodam em sequência; as fases do mesmo estágio rodam em paralelo (até 4, com o selo PARALELO). Arraste uma fase para outro estágio; as setas reordenam os estágios. Até 10 estágios e 15 fases.' },
    { id: 'adicionar', anchor: '[data-tour="ed-add-stage"]',
      title: 'Adicionar estágio e fase', body: 'Adicionar estágio cria um estágio vazio no fim; "+ Adicionar fase ao estágio" cria uma fase nele. O tour "Skill no agente, agente no workflow" mostra como preencher uma fase.' },
    { id: 'propriedades', nav: EDITOR('discovery', { wf: 'new' }), anchor: '[data-tour="ed-props"]',
      title: 'Propriedades', body: 'Clique num estágio ou numa fase para editar aqui: nome e chave, quem executa e quem aprova, agente e skills, entradas, artefato e opções.' },
    { id: 'validacao', anchor: '[data-tour="ed-validation"]',
      title: 'Validação ao vivo', body: 'Erros (em vermelho) bloqueiam a publicação; avisos (em amarelo) pedem confirmação. Clique num item para ir ao campo.' },
    { id: 'publicar', anchor: '[data-tour="ed-publish"]',
      title: 'Validar e publicar', body: 'Publicar exige um TL como responsável. Clique em Validar e publicar v1.', dialog: PUB,
      wait: (s) => !!wfNew(s) && wfNew(s).versions.length >= 1, waitText: 'Clique em Validar e publicar v1 e confirme.',
      auto: (s) => D.publishPayload(s, wfNew(s).id, 'Primeira versão do workflow de features PIX.') },
    { id: 'publicado', nav: { screen: 'workflows' }, anchor: '[data-tour="wf-list"]',
      title: 'Publicado', body: 'A v1 já pode ser escolhida em demandas novas. Editar abre um rascunho novo; Duplicar cria um workflow derivado para casos especiais (não existe ajuste por demanda); Arquivar impede demandas novas, sem mexer nas que estão em andamento.' },
    { id: 'padrao', nav: { screen: 'settings', fresh: true }, anchor: '[data-tour="set-squad"]',
      title: 'Workflow padrão', body: 'Para que as demandas novas já venham com ele, escolha-o como Workflow padrão nas configurações da squad.' },
  ],
}];

const C_ITEM = [{
  id: 'c-item', title: 'Criar um agente ou uma skill', scenario: 'config',
  steps: [
    { id: 'catalogo', view: 'panel', nav: CAT('agent'), anchor: '[data-tour="cat-tabs"]',
      title: 'Catálogo', body: 'Três listas: agentes (quem faz o trabalho da fase), skills (o que o agente sabe fazer) e tipos de artefato (o formato do que a fase entrega).' },
    { id: 'criar', anchor: '[data-tour="cat-create"]',
      title: 'Criar agente', body: 'Abre o formulário. Na aba Skills, o botão vira Criar skill. Clique em Próximo: já deixamos um agente de exemplo preenchido.' },
    { id: 'tipo', nav: FORM('agent', D.PIX_AGENT.key), anchor: '[data-tour="it-kind"]',
      title: 'Agente ou skill', body: 'O mesmo formulário serve para os dois. O exemplo é o Revisor PIX.' },
    { id: 'chave', anchor: '[data-tour="it-ids"]',
      title: 'Chave e nome', body: 'A chave (kebab-case) identifica o item nos workflows e dá o nome do arquivo .aidlc/agentes/revisor-pix.md no repositório da squad. O nome aparece nas telas.' },
    { id: 'definicao', anchor: '[data-tour="it-def"]',
      title: 'Definição', body: 'A definição é o comportamento: o cabeçalho entre --- (o que consome, o que produz, acessos, sinais), as instruções para o modelo e o layout do artefato. "Inserir modelo" traz um esqueleto. O tour "Configurar o comportamento" detalha cada chave.' },
    { id: 'tags', anchor: '[data-tour="it-tags"]',
      title: 'Tags de skills compatíveis', body: 'Dizem quais skills este agente aceita: a skill precisa ter ao menos uma destas tags. À direita, a prévia mostra as skills que já combinam.' },
    { id: 'papeis', anchor: '[data-tour="it-roles"]',
      title: 'Papéis sugeridos', body: 'Só uma dica para quem monta o workflow. Quem executa e quem aprova é decidido na fase.' },
    { id: 'salvar', anchor: '[data-tour="it-save"]',
      title: 'Salvar no catálogo', body: 'O agente entra como Local, versão 0.1.0.',
      wait: has('agent', D.PIX_AGENT.key), waitText: 'Clique em Salvar no catálogo.', auto: () => ({ action: 'agent.save', payload: D.savePayload('agent') }) },
    { id: 'detalhe', nav: CAT('agent', D.PIX_AGENT.key), anchor: '[data-tour="catalog-detail"]',
      title: 'No catálogo', body: 'O resumo do que ele faz é lido da definição. Editar gera a próxima versão; Remover só funciona quando nenhum workflow usa o item.' },
    { id: 'skill', nav: FORM('skill', D.PIX_SKILL.key), anchor: '[data-tour="it-tags"]',
      title: 'Agora uma skill', body: 'A tag pix liga esta skill ao Revisor PIX. A prévia à direita mostra os agentes que poderão usá-la.' },
    { id: 'salvar-skill', anchor: '[data-tour="it-save"]',
      title: 'Salvar a skill', body: 'Salve a skill no catálogo.',
      wait: has('skill', D.PIX_SKILL.key), waitText: 'Clique em Salvar no catálogo.', auto: () => ({ action: 'skill.save', payload: D.savePayload('skill') }) },
    { id: 'marketplace', nav: { screen: 'marketplace', fresh: true }, anchor: '[data-tour="mk-grid"]',
      title: 'Ou instalar do marketplace', body: 'Outra forma de trazer agentes e skills (aqui simulado). Itens instalados ficam somente leitura; para adaptar, use Duplicar como local no catálogo.' },
  ],
}];

const C_MONTAR = [{
  id: 'c-montar', title: 'Skill no agente, agente no workflow', scenario: 'montar',
  steps: [
    { id: 'compativeis', view: 'panel', nav: CAT('agent', D.PIX_AGENT.key), anchor: '[data-tour="catalog-detail"]',
      title: 'Skill no agente', body: 'O Revisor PIX aceita skills com as tags pix ou compliance. Em "Skills compatíveis no catálogo" já aparece o Checklist PIX: é a tag que põe a skill ao alcance do agente. Na fase, você escolhe quais usar.' },
    { id: 'workflows', nav: { screen: 'workflows' }, anchor: '[data-tour="wf-list"]',
      title: 'Agente no workflow', body: 'O agente entra no workflow por uma fase. O Tour AI-DLC já tem um rascunho aberto.' },
    { id: 'fase', nav: EDITOR(null), anchor: '[data-tour="ed-add-phase-4"]',
      title: 'Uma fase nova', body: 'Vamos pôr uma fase no estágio Validação, em paralelo com Quality e Security Review. Clique em + Adicionar fase ao estágio.',
      wait: (s) => !!draftP(D.DEMO_WF, 'new')(s), waitText: 'Clique em + Adicionar fase ao estágio.', auto: D.EDITS.addPhase },
    { id: 'propriedades', nav: EDITOR('new'), anchor: '[data-tour="ed-props"]',
      title: 'A fase nova', body: 'Abre à direita. Nome e chave podem ser trocados; a chave precisa ser única no workflow.' },
    { id: 'agente', anchor: '[data-tour="ph-agent"]',
      title: 'Agente e skills', body: 'Escolher agente abre o seletor. Clique em Próximo e o tour abre para você.' },
    { id: 'agentes', nav: EDITOR('new', { picker: true }), anchor: '[data-tour="pk-agents"]',
      title: 'Escolha o agente', body: 'Escolha o Revisor PIX. Dá para buscar por nome ou tag e filtrar pela origem.' },
    { id: 'skills', anchor: '[data-tour="pk-skills"]',
      title: 'Escolha as skills', body: 'Só aparecem as skills compatíveis com o agente. Marque até 8: a ordem em que você marca é a prioridade (#1, #2…).' },
    { id: 'aplicar', anchor: '[data-tour="pk-apply"]',
      title: 'Aplicar à fase', body: 'Grava o agente e as skills na fase.',
      wait: (s) => { const p = draftP(D.DEMO_WF, 'new')(s); const a = D.item(s, 'agent', D.PIX_AGENT.key); return !!(p && a && p.agent.id === a.id); },
      waitText: 'Escolha o Revisor PIX, marque o Checklist PIX e clique em Aplicar à fase.', auto: D.EDITS.applyAgent },
    { id: 'papeis', nav: EDITOR('new'), anchor: '[data-tour="ph-roles"]',
      title: 'Quem executa e quem aprova', body: 'Decide quem vê "Sua vez" e quem recebe o aviso no Teams. Escolha TL para executar e PO para aprovar.',
      wait: (s) => { const p = draftP(D.DEMO_WF, 'new')(s); return !!(p && p.executorRoleId && p.approverRoleId); },
      waitText: 'Escolha o papel executor e o aprovador.', auto: D.EDITS.roles },
    { id: 'validacao', anchor: '[data-tour="ed-validation"]',
      title: 'Validação', body: 'Sem erros, dá para publicar. Os avisos (por exemplo, uma fase que consome algo que nenhuma anterior produz) pedem só uma confirmação.' },
    { id: 'publicar', anchor: '[data-tour="ed-publish"]',
      title: 'Publicar a v2', body: 'Clique em Validar e publicar v2.', dialog: PUB,
      wait: (s) => versions(D.DEMO_WF)(s) >= 2, waitText: 'Clique em Validar e publicar v2 e confirme.',
      auto: (s) => D.publishPayload(s, D.DEMO_WF, 'Revisão PIX no estágio Validação.') },
    { id: 'pronto', nav: { screen: 'workflows' }, anchor: '[data-tour="wf-list"]',
      title: 'Pronto', body: 'A v2 tem a fase Revisão PIX. Demandas novas usam a v2; as que estão em andamento continuam na v1 até alguém migrar.' },
  ],
}];

const C_COMPORTAMENTO = [{
  id: 'c-comportamento', title: 'Configurar o comportamento', scenario: 'config',
  steps: [
    { id: 'resumo', view: 'panel', nav: CAT('agent', 'software-engineer'), anchor: '[data-tour="catalog-detail"]',
      title: 'O comportamento vem da definição', body: 'Este é o resumo do Software Engineer: o que consome e produz, os acessos (ler o código, rodar comandos), as ações ao concluir e os sinais. Tudo vem da definição.' },
    { id: 'arquivo', anchor: '[data-tour="cat-def"]',
      title: 'Um arquivo no repositório', body: 'A definição é um arquivo .md no repositório da squad (.aidlc/agentes/ ou .aidlc/skills/). Dá para editar por aqui ou direto no arquivo; a mudança chega para todos na próxima sincronização.' },
    { id: 'referencia', nav: FORM('agent', 'software-engineer'), anchor: '[data-tour="it-ref"]',
      title: 'Chaves aceitas', body: 'A referência lista as chaves do cabeçalho. Uma chave desconhecida vira aviso.' },
    { id: 'cabecalho', anchor: '[data-tour="it-def"]',
      title: 'Cabeçalho, instruções e layout', body: 'Entre os --- fica o que o agente pode fazer: consome e produz, ferramentas (ler-codigo, executar-comando), comandos permitidos, sinais (falha, atencao) e falha-volta-para. Depois vêm as instruções, que vão para o modelo; "## Quando sinalizar" diz quando emitir cada sinal; "## Layout do artefato" define as seções.' },
    { id: 'modelo', anchor: '[data-tour="it-model"]',
      title: 'Modelo preferido', body: 'auto usa o modelo escolhido no chat do Copilot. Ou indique a família (gpt-4.1, claude-sonnet-4).' },
    { id: 'skill', nav: FORM('skill', 'validar-build'), anchor: '[data-tour="it-def"]',
      title: 'Na skill', body: 'Além das mesmas chaves: ao-concluir (aplicar-no-workspace, pausar-para-aprovacao), pull-request: ao-aprovar e por-aplicacao. Validar build só roda os comandos listados e sinaliza falha quando o build quebra.' },
    { id: 'versao', anchor: '[data-tour="it-save"]',
      title: 'Cada salvamento é uma versão', body: 'Salvar gera a próxima versão (patch). Workflows publicados continuam travados na versão anterior; o rascunho que usa o item mostra o aviso.' },
    { id: 'fase', nav: EDITOR('implementacao'), anchor: '[data-tour="ph-caps"]',
      title: 'Na fase', body: 'A fase junta o agente e as skills. O quadro mostra o resultado: o que ela consome e produz, se lê o código, roda comandos, pausa para aprovação ou abre PR.' },
    { id: 'opcoes', anchor: '[data-tour="ph-options"]',
      title: 'O que é da fase', body: 'Opcional (pode ser pulada com justificativa) e "Pode seguir mesmo se falhar" são do workflow, não do agente. Ligue "Pode seguir mesmo se falhar".',
      wait: (s) => { const p = draftP(D.DEMO_WF, 'implementacao')(s); return !!(p && p.onFail === 'seguir'); },
      waitText: 'Ligue "Pode seguir mesmo se falhar".', auto: D.EDITS.onFail },
    { id: 'conversa', anchor: '[data-tour="ph-conv"]',
      title: 'Conversa com o PO', body: 'Liga o chat @aidlc e o questionário antes de gerar, com o roteiro de perguntas (de 1 a 15; ao menos 3 respostas).' },
    { id: 'orientacao', anchor: '[data-tour="ph-guid"]',
      title: 'Orientação ao executor', body: 'Um texto para quem executa a fase. Aparece na aba Agente da sidebar.' },
    { id: 'publicar', anchor: '[data-tour="ed-publish"]',
      title: 'Só vale depois de publicar', body: 'As demandas só veem a mudança depois da publicação. Na demo, pode sair sem publicar.' },
  ],
}];

const C_ARTEFATOS = [{
  id: 'c-artefatos', title: 'O que consome e o que produz', scenario: 'config',
  steps: [
    { id: 'tipo', view: 'panel', nav: CAT('artifactType', 'solution-design'), anchor: '[data-tour="type-detail"]',
      title: 'Tipo de artefato', body: 'É o contrato da saída: as seções, na ordem, quais são obrigatórias e qual skill escreve cada uma. As obrigatórias são conferidas no fim da execução, com uma rodada de correção.' },
    { id: 'criar', anchor: '[data-tour="cat-create"]',
      title: 'Criar tipo de artefato', body: 'Clique em Próximo: já deixamos um tipo de exemplo preenchido.' },
    { id: 'secoes', nav: FORM('artifactType', D.TYPE_PIX.key), anchor: '[data-tour="at-sections"]',
      title: 'Seções', body: 'Cada seção vira "## Título" no artefato. Marque as obrigatórias e diga o que cada uma deve conter: a orientação vai para o prompt.' },
    { id: 'salvar', anchor: '[data-tour="at-save"]',
      title: 'Salvar o tipo', body: 'Salve o tipo no catálogo.',
      wait: has('artifactType', D.TYPE_PIX.key), waitText: 'Clique em Salvar no catálogo.', auto: () => ({ action: 'artifactType.save', payload: D.savePayload('artifactType') }) },
    { id: 'definicao', nav: FORM('agent', 'solution-architect'), anchor: '[data-tour="it-def"]',
      title: 'Quem decide é a definição', body: '"consome:" lista as chaves dos artefatos que o agente lê ("?" no fim = opcional); "produz:" é a chave do tipo que ele entrega. A skill declara, no layout dela, as seções que escreve.' },
    { id: 'fase', nav: EDITOR('implementacao'), anchor: '[data-tour="ph-caps"]',
      title: 'Na fase', body: 'O quadro junta o que o agente e as skills consomem e o que produzem.' },
    { id: 'entradas', anchor: '[data-tour="ph-inputs"]',
      title: 'Entradas extras', body: 'O que o agente consome já entra sozinho. Para dar mais contexto, marque Solution Design como entrada da Implementação.',
      wait: (s) => { const p = draftP(D.DEMO_WF, 'implementacao')(s); const sd = draftP(D.DEMO_WF, 'solution-design')(s); return !!(p && sd && p.inputs.some((i) => i.phaseId === sd.id)); },
      waitText: 'Marque Solution Design.', auto: D.EDITS.input },
    { id: 'tipo-fase', anchor: '[data-tour="ph-type"]',
      title: 'O artefato da fase', body: 'Quando o agente define o layout, é ele que manda. Sem layout, escolha o tipo: automático (pela chave da fase), livre (sem validação) ou um do catálogo. As etiquetas mostram as seções e quem escreve cada uma.' },
    { id: 'arquivo', anchor: '[data-tour="ph-file"]',
      title: 'Arquivo e título', body: 'Nome do arquivo e título do artefato na pasta da demanda, no repositório da squad.' },
    { id: 'aviso', anchor: '[data-tour="ed-validation"]',
      title: 'Entrada sem origem', body: 'Se uma fase consome um artefato que nenhuma fase anterior produz, aparece um aviso aqui antes de publicar.' },
  ],
}];

const C_SQUAD = [{
  id: 'c-squad', title: 'Configurações e equipe', scenario: 'config',
  steps: [
    { id: 'squad', view: 'panel', nav: { screen: 'settings', fresh: true }, anchor: '[data-tour="set-squad"]',
      title: 'A squad', body: 'Os mesmos campos do cadastro: nome, workflow padrão, repositório de artefatos, branch e Teams. Salvar grava no repositório da squad.' },
    { id: 'voce', anchor: '[data-tour="set-you"]',
      title: 'Quem é você', body: 'Quem usa esta máquina. Muda o que você pode fazer em cada fase.' },
    { id: 'equipe', anchor: '[data-tour="set-team"]',
      title: 'Equipe', body: 'Cada pessoa e o papel dela. Editar troca o papel; a squad nunca fica sem TL.' },
    { id: 'membro', anchor: '[data-tour="set-add-member"]',
      title: 'Adicionar membro', body: 'Clique em Adicionar membro, preencha nome, papel, GitHub e e-mail (fictícios) e salve.',
      wait: (s) => ws(s).members && ws(s).members.length >= 3, waitText: 'Adicione um membro e clique em Salvar membro.',
      auto: () => ({ action: 'member.save', payload: { name: 'Caio (demo)', roleId: 'role-dev', git: 'caio-demo', email: 'caio@demo.invalid' } }) },
    { id: 'papeis', anchor: '[data-tour="set-roles"]',
      title: 'Papéis', body: 'Além dos papéis padrão (PO, TL, Dev, QA, Delivery, SRE), a squad pode criar papéis locais. Crie o papel UX · UX Design.',
      wait: (s) => (ws(s).roles || []).some((r) => r.key === 'UX'), waitText: 'Preencha a sigla e o nome e clique em Adicionar papel local.',
      auto: () => ({ action: 'role.save', payload: { key: 'UX', name: 'UX Design' } }) },
    { id: 'repo', anchor: '[data-tour="set-repo"]',
      title: 'Repositório da squad', body: 'Clone, remoto, branch e última sincronização. Sincronizar agora traz o que os outros gravaram; "Adicionar artefatos ao workspace" mostra os .md no explorador.' },
    { id: 'teams', anchor: '[data-tour="set-teams"]',
      title: 'Teams', body: 'Os avisos de handoff, aprovação e conclusão. Na PoC nada é enviado: as mensagens aparecem no canal de saída.' },
    { id: 'restaurar', anchor: '[data-tour="set-reset"]',
      title: 'Restaurar exemplo', body: 'Volta ao primeiro acesso, com o cadastro obrigatório. Na demo fica desligado.' },
    { id: 'fim', anchor: '[data-tour="panel-nav"]',
      title: 'Pronto', body: 'Esses são todos os tours. Eles ficam na Ajuda, separados por funcionalidade.' },
  ],
}];

/** 0.13.0 anunciava os tours de configuração como "Em breve"; desde a 0.14.0 estão todos prontos. */
const SOON = [];

const TOURS = [
  { id: 'cadastro', group: 'inicio', title: 'Cadastrar a squad', question: 'Como cadastro a squad, a equipe e os papéis?', guide: true, screens: ['welcome', 'onboarding'], chapters: CADASTRO, next: 'inicio' },
  { id: 'inicio', group: 'inicio', title: 'Conhecer a tela inicial', question: 'O que é cada parte da barra lateral e para que servem as abas?', screens: ['demands', 'workflows'], chapters: INICIO, next: 'demanda' },
  { id: 'demanda', group: 'demandas', title: 'Uma demanda do início ao fim', question: 'Como a demanda passa por conversa, validação, trava, devolução e falha?', screens: ['demands', 'new', 'lifecycle', 'artifact', 'agent', 'discovery', 'migrate'], chapters: DEMANDA, next: 'c-workflow' },
  { id: 'c-workflow', group: 'config', title: 'Criar um workflow novo', question: 'Como criamos um workflow novo?', screens: ['workflows', 'editor'], chapters: C_WORKFLOW, next: 'c-item' },
  { id: 'c-item', group: 'config', title: 'Criar um agente ou uma skill', question: 'Como adicionamos um novo agente ou uma skill?', screens: ['catalog', 'createItem', 'marketplace'], chapters: C_ITEM, next: 'c-montar' },
  { id: 'c-montar', group: 'config', title: 'Skill no agente, agente no workflow', question: 'Como colocamos uma skill num agente e o agente no workflow?', screens: ['editor', 'catalog'], chapters: C_MONTAR, next: 'c-comportamento' },
  { id: 'c-comportamento', group: 'config', title: 'Configurar o comportamento', question: 'Quais as possibilidades de configuração dos agentes e skills, e como decidimos o comportamento deles?', screens: ['createItem', 'catalog', 'editor'], chapters: C_COMPORTAMENTO, next: 'c-artefatos' },
  { id: 'c-artefatos', group: 'config', title: 'O que consome e o que produz', question: 'Como decidimos qual artefato o agente ou a skill consome e qual produz?', screens: ['catalog', 'createItem', 'editor'], chapters: C_ARTEFATOS, next: 'c-squad' },
  { id: 'c-squad', group: 'config', title: 'Configurações e equipe', question: 'Como mantemos a squad, a equipe, os papéis e o repositório?', screens: ['settings'], chapters: C_SQUAD },
];
const GROUPS = [{ id: 'inicio', title: 'Primeiros passos' }, { id: 'demandas', title: 'Demandas' }, { id: 'config', title: 'Configuração' }];

// Herança dentro de cada capítulo: o passo sem `view`/`nav` fica na tela do anterior (sem os parâmetros que só valem
// na chegada, como obStep e newDemand, para não desfazer o que a pessoa digitou).
const ONE_SHOT = ['obStep', 'newDemand', 'expand', 'sel', 'picker', 'tab', 'item', 'form', 'fresh'];
for (const t of TOURS) {
  for (const c of t.chapters) {
    let view = 'sidebar';
    let nav = { screen: 'demands' };
    for (const s of c.steps) {
      if (s.view) view = s.view; else s.view = view;
      if (s.nav) nav = s.nav; else { s.nav = Object.assign({}, nav); ONE_SHOT.forEach((k) => delete s.nav[k]); }
    }
  }
}

const byId = (id) => TOURS.find((t) => t.id === id) || null;
const chapterIndex = (tour, chapterId) => Math.max(0, tour.chapters.findIndex((c) => c.id === chapterId));
const stepCount = (tour) => tour.chapters.reduce((n, c) => n + c.steps.length, 0);
const minutes = (tour) => Math.max(1, Math.round(stepCount(tour) * 0.25));

/** Estado da demo no começo do capítulo `ci`: cenário do tour + o efeito dos capítulos anteriores. */
function scenarioFor(tour, ci) {
  let s = D.scenario(tour.chapters[0].scenario);
  for (let i = 0; i < ci; i += 1) if (tour.chapters[i].finish) s = tour.chapters[i].finish(s);
  return s;
}

/** Tela e parâmetros do passo, com os ids reais. */
function resolveNav(step, state) {
  const d = D.demoDemand(state);
  const nav = step.nav || {};
  const params = {};
  const phaseId = (key) => { const x = D.phaseIds(state, key); return x ? x.phaseId : null; };
  if (nav.demand && d) params.demandId = d.id;
  if (nav.screen === 'demands') params.filters = { q: '', wf: '', status: 'active' };
  if (nav.obStep) params.obStep = nav.obStep;
  if (nav.newDemand) params.newDemand = { title: D.DEMO_TITLE, workflowId: D.DEMO_WF };
  if (nav.expand && d) params.expandKey = `${d.id}|${phaseId(nav.expand)}`;
  if ((nav.screen === 'discovery' || nav.screen === 'agent') && d) params.phaseId = phaseId(nav.phase);
  if (nav.screen === 'artifact' && d) {
    const inst = D.phase(state, nav.phase);
    const last = inst && inst.artifacts[inst.artifacts.length - 1];
    if (!last) return { screen: 'lifecycle', params: { demandId: d.id } };
    Object.assign(params, { phaseId: phaseId(nav.phase), artifactId: last.id });
  }
  if ((nav.demand || ['lifecycle', 'artifact', 'agent', 'discovery', 'migrate'].includes(nav.screen)) && !d) return { screen: 'demands', params: {} };
  // 0.14.0: telas do painel (configuração)
  if (nav.screen === 'editor') {
    const w = nav.wf === 'new' ? D.tourWorkflow(state) : D.wfById(state, D.DEMO_WF);
    if (!w || !w.draft) return { screen: 'workflows', params: {} };
    params.wfId = w.id;
    if ('sel' in nav) { const x = nav.sel && D.draftPhase(state, w.id, nav.sel); params.sel = x ? { stageId: x.stage.id, phaseId: x.phase.id } : null; }
    if ('picker' in nav) {
      const x = nav.picker && D.draftPhase(state, w.id, nav.sel || 'new');
      params.picker = x ? { phaseId: x.phase.id, agentId: x.phase.agent.id || null, skillIds: x.phase.skills.map((k) => k.id), q: '', origin: '' } : null;
    }
  }
  if (nav.screen === 'catalog' && nav.tab) { const x = nav.item ? D.item(state, nav.tab, nav.item) : null; params.cat = { tab: nav.tab, q: '', selId: x ? x.id : null }; }
  if (nav.screen === 'createItem' && nav.form) params.itemForm = D.itemForm(state, nav.form[0], nav.form[1]);
  if (nav.screen === 'marketplace' && nav.fresh) params.mk = { q: '', kind: 'all', tag: '', verified: false, selId: null };
  if (nav.screen === 'settings' && nav.fresh) params.set = { form: null, errors: {}, member: null, role: null };
  return { screen: nav.screen, params };
}

// ---------- escolha da pessoa (fica nesta máquina, por usuário) ----------
const OFFER = ['offered', 'later', 'declined', 'done', 'left'];
/** Aceita o formato da 0.12.0 ({ status }) e o da 0.13.0 ({ offer, tours }). */
function normalizePrefs(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const offer = OFFER.includes(p.offer) ? p.offer : OFFER.includes(p.status) ? p.status : 'new';
  const tours = {};
  if (p.tours && typeof p.tours === 'object') {
    for (const t of TOURS) {
      const x = p.tours[t.id];
      if (x && (x.status === 'done' || x.status === 'left')) tours[t.id] = { status: x.status, chapter: typeof x.chapter === 'string' ? x.chapter : null, at: typeof x.at === 'string' ? x.at : null };
    }
  }
  if (p.status === 'done' && !tours.demanda) tours.demanda = { status: 'done', chapter: null, at: p.at || null }; // tour da 0.12.0
  return { offer, tours, version: Number(p.version) || 0 };
}

/** RN-125: oferecer ao abrir? Na primeira vez e depois de "Agora não"; nunca depois de recusar, concluir ou sair. */
function shouldOffer(prefs, session) {
  const p = normalizePrefs(prefs);
  if (session && (session.hidden || session.active)) return false;
  return p.offer === 'new' || p.offer === 'offered' || p.offer === 'later';
}

/** O que a Ajuda mostra: os tours, os capítulos e o que a pessoa já fez. */
function catalog(prefs) {
  const p = normalizePrefs(prefs);
  return {
    groups: GROUPS,
    tours: TOURS.map((t) => ({
      id: t.id, group: t.group, title: t.title, question: t.question, guide: !!t.guide, screens: t.screens,
      steps: stepCount(t), minutes: minutes(t), progress: p.tours[t.id] || null,
      chapters: t.chapters.length > 1 ? t.chapters.map((c) => ({ id: c.id, title: c.title, steps: c.steps.length })) : [],
    })),
    soon: SOON,
  };
}

/** O que a webview recebe sobre o passo atual. */
function stepView(tour, ci, si, extra) {
  const c = tour.chapters[ci];
  const s = c && c.steps[si];
  if (!s) return null;
  const before = tour.chapters.slice(0, ci).reduce((n, x) => n + x.steps.length, 0);
  const total = stepCount(tour);
  const last = ci === tour.chapters.length - 1 && si === c.steps.length - 1;
  const nextTour = last && tour.next ? byId(tour.next) : null;
  return Object.assign({
    tourId: tour.id, tourTitle: tour.title, chapterId: c.id, chapterTitle: c.title, chapter: ci + 1, chapters: tour.chapters.length,
    index: before + si, total, id: s.id, view: s.view, anchor: s.anchor, place: s.place || null, title: s.title, body: s.body,
    wait: !!s.wait, waitText: s.waitText || '', dialog: s.dialog || null, canAuto: !!s.auto,
    first: before + si === 0, last, nextTour: nextTour ? { id: nextTour.id, title: nextTour.title } : null,
  }, extra || {});
}

/** O passo com `wait` já foi cumprido? */
function reached(step, state) { return !!(step && step.wait && state && step.wait(state)); }

module.exports = {
  TOURS, SOON, GROUPS, TOUR_VERSION, byId, chapterIndex, stepCount, scenarioFor, resolveNav, reached,
  normalizePrefs, shouldOffer, catalog, stepView,
};
