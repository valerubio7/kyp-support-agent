// Sombra observable (S6): `bun run cases <teléfono|all>` muestra el caso y el plan vigente de cada clienta. Solo lee.
import pg from 'pg';
import { normalizePhone } from '../src/backoffice/pampaservers/client.js';

interface Row {
  phone: string | null; name: string | null; status: string | null; pending_reason: string | null;
  version: number | null; wants_now: string | null; steps: { position: number; type: string; action: string | null; status: string; payload: Record<string, unknown> }[] | null;
}

const fmt = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

export async function formatCases(pool: pg.Pool, target: string): Promise<string> {
  const all = target === 'all';
  const phone = all ? null : normalizePhone(target);
  const { rows } = await pool.query<Row>(
    `SELECT cu.phone, cu.name, c.status, c.pending_reason, p.version, p.wants_now,
            (SELECT json_agg(json_build_object('position', s.position, 'type', s.type, 'action', s.action, 'status', s.status, 'payload', s.payload) ORDER BY s.position)
               FROM steps s WHERE s.plan_id = p.id) AS steps
       FROM customers cu
       LEFT JOIN cases c ON c.customer_id = cu.id AND c.status <> 'resolved'
       LEFT JOIN plans p ON p.id = c.current_plan_id
      WHERE ($1::text IS NULL AND c.id IS NOT NULL) OR cu.phone = $1
      ORDER BY cu.id`,
    [phone],
  );
  if (!rows.length) return all ? 'No hay casos abiertos.' : `No hay una clienta con el teléfono ${phone}.`;
  return rows
    .map((r) => {
      const head = `== ${r.phone}${r.name ? ` (${r.name})` : ''}`;
      if (!r.status) return `${head}\nsin caso abierto`;
      const lines = [`${head}`, `estado: ${r.status}`];
      if (r.pending_reason) lines.push(`pending_reason: ${r.pending_reason}`);
      if (!r.version) return [...lines, 'sin plan'].join('\n');
      lines.push(`quiere ahora: ${r.wants_now}`, `plan v${r.version}:`);
      for (const s of r.steps ?? []) {
        const data = Object.entries(s.payload).map(([k, v]) => `${k}=${fmt(v)}`).join(' ');
        lines.push(`  ${s.position + 1}. ${s.type}${s.action ? ` ${s.action}` : ''} [${s.status}] ${data}`.trimEnd());
      }
      return lines.join('\n');
    })
    .join('\n\n');
}

if (import.meta.main) {
  const target = process.argv[2];
  if (!target || !process.env.DATABASE_URL) {
    console.error('Uso: bun run cases <teléfono|all> (con DATABASE_URL definida)');
    process.exit(1);
  }
  // Conexión de solo lectura: el comando no puede escribir aunque se lo pida.
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: '-c default_transaction_read_only=on' });
  try {
    console.log(await formatCases(pool, target));
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
