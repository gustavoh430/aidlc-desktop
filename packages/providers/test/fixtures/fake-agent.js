'use strict';
// CLI falsa dos testes: lê o stdin inteiro e responde. Sem argumento, devolve { argv, stdin, cwd } em JSON.
//   exit3  → escreve no stderr e sai com código 3      hang → fica parado depois de ler o stdin
//   split  → escreve "é" (2 bytes) em dois pedaços      eco  → devolve só o stdin
const mode = process.argv[2];
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { stdin += d; });
process.stdin.on('end', () => {
  if (mode === 'exit3') { process.stderr.write('aviso antigo\nfalhou com token ghp_abcdefghijklmnop123\n'); process.exit(3); }
  if (mode === 'hang') { process.stdout.write('iniciado\n'); setInterval(() => {}, 1000); return; }
  if (mode === 'split') {
    const b = Buffer.from('é');
    process.stdout.write(b.subarray(0, 1));
    setTimeout(() => { process.stdout.write(b.subarray(1)); }, 50);
    return;
  }
  if (mode === 'eco') { process.stdout.write(stdin); return; }
  process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), stdin, cwd: process.cwd() }));
});
