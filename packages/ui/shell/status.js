'use strict';
// Barra de status: mostra o texto vindo do principal. Monta tudo com textContent; nenhum HTML é interpretado.
(function () {
  var aidlc = window.aidlc;
  var texto = document.getElementById('status');
  var pasta = document.getElementById('pasta');
  var btnOutra = document.getElementById('btn-outra');

  var aviso = document.createElement('span');
  aviso.textContent = 'pasta não encontrada';
  btnOutra.textContent = 'Escolher outra';
  pasta.append(aviso, btnOutra);

  function cmd(command) { return function () { aidlc.post({ type: 'host', command: command }); }; }
  document.getElementById('btn-log').textContent = 'Log';
  document.getElementById('btn-prefs').textContent = 'Configurações';
  document.getElementById('btn-pasta').textContent = 'Pasta…';
  document.getElementById('btn-log').addEventListener('click', cmd('openLog'));
  document.getElementById('btn-prefs').addEventListener('click', cmd('openPrefs'));
  document.getElementById('btn-pasta').addEventListener('click', cmd('chooseFolder'));
  btnOutra.addEventListener('click', cmd('chooseFolder'));
  texto.addEventListener('click', cmd('sync')); // clicar no texto sincroniza com o repositório
  var btnAcao = document.getElementById('btn-acao');
  btnAcao.addEventListener('click', cmd('noticeAction')); // a URL fica guardada no principal (R4)

  aidlc.onMessage(function (m) {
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
  aidlc.post({ type: 'host', command: 'statusReady' });
})();
