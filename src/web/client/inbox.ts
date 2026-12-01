// Inicio (bandeja) y ventana del caso, como en la maqueta. Sin framework; `esc` en todo texto que viene del servidor.
import { $, I, api, closeOnBackdrop, setBadge, svg, toast } from './common.js';
import { guard, latest, refreshDetail, settle } from './flow.js';
import { type InboxItem, type SavedStep, type Step, ST, ageText, buildEdits, dayKey, editableFields, esc, hhmm, hue, initials, matchesQuery, money, phoneText, queue, stepView } from './format.js';

interface Msg { id: number; direction: string; kind: string; body: string | null; transcript: string | null; transcript_error: string | null; media_mimetype: string | null; media_url: string | null; sent_at: string | null }
interface Question { step_id: number; question: string; options: string[] | null; answer: string | null }
interface Detail {
  case: { id: number; status: string; pending_reason: string | null };
  customer: { name: string | null; phone: string | null };
  thread: Msg[];
  plan: { id: number; version: number; wants_now: string; plan_changed: boolean; steps: Step[] } | null;
  panel_questions: Question[];
  approval: { approved: SavedStep[] } | null;
  backoffice: { balance: unknown; active_groups: { short_id: string }[] } | null;
}
type Item = InboxItem & { customer_name: string | null; customer_phone: string | null; wants_now: string | null; age_seconds: number; plan_changed: boolean };
type Mode = 'view' | 'edit' | 'out' | 'write';
type Filter = 'todos' | 'revisar' | 'respuesta' | 'espera' | 'pendiente';
type Sort = 'espera' | 'recientes' | 'estado';

const FILTERS: [Filter, string, string, (i: Item) => boolean][] = [
  ['todos', 'Todas', '#7A6657', (i) => i.status !== 'resolved'],
  ['revisar', 'Por revisar', '#C0583A', (i) => i.status === 'to_review'],
  ['respuesta', 'Necesitan tu decisión', '#C98A2B', (i) => i.status === 'needs_answer'],
  ['espera', 'En espera', '#6F8CA3', (i) => i.status === 'waiting_customer' || i.status === 'waiting_team'],
  ['pendiente', 'Se resuelven por fuera', '#B5655A', (i) => i.status === 'pending'],
];
const RANK: Record<string, number> = { needs_answer: 0, to_review: 1, pending: 2, waiting_customer: 3, waiting_team: 4, resolved: 5 };
// S2: por defecto lo que pide tu acción primero (necesita respuesta, por revisar más viejo primero, esperas vencidas).
const SORTS: [Sort, string, (a: Item, b: Item) => number][] = [
  ['estado', 'Lo que necesita tu acción', (a, b) => (RANK[a.status]! - RANK[b.status]!) || b.age_seconds - a.age_seconds],
  ['espera', 'Más tiempo esperando', (a, b) => b.age_seconds - a.age_seconds],
  ['recientes', 'Más recientes', (a, b) => a.age_seconds - b.age_seconds],
];

const S = {
  items: [] as Item[], handled: {} as Record<number, number | null>, q: '', filter: 'todos' as Filter, sort: 'estado' as Sort, menu: null as null | 'filter' | 'sort',
  curId: null as number | null, selItem: null as Item | null, detail: null as Detail | null, mode: 'view' as Mode, writing: false, notice: null as null | 'seen' | 'live',
  edits: {} as Record<string, Record<string, unknown>>, justApproved: false, chatOpen: false, offline: false,
};
const inflight = guard(), detailTok = latest();
const dlg = $<HTMLDialogElement>('case'), body = $('casebody'), rcd = $<HTMLDialogElement>('rcd');
let opener: Element | null = null;

// ---- datos ----
async function loadInbox() {
  const rs = await Promise.all(['attention', 'waiting', 'pending', 'resolved'].map((t) => api<{ items: Item[] }>(`/api/inbox?tab=${t}`)));
  S.items = rs.flatMap((r) => r.data.items ?? []);
}
const shown = () => queue(S.items, S.handled) as Item[];

// ---- lista ----
const ico = (d: string, w = 18, sw = '2', cls = '') => svg(d, w, sw, cls);
function visible() {
  const base = shown(), searching = !!S.q.trim();
  const list = searching ? base.filter((i) => matchesQuery(S.q, i.customer_name, i.customer_phone)) : base.filter(FILTERS.find((f) => f[0] === S.filter)![3]);
  return list.slice().sort(SORTS.find((s) => s[0] === S.sort)![2]);
}

function renderChips() {
  const searching = !!S.q.trim(), vis = visible(), base = shown();
  const f = FILTERS.find((x) => x[0] === S.filter)!, so = SORTS.find((x) => x[0] === S.sort)!;
  const menu = (kind: 'filter' | 'sort') =>
    S.menu !== kind ? '' : `<div class="menu" role="listbox" aria-label="${kind === 'filter' ? 'Filtrar por estado' : 'Ordenar por'}">${
      kind === 'filter'
        ? FILTERS.map((x) => `<button type="button" role="option" class="opt" aria-selected="${x[0] === S.filter}" data-pick="${x[0]}"><i style="background:${x[2]}"></i><span>${x[1]}</span><span class="n">${base.filter(x[3]).length}</span></button>`).join('')
        : SORTS.map((x) => `<button type="button" role="option" class="opt" aria-selected="${x[0] === S.sort}" data-pick="${x[0]}"><span>${x[1]}</span></button>`).join('')
    }</div>`;
  $('chips').innerHTML =
    (searching ? '' : `<div class="chipw"><button type="button" class="chip" data-menu="filter" aria-haspopup="listbox" aria-expanded="${S.menu === 'filter'}">${ico(I.filter, 16, '2', 'c1')}<span>${f[1]}</span><b>${vis.length}</b>${ico(I.chevD, 16, '2', 'cv')}</button>${menu('filter')}</div>`) +
    `<div class="chipw"><button type="button" class="chip" data-menu="sort" aria-haspopup="listbox" aria-expanded="${S.menu === 'sort'}">${ico(I.sort, 16, '2', 'c1')}<span class="k">Ordenar por</span><span>${so[1]}</span>${ico(I.chevD, 16, '2', 'cv')}</button>${menu('sort')}</div>`;
  $('found').innerHTML = searching
    ? `<div class="found"><span><b>${vis.length === 1 ? '1 clienta' : `${vis.length} clientas`}</b> para “${esc(S.q.trim())}” · incluye resueltas</span><button type="button" class="ghost" data-clear>Limpiar búsqueda</button></div>`
    : '';
}

function renderList() {
  const focus = (document.activeElement as HTMLElement | null)?.dataset?.id;
  const vis = visible(), searching = !!S.q.trim();
  let h = '';
  if (!vis.length) {
    const [t, x] = searching ? ['No encontré a nadie', 'Probá con otra parte del nombre o del número, sin el 0 ni el 15.'] : S.filter === 'todos' ? ['Todo al día', 'No hay clientas esperando. Las nuevas aparecen acá apenas escriben.'] : ['Nada por acá', 'No hay clientas en este estado.'];
    h = `<div class="empty"><span class="eb ${searching ? 's' : 'g'}">${ico(searching ? I.search : I.check, 24, '2.2')}</span><span class="et">${t}</span><span>${x}</span></div>`;
  } else {
    h = `<div class="lh" aria-hidden="true"><span>CLIENTA</span><span>QUÉ QUIERE AHORA</span><span>ESTADO</span><span>ESPERA</span></div>`;
    for (const i of vis) {
      const st = ST[i.status] ?? ST.to_review!;
      const late = (i.status === 'waiting_customer' || i.status === 'waiting_team' ? i.age_seconds >= 86400 : i.age_seconds >= 7200) && i.status !== 'resolved' && i.status !== 'pending';
      h += `<button type="button" class="row" data-id="${i.case_id}"><span class="who"><span class="av" style="--h:${hue(i.customer_name)}">${esc(initials(i.customer_name))}</span><span><span class="nm"><b>${esc(i.customer_name ?? (phoneText(i.customer_phone) || 'Sin nombre'))}</b>${i.plan_changed ? '<span class="new" title="El plan cambió desde la última vez que lo viste">Nuevo</span>' : ''}</span><span class="ph">${esc(phoneText(i.customer_phone))}</span></span></span><span class="prev">${esc(i.wants_now ?? 'Todavía no hay una propuesta del agente.')}</span><span class="pillw"><span class="pill st-${st.cls}"><i></i>${st.label}</span></span><span class="ago${late ? ' late' : ''}">${esc(ageText(i.age_seconds))}${ico(I.chevR, 18, '2')}</span></button>`;
    }
  }
  $('list').innerHTML = h;
  if (focus) document.querySelector<HTMLElement>(`.row[data-id="${focus}"]`)?.focus();
  setBadge(shown().filter((i) => i.status !== 'resolved').length);
}
const renderAll = () => { renderChips(); renderList(); };

function renderConn() {
  $('conn').innerHTML = S.offline
    ? `<div role="alert" class="alert">${ico(I.warn, 20, '2')}<span class="t"><b>Se perdió la conexión con el panel</b><span>No entran avisos nuevos. Las propuestas pueden estar desactualizadas.</span></span><button type="button" data-reload>Reconectar</button></div>`
    : '';
}

// ---- ventana del caso ----
const imgBtn = (url: string, label: string) => `<button type="button" class="thumb" data-rc="${esc(url)}" aria-label="${esc(label)}"><img src="${esc(url)}" alt="" loading="lazy"></button>`;
const payloadOf = (s: Step) => ({ ...s.payload, ...(S.edits[s.id] ?? {}) });
const segment = (d: Detail) => (d.plan?.steps ?? []).filter((s) => s.in_current_segment && s.status !== 'done');

function ficha(b: Detail['backoffice']) {
  if (!b) return 'Sin ficha del sistema';
  const g = b.active_groups;
  return [g.length === 1 ? `Grupo ${g[0]!.short_id}` : g.length ? `${g.length} bolsas activas` : 'Sin bolsas activas', typeof b.balance === 'number' ? `saldo ${money(b.balance)}` : ''].filter(Boolean).join(' · ');
}

function bubble(m: Msg) {
  const mime = m.media_mimetype ?? '';
  const media = !m.media_url ? '' : mime.startsWith('image/') ? imgBtn(m.media_url, 'Ver imagen en grande') : mime.startsWith('audio/') ? `<audio controls src="${esc(m.media_url)}"></audio>` : `<a href="${esc(m.media_url)}" target="_blank" rel="noopener">Ver archivo</a>`;
  const audio = mime.startsWith('audio/') ? `<span class="au">${ico(I.mic, 16)}Audio · ${m.transcript ? 'transcripción' : 'sin transcripción'}</span>` : '';
  const text = m.transcript ?? m.body ?? (mime.startsWith('audio/') && m.transcript_error ? 'No se pudo transcribir el audio.' : '');
  return `<div class="bub${m.direction === 'outbound' ? ' team' : ''}">${media}${audio}${text ? `<span>${esc(text)}</span>` : ''}<time>${m.sent_at ? hhmm(m.sent_at) : ''}</time></div>`;
}
function threadHtml(d: Detail) {
  const today = dayKey(), yest = dayKey(new Date(Date.now() - 86400_000));
  let last = '', h = '';
  for (const m of d.thread) {
    const k = m.sent_at ? dayKey(new Date(m.sent_at)) : '';
    if (k && k !== last) { last = k; h += `<span class="dchip">${k === today ? 'Hoy' : k === yest ? 'Ayer' : k.split('-').reverse().slice(0, 2).join('/')}</span>`; }
    h += bubble(m);
  }
  return h || '<p class="muted">Todavía no hay mensajes.</p>';
}
function lastLine(d: Detail) {
  const m = d.thread[d.thread.length - 1];
  if (!m) return 'Todavía no hay mensajes.';
  const mime = m.media_mimetype ?? '';
  return (m.direction === 'outbound' ? 'Vos: ' : '') + (m.transcript ? `Audio · ${m.transcript}` : m.body || (mime.startsWith('image/') ? 'Imagen' : mime.startsWith('audio/') ? 'Audio' : ''));
}

function caseHtml(): string {
  const d = S.detail!, st = ST[d.case.status] ?? ST.to_review!, plan = d.plan, name = d.customer.name ?? (phoneText(d.customer.phone) || 'Sin nombre');
  const cur = segment(d), ask = d.panel_questions.find((q) => q.answer === null);
  const approved = !!d.approval, actionable = (d.case.status === 'to_review' || d.case.status === 'needs_answer') && !approved && !!plan;
  const fields = cur.flatMap((s) => editableFields(s).map((f) => ({ s, f })));
  const msgStep = cur.find((s) => s.type === 'customer_message');
  let h = `<div class="mhd"><span class="av" style="--h:${hue(d.customer.name)}">${esc(initials(d.customer.name))}</span><div class="who2"><b id="cn">${esc(name)}</b><span>${esc(phoneText(d.customer.phone))} · ${esc(ficha(d.backoffice))}</span></div><span class="pill st-${st.cls}">${st.label}</span><button type="button" class="x" data-act="close" aria-label="Cerrar" title="Cerrar">${ico(I.x, 18)}</button></div>`;
  h += '<div class="mbody"><div id="ntc"></div>';
  if (S.justApproved) h += `<div class="fin" role="status"><span class="ck">${ico(I.check, 18, '3')}</span><div><b>Listo, aprobaste el plan</b><span>No se envió ni se ejecutó nada: es modo prueba. Al cerrar, pasa al historial.</span></div></div>`;
  h += `<div class="want"><h2>${esc(plan?.wants_now ?? 'Todavía no hay una propuesta del agente.')}</h2>${d.case.pending_reason ? `<p>Motivo: ${esc(d.case.pending_reason)}</p>` : ''}</div>`;
  h += `<div class="chat" data-open="${S.chatOpen}"><button type="button" data-act="chat" aria-expanded="${S.chatOpen}" aria-controls="thread">${ico(I.chat, 18, '1.8', 'c1')}<span><b>${S.chatOpen ? 'Ocultar conversación' : 'Ver conversación'}</b><small>${esc(lastLine(d))}</small></span>${ico(I.chevD, 18, '2', 'cv')}</button><div class="thread" id="thread" ${S.chatOpen ? '' : 'hidden'}>${threadHtml(d)}</div></div>`;
  const all = (plan?.steps ?? []).filter((s) => stepView(s));
  if (all.length) {
    h += `<div class="steps"><span class="lbl">QUÉ VA A HACER</span>${all.map((s, i) => {
      const v = stepView({ ...s, payload: payloadOf(s) })!;
      const cls = s.status === 'done' ? 's-done' : s.type === 'wait' ? 's-wait' : s.in_current_segment ? 's-now' : 's-later';
      const rc = s.payload.receipt_message_id;
      return `<div class="stp ${cls}"><span class="num">${s.status === 'done' ? ico(I.check, 13, '3') : i + 1}</span><div class="tx"><b>${esc(v.title)}</b>${v.detail ? `<span>${esc(v.detail)}</span>` : ''}</div>${rc ? imgBtn(`/api/media/${rc}`, `Ver comprobante de ${money(s.payload.amount)} en grande`) : ''}</div>`;
    }).join('')}</div>`;
  }
  if (ask) {
    h += `<div class="ask"><b>${esc(ask.question)}</b>`;
    if (S.writing) h += `<label for="tx">Tu respuesta para el agente</label><textarea id="tx" rows="3" placeholder="Escribí qué le decimos"></textarea><div class="acts"><button type="button" class="ghost" data-act="back">Cancelar</button><button type="button" class="pbtn" data-act="save-ans">Guardar respuesta</button></div>`;
    else h += `<div class="ops">${(ask.options ?? []).map((o, i) => `<button type="button" class="pillb" aria-pressed="false" data-o="${i}">${esc(o)}</button>`).join('')}<button type="button" class="pillb" aria-pressed="false" data-act="write">Escribir otra respuesta</button></div>`;
    h += '</div>';
  }
  if (msgStep) {
    const text = approved ? ((d.approval!.approved.find((a) => a.id === msgStep.id)?.text as string | undefined) ?? payloadOf(msgStep).text) : payloadOf(msgStep).text;
    const edited = !approved && S.edits[msgStep.id]?.text !== undefined;
    h += `<div class="reply"><span class="lbl">${approved ? 'RESPUESTA APROBADA · NO SE ENVIÓ' : edited ? 'VA A RESPONDER · EDITADO POR VOS' : 'VA A RESPONDER'}</span><div class="bb">${esc(text)}</div></div>`;
  }
  const banner = S.justApproved ? null : approved ? ['ok', 'Ya aprobaste este plan. En modo prueba no se envió ni se ejecutó nada.']
    : d.case.status === 'waiting_customer' ? ['wait', 'Esperando la respuesta de la clienta. El plan sigue cuando ella escriba.']
    : d.case.status === 'waiting_team' ? ['wait', 'Esperando la respuesta del equipo en WhatsApp.']
    : d.case.status === 'pending' ? ['out', 'El agente no hace nada más acá. Resolvelo por WhatsApp o en el sistema.']
    : d.case.status === 'resolved' ? ['ok', 'Este caso ya está resuelto.'] : null;
  if (banner) h += `<div class="bn st-${banner[0]}" role="status">${banner[1]}</div>`;
  h += `<div class="er" id="er" role="alert" hidden>${ico(I.alert, 20)}<span id="ert"></span></div>`;
  if (S.mode === 'edit') {
    h += `<div class="edit"><div class="tabs" role="tablist" aria-label="Forma de modificar"><button type="button" role="tab" aria-selected="true">Editar antes de aprobar</button></div><div role="tabpanel" style="display:flex;flex-direction:column;gap:14px">${fields.map(({ s, f }) => {
      const v = esc(payloadOf(s)[f.key] ?? ''), id = `f-${s.id}-${f.key}`, label = s.type === 'customer_message' ? 'Mensaje para la clienta' : f.label;
      return `<div class="fld"><label for="${id}">${label}</label>${f.kind === 'area' ? `<textarea id="${id}" rows="4" data-f="${s.id}.${f.key}">${v}</textarea>` : `<input id="${id}" data-f="${s.id}.${f.key}" value="${v}" ${f.kind === 'number' ? 'inputmode="decimal"' : ''}>`}</div>`;
    }).join('')}<div class="acts"><button type="button" class="ghost" data-act="back">Cancelar</button><button type="button" class="pbtn" data-act="save-edit">Guardar cambios</button></div></div></div>`;
  } else if (S.mode === 'out') {
    h += `<div class="edit"><div class="fld"><label for="tx">¿Por qué lo resolvés por fuera? (obligatorio)</label><textarea id="tx" rows="3" placeholder="Ej.: espero que Katia confirme por WhatsApp"></textarea></div><div class="acts"><button type="button" class="ghost" data-act="back">Cancelar</button><button type="button" class="pbtn" data-act="save-out">Resolver por fuera</button></div></div>`;
  }
  h += '</div>';
  const idle = S.mode === 'view' && !S.writing;
  let btns = '';
  if (idle) {
    if (S.justApproved || approved || d.case.status === 'resolved' || d.case.status === 'pending') btns = '<button type="button" class="pbtn" data-act="close">Cerrar</button>';
    else if (actionable && !ask) btns = `<button type="button" class="pbtn" data-act="approve" id="approve">Aprobar</button><button type="button" class="gbtn" data-act="edit" ${fields.length ? '' : 'disabled title="Este plan no tiene datos para modificar acá"'}>Modificar</button><button type="button" class="gbtn" data-act="out">Resolver por fuera</button>`;
    else btns = '<button type="button" class="gbtn" data-act="out">Resolver por fuera</button>';
  }
  h += `<div class="mft"><p class="mnote"><i></i>Modo prueba: aprobar no envía nada</p>${btns ? `<div class="btns">${btns}</div>` : ''}</div>`;
  return h;
}

function renderNotice() {
  const n = $('ntc');
  if (!n) return;
  n.innerHTML = S.notice ? `<div class="nt" role="status"><i></i><span>Llegó un mensaje nuevo y el plan se actualizó.</span><button type="button" data-act="${S.notice === 'live' ? 'reload' : 'dismiss'}">${S.notice === 'live' ? 'Ver el plan nuevo' : 'Entendido'}</button></div>` : '';
}
function renderCase() {
  if (!S.detail) return;
  body.innerHTML = caseHtml();
  renderNotice();
}
function showError(m: string) {
  const e = $('er');
  if (!e) return toast(m);
  $('ert').textContent = m;
  e.hidden = false;
}
const lock = (on: boolean) => body.querySelectorAll<HTMLButtonElement>('[data-act=approve],[data-act^=save],[data-o],[data-act=write]').forEach((b) => (b.disabled = on));

async function openCase(id: number, from: Element | null) {
  opener = from;
  const item = S.items.find((i) => i.case_id === id) ?? null;
  Object.assign(S, { curId: id, selItem: item, detail: null, mode: 'view', writing: false, notice: null, edits: {}, justApproved: false, chatOpen: false });
  body.innerHTML = `<div class="mhd"><span class="av"></span><div class="who2"><b id="cn">${esc(item?.customer_name ?? 'Caso')}</b></div><button type="button" class="x" data-act="close" aria-label="Cerrar">${ico(I.x, 18)}</button></div><div class="mbody"><p class="muted">Cargando…</p></div>`;
  if (!dlg.open) dlg.showModal();
  const t = detailTok.next();
  const { data } = await api<Detail>(`/api/cases/${id}`);
  if (!detailTok.ok(t)) return; // otro caso se abrió después: esta respuesta es vieja
  S.detail = data;
  S.notice = data.plan?.plan_changed ? 'seen' : null;
  renderCase();
}

function onClose() {
  const name = S.detail?.customer.name ?? S.selItem?.customer_name ?? 'La clienta';
  if (S.justApproved) toast(`${name}: pasó al historial.`);
  detailTok.next(); // una respuesta en vuelo ya no tiene dónde mostrarse
  Object.assign(S, { curId: null, selItem: null, detail: null, mode: 'view', writing: false, notice: null, edits: {}, justApproved: false });
  renderAll();
  const back = opener && document.contains(opener) ? opener : document.querySelector('.row') ?? $('main');
  (back as HTMLElement).focus();
}
/** Conecta la pantalla de Inicio: eventos, tiempo real y primera carga. */
export async function startInbox() {
  dlg.addEventListener('close', onClose);
  closeOnBackdrop(dlg);

  /** Manda una acción del caso abierto. Una por caso a la vez (flow.guard); la respuesta solo toca el caso para el que se mandó. */
  function post(path: string, payload: unknown, ok: string | null) {
    const d = S.detail!, caseId = d.case.id, planVersion = d.plan?.version ?? null;
    return inflight.run(`${caseId}:${path}`, async () => {
      const here = () => S.curId === caseId;
      lock(true);
      try {
        const { status, data } = await api<{ message?: string; error?: string }>(`/api/cases/${caseId}/${path}`, payload);
        if (status === 409 && data.error === 'plan_changed') { if (here()) { S.notice = 'live'; S.mode = 'view'; S.writing = false; renderCase(); } return; } // no se registró nada
        if (status >= 400) { lock(false); return here() ? showError(data.message ?? 'No se pudo guardar. Probá de nuevo.') : toast(data.message ?? 'No se pudo guardar. Probá de nuevo.'); }
        const { navigate } = settle(S, caseId, planVersion);
        if (path === 'approve') {
          if (navigate) { S.justApproved = true; S.mode = 'view'; const t = detailTok.next(); const fresh = (await api<Detail>(`/api/cases/${caseId}`)).data; if (detailTok.ok(t) && S.curId === caseId) { S.detail = fresh; S.notice = null; renderCase(); } }
          await loadInbox(); renderAll();
        } else {
          if (ok) toast(ok);
          await loadInbox();
          if (navigate) dlg.close(); else renderAll();
        }
      } catch { lock(false); showError('No se pudo conectar. Probá de nuevo.'); }
    });
  }

  body.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const rc = t.closest<HTMLElement>('[data-rc]');
    if (rc) { $<HTMLImageElement>('rcimg').src = rc.dataset.rc!; return rcd.showModal(); }
    const d = S.detail;
    const opt = t.closest<HTMLElement>('[data-o]');
    if (opt && d) {
      const ask = d.panel_questions.find((q) => q.answer === null);
      return void post('answer', { step_id: ask!.step_id, answer: ask!.options![Number(opt.dataset.o)]! }, 'Respuesta guardada. El agente va a armar la propuesta.');
    }
    const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'close') return dlg.close();
    if (act === 'chat') {
      S.chatOpen = !S.chatOpen; // en el lugar: no se vuelve a dibujar, así no se pierde lo que se escribe más abajo
      const box = body.querySelector<HTMLElement>('.chat')!, btn = box.querySelector('button')!;
      box.dataset.open = String(S.chatOpen);
      btn.setAttribute('aria-expanded', String(S.chatOpen));
      btn.querySelector('b')!.textContent = S.chatOpen ? 'Ocultar conversación' : 'Ver conversación';
      const th = $('thread');
      th.hidden = !S.chatOpen;
      if (S.chatOpen) th.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (!d) return;
    const focusFirst = () => body.querySelector<HTMLElement>('#tx, [data-f]')?.focus();
    if (act === 'reload') return void openCase(d.case.id, opener);
    if (act === 'dismiss') { S.notice = null; return renderNotice(); }
    if (act === 'edit') { S.mode = 'edit'; renderCase(); return focusFirst(); }
    if (act === 'out') { S.mode = 'out'; renderCase(); return focusFirst(); }
    if (act === 'write') { S.writing = true; renderCase(); return focusFirst(); }
    if (act === 'back') { const was = S.mode; S.mode = 'view'; S.writing = false; renderCase(); return void body.querySelector<HTMLElement>(was === 'edit' ? '[data-act=edit]' : was === 'out' ? '[data-act=out]' : '[data-act=write]')?.focus(); }
    if (act === 'approve') return void post('approve', { plan_version: d.plan!.version, ...(Object.keys(S.edits).length ? { edits: S.edits } : {}) }, null);
    if (act === 'save-edit') {
      const values: Record<string, string> = {};
      body.querySelectorAll<HTMLInputElement>('[data-f]').forEach((el) => (values[el.dataset.f!] = el.value));
      const r = buildEdits(segment(d), values);
      if (r.error) return showError(r.error);
      S.edits = r.edits;
      S.mode = 'view';
      return renderCase();
    }
    const tx = body.querySelector<HTMLTextAreaElement>('#tx');
    if (act === 'save-out' || act === 'save-ans') {
      const text = tx?.value.trim();
      if (!text) { showError(act === 'save-out' ? 'Escribí el motivo para poder dejarlo pendiente.' : 'Escribí una respuesta o elegí una opción.'); return tx?.focus(); }
      const ask = d.panel_questions.find((q) => q.answer === null);
      return void (act === 'save-out'
        ? post('pending', { reason: text }, 'Quedó para resolver por fuera.')
        : post('answer', { step_id: ask!.step_id, answer: text }, 'Respuesta guardada. El agente va a armar la propuesta.'));
    }
  });
  $('rcx').onclick = () => rcd.close();
  rcd.addEventListener('click', (e) => { if (e.target === rcd) rcd.close(); });

  // ---- lista: eventos ----
  $('list').addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('.row');
    if (row) void openCase(Number(row.dataset.id), row);
  });
  $('chips').addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const pick = t.closest<HTMLElement>('[data-pick]')?.dataset.pick;
    const menu = t.closest<HTMLElement>('[data-menu]')?.dataset.menu as 'filter' | 'sort' | undefined;
    let kind = S.menu;
    if (pick) { if (S.menu === 'filter') S.filter = pick as Filter; else S.sort = pick as Sort; S.menu = null; }
    else if (menu) { S.menu = S.menu === menu ? null : menu; kind = menu; }
    else return;
    renderAll();
    document.querySelector<HTMLElement>(`[data-menu="${kind}"]`)?.focus();
  });
  document.addEventListener('click', (e) => {
    if (S.menu && !(e.target as HTMLElement).closest('.chipw')) { S.menu = null; renderChips(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.menu) { const k = S.menu; S.menu = null; renderChips(); document.querySelector<HTMLElement>(`[data-menu=${k}]`)?.focus(); }
  });
  const search = $<HTMLInputElement>('buscar');
  search.addEventListener('input', () => { S.q = search.value; S.menu = null; renderAll(); });
  $('found').addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-clear]')) { S.q = ''; search.value = ''; renderAll(); search.focus(); }
  });
  $('conn').addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-reload]')) location.reload(); });

  // ---- en vivo (S5) ----
  async function onInbox() {
    await loadInbox();
    const d = S.detail, item = S.items.find((i) => i.case_id === S.curId);
    if (d?.plan && item && item.plan_version !== null && item.plan_version !== d.plan.version) S.notice = 'live'; // el plan del servidor es otro: se avisa y no se cambia el que se está mirando
    else if (d && S.mode === 'view' && !S.writing && !S.justApproved) await refreshDetail(S, detailTok, async (id) => (await api<Detail>(`/api/cases/${id}`)).data);
    renderAll();
    if (S.detail !== d && S.mode === 'view' && !S.writing) renderCase(); // solo se vuelve a dibujar si el detalle cambió: así no se pierde el foco
    else renderNotice();
  }
  const es = new EventSource('/api/events');
  es.addEventListener('inbox', () => void onInbox());
  es.onerror = () => { S.offline = true; renderConn(); };
  es.onopen = () => { if (S.offline) { S.offline = false; renderConn(); void onInbox(); } };

  await loadInbox();
  renderAll();
}
