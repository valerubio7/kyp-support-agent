import type { ChatKind, ContactIdentity, InboundMessage } from '../port.js';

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

export type ResolveLid = (session: string, lid: string) => Promise<{ lid: string; pn: string | null }>;

export interface WahaChat {
  kind: ChatKind;
  contact: ContactIdentity;
}

// Teléfono = dígitos del id sin sufijo (5493434802909@c.us → 5493434802909).
const phoneOf = (id: string) => id.split('@')[0]!.replace(/\D/g, '');

export const chatOf = (m: WahaMessage) => (m.fromMe ? m.to : m.from);

/** Sin llamadas a WAHA: de un @lid solo se conoce el lid. */
export function classifyChat(id: string): WahaChat {
  if (/@(c\.us|s\.whatsapp\.net)$/.test(id)) return { kind: 'direct', contact: { phone: phoneOf(id), lid: null } };
  if (id.endsWith('@lid')) return { kind: 'direct', contact: { phone: null, lid: id } };
  return { kind: id.endsWith('@g.us') ? 'group' : 'other', contact: { phone: null, lid: null } };
}

/** Como classifyChat, pero resuelve el teléfono de un @lid; si WAHA falla, lanza. */
export async function resolveChat(id: string, session: string, resolveLid: ResolveLid): Promise<WahaChat> {
  const chat = classifyChat(id);
  if (!chat.contact.lid) return chat;
  const pn = (await resolveLid(session, chat.contact.lid)).pn;
  return { kind: chat.kind, contact: { phone: pn ? phoneOf(pn) : null, lid: chat.contact.lid } };
}

export function toInbound(m: WahaMessage, chat: WahaChat): InboundMessage {
  return {
    id: m.id,
    chatKind: chat.kind,
    contact: chat.contact,
    sender: !m.fromMe ? 'contact' : m.source === 'api' ? 'api' : 'own_phone',
    text: m.body ?? null,
    quotedId: m.replyTo?.id ?? null,
    sentAt: new Date(m.timestamp * 1000),
    media: m.hasMedia
      ? { mimetype: m.media?.mimetype ?? null, filename: m.media?.filename ?? null, ref: m.media?.url || null }
      : null,
  };
}
