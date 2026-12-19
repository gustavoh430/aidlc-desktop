'use strict';
// Janela do Teams simulado: canal da squad e mensagens diretas, montados só com textContent.
(function () {
  var aidlc = window.aidlc;
  var canalTitulo = document.getElementById('canal-titulo');
  var canalLista = document.getElementById('canal-lista');
  var diretasLista = document.getElementById('diretas-lista');

  function hora(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '--:--';
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  function item(m, prefixo) {
    var li = document.createElement('li');
    li.className = 'teams-msg';
    var h = document.createElement('span');
    h.className = 'hora';
    h.textContent = hora(m.at) + ' ';
    var t = document.createElement('span');
    t.textContent = (prefixo ? prefixo + ' ' : '') + String(m.text);
    li.append(h, t);
    return li;
  }

  function vazio() {
    var li = document.createElement('li');
    li.className = 'teams-vazio';
    li.textContent = 'Nenhuma mensagem ainda.';
    return li;
  }

  function preencher(el, lista, prefixo) {
    var itens = Array.isArray(lista) ? lista.slice(0, 100).map(function (m) { return item(m, prefixo ? prefixo(m) : ''); }) : [];
    if (!itens.length) itens = [vazio()];
    el.replaceChildren.apply(el, itens);
  }

  aidlc.onMessage(function (m) {
    if (!m || m.type !== 'teams') return;
    canalTitulo.textContent = 'Canal ' + (typeof m.channel === 'string' && m.channel ? m.channel : '(sem canal)');
    preencher(canalLista, m.messages);
    preencher(diretasLista, m.direct, function (d) { return 'Para ' + String(d.to) + ':'; });
  });

  aidlc.post({ type: 'host', command: 'teamsReady' });
})();
