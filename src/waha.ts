import type { WahaMessage } from './ingest.js';

export type ResolveLid = (session: string, lid: string) => Promise<{ lid: string; pn: string | null }>;

export interface Waha {
  resolveLid: ResolveLid;
  /** Descarga un archivo de media; solo del origen de WAHA_URL (la URL viene del payload). */
  downloadMedia(url: string): Promise<Buffer>;
  listChats(session: string, limit: number): Promise<{ id: string }[]>;
  chatMessages(session: string, chatId: string, limit: number): Promise<Omit<WahaMessage, 'session'>[]>;
}

export function createWaha({ url, apiKey }: { url: string; apiKey: string }): Waha {
  const base = url.replace(/\/$/, '');
  const headers = { 'X-Api-Key': apiKey };
  const getJson = async <T>(path: string, label: string): Promise<T> => {
    const res = await fetch(`${base}${path}`, { headers });
    if (!res.ok) throw new Error(`WAHA ${label} respondió ${res.status}`);
    return (await res.json()) as T;
  };
  return {
    resolveLid: (session, lid) =>
      getJson(`/api/${encodeURIComponent(session)}/lids/${encodeURIComponent(lid)}`, 'lids'),

    async downloadMedia(mediaUrl) {
      if (new URL(mediaUrl).origin !== new URL(base).origin) throw new Error('origen de media no permitido');
      // redirect:'error': un redirect podría sacar la clave de API hacia otro origen.
      const res = await fetch(mediaUrl, { headers, redirect: 'error' });
      if (!res.ok) throw new Error(`WAHA media respondió ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },

    async listChats(session, limit) {
      const chats = await getJson<{ id: unknown }[]>(
        `/api/${encodeURIComponent(session)}/chats?limit=${limit}&sortBy=messageTimestamp&sortOrder=desc`,
        'chats',
      );
      return chats.filter((c): c is { id: string } => typeof c?.id === 'string');
    },

    chatMessages: (session, chatId, limit) =>
      getJson(
        `/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages?limit=${limit}&downloadMedia=true`,
        'messages',
      ),
  };
}
