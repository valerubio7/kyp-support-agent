// Puerto neutral del modelo: ningún módulo de negocio conoce a DeepSeek. El modelo solo recibe herramientas de lectura.

export type Part = { type: 'text'; text: string } | { type: 'image'; mimetype: string; base64: string };
export interface ToolCall { id: string; name: string; args: unknown }

export type ChatMessage =
  | { role: 'user'; content: Part[] }
  | { role: 'assistant'; text?: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface ToolDef { name: string; description: string; parameters: Record<string, unknown> }

export type ModelReply = { text: string } | { toolCalls: ToolCall[] };

export interface ChatModel {
  /** Rechaza con un Error de mensaje corto (en español) si el modelo falla. */
  complete(input: { system: string; messages: ChatMessage[]; tools: ToolDef[] }): Promise<ModelReply>;
}
