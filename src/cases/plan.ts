import { z } from 'zod';
import { contentErrors } from './plan-rules.js';

const text = z.string().min(1);
const strict = <T extends z.core.$ZodShape>(shape: T) => z.strictObject(shape);

/** Lista blanca: solo estos tipos y acciones existen. */
export const stepSchema = z.union([
  strict({ type: z.literal('customer_message'), text }),
  strict({ type: z.literal('team_message'), to: text, text }),
  strict({ type: z.literal('panel_question'), question: text, options: z.array(text).optional() }),
  strict({ type: z.literal('wait'), wait_for: z.enum(['customer', 'team']), reason: text }),
  strict({
    type: z.literal('manual'),
    action: z.literal('register_payment'),
    amount: z.number().positive().finite(),
    account: text,
    operation_number: text.optional(),
    group_id: text.optional(),
    receipt_message_id: text.optional(),
  }),
  strict({ type: z.literal('manual'), action: z.literal('dispatch'), group_id: text }),
  strict({ type: z.literal('manual'), action: z.literal('team_task'), description: text, details: z.record(z.string(), z.union([z.string(), z.number()])).optional() }),
  strict({ type: z.literal('backoffice_change'), action: z.literal('update_shipping'), fields: z.record(z.string(), z.string()) }),
  strict({ type: z.literal('backoffice_change'), action: z.literal('create_ticket'), ticket_type: text, summary: text }),
]);

const ACTIONS: Record<string, string[]> = {
  manual: ['register_payment', 'dispatch', 'team_task'],
  backoffice_change: ['update_shipping', 'create_ticket'],
};
const TYPES = ['customer_message', 'team_message', 'panel_question', 'wait', 'manual', 'backoffice_change'];

export type Step = z.infer<typeof stepSchema>;
export interface Plan {
  wants_now: string;
  steps: Step[];
  panel_questions: { question: string; options?: string[] }[];
}
export type PlanResult = { ok: true; plan: Plan } | { ok: false; errors: string[] };

const planSchema = z.strictObject({
  wants_now: text,
  steps: z.array(z.unknown()),
  panel_questions: z.array(strict({ question: text, options: z.array(text).optional() })),
});

function stepErrors(raw: unknown, n: number): string[] {
  const r = stepSchema.safeParse(raw);
  if (r.success) return [];
  const s = raw as { type?: unknown; action?: unknown } | null;
  if (typeof s !== 'object' || s === null || typeof s.type !== 'string' || !TYPES.includes(s.type))
    return [`Paso ${n}: tipo de paso desconocido`];
  if (ACTIONS[s.type] && !ACTIONS[s.type]!.includes(s.action as string)) return [`Paso ${n}: acción no permitida para "${s.type}"`];
  return [`Paso ${n} (${s.type}): datos inválidos (${[...new Set(flat(r.error))].join('; ')})`];
}

// Las uniones de Zod ocultan el detalle en las ramas: se junta de todas.
function flat(err: z.ZodError): string[] {
  const out: string[] = [];
  const walk = (issues: readonly z.core.$ZodIssue[]) => {
    for (const i of issues) {
      if (i.code === 'invalid_union') for (const sub of i.errors) walk(sub);
      else out.push(i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message);
    }
  };
  walk(err.issues);
  return out;
}

/** Valida la salida del agente: forma, lista blanca y "el mensaje a la clienta va último en su tramo". */
export function validatePlan(input: unknown): PlanResult {
  const top = planSchema.safeParse(input);
  if (!top.success) return { ok: false, errors: [`El plan no tiene la forma esperada (${flat(top.error).join('; ')})`] };
  const errors = top.data.steps.flatMap((s, i) => stepErrors(s, i + 1));
  if (errors.length) return { ok: false, errors };
  const steps = top.data.steps as Step[];
  let sentToCustomer = false; // ya hubo un mensaje a la clienta en el tramo actual
  steps.forEach((s, i) => {
    if (s.type === 'wait') sentToCustomer = false;
    else if (sentToCustomer) errors.push(`Paso ${i + 1}: el mensaje a la clienta tiene que ser el último de su tramo (antes de la espera)`);
    else if (s.type === 'customer_message') sentToCustomer = true;
  });
  errors.push(...contentErrors(steps, top.data.panel_questions));
  if (errors.length) return { ok: false, errors };
  return { ok: true, plan: { ...top.data, steps } };
}
