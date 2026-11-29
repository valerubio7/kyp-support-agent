import type { ChatMessage, ChatModel, ModelReply, ToolDef } from '../port.js';

// Confirmado en https://api-docs.deepseek.com/guides/vision y /guides/tool_calls: `deepseek-flash` acepta imágenes y herramientas.
export const DEFAULT_MODEL = 'deepseek-flash';

function toWire(m: ChatMessage): object {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
  if (m.role === 'assistant')
    return {
      role: 'assistant',
      content: m.text ?? null,
      ...(m.toolCalls?.length && {
        tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })),
      }),
    };
  return {
    role: 'user',
    content: m.content.map((p) =>
      p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: `data:${p.mimetype};base64,${p.base64}` } },
    ),
  };
}

const toWireTool = (t: ToolDef) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } });

function parseArgs(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? {};
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return raw; // el ejecutor de herramientas lo rechaza con un error que ve el modelo
  }
}

export function createDeepSeek(opts: { apiKey: string; model?: string; baseUrl?: string; timeoutMs?: number }): ChatModel {
  const { apiKey, model = DEFAULT_MODEL, baseUrl = 'https://api.deepseek.com', timeoutMs = 120_000 } = opts;
  return {
    async complete({ system, messages, tools }): Promise<ModelReply> {
      let res: Response;
      try {
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
          // Sin modo "thinking": en ese modo las herramientas exigen reenviar reasoning_content.
          body: JSON.stringify({
            model,
            stream: false,
            thinking: { type: 'disabled' },
            messages: [{ role: 'system', content: system }, ...messages.map(toWire)],
            ...(tools.length && { tools: tools.map(toWireTool) }),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new Error((err as Error).name === 'TimeoutError' ? 'DeepSeek: se agotó el tiempo' : 'DeepSeek: no se pudo conectar');
      }
      if (!res.ok) throw new Error(`DeepSeek respondió ${res.status}`);
      const msg = ((await res.json().catch(() => null)) as { choices?: { message?: { content?: unknown; tool_calls?: any[] } }[] } | null)?.choices?.[0]?.message;
      if (!msg) throw new Error('DeepSeek: respuesta sin mensaje');
      if (msg.tool_calls?.length)
        return { toolCalls: msg.tool_calls.map((c) => ({ id: String(c.id), name: String(c.function?.name), args: parseArgs(c.function?.arguments) })) };
      if (typeof msg.content !== 'string') throw new Error('DeepSeek: respuesta sin texto');
      return { text: msg.content };
    },
  };
}
