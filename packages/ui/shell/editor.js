'use strict';
// Janela do editor. O Monaco vem de app://ui/monaco (loader AMD) e o MonacoEnvironment NÃO é definido (Ruling P8): o worker
// padrão é um blob: que faz importScripts do editor.worker em app://.
// Textos em pt-BR: o Monaco 0.58 traz vs/nls/lang/pt-br.js como script comum (define _VSCODE_NLS_MESSAGES), não como módulo AMD.
// Por isso editor.html o carrega por <script> antes do loader; o plugin 'vs/nls' do loader (availableLanguages) esperaria um
// define() que esse arquivo não faz, e o require do editor.main nunca terminaria.
//
// Task 6: documento editável (faixa da trava, Publicar nova versão, Liberar trava, Ctrl/Cmd+S pelo próprio Monaco, Ruling P12) e
// conflito (diff: versão atual à esquerda, só leitura; edição da pessoa à direita, editável). O docId nunca sai daqui: o principal
// o conhece pelo registro de páginas (Ruling P11).
(function () {
  var aidlc = window.aidlc;
  function tema() { return 'vs'; } // tema único claro (PACO)

  var area = document.getElementById('editor');
  var areaDiff = document.getElementById('diff');
  var barra = document.getElementById('barra');
  var avisoTrava = document.getElementById('aviso-trava');
  var btnPublicar = document.getElementById('btn-publicar');
  var btnLiberar = document.getElementById('btn-liberar');
  var editor = null;
  var diff = null;
  var editavel = false;
  var inicial = '';
  var sujo = false;

  window.require.config({
    paths: { vs: '../monaco/vs' },
  });

  function hhmm(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  function textoAtual() {
    if (diff) return diff.getModifiedEditor().getValue();
    return editor ? editor.getValue() : '';
  }

  function avisarSujo(valor) {
    if (valor === sujo) return;
    sujo = valor;
    aidlc.post({ type: 'host', command: 'docDirty', dirty: sujo });
  }

  function publicar() {
    if (!editavel) return;
    aidlc.post({ type: 'host', command: 'docPublish', content: textoAtual() });
  }

  function liberar() {
    if (!editavel) return;
    aidlc.post({ type: 'host', command: 'docRelease', dirty: sujo });
  }

  btnPublicar.addEventListener('click', publicar);
  btnLiberar.addEventListener('click', liberar);

  function ligarAtalho(monaco, ed) {
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, publicar);
  }

  function mostrar(monaco, doc) {
    // Texto digitado nunca é substituído por uma mensagem nova: o principal já filtra, e aqui é a segunda trava.
    if (editavel && (sujo || diff)) return;
    if (document.title !== doc.title) document.title = String(doc.title || 'Documento');
    editavel = doc.readOnly === false;
    btnPublicar.hidden = !editavel;
    btnLiberar.hidden = !editavel;
    if (editavel) {
      avisoTrava.textContent = 'Trava sua até ' + (doc.lock ? hhmm(doc.lock.expiresAt) : '');
      barra.hidden = false;
    } else if (doc.lock && doc.lock.memberName) {
      avisoTrava.textContent = 'Trava de ' + doc.lock.memberName + ' até ' + hhmm(doc.lock.expiresAt);
      barra.hidden = false;
    } else {
      barra.hidden = true;
    }
    var anterior = editor ? editor.getModel() : null;
    inicial = String(doc.content == null ? '' : doc.content);
    var modelo = monaco.editor.createModel(inicial, doc.language || 'markdown');
    if (!editor) {
      editor = monaco.editor.create(area, {
        model: modelo,
        theme: tema(),
        readOnly: !editavel,
        automaticLayout: true,
        wordWrap: 'on',
        minimap: { enabled: false },
        ariaLabel: String(doc.title || 'Documento'),
      });
      ligarAtalho(monaco, editor);
      editor.onDidChangeCursorSelection(() => { const text=editor?.getModel()?.getValueInRange(editor.getSelection()) || ''; aidlc.post({type:'host',command:'docSelection',text:text.slice(0,61440)}); });
      editor.onDidChangeModelContent(function () { if (editavel) avisarSujo(editor.getValue() !== inicial); });
    } else {
      editor.updateOptions({ readOnly: !editavel });
      editor.setModel(modelo);
    }
    if (anterior) anterior.dispose();
  }

  // Conflito: o texto da pessoa continua à direita (o do editor aberto, que pode ser mais novo que `c.mine`).
  function conflito(monaco, c) {
    if (!editavel) return;
    var atual = String(c.theirs == null ? '' : c.theirs);
    avisoTrava.textContent = String(c.message || 'O artefato mudou.') + ' Versão atual à esquerda; sua edição, à direita.';
    barra.hidden = false;
    if (c.title && document.title !== c.title) document.title = String(c.title);
    if (diff) {
      diff.getModel().original.setValue(atual); // a edição da pessoa (lado direito) não é tocada
      return;
    }
    var minha = editor ? editor.getValue() : String(c.mine == null ? '' : c.mine);
    var original = monaco.editor.createModel(atual, 'markdown');
    var modificado = monaco.editor.createModel(minha, 'markdown');
    diff = monaco.editor.createDiffEditor(areaDiff, {
      theme: tema(),
      automaticLayout: true,
      originalEditable: false,
      readOnly: false,
      renderSideBySide: true,
      wordWrap: 'on',
      minimap: { enabled: false },
      ariaLabel: 'Versão atual e sua edição',
    });
    diff.setModel({ original: original, modified: modificado });
    diff.getOriginalEditor().updateOptions({ readOnly: true });
    diff.getModifiedEditor().updateOptions({ readOnly: false });
    ligarAtalho(monaco, diff.getModifiedEditor());
    ligarAtalho(monaco, diff.getOriginalEditor());
    area.hidden = true;
    areaDiff.hidden = false;
    if (editor) {
      var m = editor.getModel();
      editor.dispose();
      editor = null;
      if (m) m.dispose();
    }
    avisarSujo(true); // o texto só existe aqui até ser publicado: fechar tem de perguntar
  }

  window.require(['vs/editor/editor.main'], function () {
    var monaco = window.monaco;
    aidlc.onMessage(function (m) {
      if (!m) return;
      if (m.type === 'doc') mostrar(monaco, m);
      else if (m.type === 'conflict') conflito(monaco, m);
      else if (m.type === 'doc.insert' && editavel && editor && typeof m.text === 'string') {
        editor.executeEdits('conversa', [{ range: editor.getSelection(), text: m.text, forceMoveMarkers: true }]);
        editor.focus();
      }
    });
    aidlc.post({ type: 'host', command: 'docReady' });
  });
})();
