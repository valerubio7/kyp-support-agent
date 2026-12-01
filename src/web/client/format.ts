// Funciones puras del panel (texto en español llano, ediciones, teclado). Sin DOM: se prueban con bun:test.

export interface Step { id: number; type: string; action: string | null; payload: Record<string, unknown>; status: string; in_current_segment: boolean }
export interface InboxItem { case_id: number; status: string; plan_version: number | null; approved: boolean }

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 120000 → "$120.000" (separador de miles argentino, sin depender de Intl en el servidor de tests). */
export const money = (n: unknown) => {
  const v = Math.round(Number(n));
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
};

/** Matiz estable por nombre (arena y terracota: terracota, arena, oliva, miel, rosa arcilla, azul pizarra) para el avatar. */
export const hue = (name: string | null) => [14, 34, 88, 44, 355, 208, 62][[...(name ?? '')].reduce((a, c) => a + c.charCodeAt(0), 0) % 7];

export function initials(name: string | null) {
  const w = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? '?') + (w.length > 1 ? w[w.length - 1]![0]! : '')).toUpperCase();
}

export function ageText(seconds: number) {
  const m = Math.floor(seconds / 60);
  if (m < 1) return 'recién';
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `hace ${h} h ${m % 60} min` : `hace ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'ayer' : `hace ${d} d`;
}

const str = (v: unknown) => String(v ?? '');
const pairs = (o: unknown) => Object.entries((o ?? {}) as Record<string, unknown>).map(([k, v]) => `${k}: ${v}`).join(', ');

/** Un paso del plan como la maqueta lo muestra: título y detalle con los datos exactos. `null`: no es un paso (las preguntas van en su caja). */
export function stepView(s: Pick<Step, 'type' | 'action' | 'payload'>): { title: string; detail: string } | null {
  const p = s.payload;
  const T = (title: string, detail = '') => ({ title, detail });
  if (s.type === 'panel_question') return null;
  if (s.type === 'customer_message') return T('Responderle');
  if (s.type === 'wait') return T(p.wait_for === 'team' ? 'Esperar la respuesta del equipo' : 'Esperar a la clienta', str(p.reason));
  if (s.type === 'team_message') return T(`Avisarle al equipo (${str(p.to)})`, `Con el texto “${str(p.text)}”`);
  if (s.action === 'register_payment')
    return T(`Registrar pago de ${money(p.amount)}`, [p.account && `Cuenta ${str(p.account)}`, p.operation_number && `op. ${str(p.operation_number)}`, p.group_id && `grupo ${str(p.group_id)}`].filter(Boolean).join(' · '));
  if (s.action === 'dispatch') return T(`Pasar el pedido ${str(p.group_id)} a despacho`);
  if (s.action === 'team_task') return T(str(p.description), `${p.details ? `${pairs(p.details)}. ` : ''}Esto lo hacés vos a mano.`);
  if (s.action === 'update_shipping') return T('Actualizar los datos de envío', pairs(p.fields));
  if (s.action === 'create_ticket') return T(`Dejar registrado en el sistema (${str(p.ticket_type)})`, str(p.summary));
  return T('Paso del plan');
}

/** Estado del caso: rótulo de la maqueta y clase de color (st-*). */
export const ST: Record<string, { label: string; cls: string }> = {
  to_review: { label: 'Por revisar', cls: 'rev' },
  needs_answer: { label: 'Necesita tu decisión', cls: 'ans' },
  waiting_customer: { label: 'Esperando a la clienta', cls: 'wait' },
  waiting_team: { label: 'Esperando al equipo', cls: 'wait' },
  pending: { label: 'Se resuelve por fuera', cls: 'out' },
  resolved: { label: 'Resuelto', cls: 'ok' },
};

/** Campos que se pueden editar en la pantalla "Cambiar" (subconjunto de la lista blanca del servidor). */
export interface Field { key: string; label: string; kind: 'text' | 'number' | 'area' }
const F = (key: string, label: string, kind: Field['kind'] = 'text'): Field => ({ key, label, kind });
export function editableFields(s: Pick<Step, 'type' | 'action' | 'payload'>): Field[] {
  if (s.type === 'customer_message') return [F('text', 'Respuesta a la clienta', 'area')];
  if (s.action === 'register_payment') return [F('amount', 'Monto', 'number'), F('account', 'Cuenta'), F('operation_number', 'Número de operación'), F('group_id', 'Bolsa')];
  if (s.action === 'dispatch') return [F('group_id', 'Bolsa')];
  if (s.action === 'team_task') return [F('description', 'Qué hay que hacer', 'area')];
  if (s.action === 'create_ticket') return [F('ticket_type', 'Tipo'), F('summary', 'Resumen', 'area')];
  return []; // update_shipping: `fields` es un objeto; se aprueba tal cual o se deja para después
}

/** Solo lo que cambió: `{ [stepId]: { campo: valor } }`. `values` viene como `"<stepId>.<campo>" → texto`. Un monto vacío o no numérico no se manda: `error` dice por qué. */
export function buildEdits(steps: Step[], values: Record<string, string>) {
  const edits: Record<string, Record<string, unknown>> = {};
  for (const s of steps) {
    for (const f of editableFields(s)) {
      const raw = values[`${s.id}.${f.key}`];
      if (raw === undefined) continue;
      let next: string | number = raw.trim();
      if (f.kind === 'number') {
        next = next === '' ? NaN : Number(next.replace(',', '.'));
        if (!Number.isFinite(next)) return { edits: {}, error: `${f.label}: escribí un número válido.` };
      }
      if (next === (s.payload[f.key] ?? (f.kind === 'number' ? 0 : ''))) continue;
      if (f.kind !== 'number' && next === '' && s.payload[f.key] === undefined) continue;
      (edits[String(s.id)] ??= {})[f.key] = next;
    }
  }
  return { edits, error: null as string | null };
}

/** Casos a mostrar: un caso por revisar o por responder que ya se aprobó (o se atendió en esta sesión con esa versión del plan) no vuelve; pasa al historial. */
export const queue = (items: InboxItem[], handled: Record<number, number | null>) =>
  items.filter((i) => !(['to_review', 'needs_answer'].includes(i.status) && (i.approved || (i.case_id in handled && handled[i.case_id] === i.plan_version))));

export const phoneText = (p: string | null) => (p ? `+${p}` : '');

const TZ = 'America/Argentina/Buenos_Aires';
const fmt = (o: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat('es-AR', { timeZone: TZ, ...o }).format(d);
/** "10:20" en hora de Buenos Aires (el servidor corta los días con esa zona). */
export const hhmm = (iso: string | Date) => fmt({ hour: '2-digit', minute: '2-digit', hour12: false }, new Date(iso));
/** 'YYYY-MM-DD' de hoy en Buenos Aires. */
export const dayKey = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const cap = (t: string) => t.replace(/^./, (c) => c.toUpperCase());
/** "Hoy · sábado 21 de noviembre", "Ayer · …", "Jueves 19 de noviembre". */
export function dayLabel(day: string, today = dayKey()) {
  const d = new Date(`${day}T12:00:00-03:00`);
  const long = fmt({ weekday: 'long', day: 'numeric', month: 'long' }, d).replace(',', '');
  const diff = Math.round((Date.parse(`${today}T12:00:00-03:00`) - d.getTime()) / 86400_000);
  return diff === 0 ? `Hoy · ${long}` : diff === 1 ? `Ayer · ${long}` : cap(long);
}
export const dayDiff = (day: string, today = dayKey()) => Math.round((Date.parse(`${today}T12:00:00-03:00`) - Date.parse(`${day}T12:00:00-03:00`)) / 86400_000);

/** Quita acentos y pasa a minúsculas: la búsqueda no distingue "María" de "maria". */
export const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** ¿Coincide la búsqueda con el nombre o con los dígitos visibles del teléfono (el servidor lo manda enmascarado)? */
export function matchesQuery(q: string, name: string | null, phone: string | null) {
  const t = norm(q.trim());
  if (!t) return true;
  const digits = q.replace(/\D/g, '');
  if (digits.length >= 3 && /^[\d\s+()-]+$/.test(q.trim())) return (phone ?? '').replace(/\D/g, '').includes(digits.replace(/^0/, ''));
  return norm(name ?? '').includes(t);
}

export interface SavedStep { type: string; action?: string; id?: number; [k: string]: unknown }
/** Un paso guardado en una aprobación (`{type, action, ...datos}`) con la forma de `Step`. */
export const savedView = (s: SavedStep) => {
  const { type, action, id: _id, ...payload } = s;
  return stepView({ type, action: action ?? null, payload });
};

/** Qué cambió entre lo propuesto y lo aprobado: una línea por campo editado, con los nombres de la pantalla de edición. */
export function editLines(proposed: SavedStep[] | null, approved: SavedStep[] | null) {
  const out: string[] = [];
  for (const [i, a] of (approved ?? []).entries()) {
    const p = proposed?.[i];
    if (!p) continue;
    const { type, action, id: _id, ...payload } = p;
    for (const f of editableFields({ type, action: action ?? null, payload })) {
      if (JSON.stringify(p[f.key] ?? null) !== JSON.stringify(a[f.key] ?? null)) out.push(`${f.label}: ${f.kind === 'number' ? money(p[f.key]) : `“${str(p[f.key])}”`} → ${f.kind === 'number' ? money(a[f.key]) : `“${str(a[f.key])}”`}`);
    }
  }
  return out;
}
