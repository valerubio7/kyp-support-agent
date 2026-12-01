import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { sep } from 'node:path';
import type { FastifyReply } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import type { Backoffice } from '../backoffice/port.js';
import { validatePlan } from '../cases/plan.js';
import { threadErrors } from '../cases/plan-rules.js';
import { scheduleReplan } from '../cases/queue.js';
import { setCaseStatus } from '../cases/repo.js';
import type { RoutePlugin } from '../platform/http.js';
import type { PanelAuth } from './auth.js';

export interface PanelApiDeps extends Pick<PanelAuth, 'requireSession' | 'requireSameOrigin'> {
  pool: pg.Pool;
  backoffice: Backoffice;
  mediaDir: string;
  /** Tope de la ficha de PampaServers: pasado ese tiempo el caso se muestra sin ficha. */
  backofficeTimeoutMs?: number;
  /** Cada cuánto revisa /api/events si hubo cambios. */
  ssePollMs?: number;
}

// shortcut: una espera está "vencida" a las 24 h de que el caso quedó en espera (cases.updated_at; los pasos wait no guardan fecha), fijo en código; pasar a configuración si Katia quiere otro plazo.
const OVERDUE_HOURS = 24;
const INBOX_LIMIT = 200;
// shortcut: la zona horaria del negocio está fija en código (los días del historial se cortan a medianoche de Buenos Aires); pasar a configuración si hay más de una zona.
const TZ = 'America/Argentina/Buenos_Aires';
const HISTORY_LIMIT = 500;
const TABS = ['attention', 'waiting', 'pending', 'resolved'] as const;

const fail = (reply: FastifyReply, code: number, error: string, message: string, extra: Record<string, unknown> = {}) =>
  reply.code(code).send({ ok: false, error, message, ...extra });
const idOf = (s: string) => (/^\d{1,15}$/.test(s) ? s : null);
/** 549*******234: se ven solo los 3 primeros y los 3 últimos dígitos. */
const maskPhone = (p: string | null) => (p && p.length > 6 ? `${p.slice(0, 3)}${'*'.repeat(p.length - 6)}${p.slice(-3)}` : p);

interface StepRow { id: string; position: number; type: string; action: string | null; payload: Record<string, unknown>; status: string }
/** Tramo = pasos hasta la primera espera (inclusive). Los pasos `done` (heredados) quedan fuera; el tramo actual es el primero que queda. */
function withSegments(rows: StepRow[]) {
  let seg = 0;
  return rows.map((s) => {
    if (s.status === 'done') return { ...s, segment: null as number | null, in_current_segment: false };
    const out = { ...s, segment: seg, in_current_segment: seg === 0 };
    if (s.type === 'wait') seg++;
    return out;
  });
}
const asStep = (s: StepRow, payload = s.payload) => ({ type: s.type, ...(s.action ? { action: s.action } : {}), ...payload });

/** Lista blanca de campos editables al aprobar, por tipo de paso (mensaje) o por acción (manual / backoffice_change). */
const EDITABLE: Record<string, string[]> = {
  customer_message: ['text'],
  register_payment: ['amount', 'account', 'operation_number', 'group_id'],
  dispatch: ['group_id'],
  team_task: ['description', 'details'],
  update_shipping: ['fields'],
  create_ticket: ['ticket_type', 'summary'],
};

const approveBody = z.object({ plan_version: z.int().positive(), edits: z.record(z.string(), z.record(z.string(), z.unknown())).optional() });
const pendingBody = z.object({ reason: z.string().trim().min(1).max(500) });
const answerBody = z.object({
  step_id: z.union([z.int().positive(), z.string().regex(/^\d{1,15}$/)]),
  answer: z.string().trim().min(1).max(2000),
});

export function panelApi({ pool, backoffice, mediaDir, requireSession, requireSameOrigin, backofficeTimeoutMs = 3000, ssePollMs = 3000 }: PanelApiDeps): RoutePlugin {
  async function backofficeSummary(phone: string | null) {
    if (!phone) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const run = async () => {
        const found = await backoffice.findCustomerByPhone(phone);
        if (!found || found.kind !== 'one') return null;
        const { account } = await backoffice.customerProfile(found.customer.id);
        return {
          name: found.customer.name,
          balance: account.balance ?? null,
          credit_available: account.creditAvailable ?? null,
          owed: account.owed ?? null,
          active_groups: found.activeGroups.map((g) => ({ id: g.id, short_id: g.shortId, status: g.status, payment_status: g.paymentStatus, missing_to_pay_ars: g.totals?.missingToPayArs ?? null })),
        };
      };
      const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), backofficeTimeoutMs)));
      return await Promise.race([run(), timeout]);
    } catch {
      return null; // la ficha es opcional: nunca rompe la vista del caso
    } finally {
      clearTimeout(timer);
    }
  }

  const loadSteps = async (db: Pick<pg.Pool, 'query'>, planId: string) =>
    (await db.query<StepRow>('SELECT id, position, type, action, payload, status FROM steps WHERE plan_id = $1 ORDER BY position', [planId])).rows;

  return async (scope) => {
    scope.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
      if (err.statusCode && err.statusCode < 500) return fail(reply, err.statusCode, 'bad_request', 'Pedido inválido.');
      console.error('API del panel:', err.message);
      return fail(reply, 500, 'internal', 'Error interno.');
    });
    const read = { preHandler: requireSession };
    const write = { preHandler: [requireSession, requireSameOrigin] };

    scope.get('/api/inbox', read, async (req, reply) => {
      const tab = (req.query as { tab?: string }).tab ?? 'attention';
      if (!(TABS as readonly string[]).includes(tab)) return fail(reply, 400, 'bad_request', 'Pestaña inválida.');
      // bucket/rank en SQL: la prioridad de S2 vive en un solo lugar.
      const base = `
        WITH c AS (
          SELECT c.id, c.status, c.updated_at, c.last_viewed_plan_version, cu.name, cu.phone, p.version AS plan_version, p.wants_now, EXISTS (SELECT 1 FROM approvals ap WHERE ap.plan_id = c.current_plan_id) AS approved,
                 CASE
                   WHEN c.status = 'needs_answer' THEN 'attention'
                   WHEN c.status = 'to_review' THEN 'attention'
                   WHEN c.status IN ('waiting_customer', 'waiting_team') AND c.updated_at < now() - $1 * interval '1 hour' THEN 'attention'
                   WHEN c.status IN ('waiting_customer', 'waiting_team') THEN 'waiting'
                   ELSE c.status END AS bucket,
                 CASE c.status WHEN 'needs_answer' THEN 0 WHEN 'to_review' THEN 1 ELSE 2 END AS rank
            FROM cases c JOIN customers cu ON cu.id = c.customer_id LEFT JOIN plans p ON p.id = c.current_plan_id
        )`;
      const counts = (await pool.query<{ bucket: string; n: string }>(`${base} SELECT bucket, count(*) AS n FROM c GROUP BY bucket`, [OVERDUE_HOURS])).rows;
      const n = (b: string) => Number(counts.find((r) => r.bucket === b)?.n ?? 0);
      const rows = (
        await pool.query(
          `${base} SELECT *, extract(epoch FROM now() - updated_at)::int AS age_seconds FROM c WHERE bucket = $2
            ORDER BY ${tab === 'attention' ? 'rank, updated_at, id' : 'updated_at DESC, id DESC'} LIMIT ${INBOX_LIMIT}`,
          [OVERDUE_HOURS, tab],
        )
      ).rows;
      return {
        tab,
        counts: { waiting: n('waiting'), pending: n('pending'), resolved: n('resolved') },
        items: rows.map((r) => ({
          case_id: Number(r.id),
          customer_name: r.name,
          customer_phone: maskPhone(r.phone),
          wants_now: r.wants_now,
          status: r.status,
          updated_at: r.updated_at,
          age_seconds: r.age_seconds,
          plan_version: r.plan_version,
          approved: r.approved, // el tramo ya se aprobó (el caso sigue en la bandeja: aprobar no cambia el estado)
          plan_changed: r.last_viewed_plan_version > 0 && r.plan_version > r.last_viewed_plan_version,
        })),
      };
    });

    // Historial: aprobaciones registradas + casos dejados pendientes (de estos solo queda el estado actual y su motivo), agrupados por día.
    scope.get('/api/history', read, async () => {
      const rows = (
        await pool.query(
          `WITH h AS (
             SELECT 'approved'::text AS kind, a.case_id, a.approved_at AS at, a.plan_version, a.edited, a.proposed, a.approved, NULL::text AS reason, p.wants_now
               FROM approvals a JOIN plans p ON p.id = a.plan_id
             UNION ALL
             SELECT 'pending', c.id, c.updated_at, p.version, false, NULL::jsonb, NULL::jsonb, c.pending_reason, p.wants_now
               FROM cases c LEFT JOIN plans p ON p.id = c.current_plan_id WHERE c.status = 'pending'
           )
           SELECT h.*, cu.name, cu.phone, to_char(h.at AT TIME ZONE $1, 'YYYY-MM-DD') AS day
             FROM h JOIN cases c ON c.id = h.case_id JOIN customers cu ON cu.id = c.customer_id
            ORDER BY h.at DESC, h.case_id DESC LIMIT ${HISTORY_LIMIT}`,
          [TZ],
        )
      ).rows;
      const days: { day: string; items: unknown[] }[] = [];
      for (const r of rows) {
        if (days[days.length - 1]?.day !== r.day) days.push({ day: r.day, items: [] });
        days[days.length - 1]!.items.push({
          kind: r.kind, case_id: Number(r.case_id), customer_name: r.name, customer_phone: maskPhone(r.phone), wants_now: r.wants_now,
          at: r.at, edited: r.edited, plan_version: r.plan_version, reason: r.reason, proposed: r.proposed, approved: r.approved,
        });
      }
      return { total: rows.length, days };
    });

    scope.get('/api/cases/:id', read, async (req, reply) => {
      const id = idOf((req.params as { id: string }).id);
      const c = id
        ? (
            await pool.query(
              `SELECT c.id, c.customer_id, c.status, c.pending_reason, c.updated_at, c.current_plan_id, c.last_viewed_plan_version, cu.name, cu.phone
                 FROM cases c JOIN customers cu ON cu.id = c.customer_id WHERE c.id = $1`,
              [id],
            )
          ).rows[0]
        : undefined;
      if (!c) return fail(reply, 404, 'not_found', 'No existe ese caso.');
      const thread = (
        await pool.query(
          `SELECT id, direction, origin, kind, body, transcript, transcript_error, media_path IS NOT NULL AS has_media, media_mimetype, sent_at
             FROM messages WHERE customer_id = $1 ORDER BY sent_at NULLS LAST, id`,
          [c.customer_id],
        )
      ).rows;
      const plan = c.current_plan_id
        ? (await pool.query('SELECT id, version, wants_now, created_at FROM plans WHERE id = $1', [c.current_plan_id])).rows[0]
        : null;
      const steps = plan ? withSegments(await loadSteps(pool, plan.id)) : [];
      const answers = new Map((await pool.query<{ step_id: string; answer: string }>('SELECT step_id, answer FROM panel_answers WHERE case_id = $1', [id])).rows.map((a) => [a.step_id, a.answer]));
      const approval = plan
        ? ((await pool.query('SELECT plan_version, approved_at, edited, proposed, approved FROM approvals WHERE plan_id = $1', [plan.id])).rows[0] ?? null)
        : null;
      const plan_changed = !!plan && c.last_viewed_plan_version > 0 && plan.version > c.last_viewed_plan_version;
      if (plan) await pool.query('UPDATE cases SET last_viewed_plan_version = $2 WHERE id = $1', [id, plan.version]);
      return {
        case: { id: Number(c.id), status: c.status, pending_reason: c.pending_reason, updated_at: c.updated_at },
        customer: { id: Number(c.customer_id), name: c.name, phone: c.phone },
        thread: thread.map((m) => ({
          id: Number(m.id), direction: m.direction, origin: m.origin, kind: m.kind, body: m.body, transcript: m.transcript, transcript_error: m.transcript_error,
          media_mimetype: m.media_mimetype, media_url: m.has_media ? `/api/media/${m.id}` : null, sent_at: m.sent_at,
        })),
        plan: plan && {
          id: Number(plan.id), version: plan.version, wants_now: plan.wants_now, created_at: plan.created_at, plan_changed,
          steps: steps.map((s) => ({ id: Number(s.id), position: s.position, type: s.type, action: s.action, payload: s.payload, status: s.status, segment: s.segment, in_current_segment: s.in_current_segment })),
        },
        panel_questions: steps
          .filter((s) => s.type === 'panel_question')
          .map((s) => ({ step_id: Number(s.id), question: s.payload.question, options: s.payload.options ?? null, answer: answers.get(s.id) ?? null })),
        approval,
        backoffice: await backofficeSummary(c.phone),
      };
    });

    scope.get('/api/media/:messageId', read, async (req, reply) => {
      const id = idOf((req.params as { messageId: string }).messageId);
      const m = id ? (await pool.query<{ media_path: string | null; media_mimetype: string | null }>('SELECT media_path, media_mimetype FROM messages WHERE id = $1', [id])).rows[0] : undefined;
      const notFound = () => fail(reply, 404, 'not_found', 'No existe ese archivo.');
      if (!m?.media_path) return notFound();
      // realpath en los dos lados: ni `..` ni un symlink sacan el archivo de MEDIA_DIR.
      const [root, file] = await Promise.all([realpath(mediaDir).catch(() => null), realpath(m.media_path).catch(() => null)]);
      if (!root || !file || !file.startsWith(root + sep) || !(await stat(file)).isFile()) return notFound();
      const type = m.media_mimetype && /^[\w.+-]+\/[\w.+-]+$/.test(m.media_mimetype) ? m.media_mimetype : 'application/octet-stream';
      // El mimetype lo declara quien manda el archivo: nosniff + sandbox evitan que un "text/html" ejecute algo en el panel.
      return reply.header('content-type', type).header('x-content-type-options', 'nosniff').header('content-security-policy', 'sandbox').send(createReadStream(file));
    });

    scope.post('/api/cases/:id/approve', write, async (req, reply) => {
      const id = idOf((req.params as { id: string }).id);
      const body = approveBody.safeParse(req.body);
      if (!body.success) return fail(reply, 400, 'bad_request', 'Falta plan_version (número) o las ediciones no tienen la forma esperada.');
      const { plan_version, edits = {} } = body.data;
      if (!id) return fail(reply, 404, 'not_found', 'No existe ese caso.');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // El lock del caso serializa con savePlan y con otra aprobación: la versión que se compara es la que queda.
        const c = (
          await client.query(
            `SELECT c.customer_id, c.status, c.current_plan_id, p.version, p.wants_now FROM cases c LEFT JOIN plans p ON p.id = c.current_plan_id WHERE c.id = $1 FOR UPDATE OF c`,
            [id],
          )
        ).rows[0];
        if (!c) {
          await client.query('ROLLBACK');
          return fail(reply, 404, 'not_found', 'No existe ese caso.');
        }
        if (c.status === 'resolved' || c.status === 'pending') {
          await client.query('ROLLBACK');
          return fail(reply, 409, c.status, c.status === 'resolved' ? 'El caso ya está resuelto.' : 'El caso está pendiente: retomalo antes de aprobar.');
        }
        if (c.version !== plan_version) {
          await client.query('ROLLBACK');
          return fail(reply, 409, 'plan_changed', 'El plan cambió mientras lo revisabas. Revisá la versión nueva antes de aprobar.');
        }
        const prev = (await client.query('SELECT approved_at, edited FROM approvals WHERE plan_id = $1', [c.current_plan_id])).rows[0];
        if (prev) {
          await client.query('ROLLBACK');
          return { ok: true, already_approved: true, plan_version, approved_at: prev.approved_at, edited: prev.edited };
        }
        // "Necesita respuesta" se sale respondiendo (PRODUCT.md): no se aprueba con preguntas del agente sin responder.
        const unanswered = (
          await client.query(
            `SELECT 1 FROM steps s LEFT JOIN panel_answers a ON a.step_id = s.id
              WHERE s.plan_id = $1 AND s.type = 'panel_question' AND a.step_id IS NULL LIMIT 1`,
            [c.current_plan_id],
          )
        ).rowCount;
        if (unanswered) {
          await client.query('ROLLBACK');
          return fail(reply, 422, 'unanswered_question', 'Primero respondé la pregunta del agente: con tu respuesta arma un plan nuevo.');
        }
        const remaining = (await loadSteps(client, c.current_plan_id)).filter((s) => s.status !== 'done');
        const segment = withSegments(remaining).filter((s) => s.in_current_segment);
        if (!segment.length) {
          await client.query('ROLLBACK');
          return fail(reply, 422, 'invalid_edits', 'El plan no tiene pasos para aprobar.', { reasons: ['El plan no tiene pasos para aprobar.'] });
        }

        const reasons: string[] = [];
        const payloads = new Map(segment.map((s) => [s.id, s.payload]));
        for (const [stepId, patch] of Object.entries(edits)) {
          const s = segment.find((x) => x.id === stepId);
          if (!s) reasons.push(`El paso ${stepId} no está en el tramo que se aprueba.`);
          else if (!EDITABLE[s.type === 'customer_message' ? s.type : (s.action ?? '')]) reasons.push(`Los pasos de tipo "${s.type}" no se pueden editar (paso ${stepId}).`);
          else {
            const allowed = EDITABLE[s.type === 'customer_message' ? s.type : s.action!]!;
            const extra = Object.keys(patch).filter((k) => !allowed.includes(k));
            if (extra.length) reasons.push(`Del paso ${stepId} solo se puede editar ${allowed.join(', ')} (no ${extra.join(', ')}).`);
            else payloads.set(s.id, { ...s.payload, ...patch });
          }
        }
        const proposed = segment.map((s) => ({ ...asStep(s), id: Number(s.id) }));
        const approved = segment.map((s) => ({ ...asStep(s, payloads.get(s.id)), id: Number(s.id) })); // id al final: nada editado lo pisa
        const edited = JSON.stringify(proposed) !== JSON.stringify(approved);
        if (!reasons.length && edited) {
          // Se valida el plan restante completo con las ediciones: forma, lista blanca, orden y reglas de contenido.
          const steps = remaining.map((s) => asStep(s, payloads.get(s.id) ?? s.payload));
          const v = validatePlan({ wants_now: c.wants_now, steps, panel_questions: [] });
          if (!v.ok) reasons.push(...v.errors);
          else
            reasons.push(
              ...threadErrors(v.plan, {
                messageIds: new Set((await client.query<{ id: string }>('SELECT id FROM messages WHERE customer_id = $1', [c.customer_id])).rows.map((m) => String(m.id))),
                teamContacts: (await client.query<{ name: string; phone: string }>('SELECT name, phone FROM team_contacts')).rows,
                pendingQuestion: true, // editar no puede agregar ni quitar esperas ni preguntas: la regla de "esperar al equipo" no cambia
              }),
            );
        }
        if (reasons.length) {
          await client.query('ROLLBACK');
          return fail(reply, 422, 'invalid_edits', 'Las ediciones no son válidas: ' + reasons.join(' '), { reasons });
        }
        const row = (
          await client.query(
            'INSERT INTO approvals (case_id, plan_id, plan_version, proposed, approved, edited) VALUES ($1,$2,$3,$4,$5,$6) RETURNING approved_at',
            [id, c.current_plan_id, plan_version, JSON.stringify(proposed), JSON.stringify(approved), edited],
          )
        ).rows[0];
        await client.query(`UPDATE steps SET status = 'approved' WHERE id = ANY($1::bigint[])`, [segment.map((s) => s.id)]);
        await client.query('COMMIT');
        return { ok: true, already_approved: false, plan_version, approved_at: row.approved_at, edited };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    });

    scope.post('/api/cases/:id/pending', write, async (req, reply) => {
      const id = idOf((req.params as { id: string }).id);
      const body = pendingBody.safeParse(req.body);
      if (!body.success) return fail(reply, 400, 'bad_request', 'Falta el motivo (obligatorio, hasta 500 caracteres).');
      const c = id ? (await pool.query('SELECT status FROM cases WHERE id = $1', [id])).rows[0] : undefined;
      if (!c) return fail(reply, 404, 'not_found', 'No existe ese caso.');
      if (c.status === 'resolved') return fail(reply, 409, 'resolved', 'El caso ya está resuelto.');
      await setCaseStatus(pool, id!, 'pending', body.data.reason);
      return { ok: true };
    });

    scope.post('/api/cases/:id/answer', write, async (req, reply) => {
      const id = idOf((req.params as { id: string }).id);
      const body = answerBody.safeParse(req.body);
      if (!body.success) return fail(reply, 400, 'bad_request', 'Falta step_id o la respuesta (obligatoria, hasta 2000 caracteres).');
      const c = id ? (await pool.query('SELECT customer_id, status FROM cases WHERE id = $1', [id])).rows[0] : undefined;
      if (!c) return fail(reply, 404, 'not_found', 'No existe ese caso.');
      if (c.status === 'resolved') return fail(reply, 409, 'resolved', 'El caso ya está resuelto.');
      const stepId = String(body.data.step_id);
      const q = await pool.query(`SELECT 1 FROM cases c JOIN steps s ON s.plan_id = c.current_plan_id WHERE c.id = $1 AND s.id = $2 AND s.type = 'panel_question'`, [id, stepId]);
      if (!q.rowCount) return fail(reply, 422, 'invalid_step', 'Esa pregunta no pertenece al plan vigente del caso.');
      await pool.query(
        `INSERT INTO panel_answers (step_id, case_id, answer) VALUES ($1,$2,$3)
         ON CONFLICT (step_id) DO UPDATE SET answer = EXCLUDED.answer, answered_at = now()`,
        [stepId, id, body.data.answer],
      );
      await scheduleReplan(pool, c.customer_id, 'panel_answer', 0); // el agente replanifica ya, con la respuesta en el contexto
      return { ok: true };
    });

    /**
     * SSE por sondeo: cada `ssePollMs` se compara una firma barata (último mensaje, último plan, última actualización de caso)
     * y, si cambió, se emite `event: inbox`. Se eligió sobre LISTEN/NOTIFY porque no necesita una conexión dedicada ni tocar
     * ingest/savePlan, y un cambio perdido se recupera solo en el sondeo siguiente. Un comentario `: ping` en cada vuelta sin cambios
     * mantiene viva la conexión y hace fallar la escritura si el cliente se fue. Al desconectarse se corta el temporizador.
     */
    scope.get('/api/events', read, async (req, reply) => {
      const signature = async () => JSON.stringify((await pool.query(
        `SELECT (SELECT coalesce(max(id), 0) FROM messages) AS m, (SELECT coalesce(max(id), 0) FROM plans) AS p,
                (SELECT coalesce(max(updated_at)::text, '') FROM cases) AS c`,
      )).rows[0]);
      let last = await signature();
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write('retry: 3000\n: conectado\n\n');
      let busy = false;
      const timer = setInterval(async () => {
        if (busy) return;
        busy = true;
        try {
          const now = await signature();
          res.write(now !== last ? 'event: inbox\ndata: {}\n\n' : ': ping\n\n');
          last = now;
        } catch {
          // error de base transitorio: se reintenta en la próxima vuelta
        } finally {
          busy = false;
        }
      }, ssePollMs);
      const stop = () => clearInterval(timer);
      req.raw.on('close', stop);
      res.on('error', stop);
    });
  };
}
