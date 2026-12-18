'use strict';

const MIN = { width: 960, height: 600 };
const OVERLAP = 100;

function cruza(b, area) {
  const w = Math.min(b.x + b.width, area.x + area.width) - Math.max(b.x, area.x);
  const h = Math.min(b.y + b.height, area.y + area.height) - Math.max(b.y, area.y);
  return w >= OVERLAP && h >= OVERLAP;
}

function fitBounds(saved, displays, defaults) {
  const padrao = { width: defaults.width, height: defaults.height };
  if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return padrao;
  if (!(displays || []).some((d) => d && d.workArea && cruza(saved, d.workArea))) return padrao;
  return {
    x: saved.x,
    y: saved.y,
    width: Math.max(saved.width, MIN.width),
    height: Math.max(saved.height, MIN.height),
  };
}

module.exports = { fitBounds };
