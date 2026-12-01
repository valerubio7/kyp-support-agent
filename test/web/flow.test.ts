import { describe, expect, it } from 'bun:test';
import { guard, latest, refreshDetail, settle } from '../../src/web/client/flow.js';

const deferred = <T>() => { let resolve!: (v: T) => void; const promise = new Promise<T>((r) => (resolve = r)); return { promise, resolve }; };

describe('guarda de acciones en curso', () => {
  it('ignora una segunda llamada mientras la primera está en vuelo y vuelve a permitir al terminar', async () => {
    const g = guard();
    const d = deferred<number>();
    let calls = 0;
    const first = g.run('7:approve', () => (calls++, d.promise));
    expect(g.busy('7:approve')).toBe(true);
    expect(await g.run('7:approve', async () => (calls++, 2))).toBeUndefined();
    expect(g.run('8:approve', async () => 3)).resolves.toBe(3); // otro caso: no se bloquea
    d.resolve(1);
    expect(await first).toBe(1);
    expect(calls).toBe(1);
    expect(g.busy('7:approve')).toBe(false);
    expect(await g.run('7:approve', async () => 4)).toBe(4);
  });

  it('libera la guarda aunque la acción falle', async () => {
    const g = guard();
    await expect(g.run('1:approve', async () => { throw new Error('red'); })).rejects.toThrow('red');
    expect(g.busy('1:approve')).toBe(false);
  });
});

describe('settle: la respuesta solo toca el caso para el que se mandó', () => {
  const st = (curId: number | null) => ({ handled: {} as Record<number, number | null>, curId });

  it('aprobar X y recién después de pasar a Y: Y no queda marcado y no se navega', () => {
    const s = st(2); // el usuario ya está en Y=2
    expect(settle(s, 1, 4)).toEqual({ navigate: false });
    expect(s.handled).toEqual({ 1: 4 }); // X sí queda atendido, con la versión que se mandó
    expect(2 in s.handled).toBe(false);
  });

  it('si el caso sigue abierto, se marca y se navega', () => {
    const s = st(1);
    expect(settle(s, 1, 4)).toEqual({ navigate: true });
    expect(s.handled).toEqual({ 1: 4 });
  });
});

describe('detalle en vivo: respuestas viejas', () => {
  const det = (id: number, version: number) => ({ case: { id }, plan: { version } });
  type D = ReturnType<typeof det>;

  it('descarta la respuesta de otro caso (el usuario se movió mientras tanto)', async () => {
    const s = { curId: 1 as number | null, detail: det(1, 1) as D | null };
    const tok = latest();
    const d = deferred<D>();
    const p = refreshDetail(s, tok, () => d.promise);
    s.curId = 2; s.detail = det(2, 1); tok.next(); // open(2)
    d.resolve(det(1, 1));
    await p;
    expect(s.detail).toEqual(det(2, 1));
  });

  it('descarta la respuesta si cambió el token aunque el id coincida, y no pisa un plan nuevo', async () => {
    const s = { curId: 1 as number | null, detail: det(1, 1) as D | null };
    const tok = latest();
    const d = deferred<D>();
    const p = refreshDetail(s, tok, () => d.promise);
    tok.next();
    d.resolve(det(1, 1));
    await p;
    expect(s.detail).toEqual(det(1, 1));
    const s2 = { curId: 1 as number | null, detail: det(1, 1) as D | null };
    await refreshDetail(s2, latest(), async () => det(1, 2)); // plan distinto: no se cambia por debajo
    expect(s2.detail).toEqual(det(1, 1));
  });

  it('aplica la respuesta vigente del mismo caso', async () => {
    const s = { curId: 1 as number | null, detail: det(1, 1) as D | null };
    const fresh = { ...det(1, 1), extra: true };
    await refreshDetail(s, latest(), async () => fresh);
    expect(s.detail).toBe(fresh);
  });
});
