import { createHmac, timingSafeEqual } from 'node:crypto';
import type { InboundMessage } from '../port.js';
import type { RoutePlugin } from '../../platform/http.js';
import { chatOf, resolveChat, toInbound, type ResolveLid, type WahaMessage } from './map.js';

export function hmacValid(raw: Buffer, key: string, header: unknown): boolean {
  // Exactamente 128 dígitos hex: Buffer.from(...,'hex') ignora en silencio lo que sobra.
  if (typeof header !== 'string' || !/^[0-9a-f]{128}$/i.test(header) || !Buffer.isBuffer(raw)) return false;
  const expected = createHmac('sha512', key).update(raw).digest();
  const got = Buffer.from(header, 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** POST /webhooks/waha: verifica la firma, traduce `message.any` al tipo neutral y se lo pasa a `onMessage`. */
export function wahaWebhook({
  hmacKey,
  resolveLid,
  onMessage,
}: {
  hmacKey: string;
  resolveLid: ResolveLid;
  onMessage: (msg: InboundMessage) => Promise<unknown>;
}): RoutePlugin {
  if (!hmacKey) throw new Error('wahaWebhook: hmacKey vacío');
  return async (scope) => {
    // Plugin encapsulado: el parser de cuerpo crudo solo vale para esta ruta.
    // Solo application/json y sin los parsers heredados (text/plain llegaría ya decodificado) → el resto da 415.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
    scope.post('/webhooks/waha', async (req, reply) => {
      const raw = req.body as Buffer;
      if (!hmacValid(raw, hmacKey, req.headers['x-webhook-hmac'])) return reply.code(401).send({ ok: false });
      let body: { event?: string; payload?: WahaMessage };
      try {
        body = JSON.parse(raw.toString('utf8'));
      } catch {
        return reply.code(400).send({ ok: false });
      }
      if (!body || typeof body !== 'object') return reply.code(400).send({ ok: false });
      if (body.event !== 'message.any') return { ok: true };
      const p = body.payload;
      if (!p || typeof p.id !== 'string' || typeof p.from !== 'string' || typeof p.to !== 'string' || typeof p.timestamp !== 'number')
        return reply.code(400).send({ ok: false });
      // Si resolveLid falla se propaga (500): WAHA reintenta.
      const chat = await resolveChat(chatOf(p), resolveLid);
      await onMessage(toInbound(p, chat));
      return { ok: true };
    });
  };
}
