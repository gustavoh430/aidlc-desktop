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

  function salvar(key, value) {
    aidlc.post({ type: 'host', command: 'prefsSave', key: key, value: value });
    if (key === 'provider') aidlc.post({ type: 'host', command: 'listModels' });
  }

  // Sugestões do campo "model": só a mensagem { type: 'models' } preenche esta lista.
  var modelosEl = document.createElement('datalist');
  modelosEl.id = 'modelos';
  function montarModelos(lista) {
    var itens = (Array.isArray(lista) ? lista : []).map(function (it) {
      var o = document.createElement('option');
      o.value = String(it && it.id);
      o.textContent = String(it && it.name ? it.name : it && it.id);
      return o;
    });
    modelosEl.replaceChildren.apply(modelosEl, itens);
  }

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
      if (key === 'model') el.setAttribute('list', modelosEl.id);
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
    avisoEl.textContent = 'As opções valem para as próximas execuções de fase; trocar o provedor também atualiza a lista de modelos.';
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
      if (key === 'model') linha.append(modelosEl);
      return linha;
    });
    campos.replaceChildren.apply(campos, linhas);
    mostrarPasta(m.folder);
    aidlc.post({ type: 'host', command: 'listModels' });
  }

  function mostrarPasta(f) {
    pastaEl.textContent = f && f.path ? f.path + (f.exists === false ? ' (pasta não encontrada)' : '') : 'Nenhuma pasta escolhida.';
  }

  // Conta do GitHub: a página só recebe { configured, persistent, login, pending?, error? }, nunca o token.
  var contaEl = document.getElementById('conta');
  var contaCorpo = document.getElementById('conta-corpo');

  function texto(tag, id, txt, cls) {
    var e = document.createElement(tag);
    if (id) e.id = id;
    e.textContent = txt;
    if (cls) e.className = cls;
    return e;
  }

  function botao(id, rotulo, comando, tipo) {
    var b = texto('button', id, rotulo, 'btn ' + (tipo || 'secondary'));
    b.type = 'button';
    b.addEventListener('click', function () { aidlc.post({ type: 'host', command: comando }); });
    return b;
  }

  function montarConta(m) {
    var itens = [];
    if (m.pending) {
      itens.push(texto('p', null, 'Digite este código no GitHub:', 'muted'));
      itens.push(texto('p', 'conta-codigo', String(m.pending.userCode), 'codigo mono'));
      var acoes = document.createElement('div');
      acoes.className = 'conta-acoes';
      acoes.append(botao('btn-copiar-codigo', 'Copiar código', 'githubCopyCode'), botao('btn-abrir-github', 'Abrir github.com/login/device', 'githubOpen', 'dark'));
      itens.push(acoes);
      itens.push(texto('p', 'conta-aguardando', 'Aguardando a confirmação no GitHub…', 'muted'));
      itens.push(botao('btn-cancelar-login', 'Cancelar', 'githubCancel', 'ghost'));
    } else if (m.login) {
      itens.push(texto('p', 'conta-estado', 'Conectado como @' + m.login));
      itens.push(botao('btn-sair-github', 'Sair', 'githubLogout'));
    } else if (m.configured) {
      itens.push(texto('p', 'conta-estado', 'Você não entrou no GitHub. O app usa as credenciais Git da máquina.', 'muted'));
      itens.push(botao('btn-entrar-github', 'Entrar com o GitHub', 'githubLogin', 'dark'));
    }
    if (m.error) itens.push(texto('p', 'conta-erro', String(m.error), 'erro'));
    if (m.configured && m.persistent === false) itens.push(texto('p', 'conta-cofre', 'O login vale só até fechar o app (sem cofre do sistema)', 'muted small'));
    contaCorpo.replaceChildren.apply(contaCorpo, itens);
    if (m.focus) {
      if (contaEl.scrollIntoView) contaEl.scrollIntoView();
      if (contaEl.focus) contaEl.focus();
    }
  }

  aidlc.onMessage(function (m) {
    if (!m) return;
    if (m.type === 'account') montarConta(m);
    else if (m.type === 'prefs') montar(m);
    else if (m.type === 'models') montarModelos(m.models);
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
