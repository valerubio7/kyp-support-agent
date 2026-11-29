import { afterEach, describe, expect, it } from 'bun:test';
import { createDeepSeek, DEFAULT_MODEL } from '../../src/agent/deepseek/client.js';
import { toolDefs } from '../../src/agent/tools.js';
import type { Stub } from '../stub.js';

let stub: Stub | undefined;
afterEach(async () => { await stub?.close(); stub = undefined; });

// Captura el cuerpo y el header de la petición y responde `reply`.
async function serve(reply: object, status = 200) {
  const seen: { body?: any; auth?: string; url?: string } = {};
  const { createServer } = await import('node:http');
  const server = createServer(async (req, res) => {
    seen.auth = req.headers.authorization;
    seen.url = req.url;
    seen.body = JSON.parse(await new Response(req as never).text());
    res.writeHead(status).end(JSON.stringify(reply));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  stub = { url, hits: [], close: () => new Promise((r) => server.close(() => r())) };
  return { url, seen };
}

describe('cliente DeepSeek (S5)', () => {
  it('modelo por defecto confirmado en la doc: deepseek-flash', () => expect(DEFAULT_MODEL).toBe('deepseek-flash'));

  it('arma la petición: bearer, modelo, sistema, imagen como image_url data:, herramientas y tool_calls previos', async () => {
    const { url, seen } = await serve({ choices: [{ message: { content: 'hola' } }] });
    const model = createDeepSeek({ apiKey: 'sk-1', baseUrl: url });
    const reply = await model.complete({
      system: 'SYS',
      tools: toolDefs.length ? toolDefs : [{ name: 't', description: 'd', parameters: { type: 'object' } }],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'mirá' }, { type: 'image', mimetype: 'image/jpeg', base64: 'QUJD' }] },
        { role: 'assistant', toolCalls: [{ id: 'c1', name: 'get_order', args: { id: 'o1' } }] },
        { role: 'tool', toolCallId: 'c1', content: '{"ok":1}' },
      ],
    });
    expect(reply).toEqual({ text: 'hola' });
    expect(seen.url).toBe('/chat/completions');
    expect(seen.auth).toBe('Bearer sk-1');
    expect(seen.body.model).toBe('deepseek-flash');
    expect(seen.body.thinking).toEqual({ type: 'disabled' });
    expect(seen.body.messages[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(seen.body.messages[1].content).toEqual([
      { type: 'text', text: 'mirá' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } },
    ]);
    expect(seen.body.messages[2].tool_calls).toEqual([{ id: 'c1', type: 'function', function: { name: 'get_order', arguments: '{"id":"o1"}' } }]);
    expect(seen.body.messages[3]).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"ok":1}' });
    expect(seen.body.tools[0]).toMatchObject({ type: 'function', function: { name: expect.any(String), parameters: expect.any(Object) } });
  });

  it('DEEPSEEK_MODEL configurable', async () => {
    const { url, seen } = await serve({ choices: [{ message: { content: 'x' } }] });
    await createDeepSeek({ apiKey: 'k', baseUrl: url, model: 'otro' }).complete({ system: 's', messages: [], tools: [] });
    expect(seen.body.model).toBe('otro');
    expect(seen.body.tools).toBeUndefined();
  });

  it('respuesta con tool_calls → toolCalls con argumentos parseados', async () => {
    const { url } = await serve({ choices: [{ message: { content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'get_group', arguments: '{"id":"g1"}' } }] } }] });
    expect(await createDeepSeek({ apiKey: 'k', baseUrl: url }).complete({ system: 's', messages: [], tools: [] })).toEqual({
      toolCalls: [{ id: 'a', name: 'get_group', args: { id: 'g1' } }],
    });
  });

  it('no 2xx, respuesta sin choices, red y timeout → Error corto en español', async () => {
    const { url } = await serve({ error: 'x' }, 500);
    const m = createDeepSeek({ apiKey: 'k', baseUrl: url, retryDelaysMs: [1, 1] });
    await expect(m.complete({ system: 's', messages: [], tools: [] })).rejects.toThrow(/500/);
    await stub!.close();
    const ok = await serve({ nope: 1 });
    await expect(createDeepSeek({ apiKey: 'k', baseUrl: ok.url, retryDelaysMs: [1, 1] }).complete({ system: 's', messages: [], tools: [] })).rejects.toThrow(/respuesta/);
    await expect(createDeepSeek({ apiKey: 'k', baseUrl: 'http://127.0.0.1:1', retryDelaysMs: [1, 1] }).complete({ system: 's', messages: [], tools: [] })).rejects.toThrow(/DeepSeek/);
    const slow = createServerSlow();
    await expect(createDeepSeek({ apiKey: 'k', baseUrl: (await slow).url, timeoutMs: 50 }).complete({ system: 's', messages: [], tools: [] })).rejects.toThrow(/tiempo/);
  });
});

async function createServerSlow() {
  const { createServer } = await import('node:http');
  const server = createServer(() => {});
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const prev = stub;
  stub = { url: '', hits: [], close: async () => { server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r())); await prev?.close(); } };
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

// Servidor que responde en orden `script` (el último se repite) y cuenta las peticiones.
async function sequence(script: [number, object][]) {
  const { createServer } = await import('node:http');
  let n = 0;
  const server = createServer((req, res) => {
    req.resume();
    const [status, body] = script[Math.min(n++, script.length - 1)]!;
    res.writeHead(status).end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  stub = { url: '', hits: [], close: () => new Promise((r) => server.close(() => r())) };
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, count: () => n };
}
const ok = [200, { choices: [{ message: { content: 'listo' } }] }] as [number, object];
const ask = (url: string, retryDelaysMs = [1, 1]) => createDeepSeek({ apiKey: 'k', baseUrl: url, retryDelaysMs }).complete({ system: 's', messages: [], tools: [] });

describe('reintentos ante fallas transitorias (S5)', () => {
  it('503 y luego 200: reintenta y devuelve la respuesta', async () => {
    const s = await sequence([[503, {}], ok]);
    expect(await ask(s.url)).toEqual({ text: 'listo' });
    expect(s.count()).toBe(2);
  });

  it('429 y 500 y luego 200: usa los dos reintentos', async () => {
    const s = await sequence([[429, {}], [500, {}], ok]);
    expect(await ask(s.url)).toEqual({ text: 'listo' });
    expect(s.count()).toBe(3);
  });

  it('falla siempre: 1 intento + 2 reintentos y luego error con el último estado', async () => {
    const s = await sequence([[503, {}]]);
    await expect(ask(s.url)).rejects.toThrow(/503/);
    expect(s.count()).toBe(3);
  });

  it('400 (u otro 4xx): no se reintenta', async () => {
    const s = await sequence([[400, {}], ok]);
    await expect(ask(s.url)).rejects.toThrow(/400/);
    expect(s.count()).toBe(1);
  });

  it('error de red: se reintenta (y termina fallando con el mensaje de conexión)', async () => {
    const t = Date.now();
    await expect(ask('http://127.0.0.1:1', [30, 30])).rejects.toThrow(/DeepSeek/);
    expect(Date.now() - t).toBeGreaterThanOrEqual(55);
  });

  it('timeout: un solo intento', async () => {
    const { createServer } = await import('node:http');
    let n = 0;
    const server = createServer(() => void n++);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    stub = { url: '', hits: [], close: async () => { server.closeAllConnections(); await new Promise<void>((r) => server.close(() => r())); } };
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    await expect(createDeepSeek({ apiKey: 'k', baseUrl: url, timeoutMs: 50, retryDelaysMs: [1, 1] }).complete({ system: 's', messages: [], tools: [] })).rejects.toThrow(/tiempo/);
    expect(n).toBe(1);
  });
});
