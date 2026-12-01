import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';

const dir = new URL('../../src/agent', import.meta.url).pathname;
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));

// Frontera de seguridad (diseño §1): el agente no escribe en PampaServers ni envía mensajes.
describe('src/agent no escribe ni envía (S5)', () => {
  const sources = files(dir).map((f) => [f.slice(dir.length + 1), readFileSync(f, 'utf8')] as const);

  it('hay archivos que revisar', () => expect(sources.length).toBeGreaterThanOrEqual(5));

  it.each(sources)('%s importa solo puertos y lecturas permitidas', (_name, src) => {
    const imports = [...src.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map((m) => m[1]!);
    const allowed = /^(node:fs|node:fs\/promises|node:path|node:crypto|pg|zod|\.\/|\.\.\/port\.js|\.\.\/\.\.\/backoffice\/port\.js|\.\.\/backoffice\/(port|link)\.js|\.\.\/cases\/(plan|plan-rules|repo|queue)\.js)/;
    for (const i of imports) expect(`${i} ${allowed.test(i)}`).toBe(`${i} true`);
    expect(imports.some((i) => /messaging|waha|pampaservers|conversations/.test(i))).toBe(false);
  });

  it.each(sources)('%s no llama a WAHA ni a métodos de escritura', (_name, src) => {
    expect(src).not.toMatch(/sendText|sendMessage|downloadMedia|api\/messages|chatId|resolveLid/);
  });

  it('el puerto de backoffice sigue sin métodos de escritura', () => {
    const port = readFileSync(join(dir, '../backoffice/port.ts'), 'utf8');
    const methods = [...port.slice(port.indexOf('export interface Backoffice')).matchAll(/^\s+(\w+)\(/gm)].map((m) => m[1]);
    expect(methods).toEqual(['findCustomerByPhone', 'customerProfile', 'group', 'order', 'companyInfo', 'agentStatus', 'searchProducts']);
  });
});
