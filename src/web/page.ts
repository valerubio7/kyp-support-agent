import { readFile } from 'node:fs/promises';
import type { RoutePlugin } from '../platform/http.js';
import type { PanelAuth } from './auth.js';

/**
 * Assets del panel. El cliente (src/web/client/app.ts) se empaqueta con `Bun.build` una sola vez, la primera vez que se pide
 * (en memoria, sin paso de build en la imagen ni en los tests: el Dockerfile ya copia `src/` y corre con bun). El CSS se sirve tal cual.
 * Si el build falla, el error sale en el log y el pedido da 500 (no se cachea el fallo).
 */
// Mismo recurso que auth.ts: el tsconfig del proyecto no carga los tipos de Bun.
const bunBuild = (globalThis as unknown as { Bun: { build(o: { entrypoints: string[]; target: 'browser'; minify: boolean }): Promise<{ success: boolean; logs: unknown[]; outputs: { text(): Promise<string> }[] }> } }).Bun.build;
let bundle: Promise<string> | undefined;
const buildClient = () =>
  (bundle ??= bunBuild({ entrypoints: [new URL('./client/app.ts', import.meta.url).pathname], target: 'browser', minify: true }).then(async (r) => {
    if (!r.success) throw new Error(r.logs.join('\n'));
    return r.outputs[0]!.text();
  })).catch((e: unknown) => ((bundle = undefined), Promise.reject(e)));
const css = () => readFile(new URL('./client/app.css', import.meta.url), 'utf8');

const shell = `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>K&amp;P Atención</title>
<script>(function(){var s;try{s=localStorage.getItem('kyp-theme')}catch(e){}document.documentElement.dataset.theme=s||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')})()</script>
<link rel="stylesheet" href="/assets/app.css"></head><body>
<header class="top"><div class="brand"><span class="logo" aria-hidden="true">K&amp;P</span><span>Atención</span></div><div class="tools"><p class="test">Modo prueba: aprobar no envía nada</p><div class="theme" role="group" aria-label="Tema de color"><button type="button" data-t="light" aria-pressed="true">Claro</button><button type="button" data-t="dark" aria-pressed="false">Oscuro</button></div><form class="logout" method="post" action="/logout"><button type="submit" class="btn s g">Salir</button></form></div></header>
<main id="main"><div class="wrap">
<nav class="nav" aria-label="Casos por revisar"><button type="button" class="btn arrow" id="prev" aria-label="Caso anterior (flecha izquierda)">&larr;</button><p class="count" id="count" aria-live="polite"></p><button type="button" class="btn arrow" id="next" aria-label="Caso siguiente (flecha derecha)">&rarr;</button></nav>
<article class="card" id="card" aria-live="polite"><p class="muted">Cargando…</p></article>
</div></main>
<div class="scrim" id="scrim" hidden></div>
<aside id="drawer" role="dialog" aria-modal="true" aria-labelledby="dt" hidden><div class="dh"><h2 id="dt"></h2><button type="button" class="btn s" id="dclose">Cerrar <kbd>Esc</kbd></button></div><div class="thread" id="thread" tabindex="0"></div></aside>
<p id="toast" role="status" aria-live="polite"></p>
<dialog id="rcd" aria-label="Imagen"><div class="rcbig"><img id="rcimg" alt="Imagen del mensaje"></div><div style="text-align:center"><button class="btn p" id="rcx" type="button">Cerrar</button></div></dialog>
<script type="module" src="/assets/app.js"></script>
</body></html>`;

export function panelPage({ requireSession }: Pick<PanelAuth, 'requireSession'>): RoutePlugin {
  return async (scope) => {
    const guard = { preHandler: requireSession };
    scope.get('/', guard, async (_req, reply) => reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(shell));
    scope.get('/assets/app.js', guard, async (_req, reply) => reply.type('text/javascript; charset=utf-8').header('cache-control', 'no-cache').send(await buildClient()));
    scope.get('/assets/app.css', guard, async (_req, reply) => reply.type('text/css; charset=utf-8').header('cache-control', 'no-cache').send(await css()));
  };
}
