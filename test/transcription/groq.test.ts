import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import { createGroq, TranscriptionError } from '../../src/transcription/groq/client.js';
import { startStub, type Stub } from '../stub.js';

let stub: Stub | undefined;
afterEach(async () => { await stub?.close(); stub = undefined; });

describe('groq transcriber (S1)', () => {
  it('JSON sin text → TranscriptionError con motivo corto', async () => {
    stub = await startStub(() => [200, { nope: 1 }]);
    const d = await mkdtemp(join(tmpdir(), 'kyp-g-'));
    try {
      await writeFile(join(d, 'a.ogg'), 'x');
      const err = await createGroq({ apiKey: 'k', baseUrl: stub.url }).transcribe(join(d, 'a.ogg'), 'audio/ogg').catch((e) => e);
      expect(err).toBeInstanceOf(TranscriptionError);
      expect(err.message.length).toBeLessThan(120);
    } finally { await rm(d, { recursive: true, force: true }); }
  });

  it('archivo inexistente → TranscriptionError', async () => {
    await expect(createGroq({ apiKey: 'k', baseUrl: 'http://127.0.0.1:1' }).transcribe('/no/existe.ogg', 'audio/ogg')).rejects.toBeInstanceOf(TranscriptionError);
  });
});
