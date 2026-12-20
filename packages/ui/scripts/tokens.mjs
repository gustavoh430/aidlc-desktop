import StyleDictionary from 'style-dictionary';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const manifest = `bg surface muted border border-strong fg fg-muted accent on-accent
  info warning danger focus accent-soft info-soft warning-soft danger-soft
  s4 s8 s12 s16 s24 s32 r4 r6 r8 pill font mono ok warn link`.split(/\s+/);

function cssValue(token, mode) {
  const alias = token.original.$value.match(/^\{component\.(dark|light)\.([\w-]+)\}$/);
  if (alias && alias[1] === mode) {
    if (!manifest.includes(alias[2])) throw new Error('Destino fora do manifesto: ' + alias[2]);
    return `var(--${alias[2]})`;
  }
  const value = token.$value;
  switch (token.$type) {
    case 'dimension': return value.value + value.unit;
    case 'fontFamily': return value.map(name => /\s/.test(name) ? JSON.stringify(name) : name).join(', ');
    case 'color':
      if (value.colorSpace !== 'srgb' || value.components.length !== 3) break;
      return '#' + value.components.map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  throw new Error('Token inválido: ' + token.path.join('.'));
}

export async function buildTokens(input) {
  const dictionary = new StyleDictionary({
    tokens: structuredClone(input),
    usesDtcg: true,
    log: { verbosity: 'verbose', errors: { brokenReferences: 'throw' } },
    platforms: { css: { transforms: [] } },
  });
  const { tokens } = await dictionary.getPlatformTokens('css');
  function root(mode, indent) {
    const group = tokens.component?.[mode];
    const lines = manifest.map(key => {
      if (!group?.[key]?.original) throw new Error(`Token ausente: ${mode}.${key}`);
      return `${indent}  --${key}: ${cssValue(group[key], mode)};`;
    });
    return [indent + ':root {', ...lines, indent + '}'].join('\n');
  }
  return `${root('dark', '')}\n@media (prefers-color-scheme: light) {\n${root('light', '  ')}\n}`;
}

export function updateCss(css, block) {
  const start = '/* tokens:start */';
  const end = '/* tokens:end */';
  const i = css.indexOf(start);
  const j = css.indexOf(end);
  if (i < 0 || j <= i || i !== css.lastIndexOf(start) || j !== css.lastIndexOf(end)) {
    throw new Error('Delimitadores de tokens inválidos');
  }
  const newline = css.includes('\r\n') ? '\r\n' : '\n';
  return css.slice(0, i + start.length) + newline + block.replaceAll('\n', newline) + newline + css.slice(j);
}

if (import.meta.main) {
  const dir = path.resolve(import.meta.dirname, '..');
  const file = path.join(dir, 'media', 'styles.css');
  const input = JSON.parse(await readFile(path.join(dir, 'tokens.json'), 'utf8'));
  const css = await readFile(file, 'utf8');
  const next = updateCss(css, await buildTokens(input));
  if (process.argv.includes('--check')) {
    if (next !== css) throw new Error('CSS desatualizado. Execute npm run tokens -w @aidlc/ui');
  } else if (next !== css) {
    await writeFile(file, next);
  }
}
