'use strict';
// Ponte mínima entre a tela (sandbox, sem Node) e o processo principal.
// Um canal em cada sentido; a tela nunca vê o objeto `event` do IPC.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aidlc', {
  post(msg) {
    ipcRenderer.send('aidlc:post', msg);
  },
  onMessage(cb) {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('aidlc:message', (_event, msg) => cb(msg));
  },
});
