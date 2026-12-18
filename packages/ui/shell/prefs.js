'use strict';
// Configurações: um campo por chave do SETTINGS; cada campo salva ao mudar. Só textContent e nós de DOM.
(function () {
  var aidlc = window.aidlc;
  var campos = document.getElementById('campos');
  var problemasEl = document.getElementById('problemas');
  var pastaEl = document.getElementById('pasta');
  var avisoEl = document.getElementById('aviso');
  var schema = {};
  var problemas = [];
  var erros = {};

  document.getElementById('btn-escolher').textContent = 'Escolher…';
  document.getElementById('btn-escolher').addEventListener('click', function () {
    aidlc.post({ type: 'host', command: 'chooseFolder' });
  });

  function salvar(key, value) { aidlc.post({ type: 'host', command: 'prefsSave', key: key, value: value }); }

  function entrada(key, s, valor) {
    var el;
    if (s.type === 'boolean') {
      el = document.createElement('input');
      el.type = 'checkbox';
      el.checked = valor === true;
      el.addEventListener('change', function () { salvar(key, el.checked); });
    } else if (s.type === 'enum') {
      el = document.createElement('select');
      s.values.forEach(function (v) {
        var o = document.createElement('option');
        o.value = v;
        o.textContent = v;
        el.appendChild(o);
      });
      el.value = valor;
      el.addEventListener('change', function () { salvar(key, el.value); });
    } else if (s.type === 'integer') {
      el = document.createElement('input');
      el.type = 'number';
      el.min = s.min;
      el.max = s.max;
      el.step = 1;
      el.value = String(valor);
      el.addEventListener('change', function () {
        var t = String(el.value).trim();
        salvar(key, t === '' ? null : Number(t));
      });
    } else {
      el = document.createElement('input');
      el.type = 'text';
      el.value = String(valor);
      el.addEventListener('change', function () { salvar(key, el.value); });
    }
    el.id = 'campo-' + key;
    el.dataset.key = key;
    return el;
  }

  function montarProblemas() {
    problemasEl.replaceChildren.apply(problemasEl, problemas.map(function (p) {
      var li = document.createElement('p');
      li.textContent = p;
      return li;
    }));
  }

  function montar(m) {
    schema = m.schema || {};
    problemas = Array.isArray(m.problems) ? m.problems.slice() : [];
    avisoEl.textContent = 'Estas opções passam a valer quando a execução das fases chegar ao app.';
    montarProblemas();
    erros = {};
    var linhas = Object.keys(schema).map(function (key) {
      var s = schema[key];
      var linha = document.createElement('div');
      linha.className = 'campo';
      var rotulo = document.createElement('label');
      rotulo.htmlFor = 'campo-' + key;
      rotulo.textContent = s.label;
      var ent = entrada(key, s, m.values ? m.values[key] : s.default);
      var desc = document.createElement('p');
      desc.className = 'muted small';
      desc.textContent = s.description;
      var erro = document.createElement('span');
      erro.className = 'erro';
      erro.setAttribute('role', 'alert');
      erros[key] = erro;
      linha.append(rotulo, ent, desc, erro);
      return linha;
    });
    campos.replaceChildren.apply(campos, linhas);
    mostrarPasta(m.folder);
  }

  function mostrarPasta(f) {
    pastaEl.textContent = f && f.path ? f.path + (f.exists === false ? ' (pasta não encontrada)' : '') : 'Nenhuma pasta escolhida.';
  }

  aidlc.onMessage(function (m) {
    if (!m) return;
    if (m.type === 'prefs') montar(m);
    else if (m.type === 'prefs.saved' && erros[m.key]) {
      erros[m.key].textContent = m.error ? String(m.error) : '';
      if (!m.error && schema[m.key]) {
        var prefixo = schema[m.key].label + ':';
        problemas = problemas.filter(function (p) { return p.indexOf(prefixo) !== 0; });
        montarProblemas();
      }
    }
  });
  aidlc.post({ type: 'host', command: 'prefsReady' });
})();
