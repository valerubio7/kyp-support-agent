import type { Plan, Step } from './plan.js';

/** Patrón de "prometer día de salida" (lo usan las evaluaciones): PRODUCT.md prohíbe afirmar fechas o plazos de despacho. */
export const PROMISES_DISPATCH_DAY = /\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|ma[ñn]ana|pasado)\b|\b\d+\s*(d[ií]as?|hs|horas)\b|\b(esta|pr[oó]xima) semana\b/i;
// Los patrones usan la bandera u: \b no entiende letras con tilde, así que los límites son (?<!\p{L}) / (?!\p{L}).
const word = (alt: string) => `(?<!\\p{L})(?:${alt})(?!\\p{L})`;

/** Las guías las manda una persona por fuera del agente: no se prometen ni se envían. */
export const MENTIONS_GUIDE = new RegExp(
  `${word('gu[ií]as?|rastreo|tracking|seguimiento')}|${word('n[uú]mero|nro\\.?|c[oó]digo')}\\s+de\\s+${word('env[ií]o|seguimiento|rastreo')}`,
  'iu',
);

const DAYS = 'lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo';
/**
 * Expresiones de tiempo futuro. `dated` = para verbos ambiguos (despachamos, mandamos, enviamos: presente o pasado),
 * donde una fecha concreta ("el viernes 27", "el 27/11") es un informe pasado y solo cuenta el día suelto ("el martes", "el 15").
 */
const timeExpr = (dated: boolean) =>
  word(
    [
      'ma[ñn]ana', 'hoy', 'pasado',
      dated ? `(?:${DAYS})(?!\\s+\\d)` : DAYS,
      dated ? 'el\\s+\\d{1,2}(?![\\d/])' : 'el\\s+\\d{1,2}(?:/\\d{1,2})?',
      ...(dated ? [] : ['\\d{1,2}/\\d{1,2}']),
      'en\\s+\\d+\\s*(?:d[ií]as?|hs|horas?)', '(?<!hace\\s+)\\d+\\s*(?:hs|horas)',
      'a\\s+la\\s+(?:tarde|noche)', '(?:esta|pr[oó]xima)\\s+semana', 'la\\s+semana\\s+que\\s+viene', 'el\\s+finde', 'en\\s+breve', 'pront(?:o|ito)',
    ].join('|'),
  );
// Verbos en presente o futuro (también perifrásticos); el pasado (salió, se despachó, ya la pasamos) queda permitido.
const VERB = word(
  [
    'sale|salen|saldr[aá]n?', 'va(?:n)?\\s+a\\s+(?:salir|despachar(?:se)?|llegar|estar)', 'se\\s+despacha(?:n)?|se\\s+despachar[aá]n?|despacharemos',
    '(?:mand|envi)(?:o|aremos|ar[eé]|ar[aá]n?)|env[ií]o', 'llega|llegan|llegar[aá]n?', 'estar[aá]n?', 'recib[ií]s|recibir[aá]s?',
  ].join('|'),
);
/**
 * Promesa de plazo de despacho o llegada, más estricta que PROMISES_DISPATCH_DAY (que en una evaluación puede ser amplia):
 * "salió el viernes 27" y "mañana te confirmo si sale" pasan; "sale mañana", "en breve se despacha" no.
 * shortcut: lista de verbos y expresiones de tiempo cerrada, ampliar si la prueba real muestra otras.
 */
const AMBIGUOUS = word('despachamos|mandamos|enviamos'); // también son pasado: "lo despachamos el viernes 27"
const promise = (verb: string, time: string) => `${verb}[^.!?]{0,40}?${time}|${time}\\s+(?:(?:se|te|lo|la|los|las)\\s+)*${verb}`;
const PROMISES_DISPATCH_TIME = new RegExp(`${promise(VERB, timeExpr(false))}|${promise(AMBIGUOUS, timeExpr(true))}`, 'iu');

/** Errores en español de un mensaje a la clienta que promete la guía o un plazo de despacho. */
export function customerMessageErrors(raw: string, n: number): string[] {
  const text = raw.normalize('NFC').toLowerCase();
  const errors: string[] = [];
  if (MENTIONS_GUIDE.test(text)) errors.push(`Paso ${n}: el mensaje a la clienta no puede mencionar ni prometer la guía de envío (la manda una persona por fuera del agente)`);
  if (PROMISES_DISPATCH_TIME.test(text)) errors.push(`Paso ${n}: el mensaje a la clienta no puede prometer un día o plazo de despacho o llegada`);
  return errors;
}

/**
 * Acciones de negocio que un mensaje a la clienta puede anunciar ("te sumo", "te armo la boleta"): exigen un paso que las haga.
 * shortcut: lista de verbos cerrada, ampliar si la prueba real muestra otros. Las ofertas ("si querés te las sumo", "¿querés que te sume…?") no cuentan.
 */
const ANNOUNCES_ACTION = new RegExp(word('te\\s+(?:(?:lo|la|los|las)\\s+)?(?:sumo|agrego|armo\\s+la\\s+boleta|cambio|anulo|cancelo|reservo|separo|modifico|cargo)'), 'iu');
const OFFER = new RegExp(word('si\\s+(?:quer[eé]s|prefer[ií]s|te\\s+parece|necesit[aá]s|gust[aá]s?)'), 'iu');
/** La acción de negocio que el mensaje anuncia (no ofrece ni pregunta), o null. */
export const announcedAction = (raw: string): string | null => {
  for (const sentence of raw.normalize('NFC').toLowerCase().match(/[^.!?\n]+[.!?]*/g) ?? []) {
    // Una pregunta de confirmación al final ("te sumo las 4, ¿te parece?") no convierte el anuncio en pregunta:
    // se quita lo que va desde la última coma o "¿" y se evalúa el resto.
    const question = sentence.trimEnd().endsWith('?');
    const head = question ? sentence.replace(/(?:,|¿)[^,¿]*\?\s*$/u, '') : sentence;
    if ((question && head === sentence) || OFFER.test(head)) continue;
    const m = ANNOUNCES_ACTION.exec(head);
    if (m) return m[0];
  }
  return null;
};

/** Reglas del plan que no dependen de la base: sin promesas de guía/despacho y una sola consulta (panel primero, regla 9). */
export function contentErrors(steps: Step[], panelQuestions: unknown[]): string[] {
  const errors = steps.flatMap((s, i) => (s.type === 'customer_message' ? customerMessageErrors(s.text, i + 1) : []));
  const acts = steps.some((s) => s.type === 'manual' || s.type === 'backoffice_change');
  steps.forEach((s, i) => {
    const said = s.type === 'customer_message' && !acts ? announcedAction(s.text) : null;
    if (said) errors.push(`Paso ${i + 1}: el mensaje a la clienta anuncia una acción ("${said}") pero el plan no tiene ningún paso manual o backoffice_change que la haga: agregá un team_task con lo que el equipo tiene que hacer`);
  });
  if ((panelQuestions.length || steps.some((s) => s.type === 'panel_question')) && steps.some((s) => s.type === 'team_message'))
    errors.push('No hagas la misma consulta al panel y al equipo en el mismo plan: preguntá primero al panel (team_message solo en un turno posterior, si el panel no pudo responder)');
  return errors;
}

export interface ThreadFacts {
  /** ids (messages.id) de todos los mensajes de la clienta. */
  messageIds: Set<string>;
  teamContacts: { name: string; phone: string }[];
  /** El plan vigente de la clienta tiene un panel_question o team_message que todavía no está done. */
  pendingQuestion: boolean;
}

/** Reglas que necesitan la base: ids de mensaje reales, contactos del equipo existentes y espera al equipo con una pregunta (la regla no vive en validatePlan porque savePlan también lo llama, sin contexto de la base). */
export function threadErrors({ steps, panel_questions }: Plan, { messageIds, teamContacts, pendingQuestion }: ThreadFacts): string[] {
  const errors: string[] = [];
  // Esperar al equipo exige una pregunta: nueva en este plan o pendiente en el vigente (no se repite en una replanificación).
  const asks = pendingQuestion || panel_questions.length > 0 || steps.some((s) => s.type === 'panel_question' || s.type === 'team_message');
  steps.forEach((s, i) => {
    if (s.type === 'wait' && s.wait_for === 'team' && !asks) errors.push(`Paso ${i + 1}: esperar al equipo sin preguntarle nada: agregá la pregunta al panel`);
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
