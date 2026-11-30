import type pg from 'pg';
import type { Backoffice } from '../backoffice/port.js';
import type { ReplanHandler } from '../cases/queue.js';
import { validatePlan, type Plan } from '../cases/plan.js';
import { threadErrors, type ThreadFacts } from '../cases/plan-rules.js';
import { getOrOpenCase, savePlan, setCaseStatus } from '../cases/repo.js';
import { buildContext } from './context.js';
import type { ChatMessage, ChatModel } from './port.js';
import { createToolRunner, MAX_TOOL_ITERATIONS, toolDefs } from './tools.js';

export interface TurnDeps { pool: pg.Pool; model: ChatModel; backoffice: Backoffice; voicePath: string }

// savePlan solo guarda pasos: las preguntas para el panel se guardan como pasos panel_question (al principio) para que no se pierdan.
function withQuestionSteps(plan: Plan): Plan {
  // El modelo a veces pone la misma pregunta en los dos lados con otra redacción: si ya hay pasos panel_question, panel_questions se ignora.
  if (plan.steps.some((s) => s.type === 'panel_question')) return plan;
  const extra = plan.panel_questions.map((q) => ({ type: 'panel_question' as const, ...q }));
  return { ...plan, steps: [...extra, ...plan.steps] };
}

async function checkPlan(pool: pg.Pool, customerId: number, text: string): Promise<{ ok: true; plan: Plan } | { ok: false; errors: string[] }> {
  const body = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, errors: ['La respuesta no es un JSON válido: devolvé solo el objeto JSON.'] };
  }
  const r = validatePlan(json);
  if (!r.ok) return r;
  // Fuera del try del JSON: si estas consultas lanzan, el turno falla con su error real (no "JSON inválido").
  const facts: ThreadFacts = {
    messageIds: new Set((await pool.query<{ id: string }>('SELECT id FROM messages WHERE customer_id = $1', [customerId])).rows.map((m) => String(m.id))),
    teamContacts: (await pool.query<{ name: string; phone: string }>('SELECT name, phone FROM team_contacts')).rows,
    pendingQuestion:
      (
        await pool.query(
          `SELECT 1 FROM cases c JOIN steps s ON s.plan_id = c.current_plan_id
            WHERE c.customer_id = $1 AND c.status <> 'resolved' AND s.type IN ('panel_question', 'team_message') AND s.status <> 'done' LIMIT 1`,
          [customerId],
        )
      ).rowCount! > 0,
  };
  const errors = threadErrors(r.plan, facts);
  return errors.length ? { ok: false, errors } : r;
}

/**
 * Un turno: contexto → herramientas de lectura → plan validado → savePlan. No ejecuta ni envía nada.
 * Cualquier falla deja el caso en needs_answer con el motivo (y el plan vigente intacto); nunca lanza.
 */
export async function runAgentTurn({ pool, model, backoffice, voicePath }: TurnDeps, customerId: number): Promise<void> {
  try {
    const ctx = await buildContext({ pool, backoffice, voicePath }, customerId);
    const runTool = createToolRunner(backoffice);
    const messages: ChatMessage[] = [...ctx.messages];
    let rounds = 0;
    let errors: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      let text: string | undefined;
      while (text === undefined) {
        const reply = await model.complete({ system: ctx.system, messages, tools: toolDefs });
        if ('text' in reply) {
          text = reply.text;
          break;
        }
        if (++rounds > MAX_TOOL_ITERATIONS) throw new Error(`el agente superó las ${MAX_TOOL_ITERATIONS} vueltas de herramientas`);
        messages.push({ role: 'assistant', toolCalls: reply.toolCalls });
        for (const c of reply.toolCalls) messages.push({ role: 'tool', toolCallId: c.id, content: await runTool(c.name, c.args) });
      }
      const r = await checkPlan(pool, customerId, text);
      if (r.ok) {
        const k = await getOrOpenCase(pool, customerId);
        await savePlan(pool, k.id, withQuestionSteps(r.plan), ctx.lastMessageId);
        return;
      }
      errors = r.errors;
      messages.push(
        { role: 'assistant', text },
        { role: 'user', content: [{ type: 'text', text: `Tu plan no es válido. Corregilo y devolvé solo el JSON completo:\n- ${errors.join('\n- ')}` }] },
      );
    }
    await fail(pool, customerId, `El plan del agente no es válido: ${errors.join(' | ')}`);
  } catch (err) {
    await fail(pool, customerId, `El agente falló: ${(err as Error).message}`);
  }
}

async function fail(pool: pg.Pool, customerId: number, reason: string): Promise<void> {
  console.error(`Turno del agente fallido (clienta ${customerId}): ${reason}`);
  try {
    const k = await getOrOpenCase(pool, customerId);
    await setCaseStatus(pool, k.id, 'needs_answer', reason.slice(0, 500));
  } catch (err) {
    console.error('No se pudo registrar la falla del turno:', (err as Error).message);
  }
}

export function makeReplanHandler(deps: TurnDeps): ReplanHandler {
  return (customerId) => runAgentTurn(deps, customerId);
}
