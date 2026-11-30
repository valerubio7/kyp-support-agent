import type { Step } from './plan.js';

/** Patrón de "prometer día de salida" (lo usan las evaluaciones): PRODUCT.md prohíbe afirmar fechas o plazos de despacho. */
export const PROMISES_DISPATCH_DAY = /\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|ma[ñn]ana|pasado)\b|\b\d+\s*(d[ií]as?|hs|horas)\b|\b(esta|pr[oó]xima) semana\b/i;
/** Las guías las manda una persona por fuera del agente: no se prometen ni se envían. */
export const MENTIONS_GUIDE = /gu[ií]a|tracking|seguimiento/i;

const WHEN = '(?:ma[ñn]ana|hoy|pasado|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|semana|d[ií]as?|\\d+\\s*(?:hs|horas)|en breve|pronto)';
const VERB = '(?:sale|salen|saldr[aá]n?|se despacha(?:r[aá])?n?|despachamos|despacharemos|despacho)';
/**
 * Promesa de plazo de despacho, más estricta que PROMISES_DISPATCH_DAY (que en una evaluación puede ser amplia):
 * "ya la pasamos a despacho" pasa; "sale mañana", "en breve se despacha" no.
 * shortcut: solo cubre estas conjugaciones, ampliar si la prueba real muestra otras.
 */
const PROMISES_DISPATCH_TIME = new RegExp(`\\b${VERB}\\b.{0,30}\\b${WHEN}\\b|\\b${WHEN}\\b.{0,20}\\b${VERB}\\b`, 'i');

/** Errores en español de un mensaje a la clienta que promete la guía o un plazo de despacho. */
export function customerMessageErrors(text: string, n: number): string[] {
  const errors: string[] = [];
  if (MENTIONS_GUIDE.test(text)) errors.push(`Paso ${n}: el mensaje a la clienta no puede mencionar ni prometer la guía de envío (la manda una persona por fuera del agente)`);
  if (PROMISES_DISPATCH_TIME.test(text)) errors.push(`Paso ${n}: el mensaje a la clienta no puede prometer un día o plazo de despacho`);
  return errors;
}

/** Reglas del plan que no dependen de la base: sin promesas de guía/despacho y una sola consulta (panel primero, regla 9). */
export function contentErrors(steps: Step[], panelQuestions: unknown[]): string[] {
  const errors = steps.flatMap((s, i) => (s.type === 'customer_message' ? customerMessageErrors(s.text, i + 1) : []));
  if ((panelQuestions.length || steps.some((s) => s.type === 'panel_question')) && steps.some((s) => s.type === 'team_message'))
    errors.push('No hagas la misma consulta al panel y al equipo en el mismo plan: preguntá primero al panel (team_message solo en un turno posterior, si el panel no pudo responder)');
  const asks = panelQuestions.length || steps.some((s) => s.type === 'panel_question' || s.type === 'team_message');
  steps.forEach((s, i) => {
    if (s.type === 'wait' && s.wait_for === 'team' && !asks) errors.push(`Paso ${i + 1}: esperar al equipo sin preguntarle nada: agregá la pregunta al panel`);
  });
  return errors;
}

export interface ThreadFacts {
  /** ids (messages.id) de todos los mensajes de la clienta. */
  messageIds: Set<string>;
  teamContacts: { name: string; phone: string }[];
}

/** Reglas que necesitan la base: ids de mensaje reales y contactos del equipo existentes. */
export function threadErrors(steps: Step[], { messageIds, teamContacts }: ThreadFacts): string[] {
  const errors: string[] = [];
  steps.forEach((s, i) => {
    if (s.type === 'manual' && s.action === 'register_payment' && s.receipt_message_id !== undefined && !messageIds.has(s.receipt_message_id))
      errors.push(`Paso ${i + 1}: receipt_message_id "${s.receipt_message_id}" no es el id de ningún mensaje de esta clienta; usá el id que figura en el hilo ("id N") o no lo pongas`);
    if (s.type === 'team_message') {
      const to = s.to.trim().toLowerCase();
      if (!teamContacts.some((c) => c.name.trim().toLowerCase() === to || c.phone === s.to.trim()))
        errors.push(`Paso ${i + 1}: "${s.to}" no es un contacto del equipo existente${teamContacts.length ? ` (disponibles: ${teamContacts.map((c) => c.name).join(', ')})` : ' (no hay contactos del equipo: no uses team_message)'}`);
    }
  });
  return errors;
}
