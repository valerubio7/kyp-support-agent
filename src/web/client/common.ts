// Piezas compartidas por las pantallas: red, aviso (toast), tema, barra lateral e íconos de la maqueta.
export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const svg = (d: string, w = 18, sw = '2', cls = '') =>
  `<svg ${cls ? `class="${cls}" ` : ''}aria-hidden="true" width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const I = {
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  chevD: '<path d="m6 9 6 6 6-6"/>',
  chevR: '<path d="m9 6 6 6-6 6"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  sort: '<path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/>',
  warn: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
};

export async function api<T = any>(url: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 401) { location.href = '/login'; throw new Error('sin sesión'); }
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}

let toastTimer: ReturnType<typeof setTimeout>;
export function toast(m: string) {
  const t = $('toast');
  t.innerHTML = `<span class="ck">${svg(I.check, 13, '3')}</span><span></span>`;
  t.lastElementChild!.textContent = m;
  void t.offsetWidth;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 3500);
}

const store = (k: string, v?: string) => { try { return v === undefined ? localStorage.getItem(k) : (localStorage.setItem(k, v), v); } catch { return null; } };

/** Tema (claro/oscuro) y barra lateral (plegada/desplegada). El tema oscuro no existe en la maqueta: es la misma paleta invertida. */
export function initChrome() {
  const root = document.documentElement, th = $('theme'), rail = $('rail'), rt = $('railtoggle');
  const theme = (t: string, save = false) => {
    root.dataset.theme = t;
    const dark = t === 'dark', next = dark ? 'Tema claro' : 'Tema oscuro';
    th.title = `Cambiar a ${next.toLowerCase()}`;
    th.querySelector('.lb')!.textContent = next;
    th.querySelector('.ic')!.innerHTML = svg(dark ? '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>' : '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>', 20, '1.8');
    if (save) store('kyp-theme', t);
  };
  theme(root.dataset.theme ?? 'light');
  th.onclick = () => theme(root.dataset.theme === 'dark' ? 'light' : 'dark', true);
  const open = (o: boolean, save = false) => {
    rail.classList.toggle('open', o);
    rt.setAttribute('aria-expanded', String(o));
    const l = o ? 'Contraer menú' : 'Desplegar menú';
    rt.setAttribute('aria-label', l);
    rt.title = l;
    if (save) store('kyp-rail', o ? '1' : '0');
  };
  open(store('kyp-rail') === '1');
  rt.onclick = () => open(!rail.classList.contains('open'), true);
}

/** Casos abiertos junto a "Inicio" (pastilla si la barra está abierta, globito sobre el ícono si está plegada). */
export function setBadge(n: number) {
  for (const id of ['nbc', 'nbo']) { const b = $(id); b.hidden = n < 1; b.textContent = String(n); }
  const t = n === 1 ? '1 caso abierto' : `${n} casos abiertos`;
  const a = $('navinbox');
  a.title = `Inicio · ${t}`;
  a.setAttribute('aria-label', `Inicio · ${t}`);
  $('nbo').title = t;
}

/** Cierra al hacer clic en el fondo del <dialog> (fuera de su caja). */
export function closeOnBackdrop(d: HTMLDialogElement) {
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
}
