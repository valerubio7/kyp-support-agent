// Puerto de mensajería: tipos neutrales de proveedor. Los módulos de negocio solo conocen esto.

export type ChatKind = 'direct' | 'group' | 'other';

/** Identidad del contacto: teléfono (solo dígitos) si se conoce y lid de WhatsApp si existe. */
export interface ContactIdentity {
  phone: string | null;
  lid: string | null;
}

/** Quién envió: el contacto, el teléfono propio o la API. */
export type Sender = 'contact' | 'own_phone' | 'api';

export interface InboundMessage {
  id: string;
  chatKind: ChatKind;
  contact: ContactIdentity;
  sender: Sender;
  text: string | null;
  quotedId: string | null;
  sentAt: Date;
  /** Presente si el mensaje trae media; `ref` es opaca (null si el proveedor no la entregó). */
  media: { mimetype: string | null; filename: string | null; ref: string | null } | null;
}

export interface ChatSummary {
  /** Opaco: solo sirve para volver a pedírselo al puerto. */
  id: string;
  kind: ChatKind;
  contact: ContactIdentity;
}

export interface MessagingPort {
  /** Descarga en streaming a `dest`. Con tope y timeout; si falla no deja archivo parcial. */
  downloadMedia(ref: string, dest: string): Promise<void>;
  listRecentChats(limit: number): Promise<ChatSummary[]>;
  chatMessages(chatId: string, limit: number, since?: Date): Promise<InboundMessage[]>;
}
