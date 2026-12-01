import { readFile } from 'node:fs/promises';
import type { FastifyReply } from 'fastify';
import type { RoutePlugin } from '../platform/http.js';
import { fontFaceCss, fontStream } from './fonts.js';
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
const css = async () => fontFaceCss + '\n' + (await readFile(new URL('./client/app.css', import.meta.url), 'utf8'));

// Íconos de la maqueta (mismos trazos).
const svg = (d: string, w = 20, sw = '1.75') => `<svg aria-hidden="true" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICONS = {
  inbox: '<path d="M4 13.5 6.2 6.6A2 2 0 0 1 8.1 5h7.8a2 2 0 0 1 1.9 1.6L20 13.5"/><path d="M4 13.5V18a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 18v-4.5h-4.2l-1 2h-5.6l-1-2Z"/>',
  log: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 4v4.5H8M12 7.5V12l3 2"/>',
  out: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  chev: '<path d="m15 6-6 6 6 6"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
};
const SEARCH = `<div class="sw"><label class="sr" for="buscar">Buscar clienta</label>${svg(ICONS.search, 18)}<input id="buscar" type="search" placeholder="Buscar por nombre o teléfono" autocomplete="off"></div>`;

export type View = 'inbox' | 'log';
const TITLE: Record<View, string> = { inbox: 'Inicio', log: 'Historial' };

const MAIN: Record<View, string> = {
  inbox: `<header class="mh"><div class="mt"><h1>Inicio</h1></div><div class="mtools"><p class="test"><i></i>Modo prueba: aprobar no envía nada</p>${SEARCH}</div></header>
<div id="conn"></div><div id="found"></div><div class="chips" id="chips"></div>
<section aria-label="Clientas" class="list" id="list"><p class="empty-s">Cargando…</p></section>`,
  log: `<header class="mh"><div class="mt"><h1>Historial</h1><span class="muted" id="total"></span></div><div class="mtools"><p class="test"><i></i>Modo prueba: aprobar no envía nada</p>${SEARCH.replace('Buscar clienta', 'Buscar en el historial')}</div></header>
<div class="chips" id="chips"></div><div id="days"><p class="empty-s">Cargando…</p></div>`,
};

const shell = (view: View) => `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${TITLE[view]} · Panel de atención K y P</title>
<script>(function(){var s;try{s=localStorage.getItem('kyp-theme')}catch(e){}document.documentElement.dataset.theme=s||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')})()</script>
<link rel="stylesheet" href="/assets/app.css"></head><body data-view="${view}">
<a class="skip" href="#main">Saltar al contenido</a>
<div class="app">
<nav class="rail" id="rail" aria-label="Secciones">
<button type="button" class="brand" id="railtoggle" aria-expanded="false" aria-label="Desplegar menú" title="Desplegar menú"><span class="logo">K&amp;P</span><span class="ex"><span class="ex1">ATENCIÓN AL PÚBLICO</span><span class="ex2">${svg(ICONS.chev, 18, '2')}</span></span></button>
<a href="/" class="ni" ${view === 'inbox' ? 'aria-current="page"' : ''} title="Inicio" aria-label="Inicio" id="navinbox"><span class="ic">${svg(ICONS.inbox)}<span class="nbc" id="nbc" aria-hidden="true" hidden></span></span><span class="lb">Inicio</span><span class="nbo" id="nbo" hidden></span></a>
<a href="/historial" class="ni" ${view === 'log' ? 'aria-current="page"' : ''} title="Historial" aria-label="Historial"><span class="ic">${svg(ICONS.log)}</span><span class="lb">Historial</span></a>
<button type="button" class="ni bottom" id="theme" title="Cambiar a tema oscuro"><span class="ic">${svg(ICONS.moon)}</span><span class="lb">Tema oscuro</span></button>
<form method="post" action="/logout" class="lo"><button type="submit" class="ni out" title="Cerrar sesión"><span class="ic">${svg(ICONS.out)}</span><span class="lb">Cerrar sesión</span></button></form>
</nav>
<main id="main" tabindex="-1">
${MAIN[view]}
</main></div>
${
  view === 'inbox'
    ? `<dialog id="case" class="modal" aria-labelledby="cn"><div id="casebody"></div></dialog>
<dialog id="rcd" class="rc" aria-label="Comprobante"><div class="rcbig"><img id="rcimg" alt="Imagen del mensaje"></div><button class="gbtn" id="rcx" type="button">Cerrar</button></dialog>`
    : `<dialog id="drawer" class="drawer" aria-labelledby="dn"><div id="drawerbody"></div></dialog>`
}
<p id="toast" role="status" aria-live="polite"></p>
<script type="module" src="/assets/app.js"></script>
</body></html>`;

export function panelPage({ requireSession }: Pick<PanelAuth, 'requireSession'>): RoutePlugin {
  return async (scope) => {
    const guard = { preHandler: requireSession };
    const html = (view: View) => async (_req: unknown, reply: FastifyReply) => reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(shell(view));
    scope.get('/', guard, html('inbox'));
    scope.get('/historial', guard, html('log'));
    scope.get('/assets/app.js', guard, async (_req, reply) => reply.type('text/javascript; charset=utf-8').header('cache-control', 'no-cache').send(await buildClient()));
    scope.get('/assets/app.css', guard, async (_req, reply) => reply.type('text/css; charset=utf-8').header('cache-control', 'no-cache').send(await css()));
    // Públicas a propósito: la pantalla de ingreso las usa antes de tener sesión y una tipografía no es información sensible.
    scope.get('/assets/fonts/:name', async (req, reply) => {
      const stream = fontStream((req.params as { name: string }).name);
      if (!stream) return reply.code(404).send({ ok: false, error: 'not_found' });
      return reply.type('font/woff2').header('cache-control', 'public, max-age=604800').send(stream);
    });
  };
}
