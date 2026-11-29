import type pg from 'pg';
import { validatePlan, type Plan } from './plan.js';

export type CaseStatus = 'to_review' | 'needs_answer' | 'waiting_customer' | 'waiting_team' | 'pending' | 'resolved';
export interface CaseRow { id: string; customer_id: string; status: CaseStatus; current_plan_id: string | null; pending_reason: string | null }

/** El caso no resuelto de la clienta; si no hay (o está resuelto), abre uno nuevo. Seguro ante llamadas simultáneas. */
export async function getOrOpenCase(pool: pg.Pool, customerId: number | string): Promise<CaseRow> {
  await pool.query(
    `INSERT INTO cases (customer_id) VALUES ($1) ON CONFLICT (customer_id) WHERE status <> 'resolved' DO NOTHING`,
    [customerId],
  );
  return (await pool.query<CaseRow>(`SELECT * FROM cases WHERE customer_id = $1 AND status <> 'resolved'`, [customerId])).rows[0]!;
}

export async function setCaseStatus(pool: pg.Pool, caseId: number | string, status: CaseStatus, pendingReason: string | null = null): Promise<void> {
  await pool.query('UPDATE cases SET status = $2, pending_reason = $3, updated_at = now() WHERE id = $1', [caseId, status, pendingReason]);
}

/**
 * Guarda una versión nueva e inmutable del plan: hereda primero los pasos `done` del anterior y deja el caso
 * en needs_answer (hay preguntas para el panel) o to_review. Un plan inválido lanza y no escribe nada.
 */
export async function savePlan(
  pool: pg.Pool,
  caseId: number | string,
  plan: Plan,
  triggeredByMessageId: number | string | null,
): Promise<{ planId: string; version: number; status: CaseStatus }> {
  const v = validatePlan(plan);
  if (!v.ok) throw new Error(`Plan inválido: ${v.errors.join(' | ')}`);
  const { steps, panel_questions, wants_now } = v.plan;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // El lock del caso serializa versiones: dos planes simultáneos no chocan con UNIQUE (case_id, version).
    const c = (await client.query('SELECT status, current_plan_id FROM cases WHERE id = $1 FOR UPDATE', [caseId])).rows[0];
    if (!c) throw new Error(`Caso ${caseId} inexistente`);
    if (c.status === 'resolved') throw new Error(`El caso ${caseId} está resuelto: no admite planes nuevos`);
    const version = (await client.query('SELECT COALESCE(max(version), 0) + 1 AS v FROM plans WHERE case_id = $1', [caseId])).rows[0].v;
    const planId = (
      await client.query('INSERT INTO plans (case_id, version, wants_now, triggered_by_message_id) VALUES ($1,$2,$3,$4) RETURNING id', [
        caseId, version, wants_now, triggeredByMessageId,
      ])
    ).rows[0].id;
    let position = 0;
    if (c.current_plan_id) {
      const done = await client.query(
        `SELECT id, type, action, payload FROM steps WHERE plan_id = $1 AND status = 'done' ORDER BY position`,
        [c.current_plan_id],
      );
      for (const s of done.rows)
        await client.query(
          `INSERT INTO steps (plan_id, position, type, action, payload, status, inherited_from) VALUES ($1,$2,$3,$4,$5,'done',$6)`,
          [planId, position++, s.type, s.action, s.payload, s.id],
        );
    }
    for (const { type, action, ...payload } of steps as (Record<string, unknown> & { type: string; action?: string })[])
      await client.query('INSERT INTO steps (plan_id, position, type, action, payload) VALUES ($1,$2,$3,$4,$5)', [
        planId, position++, type, action ?? null, JSON.stringify(payload),
      ]);
    const status: CaseStatus = panel_questions.length || steps.some((s) => s.type === 'panel_question') ? 'needs_answer' : 'to_review';
    await client.query('UPDATE cases SET current_plan_id = $2, status = $3, pending_reason = NULL, updated_at = now() WHERE id = $1', [caseId, planId, status]);
    await client.query('COMMIT');
    return { planId, version, status };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
