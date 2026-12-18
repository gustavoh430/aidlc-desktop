'use strict';
// Janela do editor (Task 5: só leitura). O Monaco vem de app://ui/monaco (loader AMD) e o MonacoEnvironment
// NÃO é definido (Ruling P8): o worker padrão é um blob: que faz importScripts do editor.worker em app://.
// Textos em pt-BR: o Monaco 0.58 traz vs/nls/lang/pt-br.js como script comum (define _VSCODE_NLS_MESSAGES), não como módulo AMD.
// Por isso editor.html o carrega por <script> antes do loader; o plugin 'vs/nls' do loader (availableLanguages) esperaria um
// define() que esse arquivo não faz, e o require do editor.main nunca terminaria.
(function () {
  var aidlc = window.aidlc;
  var area = document.getElementById('editor');
  var barra = document.getElementById('barra');
  var avisoTrava = document.getElementById('aviso-trava');
  var editor = null;

  window.require.config({
    paths: { vs: '../monaco/vs' },
    
  });

  function hhmm(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  function mostrar(monaco, doc) {
    if (document.title !== doc.title) document.title = String(doc.title || 'Documento');
    if (doc.lock && doc.lock.memberName) {
      avisoTrava.textContent = 'Trava de ' + doc.lock.memberName + ' até ' + hhmm(doc.lock.expiresAt);
      barra.hidden = false;
    } else {
      barra.hidden = true;
    }
    var anterior = editor ? editor.getModel() : null;
    var modelo = monaco.editor.createModel(String(doc.content == null ? '' : doc.content), doc.language || 'markdown');
    if (!editor) {
      editor = monaco.editor.create(area, {
        model: modelo,
        theme: 'vs-dark',
        readOnly: true, // Task 6 acrescenta a edição; aqui o documento só é lido
        automaticLayout: true,
        wordWrap: 'on',
        minimap: { enabled: false },
        ariaLabel: String(doc.title || 'Documento'),
      });
    } else {
      editor.setModel(modelo);
    }
    if (anterior) anterior.dispose();
  }

  window.require(['vs/editor/editor.main'], function () {
    var monaco = window.monaco;
    aidlc.onMessage(function (m) {
      if (m && m.type === 'doc') mostrar(monaco, m);
    });
    aidlc.post({ type: 'host', command: 'docReady' });
  });
})();
