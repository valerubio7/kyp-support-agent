import type { ChatInfo, InboundMessage } from '../port.js';

export interface WahaMessage {
  id: string;
  timestamp: number;
  from: string;
  to: string;
  fromMe: boolean;
  source?: string;
  body?: string | null;
  hasMedia?: boolean;
  media?: { url?: string | null; mimetype?: string | null; filename?: string | null } | null;
  replyTo?: { id?: string | null } | null;
}

/** Ya atado a la sesión configurada: una sola fuente de sesión. */
export type ResolveLid = (lid: string) => Promise<{ lid: string; pn: string | null }>;

// Teléfono = dígitos del id sin sufijo (5493434802909@c.us → 5493434802909).
const phoneOf = (id: string) => id.split('@')[0]!.replace(/\D/g, '');

export const chatOf = (m: WahaMessage) => (m.fromMe ? m.to : m.from);

/** Sin llamadas a WAHA: de un @lid solo se conoce el lid. */
export function classifyChat(id: string): ChatInfo {
  // 0@c.us es la cuenta del sistema de WhatsApp (avisos), no una persona.
  if (id === '0@c.us') return { kind: 'other', contact: { phone: null, lid: null } };
  if (/@(c\.us|s\.whatsapp\.net)$/.test(id)) return { kind: 'direct', contact: { phone: phoneOf(id), lid: null } };
  if (id.endsWith('@lid')) return { kind: 'direct', contact: { phone: null, lid: id } };
  return { kind: id.endsWith('@g.us') ? 'group' : 'other', contact: { phone: null, lid: null } };
}

/** Como classifyChat, pero resuelve el teléfono de un @lid; si WAHA falla, lanza. */
export async function resolveChat(id: string, resolveLid: ResolveLid): Promise<ChatInfo> {
  const chat = classifyChat(id);
  if (!chat.contact.lid) return chat;
  const pn = (await resolveLid(chat.contact.lid)).pn;
  return { kind: chat.kind, contact: { phone: pn ? phoneOf(pn) : null, lid: chat.contact.lid } };
}

export function toInbound(m: WahaMessage, chat: ChatInfo): InboundMessage {
  return {
    id: m.id,
    chatKind: chat.kind,
    contact: chat.contact,
    sender: !m.fromMe ? 'contact' : m.source === 'api' ? 'api' : 'own_phone',
    text: m.body ?? null,
    quotedId: m.replyTo?.id ?? null,
    sentAt: new Date(m.timestamp * 1000),
    // Los metadatos se guardan aunque no haya hasMedia; solo se ofrece una ref descargable si hay hasMedia y url.
    media:
      m.hasMedia || m.media?.mimetype || m.media?.filename
        ? {
            mimetype: m.media?.mimetype ?? null,
            filename: m.media?.filename ?? null,
            ref: m.hasMedia ? m.media?.url || null : null,
            announced: !!m.hasMedia,
          }
        : null,
  };
}
