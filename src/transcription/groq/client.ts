import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Transcriber } from '../port.js';

const MODEL = 'whisper-large-v3-turbo';

export class TranscriptionError extends Error {}

export function createGroq(opts: { apiKey: string; baseUrl?: string; timeoutMs?: number }): Transcriber {
  const { apiKey, baseUrl = 'https://api.groq.com/openai/v1', timeoutMs = 60_000 } = opts;
  return {
    async transcribe(filePath, mimetype) {
      try {
        const form = new FormData();
        form.set('model', MODEL);
        form.set('language', 'es');
        form.set('response_format', 'json');
        form.set('file', new Blob([await readFile(filePath)], { type: mimetype.split(';')[0] }), basename(filePath));
        const res = await fetch(`${baseUrl}/audio/transcriptions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${apiKey}` },
          body: form,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new TranscriptionError(`la transcripción falló: Groq respondió ${res.status}`);
        const text = ((await res.json()) as { text?: unknown }).text;
        if (typeof text !== 'string') throw new TranscriptionError('la transcripción falló: respuesta sin texto');
        return text.trim();
      } catch (err) {
        if (err instanceof TranscriptionError) throw err;
        const timeout = (err as Error).name === 'TimeoutError';
        throw new TranscriptionError(timeout ? 'la transcripción falló: se agotó el tiempo' : 'la transcripción falló: no se pudo completar');
      }
    },
  };
}
