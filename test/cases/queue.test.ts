import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { pollReplans, scheduleReplan, startReplanPoller } from '../../src/cases/queue.js';
import { runMigrations } from '../../src/platform/migrate.js';
import { freshPool } from '../helpers.js';

let pool: pg.Pool;
beforeAll(async () => {
  pool = await freshPool();
  await runMigrations(pool);
});
afterAll(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE messages, customers, team_contacts, replan_queue RESTART IDENTITY CASCADE');
  await pool.query(`INSERT INTO customers (phone) VALUES ('1'), ('2'), ('3')`);
});

const queue = async () => (await pool.query(`SELECT customer_id, reason, due_at, extract(epoch FROM due_at - now()) AS secs FROM replan_queue ORDER BY customer_id`)).rows;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 3000) => {
  for (const t = Date.now(); !f() && Date.now() - t < ms; ) await sleep(20);
};

describe('agrupado (S4)', () => {
  it('scheduleReplan: una fila por clienta, due_at = ahora + 90 s por defecto', async () => {
    await scheduleReplan(pool, 1, 'customer');
    const [r] = await queue();
    expect(r.reason).toBe('customer');
    expect(Number(r.secs)).toBeGreaterThan(85);
    expect(Number(r.secs)).toBeLessThanOrEqual(90);
  });

  it('cada mensaje nuevo reinicia la espera: dos schedules → una fila, due_at posterior', async () => {
    await scheduleReplan(pool, 1, 'customer', 1_000);
    const first = (await queue())[0].due_at as Date;
    await sleep(30);
    await scheduleReplan(pool, 1, 'phone', 1_000);
    const rows = await queue();
    expect(rows).toHaveLength(1);
    expect(rows[0].due_at.getTime()).toBeGreaterThan(first.getTime());
    expect(rows[0].reason).toBe('phone');
  });

  it('20 schedules simultáneos con esperas crecientes: una fila y due_at es el máximo', async () => {
    const delays = Array.from({ length: 20 }, (_, i) => 10_000 + i * 1_000);
    await Promise.all([...delays].reverse().map((d) => scheduleReplan(pool, 1, `r${d}`, d)));
    const rows = await queue();
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].secs)).toBeGreaterThan(28);
    expect(Number(rows[0].secs)).toBeLessThanOrEqual(29);
  });

  it('pollReplans: atiende solo las vencidas, las saca de la cola y pasa clienta y motivo', async () => {
    await scheduleReplan(pool, 1, 'customer', -1_000);
    await scheduleReplan(pool, 2, 'phone', -1_000);
    await scheduleReplan(pool, 3, 'customer', 60_000);
    const seen: [number, string][] = [];
    expect(await pollReplans(pool, async (id, reason) => void seen.push([id, reason]))).toBe(2);
    expect(seen.sort()).toEqual([[1, 'customer'], [2, 'phone']]);
    expect((await queue()).map((r) => Number(r.customer_id))).toEqual([3]);
    expect(await pollReplans(pool, async () => { throw new Error('no debería'); })).toBe(0);
  });

  it('dos pollers simultáneos no atienden nunca la misma fila', async () => {
    await pool.query(`INSERT INTO customers (phone) SELECT 'x' || g FROM generate_series(1, 40) g`);
    await pool.query(`INSERT INTO replan_queue (customer_id, due_at, reason) SELECT id, now() - interval '1 second', 'customer' FROM customers`);
    const seen: number[] = [];
    const handle = async (id: number) => {
      await sleep(1);
      seen.push(id);
    };
    await Promise.all([1, 2, 3].map(async () => { while ((await pollReplans(pool, handle, 5)) > 0); }));
    expect(seen).toHaveLength(43);
    expect(new Set(seen).size).toBe(43);
    expect(await queue()).toHaveLength(0);
  });

  it('el error del handler se loguea, no se propaga y no frena a las demás', async () => {
    await scheduleReplan(pool, 1, 'customer', -1_000);
    await scheduleReplan(pool, 2, 'customer', -1_000);
    const seen: number[] = [];
    const logged: unknown[][] = [];
    const orig = console.error;
    console.error = (...a) => void logged.push(a);
    try {
      await pollReplans(pool, async (id) => {
        if (id === 1) throw new Error('boom');
        seen.push(id);
      });
    } finally {
      console.error = orig;
    }
    expect(seen).toEqual([2]);
    expect(JSON.stringify(logged)).toContain('boom');
  });

  describe('lease: no se pierde trabajo', () => {
    it('crash (se toma y nunca se confirma): la fila sigue, nadie más la toma durante el lease y se atiende al vencer', async () => {
      await scheduleReplan(pool, 1, 'customer', -1_000);
      void pollReplans(pool, () => new Promise<void>(() => {}), 10, { leaseMs: 150 }); // el proceso "muere" con el handler colgado
      await sleep(30);
      expect(await queue()).toHaveLength(1);
      const seen: number[] = [];
      expect(await pollReplans(pool, async (id) => void seen.push(id))).toBe(0);
      await sleep(200);
      expect(await pollReplans(pool, async (id) => void seen.push(id))).toBe(1);
      expect(seen).toEqual([1]);
      expect(await queue()).toHaveLength(0);
    });

    it('handler que falla: la fila queda para reintentar tras el backoff, no se pierde', async () => {
      await scheduleReplan(pool, 1, 'customer', -1_000);
      const orig = console.error;
      console.error = () => {};
      try {
        await pollReplans(pool, async () => { throw new Error('boom'); }, 10, { retryMs: 100 });
      } finally {
        console.error = orig;
      }
      expect(await queue()).toHaveLength(1);
      const seen: number[] = [];
      expect(await pollReplans(pool, async (id) => void seen.push(id))).toBe(0); // todavía en backoff
      await sleep(130);
      expect(await pollReplans(pool, async (id) => void seen.push(id))).toBe(1);
      expect(seen).toEqual([1]);
      expect(await queue()).toHaveLength(0);
    });

    it('mensaje durante el procesamiento: otro poller no la toma a la vez, y corre de nuevo después', async () => {
      await scheduleReplan(pool, 1, 'customer', -1_000);
      const seen: string[] = [];
      await pollReplans(pool, async (id) => {
        seen.push('a');
        await scheduleReplan(pool, id, 'customer', 0); // llega un mensaje mientras se procesa (vence ya)
        expect(await pollReplans(pool, async () => void seen.push('concurrente'))).toBe(0);
      });
      expect(await queue()).toHaveLength(1); // no se confirma con el due_at viejo: queda
      expect(await pollReplans(pool, async () => void seen.push('b'))).toBe(1);
      expect(seen).toEqual(['a', 'b']);
      expect(await queue()).toHaveLength(0);
    });
  });

  it('startReplanPoller: atiende las vencidas solo, y stop() lo detiene', async () => {
    const seen: number[] = [];
    const stop = startReplanPoller({ pool, intervalMs: 20, handle: async (id) => void seen.push(id) });
    await scheduleReplan(pool, 1, 'customer', 0);
    await until(() => seen.length === 1);
    expect(seen).toEqual([1]);
    stop();
    await sleep(60);
    await scheduleReplan(pool, 2, 'customer', 0);
    await sleep(100);
    expect(seen).toEqual([1]);
    expect(await queue()).toHaveLength(1);
  });
});

describe('lease por clienta, no por lote (S4)', () => {
  it('mensaje con espera de 90 s durante el turno: la fila queda con el due_at nuevo, sin lease y no corre en la misma pasada', async () => {
    await scheduleReplan(pool, 1, 'customer', -1_000);
    const seen: string[] = [];
    expect(
      await pollReplans(pool, async (id) => {
        seen.push('a');
        await scheduleReplan(pool, id, 'customer', 90_000);
      }),
    ).toBe(1);
    const [row] = (await pool.query(`SELECT claimed_until, extract(epoch FROM due_at - now()) AS secs FROM replan_queue`)).rows;
    expect(row.claimed_until).toBeNull();
    expect(Number(row.secs)).toBeGreaterThan(85);
    expect(await pollReplans(pool, async () => void seen.push('b'))).toBe(0);
    expect(seen).toEqual(['a']);
  });

  it('con turnos lentos y un lease más corto que el lote, ninguna clienta se procesa dos veces', async () => {
    for (const id of [1, 2, 3]) await scheduleReplan(pool, id, 'customer', 0);
    const handled: number[] = [];
    const slow = async (id: number) => {
      handled.push(id);
      await sleep(200);
    };
    // Lote de 3 turnos de 200 ms = 600 ms > lease de 450 ms; cada turno sigue 250 ms por debajo del lease.
    const opts = { leaseMs: 450, retryMs: 60_000 };
    const first = pollReplans(pool, slow, 10, opts);
    // El segundo poller entra cuando el lease del lote ya habría vencido para las últimas clientas.
    await sleep(500);
    const second = pollReplans(pool, slow, 10, opts);
    await Promise.all([first, second]);
    expect(handled.sort()).toEqual([1, 2, 3]);
  });

  it('si el handler terminó bien pero falla la confirmación, no se reprograma como si hubiera fallado el turno', async () => {
    await scheduleReplan(pool, 1, 'customer', 0);
    const logged: unknown[][] = [];
    const orig = console.error;
    console.error = (...a) => void logged.push(a);
    let calls = 0;
    try {
      await pollReplans(
        pool,
        async () => {
          calls++;
          // Simula un corte de base justo después del turno: la confirmación falla.
          await pool.query(`ALTER TABLE replan_queue RENAME TO replan_queue_off`);
        },
        10,
        { leaseMs: 60_000, retryMs: 1 },
        // Con la base todavía "caída", tomar la siguiente también falla: ese error lo atrapa y loguea startReplanPoller.
      ).catch(() => {});
    } finally {
      console.error = orig;
      await pool.query(`ALTER TABLE replan_queue_off RENAME TO replan_queue`);
    }
    expect(calls).toBe(1);
    expect(JSON.stringify(logged)).not.toContain('Replanificación fallida');
    expect(JSON.stringify(logged)).toContain('No se pudo confirmar');
  });
});
