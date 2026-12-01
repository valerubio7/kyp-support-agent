import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { runMigrations } from '../../src/platform/migrate.js';
import { freshPool } from '../helpers.js';

let pool: pg.Pool;
beforeEach(async () => {
  await pool?.end();
  pool = await freshPool();
});
afterAll(() => pool?.end());

const tables = async () =>
  (
    await pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1`,
    )
  ).rows.map((r) => r.table_name);

const columns = async (t: string) =>
  (
    await pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name=$1`,
      [t],
    )
  ).rows.map((r) => r.column_name);

describe('migraciones (S2)', () => {
  it('crea customers, team_contacts y messages con sus columnas', async () => {
    const applied = await runMigrations(pool);
    expect(applied).toEqual(['001_init.sql', '002_transcripts.sql', '003_cases.sql', '004_replan_lease.sql', '005_approvals.sql', '006_customer_name_source.sql', '007_app_settings.sql']);
    expect(await tables()).toEqual(['app_settings', 'approvals', 'cases', 'customers', 'messages', 'panel_answers', 'plans', 'replan_queue', 'schema_migrations', 'steps', 'team_contacts']);
    expect(await columns('customers')).toEqual(
      expect.arrayContaining(['phone', 'whatsapp_lid', 'name', 'backoffice_id']),
    );
    expect(await columns('team_contacts')).toEqual(
      expect.arrayContaining(['name', 'phone', 'topics']),
    );
    expect(await columns('messages')).toEqual(
      expect.arrayContaining([
        'whatsapp_id', 'customer_id', 'direction', 'origin', 'kind', 'body', 'transcript',
        'quoted_whatsapp_id', 'team_contact_id', 'media_mimetype', 'media_filename',
        'media_path', 'media_error',
      ]),
    );
  });

  it('unicidad: phone y whatsapp_lid únicos pero nullables; whatsapp_id único', async () => {
    await runMigrations(pool);
    await pool.query(`INSERT INTO customers (name) VALUES ('a'), ('b')`);
    await pool.query(`INSERT INTO customers (phone, whatsapp_lid) VALUES ('1','l1')`);
    await expect(pool.query(`INSERT INTO customers (phone) VALUES ('1')`)).rejects.toThrow();
    await expect(pool.query(`INSERT INTO customers (whatsapp_lid) VALUES ('l1')`)).rejects.toThrow();
    await pool.query(`INSERT INTO team_contacts (name, phone) VALUES ('x','9')`);
    await expect(
      pool.query(`INSERT INTO team_contacts (name, phone) VALUES ('y','9')`),
    ).rejects.toThrow();
  });

  it('casos: un solo caso no resuelto por clienta; estados y pasos con CHECK y unicidad', async () => {
    await runMigrations(pool);
    await pool.query(`INSERT INTO customers (name) VALUES ('a'), ('b')`);
    await pool.query(`INSERT INTO cases (customer_id) VALUES (1)`);
    await expect(pool.query(`INSERT INTO cases (customer_id) VALUES (1)`)).rejects.toThrow();
    await pool.query(`INSERT INTO cases (customer_id) VALUES (2)`);
    await pool.query(`UPDATE cases SET status = 'resolved' WHERE customer_id = 1`);
    await pool.query(`INSERT INTO cases (customer_id) VALUES (1)`);
    await expect(pool.query(`UPDATE cases SET status = 'raro' WHERE customer_id = 2`)).rejects.toThrow();
    expect((await pool.query(`SELECT status FROM cases WHERE customer_id = 2`)).rows[0].status).toBe('to_review');
    await pool.query(`INSERT INTO plans (case_id, version, wants_now) SELECT id, 1, 'x' FROM cases WHERE customer_id = 2`);
    await expect(pool.query(`INSERT INTO plans (case_id, version, wants_now) SELECT id, 1, 'y' FROM cases WHERE customer_id = 2`)).rejects.toThrow();
    await pool.query(`INSERT INTO steps (plan_id, position, type, payload) VALUES (1, 0, 'wait', '{}')`);
    expect((await pool.query(`SELECT status FROM steps`)).rows[0].status).toBe('proposed');
    await expect(pool.query(`INSERT INTO steps (plan_id, position, type, payload) VALUES (1, 0, 'wait', '{}')`)).rejects.toThrow();
    await expect(pool.query(`INSERT INTO steps (plan_id, position, type, payload, status) VALUES (1, 1, 'wait', '{}', 'raro')`)).rejects.toThrow();
  });

  it('correrlo dos veces no aplica nada nuevo', async () => {
    await runMigrations(pool);
    const before = (await pool.query('SELECT * FROM schema_migrations ORDER BY 1')).rows;
    expect(await runMigrations(pool)).toEqual([]);
    const after = (await pool.query('SELECT * FROM schema_migrations ORDER BY 1')).rows;
    expect(after).toEqual(before);
  });

  it('una migración que falla hace rollback completo y las previas quedan', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mig-'));
    await writeFile(join(dir, '001_ok.sql'), 'CREATE TABLE ok (id int);');
    await writeFile(
      join(dir, '002_mala.sql'),
      'CREATE TABLE mala (id int); INSERT INTO no_existe VALUES (1);',
    );
    await expect(runMigrations(pool, dir)).rejects.toThrow(/002_mala/);
    expect(await tables()).toEqual(['ok', 'schema_migrations']);
    const rows = (await pool.query('SELECT name FROM schema_migrations')).rows;
    expect(rows).toEqual([{ name: '001_ok.sql' }]);
  });
});
