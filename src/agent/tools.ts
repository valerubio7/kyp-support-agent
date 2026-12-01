import { z } from 'zod';
import { BackofficeError, type Backoffice } from '../backoffice/port.js';
import type { ToolDef } from './port.js';

/** Tope de vueltas de herramientas por turno: pasado esto el turno falla. */
export const MAX_TOOL_ITERATIONS = 6;

// Solo lecturas (diseño §1): no hay ninguna herramienta que escriba en PampaServers ni que envíe mensajes.
// Los ids van al path de la URL: solo este alfabeto (rechaza ".", "..", "/", "?", "%", etc.).
const byId = z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]+$/, 'id inválido: solo letras, dígitos, _ y -') });
interface Tool { name: string; description: string; args: z.ZodType; props: Record<string, string>; run: (b: Backoffice, a: any) => Promise<unknown> }
const tools: Tool[] = [
  { name: 'get_customer_profile', description: 'Ficha consolidada de la clienta en PampaServers: cuenta corriente, pedidos, bolsas, créditos.', args: byId, props: { id: 'ID de la clienta en PampaServers (customers.backoffice_id)' }, run: (b, a) => b.customerProfile(a.id) },
  { name: 'get_group', description: 'Detalle de una bolsa (grupo) con sus pedidos, totales y estado de despacho.', args: byId, props: { id: 'ID de la bolsa' }, run: (b, a) => b.group(a.id) },
  { name: 'get_order', description: 'Detalle de un pedido: ítems, descuentos, totales y pagos.', args: byId, props: { id: 'ID del pedido' }, run: (b, a) => b.order(a.id) },
  { name: 'get_company_info', description: 'Datos de la empresa: cuentas bancarias, compra mínima y políticas.', args: z.strictObject({}), props: {}, run: (b) => b.companyInfo() },
  { name: 'get_agent_status', description: 'Estado del agente para un teléfono: automatic o manual (y el motivo).', args: z.strictObject({ phone: z.string().regex(/^\+?\d+$/, 'teléfono inválido: solo dígitos') }), props: { phone: 'Teléfono de la clienta' }, run: (b, a) => b.agentStatus(a.phone) },
  { name: 'search_products', description: 'Busca productos por texto (nombre, código) y devuelve variantes (talle, color), stock disponible y precio. Usala antes de ofrecer o sumar productos.', args: z.strictObject({ query: z.string().trim().min(1, 'la búsqueda no puede estar vacía').max(100, 'búsqueda demasiado larga (máx. 100 caracteres)') }), props: { query: 'Texto a buscar, p. ej. "musculosa beige"' }, run: (b, a) => b.searchProducts(a.query) },
];

export const toolDefs: ToolDef[] = tools.map((t) => ({
  name: t.name,
  description: t.description,
  parameters: {
    type: 'object',
    properties: Object.fromEntries(Object.entries(t.props).map(([k, description]) => [k, { type: 'string', description }])),
    required: Object.keys(t.props),
    additionalProperties: false,
  },
}));

/** Ejecuta una herramienta por nombre. Nunca lanza: todo error vuelve al modelo como JSON `{ error }`. */
export function createToolRunner(backoffice: Backoffice): (name: string, args: unknown) => Promise<string> {
  return async (name, args) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) return JSON.stringify({ error: `Herramienta desconocida: ${name}. Solo existen: ${tools.map((t) => t.name).join(', ')}` });
    const parsed = tool.args.safeParse(args);
    if (!parsed.success) return JSON.stringify({ error: `Argumentos inválidos para ${name}: ${parsed.error.issues.map((i) => i.message).join('; ')}` });
    try {
      return JSON.stringify(await tool.run(backoffice, parsed.data)) ?? 'null';
    } catch (err) {
      return JSON.stringify({ error: err instanceof BackofficeError ? `PampaServers: ${err.message}` : `${name} falló` });
    }
  };
}
