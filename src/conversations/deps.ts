import type pg from 'pg';
import type { MessagingPort } from '../messaging/port.js';

export interface ConversationDeps {
  pool: pg.Pool;
  messaging: Pick<MessagingPort, 'downloadMedia'>;
  mediaDir?: string;
}
