import type pg from 'pg';
import type { MessagingPort } from '../messaging/port.js';
import type { Transcriber } from '../transcription/port.js';

export interface ConversationDeps {
  pool: pg.Pool;
  messaging: Pick<MessagingPort, 'downloadMedia'> & Partial<Pick<MessagingPort, 'contactName'>>;
  mediaDir?: string;
  transcriber?: Transcriber;
  /** Se llama después de guardar un mensaje NUEVO (y de intentar transcribirlo) de la clienta o del celular propio. */
  onCustomerActivity?: (customerId: number, origin: 'customer' | 'phone') => Promise<void>;
}
