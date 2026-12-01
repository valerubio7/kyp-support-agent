// Funciones puras del panel (texto en español llano, ediciones, teclado). Sin DOM: se prueban con bun:test.

export interface Step { id: number; type: string; action: string | null; payload: Record<string, unknown>; status: string; in_current_segment: boolean }
export interface InboxItem { case_id: number; status: string; plan_version: number | null; approved: boolean }

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 120000 → "$120.000" (separador de miles argentino, sin depender de Intl en el servidor de tests). */
export const money = (n: unknown) => {
  const v = Math.round(Number(n));
  return `${v < 0 ? '-' : ''}$${Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
};

export function initials(name: string | null) {
  const w = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? '?') + (w.length > 1 ? w[w.length - 1]![0]! : '')).toUpperCase();
}

export function ageText(seconds: number) {
  const m = Math.floor(seconds / 60);
  if (m < 1) return 'recién';
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} d`;
}

const str = (v: unknown) => String(v ?? '');
const pairs = (o: unknown) => Object.entries((o ?? {}) as Record<string, unknown>).map(([k, v]) => `${k}: ${v}`).join(', ');

/** Qué propone el agente para un paso, en una frase. `null`: el paso no se muestra como propuesta (mensaje a la clienta y esperas van aparte). */
export function proposalText(s: Pick<Step, 'type' | 'action' | 'payload'>): string | null {
  const p = s.payload;
  if (s.type === 'manual') {
    if (s.action === 'register_payment') return `Registrar pago de ${money(p.amount)} en ${str(p.account)}`;
    if (s.action === 'dispatch') return `Despachar la bolsa ${str(p.group_id)}`;
    if (s.action === 'team_task') return `${str(p.description)}${p.details ? ` (${pairs(p.details)})` : ''}. Esto lo hacés vos a mano.`;
  }
  if (s.type === 'backoffice_change') {
    if (s.action === 'update_shipping') return `Actualizar los datos de envío: ${pairs(p.fields)}`;
    if (s.action === 'create_ticket') return `Dejar registrado en el sistema (${str(p.ticket_type)}): ${str(p.summary)}`;
  }
  if (s.type === 'team_message') return `Avisarle al equipo (${str(p.to)}): ${str(p.text)}`;
  return null;
}

export const waitText = (p: Record<string, unknown>) => `Después queda esperando ${p.wait_for === 'team' ? 'al equipo' : 'a la clienta'}: ${str(p.reason)}`;

export const STATUS_LABEL: Record<string, string> = {
  needs_answer: 'Necesita tu respuesta',
  to_review: 'Por revisar',
  waiting_customer: 'Espera a la clienta',
  waiting_team: 'Espera al equipo',
  pending: 'Para después',
  resolved: 'Resuelto',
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

/** Cola de casos "por revisar": los ya aprobados o resueltos en esta sesión (con esa versión del plan) no vuelven. */
export const queue = (items: InboxItem[], handled: Record<number, number | null>) =>
  items.filter((i) => !i.approved && !(i.case_id in handled && handled[i.case_id] === i.plan_version));

export type Action = 'prev' | 'next' | 'conversation' | 'approve' | 'edit' | 'later' | 'cancel' | 'close';
/** Mapa de teclado del panel. `typing`: hay un campo de texto o un diálogo con el foco: no se interpreta nada salvo Esc. */
export function keyAction(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, ctx: { drawerOpen: boolean; mode: 'view' | 'edit' | 'later'; typing: boolean }): Action | null {
  if (ctx.drawerOpen) return e.key === 'Escape' ? 'close' : null;
  if (e.key === 'Escape') return ctx.mode !== 'view' ? 'cancel' : null;
  if (ctx.typing || e.ctrlKey || e.metaKey || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === 'arrowleft') return 'prev';
  if (k === 'arrowright') return 'next';
  if (k === 'v') return 'conversation';
  if (ctx.mode !== 'view') return null;
  return ({ a: 'approve', c: 'edit', d: 'later' } as const)[k as 'a' | 'c' | 'd'] ?? null;
}
