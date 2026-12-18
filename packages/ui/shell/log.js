'use strict';
// Janela de log: seletor de canal e linhas montadas com textContent (as últimas 2000).
(function () {
  var aidlc = window.aidlc;
  var MAX = 2000;
  var canal = document.getElementById('canal');
  var linhas = document.getElementById('linhas');

  function hora(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '--:--:--';
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
  }

  function linha(l) {
    var el = document.createElement('span');
    el.className = 'linha';
    var h = document.createElement('span');
    h.className = 'hora';
    h.textContent = hora(l.at) + ' ';
    var c = document.createElement('span');
    c.className = 'canal';
    c.textContent = '[' + l.channel + '] ';
    var t = document.createElement('span');
    t.textContent = String(l.text);
    el.append(h, c, t);
    return el;
  }

  function noFim() { return linhas.scrollHeight - linhas.scrollTop - linhas.clientHeight < 40; }
  function descer() { linhas.scrollTop = linhas.scrollHeight; }

  aidlc.onMessage(function (m) {
    if (!m) return;
    if (m.type === 'log' && Array.isArray(m.lines)) {
      if (typeof m.channel === 'string') canal.value = m.channel;
      linhas.replaceChildren.apply(linhas, m.lines.slice(-MAX).map(linha));
      descer();
    } else if (m.type === 'log.line' && m.line) {
      var seguir = noFim();
      linhas.appendChild(linha(m.line));
      while (linhas.childElementCount > MAX) linhas.removeChild(linhas.firstChild);
      if (seguir) descer();
    }
  });

  canal.addEventListener('change', function () {
    aidlc.post({ type: 'host', command: 'logChannel', channel: canal.value });
  });
  aidlc.post({ type: 'host', command: 'logReady' });
})();
