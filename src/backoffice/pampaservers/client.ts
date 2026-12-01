import { BackofficeError, type Backoffice, type BackofficeErrorCode } from '../port.js';
import { mapAgentStatus, mapCompany, mapCustomer, mapGroup, mapGroupSummary, mapOrder, mapProduct, mapProfile } from './map.js';

export const DEFAULT_TIMEOUT_MS = 15_000;

type Json = Record<string, unknown>;

/** Teléfono en el formato de customers.phone: solo dígitos con país (5493434802909). Un @lid no es un teléfono. */
export function normalizePhone(input: string): string {
  if (/@lid$/i.test(input)) throw new BackofficeError('invalid_input', 'un @lid no es un teléfono');
  const digits = input.replace(/@c\.us$/i, '').replace(/\D/g, '');
  if (!digits) throw new BackofficeError('invalid_input', 'teléfono vacío');
  return digits.length === 10 ? `549${digits}` : digits;
}

export function createPampaServers({ url, apiKey, timeoutMs = DEFAULT_TIMEOUT_MS }: { url: string; apiKey: string; timeoutMs?: number }): Backoffice {
  const base = url.replace(/\/$/, '');

  // Solo GET: este adaptador no escribe y jamás llama al chequeo de mensajes de PampaServers (borra historial).
  const get = async (path: string): Promise<Json> => {
    let res: Response;
    let body: unknown;
    try {
      // redirect:'error': un redirect podría sacar la clave hacia otro origen.
      res = await fetch(`${base}${path}`, { headers: { 'X-API-Key': apiKey }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      body = await res.json().catch(() => undefined);
    } catch (err) {
      const timeout = (err as Error).name === 'TimeoutError';
      throw new BackofficeError(timeout ? 'timeout' : 'network', timeout ? `PampaServers no respondió en ${timeoutMs} ms` : `PampaServers inaccesible: ${(err as Error).message}`);
    }
    const json = body && typeof body === 'object' ? (body as Json) : undefined;
    if (!res.ok || json?.ok === false) {
      const apiError = typeof json?.error === 'string' ? json.error : undefined;
      const code: BackofficeErrorCode =
        res.status === 404 || apiError === 'not_found' ? 'not_found' : res.status === 401 || res.status === 403 ? 'unauthorized' : 'http_error';
      throw new BackofficeError(code, `PampaServers ${path.split('?')[0]} respondió ${res.status}${apiError ? ` (${apiError})` : ''}`, res.status);
    }
    if (!json) throw new BackofficeError('bad_response', `PampaServers ${path.split('?')[0]} devolvió un cuerpo que no es JSON`, res.status);
    return json;
  };
  const need = (body: Json, key: string, what: string): unknown => {
    if (!body[key] || typeof body[key] !== 'object') throw new BackofficeError('bad_response', `respuesta de ${what} sin "${key}"`);
    return body[key];
  };
  const id = (v: string) => {
    if (!v) throw new BackofficeError('invalid_input', 'id vacío');
    return encodeURIComponent(v);
  };

  return {
    async findCustomerByPhone(phone) {
      const body = await get(`/api/clientes/search/phone?q=${normalizePhone(phone)}`);
      if (body.found === false) return null;
      if (body.cliente) {
        return { kind: 'one', customer: mapCustomer(body.cliente), activeGroups: (Array.isArray(body.grupos_activos) ? body.grupos_activos : []).map(mapGroupSummary) };
      }
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0) return null;
      return { kind: 'many', candidates: items.map(mapCustomer) };
    },
    async customerProfile(cid) {
      const body = await get(`/api/clientes/${id(cid)}/ficha`);
      need(body, 'cliente', 'ficha');
      return mapProfile(body);
    },
    async group(gid) {
      return mapGroup(need(await get(`/api/grupos/${id(gid)}`), 'grupo', 'grupo'));
    },
    async order(oid) {
      return mapOrder(need(await get(`/api/pedidos/${id(oid)}`), 'pedido', 'pedido'));
    },
    async companyInfo() {
      return mapCompany(await get('/api/company-info'));
    },
    async agentStatus(phone) {
      const body = await get(`/api/agent/status?phone=${normalizePhone(phone)}`);
      const status = mapAgentStatus(body);
      if (!status) throw new BackofficeError('bad_response', 'estado de agente desconocido');
      return status;
    },
    async searchProducts(query) {
      const q = query.trim();
      if (!q) throw new BackofficeError('invalid_input', 'búsqueda vacía');
      // api-list (no search-agent) porque es el que documenta stock y variantes.
      const body = await get(`/api/products/api-list?q=${encodeURIComponent(q)}&limit=20`);
      return (Array.isArray(body.items) ? body.items : []).map(mapProduct);
    },
  };
}
