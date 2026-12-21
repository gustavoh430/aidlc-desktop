'use strict';
// Log: seletor de canal e linhas montadas com textContent (as últimas 2000).
// Incremento 12: montável ({ root, api, layer }); na bancada é o painel inferior e a marcação é criada aqui.
window.AidlcScreens = window.AidlcScreens || {};
window.AidlcScreens.log = function mountLog(o) {
  var root = o.root;
  var api = o.api;
  var MAX = 2000;
  var CANAIS = [['app', 'Aplicativo'], ['git', 'Git'], ['execucao', 'Execução'], ['teams', 'Teams'], ['todos', 'Todos']];
  var canal = root.querySelector('#canal');
  var linhas = root.querySelector('#linhas');
  if (!canal) {
    var barra = document.createElement('header');
    barra.className = 'barra';
    var rot = document.createElement('label');
    rot.htmlFor = 'canal';
    rot.textContent = 'Canal';
    canal = document.createElement('select');
    canal.id = 'canal';
    CANAIS.forEach(function (c) { var op = document.createElement('option'); op.value = c[0]; op.textContent = c[1]; canal.appendChild(op); });
    barra.append(rot, canal);
    linhas = document.createElement('pre');
    linhas.id = 'linhas';
    linhas.className = 'linhas';
    linhas.tabIndex = 0;
    root.append(barra, linhas);
  }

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

  api.onMessage(function (m) {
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
    api.postMessage({ type: 'host', command: 'logChannel', channel: canal.value });
  });
  api.postMessage({ type: 'host', command: 'logReady' });
};
