// Historial: aprobaciones registradas y casos dejados para resolver por fuera, por día, como en la maqueta.
import { $, I, api, closeOnBackdrop, setBadge, svg } from './common.js';
import { type InboxItem, type SavedStep, dayDiff, dayLabel, editLines, esc, hhmm, hue, initials, matchesQuery, phoneText, queue, savedView } from './format.js';

interface Entry {
  kind: 'approved' | 'pending'; case_id: number; customer_name: string | null; customer_phone: string | null; wants_now: string | null; at: string;
  edited: boolean; plan_version: number | null; reason: string | null; proposed: SavedStep[] | null; approved: SavedStep[] | null;
}
type Day = { day: string; items: Entry[] };

const FECHA: [string, string, (d: number) => boolean][] = [['todo', 'Todas', () => true], ['hoy', 'Hoy', (d) => d === 0], ['ayer', 'Ayer', (d) => d === 1], ['semana', 'Últimos 7 días', (d) => d < 7]];
const DECISION: [string, string, (e: Entry) => boolean][] = [
  ['todos', 'Todas', () => true],
  ['aprobado', 'Aprobadas', (e) => e.kind === 'approved'],
  ['fuera', 'Se resuelven por fuera', (e) => e.kind === 'pending'],
  ['mod', 'Modificadas por vos', (e) => e.edited],
];
const HOW = { approved: { label: 'Aprobado', cls: 'ok' }, pending: { label: 'Se resuelve por fuera', cls: 'out' } };

const S = { days: [] as Day[], q: '', fecha: 'todo', decision: 'todos', menu: null as null | 'fecha' | 'decision', sel: null as Entry | null };

export async function startHistory() {
  const drawer = $<HTMLDialogElement>('drawer'), body = $('drawerbody');
  let opener: Element | null = null;
  const ico = (d: string, w = 18, sw = '2', cls = '') => svg(d, w, sw, cls);

  const matchQ = (e: Entry) => matchesQuery(S.q, e.customer_name, e.customer_phone);
  const inFecha = (e: Entry, d: Day, f: string) => FECHA.find((x) => x[0] === f)![2](dayDiff(d.day));
  const inDecision = (e: Entry, f: string) => DECISION.find((x) => x[0] === f)![2](e);
  const flat = () => S.days.flatMap((d) => d.items.map((e) => ({ e, d })));
  const list = () => S.days.map((d) => ({ day: d.day, items: d.items.filter((e) => matchQ(e) && inFecha(e, d, S.fecha) && inDecision(e, S.decision)) })).filter((d) => d.items.length);

  function renderChips() {
    const dd = (key: 'fecha' | 'decision', label: string, cur: string, defs: [string, string, unknown][], count: (id: string) => number) => {
      const open = S.menu === key;
      return `<div class="chipw"><button type="button" class="chip" data-menu="${key}" aria-haspopup="listbox" aria-expanded="${open}"><span class="k">${label}</span><span>${defs.find((x) => x[0] === cur)![1]}</span>${ico(I.chevD, 16, '2', 'cv')}</button>${
        open ? `<div class="menu" role="listbox" aria-label="${label}" style="min-width:240px">${defs.map((x) => `<button type="button" role="option" class="opt" aria-selected="${x[0] === cur}" data-pick="${x[0]}"><span>${x[1]}</span><span class="n">${count(x[0])}</span></button>`).join('')}</div>` : ''
      }</div>`;
    };
    const any = !!S.q.trim() || S.fecha !== 'todo' || S.decision !== 'todos';
    $('chips').innerHTML =
      dd('fecha', 'Fecha', S.fecha, FECHA, (f) => flat().filter(({ e, d }) => matchQ(e) && inFecha(e, d, f) && inDecision(e, S.decision)).length) +
      dd('decision', 'Decisión', S.decision, DECISION, (f) => flat().filter(({ e, d }) => matchQ(e) && inFecha(e, d, S.fecha) && inDecision(e, f)).length) +
      (any ? '<button type="button" class="ghost" data-clear>Limpiar filtros</button>' : '');
  }

  function renderDays() {
    const total = flat().length, days = list();
    $('total').textContent = `${total} ${total === 1 ? 'decisión registrada' : 'decisiones registradas'}`;
    if (!days.length) {
      $('days').innerHTML = `<div class="empty"><span class="eb s">${ico(I.search, 24)}</span><span class="et">${total ? 'No encontré nada' : 'Todavía no hay nada'}</span><span>${total ? 'Probá con otro nombre, otro número o sacá los filtros.' : 'Cuando apruebes o dejes un caso para resolver por fuera, queda registrado acá.'}</span></div>`;
      return;
    }
    $('days').innerHTML = days.map((d) => `<section class="day" aria-label="${esc(dayLabel(d.day))}"><h2>${esc(dayLabel(d.day))} <span>· ${d.items.length === 1 ? '1 caso' : `${d.items.length} casos`}</span></h2><div class="day-card">${d.items.map((e) => {
      const how = HOW[e.kind];
      return `<button type="button" class="row hrow" data-k="${d.day}|${e.case_id}|${e.at}"><span class="who"><span class="av" style="--h:${hue(e.customer_name)}">${esc(initials(e.customer_name))}</span><span><b>${esc(e.customer_name ?? (phoneText(e.customer_phone) || 'Sin nombre'))}</b><span class="ph">${esc(phoneText(e.customer_phone))}</span></span></span><span class="prev">${esc(e.wants_now ?? '—')}</span><span class="pillw"><span class="pill st-${how.cls}"><i></i>${how.label}</span>${e.edited ? '<span class="mod" title="Lo modificaste antes de aprobar">· modificado</span>' : ''}</span><span class="ago">${hhmm(e.at)}${ico(I.chevR, 18)}</span></button>`;
    }).join('')}</div></section>`).join('');
  }
  const render = () => { renderChips(); renderDays(); };

  // Línea de tiempo del registro: un solo instante por decisión (lo que se guarda es cuándo se aprobó, no cada paso).
  function timeline(e: Entry) {
    const t = hhmm(e.at);
    const ev: { cls: string; text: string; sub?: string; q?: boolean }[] = [];
    if (e.kind === 'pending') ev.push({ cls: 'out', text: 'Lo dejaste para resolver por fuera', sub: e.reason ?? '', q: true });
    else {
      if (e.edited) ev.push({ cls: 'you', text: 'Lo modificaste antes de aprobar', sub: editLines(e.proposed, e.approved).join('\n') });
      ev.push({ cls: 'you', text: 'Lo aprobaste', sub: e.plan_version ? `Plan versión ${e.plan_version}` : '' });
      for (const s of e.approved ?? []) {
        const v = savedView(s);
        if (!v) continue;
        ev.push(s.type === 'customer_message' ? { cls: 'ok', text: 'Respuesta aprobada', sub: `“${String(s.text ?? '')}”`, q: true } : { cls: 'ok', text: v.title, sub: v.detail });
      }
      ev.push({ cls: 'end', text: 'Modo prueba: no se envió ni se ejecutó nada' });
    }
    return ev.map((x) => `<div class="ev ${x.cls}"><time>${t}</time><span class="rl"><i></i></span><span class="bd"><b>${esc(x.text)}</b>${x.sub ? `<span${x.q ? ' class="q"' : ''}>${esc(x.sub)}</span>` : ''}</span></div>`).join('');
  }
  function openEntry(e: Entry, day: string, from: Element) {
    opener = from;
    S.sel = e;
    const how = HOW[e.kind], when = dayLabel(day).replace(/^(Hoy|Ayer) · /, '').replace(/^./, (c) => c.toUpperCase());
    body.innerHTML = `<div class="mhd"><div class="who2"><span>REGISTRO DEL CASO</span><b id="dn">${esc(e.customer_name ?? (phoneText(e.customer_phone) || 'Sin nombre'))}</b></div><button type="button" class="x" data-close aria-label="Cerrar" title="Cerrar">${ico(I.x, 18)}</button></div><div class="mbody"><dl><dt>Fecha</dt><dd>${esc(when)}, ${hhmm(e.at)}</dd><dt>Teléfono</dt><dd>${esc(phoneText(e.customer_phone))}</dd><dt>Pidió</dt><dd>${esc(e.wants_now ?? '—')}</dd><dt>Decisión</dt><dd class="how st-${how.cls}"><i style="width:7px;height:7px;border-radius:4px;background:var(--sd);flex:none"></i>${how.label}${e.edited ? ' · modificado' : ''}</dd></dl><div class="tl"><span class="lbl">LÍNEA DE TIEMPO</span>${timeline(e)}</div></div><div class="mfd">La conversación completa está en WhatsApp.</div>`;
    drawer.showModal();
  }

  $('days').addEventListener('click', (ev) => {
    const row = (ev.target as HTMLElement).closest<HTMLElement>('.hrow');
    if (!row) return;
    const [day, id, at] = row.dataset.k!.split('|');
    const e = S.days.find((d) => d.day === day)?.items.find((x) => String(x.case_id) === id && x.at === at);
    if (e) openEntry(e, day!, row);
  });
  body.addEventListener('click', (ev) => { if ((ev.target as HTMLElement).closest('[data-close]')) drawer.close(); });
  closeOnBackdrop(drawer);
  drawer.addEventListener('close', () => { S.sel = null; ((opener && document.contains(opener) ? opener : $('main')) as HTMLElement).focus(); });

  $('chips').addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    const pick = t.closest<HTMLElement>('[data-pick]')?.dataset.pick, menu = t.closest<HTMLElement>('[data-menu]')?.dataset.menu as 'fecha' | 'decision' | undefined;
    let kind = S.menu;
    if (t.closest('[data-clear]')) { S.q = ''; S.fecha = 'todo'; S.decision = 'todos'; S.menu = null; ($('buscar') as HTMLInputElement).value = ''; }
    else if (pick) { if (S.menu === 'fecha') S.fecha = pick; else S.decision = pick; S.menu = null; }
    else if (menu) { S.menu = S.menu === menu ? null : menu; kind = menu; }
    else return;
    render();
    document.querySelector<HTMLElement>(`[data-menu="${kind}"]`)?.focus();
  });
  document.addEventListener('click', (ev) => { if (S.menu && !(ev.target as HTMLElement).closest('.chipw')) { S.menu = null; renderChips(); } });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && S.menu) { const k = S.menu; S.menu = null; renderChips(); document.querySelector<HTMLElement>(`[data-menu="${k}"]`)?.focus(); } });
  const search = $<HTMLInputElement>('buscar');
  search.addEventListener('input', () => { S.q = search.value; S.menu = null; render(); });

  const [h, inbox] = await Promise.all([api<{ days: Day[] }>('/api/history'), api<{ items: InboxItem[]; counts: { waiting: number; pending: number } }>('/api/inbox?tab=attention')]);
  S.days = h.data.days ?? [];
  setBadge(queue(inbox.data.items ?? [], {}).length + (inbox.data.counts?.waiting ?? 0) + (inbox.data.counts?.pending ?? 0));
  render();
}
