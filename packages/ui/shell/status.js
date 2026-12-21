'use strict';
// Barra de status: mostra o texto vindo do principal. Monta tudo com textContent; nenhum HTML é interpretado.
// Incremento 12: montável ({ root, api, layer }); se a marcação não existir em `root` (bancada), ela é criada.
window.AidlcScreens = window.AidlcScreens || {};
window.AidlcScreens.status = function mountStatus(o) {
  var root = o.root;
  var api = o.api;
  function el(tag, id, cls) {
    var e = root.querySelector('#' + id);
    if (e) return e;
    e = document.createElement(tag);
    e.id = id;
    if (cls) e.className = cls;
    return e;
  }
  var novo = !root.querySelector('#status');
  var texto = el('span', 'status', 'status-texto');
  var btnAcao = el('button', 'btn-acao', 'link status-acao');
  var pasta = el('span', 'pasta', 'status-pasta');
  var btnOutra = el('button', 'btn-outra', 'link');
  var btnLog = el('button', 'btn-log', 'link');
  var btnPrefs = el('button', 'btn-prefs', 'link');
  var btnPasta = el('button', 'btn-pasta', 'link');
  if (novo) {
    texto.setAttribute('role', 'status');
    [btnAcao, btnOutra, btnLog, btnPrefs, btnPasta].forEach(function (b) { b.type = 'button'; });
    btnAcao.hidden = true;
    pasta.hidden = true;
    var acoes = document.createElement('span');
    acoes.className = 'status-acoes';
    acoes.append(btnLog, btnPrefs, btnPasta);
    root.append(texto, btnAcao, pasta, acoes);
  }

  var aviso = document.createElement('span');
  aviso.textContent = 'pasta não encontrada';
  btnOutra.textContent = 'Escolher outra';
  pasta.append(aviso, btnOutra);

  function cmd(command) { return function () { api.postMessage({ type: 'host', command: command }); }; }
  btnLog.textContent = 'Log';
  btnPrefs.textContent = 'Configurações';
  btnPasta.textContent = 'Pasta…';
  btnLog.addEventListener('click', o.onLog || cmd('openLog'));
  btnPrefs.addEventListener('click', cmd('openPrefs'));
  btnPasta.addEventListener('click', cmd('chooseFolder'));
  btnOutra.addEventListener('click', cmd('chooseFolder'));
  texto.addEventListener('click', cmd('sync')); // clicar no texto sincroniza com o repositório
  btnAcao.addEventListener('click', cmd('noticeAction')); // a URL fica guardada no principal (R4)

  api.onMessage(function (m) {
    if (m && m.type === 'statusAction') {
      var label = typeof m.label === 'string' ? m.label : '';
      btnAcao.textContent = label;
      btnAcao.hidden = !label;
      return;
    }
    if (!m || m.type !== 'status') return;
    texto.textContent = typeof m.text === 'string' ? m.text : '';
    texto.title = typeof m.tooltip === 'string' ? m.tooltip : '';
    pasta.hidden = !m.folderMissing;
  });
  api.postMessage({ type: 'host', command: 'statusReady' });
};
