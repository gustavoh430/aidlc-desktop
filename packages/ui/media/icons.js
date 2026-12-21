/* Ícones de traço do PACO (incremento 11): 24×24, traço 1,65, pontas redondas, currentColor.
   Os do design system (media/paco/assets/icons) com os mesmos traços; os demais desenhados na mesma gramática.
   UMD: window.AidlcIcons no navegador, module.exports no Node (testes). */
(function (root) {
  'use strict';
  const CIR = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
  const RECT = (x, y, w, hh, r) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${hh - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(hh - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`;
  const ICONS = {
    // PACO (assets/icons): mesmos traços do design system
    agent: ['M8 11h.01M16 11h.01M9 16h6M12 3V1M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3ZM1 10v5M23 10v5'],
    pipeline: ['M8 3H3v5h5ZM21 16h-5v5h5ZM8 5h7a3 3 0 0 1 3 3v8M5 8v10h11'],
    send: ['m12 5 7 7M12 5l-7 7M12 5v15'],
    'sidebar-toggle': [RECT(3, 4, 18, 16, 3), 'M9.5 4v16'],
    // Novos no mesmo traço (bancada e chat)
    folder: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
    terminal: ['m4 17 6-6-6-6', 'M12 19h8'],
    paperclip: ['m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48'],
    'panel-bottom': [RECT(3, 3, 18, 18, 3), 'M3 15h18'],
    'panel-right': [RECT(3, 3, 18, 18, 3), 'M15 3v18'],
    stop: [RECT(6, 6, 12, 12, 2)],
    at: [CIR(12, 12, 4), 'M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8'],
    history: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5', 'M12 7v5l4 2'],
    hash: ['M4 9h16', 'M4 15h16', 'M10 3 8 21', 'M16 3l-2 18'],
    'more-horizontal': [CIR(12, 12, 1), CIR(19, 12, 1), CIR(5, 12, 1)],
    lock: [RECT(3, 11, 18, 11, 2), 'M7 11V7a5 5 0 0 1 10 0v4'],
    'lock-open': [RECT(3, 11, 18, 11, 2), 'M7 11V7a5 5 0 0 1 9.9-1'],
    check: ['M20 6 9 17l-5-5'],
    circle: [CIR(12, 12, 10)],
    'circle-play': [CIR(12, 12, 10), 'M10 8l6 4-6 4z'],
    'circle-check': [CIR(12, 12, 10), 'm9 12 2 2 4-4'],
    'circle-x': [CIR(12, 12, 10), 'm15 9-6 6', 'm9 9 6 6'],
    info: [CIR(12, 12, 10), 'M12 16v-4', 'M12 8h.01'],
    help: [CIR(12, 12, 10), 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3', 'M12 17h.01'],
    eye: ['M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0', CIR(12, 12, 3)],
    'skip-forward': ['M5 4l10 8-10 8z', 'M19 5v14'],
    'chevron-right': ['m9 18 6-6-6-6'],
    'chevron-left': ['m15 18-6-6 6-6'],
    'chevron-up': ['m18 15-6-6-6 6'],
    'chevron-down': ['m6 9 6 6 6-6'],
    x: ['M18 6 6 18', 'm6 6 12 12'],
    plus: ['M12 5v14M5 12h14'],
    play: ['M6 3l14 9-14 9z'],
    square: [RECT(3, 3, 18, 18, 2)],
    'triangle-alert': ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01'],
    grip: [CIR(9, 12, 1), CIR(9, 5, 1), CIR(9, 19, 1), CIR(15, 12, 1), CIR(15, 5, 1), CIR(15, 19, 1)],
    'external-link': ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
    store: ['m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7', 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8', 'M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4', 'M2 7h20', 'M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7'],
    settings: ['M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z', CIR(12, 12, 3)],
    workflow: [RECT(3, 3, 8, 8, 2), 'M7 11v4a2 2 0 0 0 2 2h4', RECT(13, 13, 8, 8, 2)],
    package: ['M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z', 'M12 22V12', 'm3.3 7 7.7 4.7a2 2 0 0 0 2 0L20.7 7', 'm7.5 4.27 9 5.15'],
    'message-square': ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'],
    pencil: ['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z', 'm15 5 4 4'],
    undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
    refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
    'git-branch': ['M6 3v12', CIR(18, 6, 3), CIR(6, 18, 3), 'M18 9a9 9 0 0 1-9 9'],
    'git-compare': [CIR(18, 18, 3), CIR(6, 6, 3), 'M13 6h3a2 2 0 0 1 2 2v7', 'M11 18H8a2 2 0 0 1-2-2V9'],
    'file-text': ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M10 9H8', 'M16 13H8', 'M16 17H8'],
    sparkles: ['M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z', 'M20 3v4', 'M22 5h-4'],
    bot: ['M12 8V4H8', RECT(4, 8, 16, 12, 2), 'M2 14h2', 'M20 14h2', 'M15 13v2', 'M9 13v2'],
    search: ['M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z'],
    users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', CIR(9, 7, 4), 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
    'arrow-right': ['M5 12h14m-5-5 5 5-5 5'],
    'arrow-left': ['m12 19-7-7 7-7', 'M19 12H5'],
    trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'],
    copy: [RECT(8, 8, 14, 14, 2), 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
    upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm17 8-5-5-5 5', 'M12 3v12'],
    activity: ['M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2'],
  };
  // Nomes herdados da v1 → ícone Lucide equivalente
  const ALIAS = { skip: 'skip-forward', chevron: 'chevron-right', up: 'chevron-up', down: 'chevron-down', back: 'chevron-left', warn: 'triangle-alert', ext: 'external-link', gear: 'settings', flow: 'workflow', box: 'package', chat: 'message-square', edit: 'pencil', sync: 'refresh', git: 'git-branch' };
  const STROKE = '1.65';
  const api = { ICONS, ALIAS, STROKE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AidlcIcons = api;
})(typeof window !== 'undefined' ? window : globalThis);
