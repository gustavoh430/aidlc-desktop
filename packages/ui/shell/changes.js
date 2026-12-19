'use strict';
// Janela "Mudanças de código": lista de arquivos à esquerda e Monaco diff (antes ↔ depois) só leitura à direita.
// Mesmo carregamento do Monaco e do pt-br do editor.js (Rulings P7/P8). O payload só chega depois de `changesReady`.
(function () {
  var aidlc = window.aidlc;
  var claro = window.matchMedia('(prefers-color-scheme: light)');
  function tema() { return claro.matches ? 'vs' : 'vs-dark'; }

  var lista = document.getElementById('arquivos');
  var area = document.getElementById('diff');
  var diff = null;
  var modelos = [];

  window.require.config({ paths: { vs: '../monaco/vs' } });

  var LINGUAS = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', json: 'json', java: 'java', md: 'markdown', py: 'python', html: 'html', css: 'css', xml: 'xml', yml: 'yaml', yaml: 'yaml', sql: 'sql', kt: 'kotlin', go: 'go', cs: 'csharp', sh: 'shell' };
  function linguagem(p) {
    var m = /\.([A-Za-z0-9]+)$/.exec(String(p || ''));
    return (m && LINGUAS[m[1].toLowerCase()]) || 'plaintext';
  }

  function mostrarArquivo(monaco, f) {
    var lg = linguagem(f.path || f.label);
    var antes = monaco.editor.createModel(String(f.before == null ? '' : f.before), lg);
    var depois = monaco.editor.createModel(String(f.after == null ? '' : f.after), lg);
    if (!diff) {
      diff = monaco.editor.createDiffEditor(area, {
        theme: tema(), automaticLayout: true, readOnly: true, originalEditable: false,
        renderSideBySide: true, wordWrap: 'on', minimap: { enabled: false }, ariaLabel: 'Mudanças do arquivo selecionado',
      });
    }
    diff.setModel({ original: antes, modified: depois });
    modelos.forEach(function (m) { m.dispose(); });
    modelos = [antes, depois];
  }

  function montar(monaco, c) {
    if (typeof c.title === 'string') document.title = c.title;
    var arquivos = Array.isArray(c.files) ? c.files : [];
    var botoes = [];
    lista.textContent = '';
    arquivos.forEach(function (f, i) {
      var b = document.createElement('button');
      b.type = 'button';
      var nome = document.createElement('span');
      nome.className = 'nome';
      nome.textContent = String(f.label || f.path || '');
      var acao = document.createElement('span');
      acao.className = 'acao';
      acao.textContent = String(f.action || '');
      b.appendChild(nome);
      b.appendChild(acao);
      b.addEventListener('click', function () {
        botoes.forEach(function (x) { x.removeAttribute('aria-current'); });
        b.setAttribute('aria-current', 'true');
        mostrarArquivo(monaco, f);
      });
      botoes.push(b);
      lista.appendChild(b);
      if (i === 0) b.click();
    });
  }

  window.require(['vs/editor/editor.main'], function () {
    var monaco = window.monaco;
    claro.addEventListener('change', function () { monaco.editor.setTheme(tema()); });
    aidlc.onMessage(function (m) {
      if (m && m.type === 'changes') montar(monaco, m);
    });
    aidlc.post({ type: 'host', command: 'changesReady' });
  });
})();
