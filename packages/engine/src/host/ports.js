'use strict';
function checkPorts(ports, nomes) {
  const faltando = nomes.filter((n) => {
    let v = ports;
    for (const p of n.split('.')) v = v == null ? undefined : v[p];
    return typeof v !== 'function';
  });
  if (faltando.length) throw new Error('Portas faltando: ' + faltando.join(', '));
}
module.exports = { checkPorts };
