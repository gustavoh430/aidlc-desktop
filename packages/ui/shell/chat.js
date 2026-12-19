'use strict';
// Conversa de discovery com o PO. Só textContent e nós de DOM; manda só chatReady, chatSend, chatComplete,
// chatReopen e chatGenerate (sem `action`: o principal decide a demanda e a fase pelo registro da janela).
(function () {
  var aidlc = window.aidlc;
  var TEXTO_MAX = 4000;
  var el = function (id) { return document.getElementById(id); };
  var lista = el('mensagens');
  var texto = el('texto');
  var btnEnviar = el('btn-enviar');
  var btnConcluir = el('btn-concluir');
  var btnGerar = el('btn-gerar');
  var btnReabrir = el('btn-reabrir');
  var ocupado = false;
  var atual = null;

  function comando(command, extra) {
    var m = { type: 'host', command: command };
    if (extra) Object.keys(extra).forEach(function (k) { m[k] = extra[k]; });
    aidlc.post(m);
  }

  function aplicarBotoes() {
    var v = atual || {};
    var aberta = v.status === 'open' && !v.readOnly;
    texto.disabled = ocupado || !aberta;
    btnEnviar.disabled = ocupado || !aberta;
    btnConcluir.hidden = v.status !== 'open';
    btnConcluir.disabled = ocupado || !v.canComplete;
    btnGerar.hidden = v.status !== 'complete';
    btnGerar.textContent = v.artifactTitle ? 'Gerar ' + v.artifactTitle : 'Gerar';
    btnGerar.disabled = ocupado || !!v.readOnly;
    btnReabrir.hidden = v.status !== 'complete';
    btnReabrir.disabled = ocupado || !!v.readOnly;
  }

  function enviar() {
    var t = String(texto.value || '').trim();
    if (!t || ocupado || !atual || atual.status !== 'open') return;
    if (t.length > TEXTO_MAX) { el('erro').textContent = 'A mensagem passa de ' + TEXTO_MAX + ' caracteres.'; return; }
    el('erro').textContent = '';
    texto.value = '';
    comando('chatSend', { text: t });
  }

  function desenhar(v) {
    atual = v;
    el('titulo').textContent = v.demandKey ? 'Conversa com o agente · ' + v.demandKey : 'Conversa com o agente';
    el('subtitulo').textContent = String(v.title || '');
    var nos = (Array.isArray(v.messages) ? v.messages : []).map(function (m) {
      var div = document.createElement('div');
      div.className = 'chat-msg ' + (m.role === 'po' ? 'po' : 'agente');
      var quem = document.createElement('strong');
      quem.textContent = m.role === 'po' ? 'Você' : 'Agente';
      var corpo = document.createElement('p');
      corpo.textContent = String(m.text || '');
      div.append(quem, corpo);
      return div;
    });
    lista.replaceChildren.apply(lista, nos);
    lista.scrollTop = lista.scrollHeight;
    el('resumo-secao').hidden = !v.summary;
    el('resumo').textContent = String(v.summary || '');
    el('erro').textContent = String(v.error || '');
    var estado = '';
    if (v.status === 'complete') estado = 'Conversa concluída. Gere o artefato a partir dela ou reabra para complementar.';
    else if (v.status === 'generated') estado = 'A fase já saiu da conversa: acompanhe o artefato no painel.';
    else if (v.status === 'unavailable') estado = 'Esta conversa não está disponível.';
    el('estado').textContent = estado;
    aplicarBotoes();
  }

  btnEnviar.addEventListener('click', enviar);
  texto.addEventListener('keydown', function (e) { if (e && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) enviar(); });
  btnConcluir.addEventListener('click', function () { if (!ocupado) comando('chatComplete'); });
  btnGerar.addEventListener('click', function () { if (!ocupado) comando('chatGenerate'); });
  btnReabrir.addEventListener('click', function () { if (!ocupado) comando('chatReopen'); });

  aidlc.onMessage(function (m) {
    if (!m) return;
    if (m.type === 'chat.busy') {
      ocupado = !!m.busy;
      el('estado').textContent = ocupado ? 'O agente está pensando na próxima pergunta…' : el('estado').textContent;
      aplicarBotoes();
    } else if (m.type === 'chat') {
      ocupado = false;
      desenhar(m.view || {});
    }
  });
  aidlc.post({ type: 'host', command: 'chatReady' });
})();
