import { createReadStream } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/**
 * Tipografías de la maqueta (Inter y Fraunces) servidas desde node_modules (@fontsource): nada sale a un CDN.
 * Solo el subconjunto latino (cubre el español) y los pesos que usa el panel. Lista cerrada: el nombre del pedido
 * se busca acá, nunca se arma una ruta con él.
 */
const require = createRequire(import.meta.url);
const dir = (pkg: string) => join(dirname(require.resolve(`${pkg}/package.json`)), 'files');

const FACES = [
  ...[400, 500, 600, 700].map((w) => ({ family: 'Inter', weight: w, pkg: '@fontsource/inter', file: `inter-latin-${w}-normal.woff2` })),
  ...[500, 600].map((w) => ({ family: 'Fraunces', weight: w, pkg: '@fontsource/fraunces', file: `fraunces-latin-${w}-normal.woff2` })),
].map((f) => ({ ...f, name: `${f.family.toLowerCase()}-${f.weight}.woff2` }));

export const fontFaceCss = FACES.map(
  (f) => `@font-face{font-family:${f.family};font-style:normal;font-weight:${f.weight};font-display:swap;src:url(/assets/fonts/${f.name}) format("woff2")}`,
).join('\n');

/** Stream del archivo de fuente o `null` si el nombre no está en la lista. */
export const fontStream = (name: string) => {
  const f = FACES.find((x) => x.name === name);
  return f ? createReadStream(join(dir(f.pkg), f.file)) : null;
};
