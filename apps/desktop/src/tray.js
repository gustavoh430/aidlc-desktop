'use strict';
// Ícone na bandeja (Windows) / barra de menus (macOS) e as notificações "Sua vez". Cola Electron: tudo entra por injeção, para testar com um Electron falso.
const path = require('node:path');

const MAX_ITENS = 10;
const NOME = 'AI-DLC Workbench';

function createTray({ Tray, Menu, nativeImage, Notification, iconDir, platform, onOpen, onDemand, onQuit, enabled = () => true }) {
  // macOS: ícone monocromático "Template" (o sistema pinta conforme o tema); os demais usam o colorido. O @2x vem pelo nome.
  const mac = platform === 'darwin';
  const img = nativeImage.createFromPath(path.join(iconDir, mac ? 'trayTemplate.png' : 'tray.png'));
  if (mac && img.setTemplateImage) img.setTemplateImage(true);
  const tray = new Tray(img);
  // Cada Notification fica guardada até `click` ou `close`: sem referência, o coletor de lixo perde o clique.
  const abertas = new Set();

  function update(turns) {
    const minhas = (Array.isArray(turns) ? turns : []).filter((t) => t && t.mine);
    const itens = minhas.slice(0, MAX_ITENS).map((t) => ({
      label: `${t.demandKey} · ${t.phaseName} (${t.kind === 'approve' ? 'revisar' : 'executar'})`,
      click: () => onDemand(t.demandId),
    }));
    tray.setToolTip(minhas.length ? `${NOME} · Sua vez em ${minhas.length} ${minhas.length === 1 ? 'fase' : 'fases'}` : NOME);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: `Abrir o ${NOME}`, click: () => onOpen() },
      { label: 'Sua vez', submenu: itens.length ? itens : [{ label: 'Nada esperando por você', enabled: false }] },
      { type: 'separator' },
      { label: 'Sair', click: () => onQuit() },
    ]));
  }

  function notify(items) {
    if (!enabled() || !Notification.isSupported()) return;
    for (const it of items || []) {
      const n = new Notification({ title: it.title, body: it.body });
      abertas.add(n);
      n.on('click', () => { abertas.delete(n); if (it.demandId) onDemand(it.demandId); else onOpen(); });
      n.on('close', () => { abertas.delete(n); });
      n.show();
    }
  }

  if (!mac) tray.on('click', () => onOpen()); // no macOS o clique abre o menu
  update([]);

  return {
    update, notify,
    pending: () => abertas.size,
    dispose() { abertas.clear(); try { tray.destroy(); } catch (e) { /* já destruído */ } },
  };
}

module.exports = { createTray };
