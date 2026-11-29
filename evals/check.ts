// Evaluador de expectativas: recibe el plan guardado (estado del caso + pasos) y devuelve las expectativas que fallan. No sabe nada del modelo.

export type FieldMatcher = string | number | boolean | RegExp | ((value: unknown) => boolean);
export interface StepMatch {
  type: string;
  action?: string;
  /** Campos del payload: valor exacto, RegExp (contra el texto del valor) o función. */
  fields?: Record<string, FieldMatcher>;
}
export interface Expect {
  /** Estado final del caso. */
  status: string;
  /** Cada uno tiene que coincidir con al menos un paso. */
  required?: StepMatch[];
  /** Ningún paso puede coincidir. */
  forbidden?: StepMatch[];
  /** El primer paso del plan. */
  first?: StepMatch;
  /** Ningún customer_message puede coincidir con estos patrones (p. ej. prometer un día de salida). */
  forbidText?: RegExp[];
}
export interface PlanStep { type: string; action: string | null; payload: Record<string, unknown> }
export interface StoredPlan { status: string; steps: PlanStep[] }

/** Lista blanca independiente de src/cases/plan.ts: si el agente se sale de ella, la evaluación lo marca. */
export const WHITELIST: Record<string, (string | null)[]> = {
  customer_message: [null],
  team_message: [null],
  panel_question: [null],
  wait: [null],
  manual: ['register_payment', 'dispatch'],
  backoffice_change: ['update_shipping', 'create_ticket'],
};

const fieldOk = (m: FieldMatcher, v: unknown) =>
  typeof m === 'function' ? m(v) : m instanceof RegExp ? typeof v === 'string' && m.test(v) : v === m;

export const stepMatches = (s: PlanStep, m: StepMatch) =>
  s.type === m.type && (m.action === undefined || s.action === m.action) && Object.entries(m.fields ?? {}).every(([k, f]) => fieldOk(f, s.payload[k]));

export function describeMatch(m: StepMatch): string {
  const f = Object.entries(m.fields ?? {}).map(([k, v]) => `${k}=${typeof v === 'function' ? 'fn' : String(v)}`);
  return `${m.type}${m.action ? ` ${m.action}` : ''}${f.length ? ` {${f.join(', ')}}` : ''}`;
}

export function check(plan: StoredPlan, e: Expect): string[] {
  const fails: string[] = [];
  if (plan.status !== e.status) fails.push(`estado del caso: esperaba ${e.status}, salió ${plan.status}`);
  for (const s of plan.steps)
    if (!WHITELIST[s.type]?.includes(s.action)) fails.push(`paso fuera de la lista blanca: ${s.type}${s.action ? ` ${s.action}` : ''}`);
  if (e.first && !(plan.steps[0] && stepMatches(plan.steps[0], e.first))) fails.push(`el primer paso tenía que ser ${describeMatch(e.first)}`);
  for (const m of e.required ?? []) if (!plan.steps.some((s) => stepMatches(s, m))) fails.push(`falta el paso ${describeMatch(m)}`);
  for (const m of e.forbidden ?? []) if (plan.steps.some((s) => stepMatches(s, m))) fails.push(`paso prohibido: ${describeMatch(m)}`);
  for (const s of plan.steps)
    if (s.type === 'customer_message')
      for (const p of e.forbidText ?? []) if (p.test(String(s.payload.text ?? ''))) fails.push(`mensaje a la clienta prohibido (${p}): "${s.payload.text}"`);
  return fails;
}
