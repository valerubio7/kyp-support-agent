import { describe, expect, test } from 'bun:test';
import { runAll } from '../../evals/report.js';
import type { Fixture } from '../../evals/fixture.js';

const fx = (id: string) => ({ id, title: `t-${id}` }) as Fixture;

describe('runAll', () => {
  test('un fixture que tira es FAIL con su mensaje, el siguiente corre y se imprime el Total', async () => {
    const out: string[] = [];
    const ran: string[] = [];
    const failed = await runAll(
      [fx('a'), fx('b')],
      async (f) => {
        ran.push(f.id);
        if (f.id === 'a') throw new Error('401 invalid key');
        return { fails: [], summary: 'ok' };
      },
      (l) => out.push(l),
    );
    expect(ran).toEqual(['a', 'b']);
    expect(failed).toBe(1);
    expect(out).toContain('FAIL  a — t-a');
    expect(out.some((l) => l.includes('401 invalid key'))).toBe(true);
    expect(out).toContain('PASS  b — t-b');
    expect(out.at(-1)).toBe('Total: 1 PASS, 1 FAIL de 2');
  });

  test('con todos los casos bien, Total sin fallas', async () => {
    const out: string[] = [];
    expect(await runAll([fx('a')], async () => ({ fails: [], summary: '' }), (l) => out.push(l))).toBe(0);
    expect(out.at(-1)).toBe('Total: 1 PASS, 0 FAIL de 1');
  });
});
