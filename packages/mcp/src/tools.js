'use strict';
const { z } = require('zod');

const MAX_STR = 200;
const MAX_CONTEUDO_BYTES = 204800; // 200 KB em bytes UTF-8

const str = (desc) => z.string().min(1).max(MAX_STR).describe(desc);
const demandaOpt = () => str('Chave da demanda (por exemplo AB-123). Sem ela, vale a demanda aberta no app.').optional();
const demandaReq = () => str('Chave da demanda (por exemplo AB-123).');
const fase = () => str('Fase do fluxo (por exemplo requisitos).');

const TOOLS = [
  {
    name: 'aidlc_status',
    title: 'Status das demandas',
    description: 'Mostra o estado das demandas do AI-DLC Workbench e de quem é a vez em cada fase.',
    input: { demanda: demandaOpt() },
    method: 'status',
  },
  {
    name: 'aidlc_proximo_passo',
    title: 'Próximo passo',
    description: 'Diz qual é o próximo passo pendente (fase, papel e entradas) de uma demanda.',
    input: { demanda: demandaOpt() },
    method: 'nextStep',
  },
  {
    name: 'aidlc_ler_artefato',
    title: 'Ler artefato',
    description: 'Lê o artefato (Markdown) de uma fase de uma demanda, na versão pedida ou na mais recente.',
    input: { demanda: demandaReq(), fase: fase(), versao: z.number().int().min(1).optional().describe('Número da versão; sem ele, a mais recente.') },
    method: 'readArtifact',
  },
  {
    name: 'aidlc_entregar_passo',
    title: 'Entregar passo',
    description: 'Entrega o artefato (Markdown, até 200 KB) de uma fase. O app pede confirmação à pessoa antes de gravar; a fase vai para "Em revisão".',
    input: {
      demanda: demandaReq(),
      fase: fase(),
      conteudo: z.string().min(1)
        .refine((s) => Buffer.byteLength(s, 'utf8') <= MAX_CONTEUDO_BYTES, { message: 'O conteúdo passa de 200 KB.' })
        .describe('Artefato em Markdown, até 200 KB.'),
    },
    method: 'deliver',
  },
  {
    name: 'aidlc_abrir',
    title: 'Abrir no app',
    description: 'Abre o AI-DLC Workbench na demanda indicada.',
    input: { demanda: demandaOpt() },
    method: 'open',
  },
];

module.exports = { TOOLS, MAX_STR, MAX_CONTEUDO_BYTES };
