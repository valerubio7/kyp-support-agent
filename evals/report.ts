// Corre cada fixture aislada: una excepción es un FAIL de ese caso y el resto sigue. Siempre imprime el Total.
import type { Fixture } from './fixture.js';

export type FixtureResult = { fails: string[]; summary: string };

export async function runAll(
  selected: Fixture[],
  run: (f: Fixture) => Promise<FixtureResult>,
  log: (line: string) => void = console.log,
): Promise<number> {
  let failed = 0;
  for (const f of selected) {
    let res: FixtureResult;
    try {
      res = await run(f);
    } catch (e) {
      res = { fails: [`el caso tiró una excepción: ${e instanceof Error ? e.message : String(e)}`], summary: '' };
    }
    const { fails, summary } = res;
    if (fails.length) failed++;
    log(`${fails.length ? 'FAIL' : 'PASS'}  ${f.id} — ${f.title}`);
    for (const x of fails) log(`   ✗ ${x}`);
    log(summary.replace(/^/gm, '   │ ') + '\n');
  }
  log(`Total: ${selected.length - failed} PASS, ${failed} FAIL de ${selected.length}`);
  return failed;
}
