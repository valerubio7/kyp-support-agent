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
  /** Presente si el mensaje trae metadatos de media. `announced`: el proveedor dice que hay un archivo; `ref` es opaca y es null si no la entregó (o si no hay archivo). */
  media: { mimetype: string | null; filename: string | null; ref: string | null; announced: boolean } | null;
}

export interface ChatInfo {
  kind: ChatKind;
  contact: ContactIdentity;
}

export interface ChatSummary extends ChatInfo {
  /** Opaco: solo sirve para volver a pedírselo al puerto. */
  id: string;
}

/** Nombre con el que el contacto está agendado en el celular vinculado y nombre de su perfil; null si no hay. */
export interface ContactName {
  saved: string | null;
  profile: string | null;
}

export interface MessagingPort {
  /** Lanza si el proveedor falla; sin teléfono devuelve todo null. */
  contactName(contact: ContactIdentity): Promise<ContactName>;
  /** Descarga en streaming a `dest`. Con tope y timeout; si falla no deja archivo parcial. */
  downloadMedia(ref: string, dest: string): Promise<void>;
  listRecentChats(limit: number): Promise<ChatSummary[]>;
  chatMessages(chatId: string, limit: number, since?: Date): Promise<InboundMessage[]>;
}
