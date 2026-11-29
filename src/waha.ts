import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { WahaMessage } from './ingest.js';

export type ResolveLid = (session: string, lid: string) => Promise<{ lid: string; pn: string | null }>;

export interface Waha {
  resolveLid: ResolveLid;
  /** Descarga en streaming a `dest`; solo del origen de WAHA_URL (la URL viene del payload). Con tope y timeout; si falla no deja archivo parcial. */
  downloadMedia(url: string, dest: string): Promise<void>;
  listChats(session: string, limit: number): Promise<{ id: string }[]>;
  chatMessages(session: string, chatId: string, limit: number, sinceTs?: number): Promise<Omit<WahaMessage, 'session'>[]>;
}

export const DEFAULT_MEDIA_MAX_BYTES = 100 * 1024 * 1024;
export const DEFAULT_MEDIA_TIMEOUT_MS = 120_000;

export function createWaha({
  url,
  apiKey,
  mediaMaxBytes = DEFAULT_MEDIA_MAX_BYTES,
  mediaTimeoutMs = DEFAULT_MEDIA_TIMEOUT_MS,
}: {
  url: string;
  apiKey: string;
  mediaMaxBytes?: number;
  mediaTimeoutMs?: number;
}): Waha {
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

    async downloadMedia(mediaUrl, dest) {
      if (new URL(mediaUrl).origin !== new URL(base).origin) throw new Error('origen de media no permitido');
      const tooBig = () => new Error(`media excede MEDIA_MAX_BYTES (${mediaMaxBytes})`);
      try {
        // El timeout cubre también la lectura del cuerpo. redirect:'error': un redirect podría sacar la clave de API hacia otro origen.
        const signal = AbortSignal.timeout(mediaTimeoutMs);
        const res = await fetch(mediaUrl, { headers, redirect: 'error', signal });
        if (!res.ok) throw new Error(`WAHA media respondió ${res.status}`);
        if (!res.body) throw new Error('WAHA media sin cuerpo');
        const expected = Number(res.headers.get('content-length')) || undefined;
        if (expected !== undefined && expected > mediaMaxBytes) {
          await res.body.cancel(); // libera la conexión: Bun la deja abierta si no se lee ni se cancela el cuerpo
          throw tooBig();
        }
        let seen = 0;
        const cap = new Transform({
          transform(chunk: Buffer, _enc, cb) {
            seen += chunk.length;
            cb(seen > mediaMaxBytes ? tooBig() : null, chunk);
          },
        });
        await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), cap, createWriteStream(dest));
        // Bun termina el stream "limpio" cuando el timeout aborta a mitad del cuerpo: sin esto el parcial quedaría como éxito.
        if (signal.aborted) throw signal.reason;
        // Con content-encoding (gzip, etc.) el content-length es del cuerpo comprimido y `seen` cuenta lo descomprimido: no se comparan.
        const encoded = (res.headers.get('content-encoding') ?? 'identity') !== 'identity';
        if (!encoded && expected !== undefined && seen !== expected)
          throw new Error(`media incompleta (${seen} de ${expected} bytes)`);
      } catch (err) {
        await rm(dest, { force: true });
        if ((err as Error).name === 'TimeoutError') throw new Error(`descarga de media excedió el tiempo (${mediaTimeoutMs} ms)`);
        throw err;
      }
    },

    async listChats(session, limit) {
      const chats = await getJson<{ id: unknown }[]>(
        `/api/${encodeURIComponent(session)}/chats?limit=${limit}&sortBy=messageTimestamp&sortOrder=desc`,
        'chats',
      );
      return chats.filter((c): c is { id: string } => typeof c?.id === 'string');
    },

    // filter.timestamp.gte (segundos unix): confirmado en la doc de WAHA (how-to/chats).
    chatMessages: (session, chatId, limit, sinceTs) =>
      getJson(
        `/api/${encodeURIComponent(session)}/chats/${encodeURIComponent(chatId)}/messages?limit=${limit}${sinceTs === undefined ? '' : `&filter.timestamp.gte=${sinceTs}`}&downloadMedia=true`,
        'messages',
      ),
  };
}
