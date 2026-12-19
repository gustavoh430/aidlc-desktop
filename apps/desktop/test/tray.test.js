'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTray } = require('../src/tray');

function fake(opts = {}) {
  const log = { menus: [], tooltips: [], notifications: [], clicks: {}, images: [], disposed: 0, templates: [] };
  class Tray {
    constructor(img) { log.tray = this; this.img = img; this.handlers = {}; }
    setToolTip(t) { log.tooltips.push(t); }
    setContextMenu(m) { log.menus.push(m); }
    on(ev, fn) { this.handlers[ev] = fn; }
    destroy() { log.disposed += 1; }
  }
  const Menu = { buildFromTemplate: (t) => t };
  const nativeImage = { createFromPath: (p) => { const img = { p, setTemplateImage(v) { this.tpl = v; log.templates.push(v); } }; log.images.push(p); return img; } };
  class Notification {
    static isSupported() { return opts.supported !== false; }
    constructor(o) { this.o = o; this.handlers = {}; log.notifications.push(this); }
    on(ev, fn) { this.handlers[ev] = fn; }
    show() { this.shown = true; }
  }
  const calls = { open: 0, demand: [], quit: 0 };
  const tray = createTray({
    Tray, Menu, nativeImage, Notification, iconDir: '/i', platform: opts.platform || 'win32',
    onOpen: () => { calls.open += 1; }, onDemand: (id) => calls.demand.push(id), onQuit: () => { calls.quit += 1; },
    enabled: opts.enabled,
  });
  return { log, calls, tray };
}
const vez = (n, o = {}) => ({ demandId: `dm-${n}`, demandKey: `PIX-${n}`, phaseName: `Fase ${n}`, kind: 'execute', mine: true, ...o });
const ultimo = (f) => f.log.menus[f.log.menus.length - 1];

test('tray: sem vezes, "Nada esperando por você" desabilitado; Abrir e Sair chamam as portas', () => {
  const f = fake();
  f.tray.update([]);
  assert.equal(f.log.tooltips.at(-1), 'AI-DLC Workbench');
  const m = ultimo(f);
  assert.equal(m[0].label, 'Abrir o AI-DLC Workbench');
  const sua = m.find((i) => i.label === 'Sua vez');
  assert.deepEqual(sua.submenu.map((i) => [i.label, i.enabled]), [['Nada esperando por você', false]]);
  assert.equal(m.filter((i) => i.type === 'separator').length, 1);
  assert.equal(m.at(-1).label, 'Sair');
  m[0].click(); m.at(-1).click();
  assert.deepEqual([f.calls.open, f.calls.quit], [1, 1]);
});

test('tray: com vezes, um item por vez minha (até 10), com a chave, a fase e o verbo; tooltip com a contagem', () => {
  const f = fake();
  f.tray.update([vez(1), vez(2, { kind: 'approve' }), vez(3, { mine: false })]);
  const sub = ultimo(f).find((i) => i.label === 'Sua vez').submenu;
  assert.deepEqual(sub.map((i) => i.label), ['PIX-1 · Fase 1 (executar)', 'PIX-2 · Fase 2 (revisar)']);
  sub[1].click();
  assert.deepEqual(f.calls.demand, ['dm-2']);
  assert.equal(f.log.tooltips.at(-1), 'AI-DLC Workbench · Sua vez em 2 fases');
  f.tray.update([vez(1)]);
  assert.equal(f.log.tooltips.at(-1), 'AI-DLC Workbench · Sua vez em 1 fase');
  f.tray.update(Array.from({ length: 14 }, (_, i) => vez(i)));
  assert.equal(ultimo(f).find((i) => i.label === 'Sua vez').submenu.length, 10);
  assert.equal(f.log.tooltips.at(-1), 'AI-DLC Workbench · Sua vez em 14 fases');
});

test('tray: ícones por plataforma (macOS: Template; Windows: colorido) e clique no ícone só abre no Windows', () => {
  const w = fake({ platform: 'win32' });
  assert.deepEqual(w.log.images, [path.join('/i', 'tray.png')]);
  w.log.tray.handlers.click();
  assert.equal(w.calls.open, 1);
  const m = fake({ platform: 'darwin' });
  assert.deepEqual(m.log.images, [path.join('/i', 'trayTemplate.png')]);
  assert.deepEqual(m.log.templates, [true]);
  assert.equal(m.log.tray.handlers.click, undefined);
});

test('tray: notify mostra uma Notification por item; o clique chama onDemand; o resumo não tem demandId', () => {
  const f = fake();
  f.tray.notify([{ title: 'Sua vez · PIX-1', body: 'Fase 1: executar', demandId: 'dm-1' }, { title: 'Sua vez em mais 2 fases', body: 'Abra o AI-DLC Workbench para ver.' }]);
  assert.equal(f.log.notifications.length, 2);
  assert.ok(f.log.notifications.every((n) => n.shown));
  assert.deepEqual(f.log.notifications[0].o, { title: 'Sua vez · PIX-1', body: 'Fase 1: executar' });
  f.log.notifications[0].handlers.click();
  assert.deepEqual(f.calls.demand, ['dm-1']);
  f.log.notifications[1].handlers.click();
  assert.deepEqual(f.calls.demand, ['dm-1']);
  assert.equal(f.calls.open, 1, 'o resumo só mostra a janela');
});

test('tray: sem suporte do sistema ou com notifyTurn desligado, notify não cria nada', () => {
  const a = fake({ supported: false });
  a.tray.notify([{ title: 't', body: 'b', demandId: 'x' }]);
  assert.equal(a.log.notifications.length, 0);
  let on = false;
  const b = fake({ enabled: () => on });
  b.tray.notify([{ title: 't', body: 'b', demandId: 'x' }]);
  assert.equal(b.log.notifications.length, 0);
  on = true;
  b.tray.notify([{ title: 't', body: 'b', demandId: 'x' }]);
  assert.equal(b.log.notifications.length, 1);
});

test('tray: dispose destrói o ícone e solta as notificações guardadas', () => {
  const f = fake();
  f.tray.notify([{ title: 't', body: 'b', demandId: 'x' }]);
  assert.equal(f.tray.pending(), 1);
  f.log.notifications[0].handlers.close();
  assert.equal(f.tray.pending(), 0);
  f.tray.notify([{ title: 't', body: 'b', demandId: 'x' }]);
  f.tray.dispose();
  assert.equal(f.log.disposed, 1);
  assert.equal(f.tray.pending(), 0);
});

test('main.js: o AppUserModelId é o appId do electron-builder.yml e o pacote leva assets/', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const yml = fs.readFileSync(path.join(__dirname, '..', 'electron-builder.yml'), 'utf8');
  const appId = /^appId:\s*(\S+)/m.exec(yml)[1];
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.ok(main.includes(`const APP_ID = '${appId}'`));
  assert.match(main, /setAppUserModelId\(APP_ID\)/);
  assert.match(yml, /^\s+- assets\/\*\*\/\*$/m);
});
