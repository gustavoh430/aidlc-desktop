'use strict';
// Pausa para aprovação: continuar, refazer com nota ou parar. Só textContent e nós de DOM; manda só pauseReady e pauseDecide.
(function () {
  var aidlc = window.aidlc;
  var NOTA_MAX = 2000;
  var titulo = document.getElementById('titulo');
  var rotulo = document.getElementById('rotulo');
  var secao = document.getElementById('aplicados-secao');
  var lista = document.getElementById('aplicados');
  var nota = document.getElementById('nota');
  var erro = document.getElementById('erro');
  var botoes = ['btn-continuar', 'btn-refazer', 'btn-parar'].map(function (id) { return document.getElementById(id); });

  function ocupado(sim) { botoes.forEach(function (b) { b.disabled = sim; }); }

  function decidir(action) {
    var texto = String(nota.value || '').trim();
    if (action === 'redo' && !texto) {
      erro.textContent = 'Diga o que ajustar para refazer o passo.';
      return;
    }
    if (texto.length > NOTA_MAX) {
      erro.textContent = 'A nota passa de ' + NOTA_MAX + ' caracteres.';
      return;
    }
    erro.textContent = '';
    ocupado(true);
    aidlc.post({ type: 'host', command: 'pauseDecide', action: action, note: action === 'redo' ? texto : '' });
  }

  document.getElementById('btn-continuar').addEventListener('click', function () { decidir('continue'); });
  document.getElementById('btn-refazer').addEventListener('click', function () { decidir('redo'); });
  document.getElementById('btn-parar').addEventListener('click', function () { decidir('stop'); });

  aidlc.onMessage(function (m) {
    if (!m) return;
    if (m.type === 'pause') {
      titulo.textContent = 'Pausa em ' + String(m.name || 'passo');
      rotulo.textContent = String(m.label || '') + ' aguarda a sua aprovação para seguir.';
      var itens = (Array.isArray(m.applied) ? m.applied : []).map(function (p) {
        var li = document.createElement('li');
        li.textContent = String(p);
        return li;
      });
      lista.replaceChildren.apply(lista, itens);
      secao.hidden = itens.length === 0;
    } else if (m.type === 'pause.result' && m.ok === false) {
      erro.textContent = String(m.motivo || 'Não foi possível registrar a decisão.');
      ocupado(false);
    }
  });
  aidlc.post({ type: 'host', command: 'pauseReady' });
})();
