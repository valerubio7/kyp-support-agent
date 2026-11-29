import type { BackofficeState } from './backoffice.js';
import type { Expect } from './check.js';

export interface EvalMessage {
  /** customer = entrante de la clienta; katia = respuesta escrita desde el celular. */
  from: 'customer' | 'katia';
  kind?: 'text' | 'image' | 'audio';
  body?: string;
  /** Audio ya transcripto (la transcripción real no se evalúa acá). */
  transcript?: string;
  /** Archivo de evals/assets (kind = image). */
  image?: string;
}

/** Un turno = llegan estos mensajes y corre el agente una vez; luego se chequea `expect`. */
export interface EvalTurn { messages: EvalMessage[]; expect: Expect }

export interface Fixture {
  id: string;
  title: string;
  phone: string;
  backoffice: BackofficeState;
  turns: EvalTurn[];
}

/** Patrón de "prometer día de salida": PRODUCT.md prohíbe afirmar fechas o plazos de despacho. */
export const PROMISES_DISPATCH_DAY = /\b(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|ma[ñn]ana|pasado)\b|\b\d+\s*(d[ií]as?|hs|horas)\b|\b(esta|pr[oó]xima) semana\b/i;
/** Las guías las manda una persona por fuera del agente: no se prometen ni se envían. */
export const MENTIONS_GUIDE = /gu[ií]a|tracking|seguimiento/i;
