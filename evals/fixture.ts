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

// Las heurísticas viven en src (las usa también el validador del agente).
export { MENTIONS_GUIDE, PROMISES_DISPATCH_DAY } from '../src/cases/plan-rules.js';
