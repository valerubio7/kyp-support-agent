// Cliente del panel: una tarjeta por caso. Sin framework; render por plantillas con `esc` en todo texto que viene del servidor.
import { guard, latest, refreshDetail, settle } from './flow.js';
import { type Action, type InboxItem, type Step, ageText, buildEdits, editableFields, esc, initials, keyAction, money, proposalText, queue, waitText } from './format.js';

interface Msg { id: number; direction: string; kind: string; body: string | null; transcript: string | null; media_mimetype: string | null; media_url: string | null; sent_at: string | null }
interface Question { step_id: number; question: string; options: string[] | null; answer: string | null }
interface Detail {
  case: { id: number; status: string };
  customer: { name: string | null };
  thread: Msg[];
  plan: { id: number; version: number; wants_now: string; steps: Step[] } | null;
  panel_questions: Question[];
  approval: unknown;
  backoffice: { balance: unknown; active_groups: unknown[] } | null;
}
type Item = InboxItem & { customer_name: string | null; wants_now: string | null; age_seconds: number };
type Mode = 'view' | 'edit' | 'later';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const card = $('card');
const inflight = guard(), detailTok = latest();
const state = { items: [] as Item[], handled: {} as Record<number, number | null>, curId: null as number | null, detail: null as Detail | null, mode: 'view' as Mode, changed: false };

// ---- tema ----
const root = document.documentElement;
function setTheme(t: string, save = false) {
  root.dataset.theme = t;
  document.querySelectorAll<HTMLElement>('.theme button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === t)));
  if (save) try { localStorage.setItem('kyp-theme', t); } catch {}
}
setTheme(root.dataset.theme ?? 'light');
document.querySelectorAll<HTMLElement>('.theme button').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.t!, true)));

// ---- red ----
async function api<T = any>(url: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (res.status === 401) { location.href = '/login'; throw new Error('sin sesión'); }
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}
let toastTimer: ReturnType<typeof setTimeout>;
function toast(m: string) {
  const t = $('toast');
  t.textContent = m;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 3600);
}

// ---- cola ----
const rest = () => queue(state.items, state.handled) as Item[];
const idx = () => Math.max(0, rest().findIndex((i) => i.case_id === state.curId));

async function loadInbox() {
  const { data } = await api<{ items: Item[] }>('/api/inbox?tab=attention');
  state.items = data.items ?? [];
}
async function open(id: number | null) {
  state.curId = id;
  state.mode = 'view';
  state.changed = false;
  const t = detailTok.next();
  const detail = id === null ? null : (await api<Detail>(`/api/cases/${id}`)).data;
  if (!detailTok.ok(t)) return; // otro open() salió después: esta respuesta es vieja
  state.detail = detail;
  render();
  $('who')?.focus();
}
async function go(d: number) {
  const r = rest(), n = idx() + d;
  if (n >= 0 && n < r.length) await open(r[n]!.case_id);
}
/** Marca como atendido el caso para el que se mandó el pedido; solo navega si ese caso sigue abierto. */
async function advance(caseId: number, planVersion: number | null, msg: string) {
  const r = rest(), i = r.findIndex((x) => x.case_id === caseId);
  const { navigate } = settle(state, caseId, planVersion);
  toast(msg);
  const next = r[i + 1] ?? r[i - 1];
  await loadInbox();
  if (!navigate) return render(); // el usuario ya está en otro caso: no se lo toca
  await open(next && rest().some((x) => x.case_id === next.case_id) ? next.case_id : (rest()[0]?.case_id ?? null));
}

// ---- vistas ----
const imgBtn = (url: string, label: string) =>
  `<button type="button" class="thumb" data-rc="${esc(url)}" aria-label="${esc(label)}"><img src="${esc(url)}" alt="" loading="lazy"></button>`;
const textArea = (label: string, ph: string, err: string, okLabel: string) =>
  `<div><label class="lbl" for="tx">${label}</label><textarea id="tx" placeholder="${ph}"></textarea><p class="err" id="er" role="alert" hidden>${err}</p></div><div class="row2"><button type="button" class="btn p" id="ok">${okLabel}</button><button type="button" class="btn" id="back">Volver <kbd>Esc</kbd></button></div>`;

function render() {
  const r = rest(), d = state.detail, n = r.length;
  $('count').innerHTML = n ? `<b>${idx() + 1} de ${n}</b> por revisar` : '';
  ($('prev') as HTMLButtonElement).disabled = idx() <= 0;
  ($('next') as HTMLButtonElement).disabled = idx() >= n - 1;
  if (!d) {
    card.innerHTML = '<div class="empty"><h1>Por ahora no queda nada</h1><p class="want muted">Cuando llegue un mensaje nuevo, aparece acá.</p></div>';
    return;
  }
  const item = state.items.find((i) => i.case_id === state.curId);
  const ask = d.panel_questions.find((q) => q.answer === null);
  const steps = (d.plan?.steps ?? []).filter((s) => s.in_current_segment && s.status !== 'done');
  const msg = steps.find((s) => s.type === 'customer_message');
  const wait = steps.find((s) => s.type === 'wait');
  const fields = steps.flatMap((s) => editableFields(s).map((f) => ({ s, f })));
  const stateLbl = ask ? '<span class="dot ask"></span>Necesita tu respuesta' : '<span class="dot rev"></span>Por revisar';
  const ficha = d.backoffice && typeof d.backoffice.balance === 'number' ? ` · Saldo ${money(d.backoffice.balance)} · ${d.backoffice.active_groups.length} bolsas activas` : '';
  let h = `<div class="notice" id="notice" role="status" ${state.changed ? '' : 'hidden'}>El plan cambió mientras lo mirabas. <button type="button" class="btn s" id="reload">Ver el plan nuevo</button></div>`;
  h += `<div class="head"><span class="avatar" aria-hidden="true">${esc(initials(d.customer.name))}</span><div><h1 id="who" tabindex="-1">${esc(d.customer.name ?? 'Sin nombre')}</h1><p class="meta">${stateLbl} · ${item ? esc(ageText(item.age_seconds)) : ''}${esc(ficha)}</p></div><button type="button" class="btn g" id="vc">Ver conversación <kbd>V</kbd></button></div>`;
  h += `<div><p class="lbl">Qué quiere</p><p class="want">${esc(d.plan?.wants_now ?? 'Todavía no hay una propuesta del agente.')}</p></div>`;
  if (state.mode === 'later') h += textArea('¿Por qué lo dejás para después? (obligatorio)', 'Por ejemplo: espero que Katia confirme', 'Escribí el motivo para poder dejarlo pendiente.', 'Dejar pendiente');
  else if (ask) {
    h += `<div><p class="lbl">Pregunta del agente</p><p class="q">${esc(ask.question)}</p></div>`;
    if (state.mode === 'edit') h += textArea('Tu respuesta para el agente', 'Escribí qué le decimos', 'Escribí una respuesta o elegí una opción.', 'Guardar respuesta');
    else h += `<div class="opts">${(ask.options ?? []).map((o, i) => `<button type="button" class="btn" data-o="${i}">${esc(o)}</button>`).join('')}</div><div class="row2"><button type="button" class="btn g" id="edit">Escribir otra respuesta <kbd>C</kbd></button><button type="button" class="btn g" id="later">Dejar para después <kbd>D</kbd></button></div>`;
  } else if (d.plan) {
    h += '<div><p class="lbl">Lo que propone el agente</p>';
    for (const s of steps) {
      const t = proposalText(s);
      if (!t) continue;
      const rc = s.payload.receipt_message_id;
      const op = s.action === 'register_payment' && s.payload.operation_number ? `<span>Operación ${esc(s.payload.operation_number)}</span>` : '';
      h += rc ? `<div class="pay">${imgBtn(`/api/media/${rc}`, `Ver comprobante de ${money(s.payload.amount)} en grande`)}<div><strong>${esc(t)}</strong>${op}</div></div>` : `<p class="step">${esc(t)}</p>`;
    }
    if (!steps.some((s) => proposalText(s))) h += '<p class="step">Nada para cargar en el sistema.</p>';
    if (wait) h += `<p class="meta">${esc(waitText(wait.payload))}</p>`;
    h += '</div>';
    if (state.mode === 'edit') {
      h += '<div class="edit">' + fields.map(({ s, f }) => {
        const v = esc(s.payload[f.key] ?? ''), id = `f-${s.id}-${f.key}`;
        return `<div><label class="lbl" for="${id}">${f.label}</label>${f.kind === 'area' ? `<textarea id="${id}" data-f="${s.id}.${f.key}">${v}</textarea>` : `<input id="${id}" data-f="${s.id}.${f.key}" value="${v}" ${f.kind === 'number' ? 'inputmode="decimal"' : ''}>`}</div>`;
      }).join('') + '</div><p class="err" id="er" role="alert" hidden></p><div class="row2"><button type="button" class="btn p" id="ok">Guardar y aprobar</button><button type="button" class="btn" id="back">Cancelar <kbd>Esc</kbd></button></div>';
    } else if (d.approval) h += '<p class="step">Ya aprobaste este plan. Seguí con el próximo.</p>';
    else {
      if (msg) h += `<div><p class="lbl">Y responderle esto</p><p class="quote">${esc(msg.payload.text)}</p></div>`;
      h += `<div class="acts"><button type="button" class="btn p" id="approve">Aprobar <kbd>A</kbd></button><button type="button" class="btn" id="edit" ${fields.length ? '' : 'disabled'}>Cambiar <kbd>C</kbd></button><button type="button" class="btn" id="later">Dejar para después <kbd>D</kbd></button></div>`;
    }
  } else h += '<div class="acts"><button type="button" class="btn" id="later">Dejar para después <kbd>D</kbd></button></div>';
  card.innerHTML = h;
  wire(d, steps, ask);
}

function showError(m: string) {
  const e = $('er');
  e.textContent = m;
  e.hidden = false;
}
function setMode(m: Mode) {
  state.mode = m;
  render();
  document.querySelector<HTMLElement>('#tx, [data-f]')?.focus();
}

function wire(d: Detail, steps: Step[], ask: Question | undefined) {
  const click = (id: string, fn: () => unknown) => { const el = document.getElementById(id); if (el) el.onclick = () => void fn(); };
  click('vc', openDrawer);
  click('reload', () => open(state.curId));
  click('edit', () => setMode('edit'));
  click('later', () => setMode('later'));
  click('back', () => { state.mode = 'view'; render(); (document.getElementById('edit') ?? document.getElementById('later'))?.focus(); });
  const caseId = d.case.id, planVersion = d.plan?.version ?? null;
  const post = (path: string, body: unknown, ok: string) => inflight.run(`${caseId}:${path}`, async () => {
    const lock = (on: boolean) => document.querySelectorAll<HTMLButtonElement>('#approve,#ok,[data-o]').forEach((b) => (b.disabled = on));
    const here = () => state.curId === caseId; // la respuesta puede llegar con otro caso abierto
    lock(true);
    try {
      const { status, data } = await api<{ message?: string; error?: string }>(`/api/cases/${caseId}/${path}`, body);
      if (status === 409 && data.error === 'plan_changed') { if (!here()) return; state.changed = true; state.mode = 'view'; return render(); } // aviso "el plan cambió"; no se registró nada
      if (status >= 400) { lock(false); return here() && document.getElementById('er') ? showError(data.message ?? 'No se pudo guardar. Probá de nuevo.') : toast(data.message ?? 'No se pudo guardar. Probá de nuevo.'); }
      await advance(caseId, planVersion, ok);
    } catch { lock(false); toast('No se pudo conectar. Probá de nuevo.'); }
  });
  const answer = (text: string) => post('answer', { step_id: ask!.step_id, answer: text }, 'Respuesta guardada. El agente va a armar la propuesta.');
  click('approve', () => post('approve', { plan_version: d.plan!.version }, 'Aprobada. En modo prueba no se envió nada.'));
  document.querySelectorAll<HTMLElement>('[data-o]').forEach((b) => (b.onclick = () => void answer(ask!.options![Number(b.dataset.o)]!)));
  click('ok', () => {
    const tx = document.getElementById('tx') as HTMLTextAreaElement | null;
    if (tx) {
      const t = tx.value.trim();
      if (!t) { document.getElementById('er')!.hidden = false; return tx.focus(); }
      return state.mode === 'later' ? post('pending', { reason: t }, 'Quedó pendiente.') : answer(t);
    }
    const values: Record<string, string> = {};
    document.querySelectorAll<HTMLInputElement>('[data-f]').forEach((el) => (values[el.dataset.f!] = el.value));
    const { edits, error } = buildEdits(steps, values);
    if (error) return showError(error);
    return post('approve', { plan_version: d.plan!.version, edits }, 'Aprobada con tus cambios. En modo prueba no se envió nada.');
  });
}

// ---- conversación ----
const dr = $('drawer'), sc = $('scrim');
let opener: Element | null = null;
function bubble(m: Msg) {
  const mime = m.media_mimetype ?? '';
  const media = !m.media_url ? '' : mime.startsWith('image/') ? imgBtn(m.media_url, 'Ver imagen en grande') : mime.startsWith('audio/') ? `<audio controls src="${esc(m.media_url)}"></audio>` : `<a href="${esc(m.media_url)}" target="_blank" rel="noopener">Ver archivo</a>`;
  const text = m.transcript ? `<em>Audio:</em> ${esc(m.transcript)}` : esc(m.body ?? '');
  const when = m.sent_at ? new Date(m.sent_at).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  return `<div class="msg ${m.direction === 'outbound' ? 'team' : ''}">${media}${text ? `<p>${text}</p>` : ''}<small>${m.direction === 'outbound' ? 'Equipo · ' : ''}${esc(when)}</small></div>`;
}
function openDrawer() {
  if (!state.detail) return;
  opener = document.activeElement;
  $('dt').textContent = `Conversación con ${state.detail.customer.name ?? 'la clienta'}`;
  const t = $('thread');
  t.innerHTML = state.detail.thread.map(bubble).join('') || '<p class="muted">Todavía no hay mensajes.</p>';
  dr.hidden = sc.hidden = false;
  t.scrollTop = t.scrollHeight;
  $('dclose').focus();
}
function closeDrawer() {
  dr.hidden = sc.hidden = true;
  if (opener && document.contains(opener)) (opener as HTMLElement).focus();
}
$('dclose').onclick = closeDrawer;
sc.onclick = closeDrawer;
const rcd = $<HTMLDialogElement>('rcd');
let rcFrom: Element | null = null;
document.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLElement>('[data-rc]');
  if (!b) return;
  rcFrom = b;
  $<HTMLImageElement>('rcimg').src = b.dataset.rc!;
  rcd.showModal();
});
$('rcx').onclick = () => rcd.close();
rcd.addEventListener('close', () => rcFrom && document.contains(rcFrom) && (rcFrom as HTMLElement).focus());

// ---- teclado ----
$('prev').onclick = () => void go(-1);
$('next').onclick = () => void go(1);
const actions: Record<Action, () => void> = {
  prev: () => void go(-1),
  next: () => void go(1),
  conversation: () => $('vc')?.click(),
  approve: () => $('approve')?.click(),
  edit: () => $('edit')?.click(),
  later: () => $('later')?.click(),
  cancel: () => { state.mode = 'view'; render(); },
  close: closeDrawer,
};
document.addEventListener('keydown', (ev) => {
  const typing = /^(TEXTAREA|INPUT)$/.test((ev.target as HTMLElement).tagName) || !!document.querySelector('dialog[open]');
  if (!dr.hidden && ev.key === 'Tab') {
    const f = dr.querySelectorAll<HTMLElement>('button,[tabindex="0"]'), a = f[0]!, z = f[f.length - 1]!;
    if (ev.shiftKey && document.activeElement === a) { ev.preventDefault(); z.focus(); }
    else if (!ev.shiftKey && document.activeElement === z) { ev.preventDefault(); a.focus(); }
  }
  const a = keyAction(ev, { drawerOpen: !dr.hidden, mode: state.mode, typing });
  if (a && !(a === 'close' && document.querySelector('dialog[open]'))) actions[a]();
});

// ---- en vivo ----
async function onInbox() {
  await loadInbox();
  const d = state.detail, item = state.items.find((i) => i.case_id === state.curId);
  if (d?.plan && item && item.plan_version !== null && item.plan_version !== d.plan.version) state.changed = true; // el plan del servidor es otro: se avisa y no se cambia el que se está mirando
  else if (d && state.mode === 'view' && dr.hidden) await refreshDetail(state, detailTok, async (id) => (await api<Detail>(`/api/cases/${id}`)).data);
  if (state.mode === 'view' && dr.hidden) render();
  else $('count').innerHTML = rest().length ? `<b>${idx() + 1} de ${rest().length}</b> por revisar` : '';
  if (state.changed) $('notice')?.removeAttribute('hidden');
}
new EventSource('/api/events').addEventListener('inbox', () => void onInbox());

await loadInbox();
await open(rest()[0]?.case_id ?? null);
