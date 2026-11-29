import type pg from 'pg';
import type { MessagingPort } from '../messaging/port.js';
import type { Transcriber } from '../transcription/port.js';

export interface ConversationDeps {
  pool: pg.Pool;
  messaging: Pick<MessagingPort, 'downloadMedia'>;
  mediaDir?: string;
  transcriber?: Transcriber;
}
