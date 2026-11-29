import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { buildServer } from '../../src/platform/http.js';
import { freshPool } from '../helpers.js';

describe('GET /health (S1)', () => {
  let pool: pg.Pool;
  beforeAll(async () => {
    pool = await freshPool();
  });
  afterAll(() => pool.end());

  it('200 {"ok":true} con la base arriba', async () => {
    const app = buildServer({ pool });
    const res = await app.inject('/health');
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('{"ok":true}');
  });

  it('503 con la base inalcanzable', async () => {
    const bad = new pg.Pool({
      connectionString: 'postgres://x:x@127.0.0.1:1/x',
      connectionTimeoutMillis: 500,
    });
    bad.on('error', () => {});
    const app = buildServer({ pool: bad });
    const res = await app.inject('/health');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ ok: false });
    await bad.end();
  });
});
