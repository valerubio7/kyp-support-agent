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
  it('crea clientas, contactos_equipo y mensajes con sus columnas', async () => {
    const applied = await runMigrations(pool);
    expect(applied).toEqual(['001_init.sql']);
    expect(await tables()).toEqual(['clientas', 'contactos_equipo', 'mensajes', 'schema_migrations']);
    expect(await columns('clientas')).toEqual(
      expect.arrayContaining(['telefono', 'wa_lid', 'nombre', 'gestion_id']),
    );
    expect(await columns('contactos_equipo')).toEqual(
      expect.arrayContaining(['nombre', 'telefono', 'temas']),
    );
    expect(await columns('mensajes')).toEqual(
      expect.arrayContaining([
        'wa_id', 'clienta_id', 'direccion', 'origen', 'tipo', 'texto', 'transcripcion',
        'media_ref', 'cita_wa_id', 'contacto_id', 'media_mimetype', 'media_filename',
        'media_path', 'media_error',
      ]),
    );
  });

  it('unicidad: telefono y wa_lid únicos pero nullables; wa_id único', async () => {
    await runMigrations(pool);
    await pool.query(`INSERT INTO clientas (nombre) VALUES ('a'), ('b')`);
    await pool.query(`INSERT INTO clientas (telefono, wa_lid) VALUES ('1','l1')`);
    await expect(pool.query(`INSERT INTO clientas (telefono) VALUES ('1')`)).rejects.toThrow();
    await expect(pool.query(`INSERT INTO clientas (wa_lid) VALUES ('l1')`)).rejects.toThrow();
    await pool.query(`INSERT INTO contactos_equipo (nombre, telefono) VALUES ('x','9')`);
    await expect(
      pool.query(`INSERT INTO contactos_equipo (nombre, telefono) VALUES ('y','9')`),
    ).rejects.toThrow();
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
