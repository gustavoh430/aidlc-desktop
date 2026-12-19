'use strict';
// Registro do provedor ativo (Task 7a). Cria o provedor escolhido em Configurações na primeira chamada e o recria
// (descartando o anterior) quando `provider` ou `cliCommand` mudam. Os SDKs só são carregados quando o provedor é criado
// (o `require` de cada um fica dentro de @aidlc/providers). Nunca lê nem guarda credencial: quem resolve é o SDK/a CLI.
const { createProvider } = require('@aidlc/providers');

const IDS = ['copilot', 'claude', 'cli'];

/**
 * @param {object} o
 * @param {{ get(key: string): any }} o.settings  leitura das configurações (provider, cliCommand)
 * @param {object|(() => object)} [o.env]  ambiente dos provedores; função = lido na criação (o PATH do shell de login entra depois da abertura)
 * @param {{ fetch?: Function }} [o.net]  `net.fetch` do Electron, para o Claude (proxy e certificados do sistema)
 * @param {(line: string) => void} [o.log]  linhas do provedor (já mascaradas por ele), no canal `execucao`
 * @param {string|null} [o.e2e]  'falso' liga o provedor falso (o chamador só passa isso fora do pacote)
 * @param {Record<string, (deps: object) => object>} [o.factories]  substitui a criação de um provedor (testes)
 * @param {() => string|null} [o.cwdFor]  pasta onde a CLI roda (a pasta de trabalho), se houver
 */
function createProviderRegistry({ settings, env, net, log, e2e, factories = {}, platform = process.platform, cwdFor } = {}) {
  let atual = null; // { key, provider, refs, retired }
  const aposentados = new Set(); // trocados, mas ainda em uso por alguma execução
  let ultimoErro = null;

  const say = (line) => { if (log) log(line); };
  const ambiente = () => ({ ...(typeof env === 'function' ? env() : env || process.env) });

  function chaveAtual() {
    if (e2e === 'falso') return { key: 'falso', id: 'falso', command: '' };
    const p = settings.get('provider');
    const id = IDS.includes(p) ? p : 'copilot';
    const command = id === 'cli' ? String(settings.get('cliCommand') || '') : '';
    return { key: id === 'cli' ? `cli|${command}` : id, id, command };
  }

  function descartar(p) {
    try { Promise.resolve(p && p.dispose && p.dispose()).catch(() => {}); } catch (e) { /* já encerrado */ }
  }

  function criar({ id, command }) {
    const deps = { platform, log: say };
    if (id === 'claude') deps.fetch = net && net.fetch ? (...a) => net.fetch(...a) : undefined;
    if (id === 'copilot' || id === 'cli') deps.env = ambiente();
    if (id === 'cli') { deps.command = command; deps.cwdFor = cwdFor; }
    const make = factories[id];
    return make ? make(deps) : createProvider(id, deps);
  }

  function entrada() {
    const k = chaveAtual();
    if (atual && atual.key === k.key) return atual;
    if (atual) aposentar(atual);
    atual = { key: k.key, provider: criar(k), refs: 0, retired: false };
    return atual;
  }

  /** Trocar o provedor não interrompe quem o usa: ele só é descartado quando a última execução o solta. */
  function aposentar(e) {
    e.retired = true;
    if (e.refs > 0) aposentados.add(e); else descartar(e.provider);
  }

  /** O provedor da configuração de agora; lança se não der para criá-lo (quem executa transforma isso em "Falhou"). */
  function current() { return entrada().provider; }

  /** Empréstimo para uma execução: o provedor fica vivo até `release()` mesmo que a configuração mude. */
  function acquire() {
    const e = entrada();
    e.refs += 1;
    let solto = false;
    return {
      provider: e.provider,
      release() {
        if (solto) return;
        solto = true;
        e.refs -= 1;
        if (e.retired && e.refs === 0 && aposentados.delete(e)) descartar(e.provider);
      },
    };
  }

  /** Modelos do provedor atual, só { id, name }. Qualquer erro vira lista vazia (a tela só perde as sugestões). */
  async function listModels() {
    try {
      const lista = await current().listModels();
      ultimoErro = null;
      return (Array.isArray(lista) ? lista : []).filter((m) => m && m.id).map((m) => ({ id: String(m.id), name: String(m.name || m.id) }));
    } catch (e) {
      const msg = e && e.message ? String(e.message).split(/\r?\n/)[0].slice(0, 200) : 'erro';
      if (msg !== ultimoErro) say(`lista de modelos indisponível: ${msg}`);
      ultimoErro = msg;
      return [];
    }
  }

  function dispose() {
    const a = atual;
    atual = null;
    if (a) descartar(a.provider);
    for (const e of aposentados) descartar(e.provider);
    aposentados.clear();
  }

  return { current, acquire, listModels, dispose };
}

/** Pasta do código da fase, se existir e for uma pasta; senão undefined (a CLI usa uma pasta temporária vazia). */
function cwdDoCodigo(getRoot, fs = require('node:fs')) {
  try {
    const r = getRoot();
    return r && fs.statSync(r).isDirectory() ? r : undefined;
  } catch (e) { return undefined; }
}

module.exports = { createProviderRegistry, cwdDoCodigo };
