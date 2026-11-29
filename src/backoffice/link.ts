import type pg from 'pg';
import type { Backoffice } from './port.js';

export type LinkResult = 'linked' | 'not_found' | 'ambiguous' | 'no_phone';

/** Busca a la clienta por su teléfono y guarda customers.backoffice_id solo con una coincidencia exacta. Un error del backoffice se propaga como BackofficeError. */
export async function linkCustomer(pool: pg.Pool, customerId: number | string, backoffice: Pick<Backoffice, 'findCustomerByPhone'>): Promise<LinkResult> {
  const { rows } = await pool.query<{ phone: string | null }>('SELECT phone FROM customers WHERE id = $1', [customerId]);
  const phone = rows[0]?.phone;
  if (!phone) return 'no_phone';
  const found = await backoffice.findCustomerByPhone(phone);
  if (!found) return 'not_found';
  if (found.kind === 'many') return 'ambiguous';
  await pool.query('UPDATE customers SET backoffice_id = $2 WHERE id = $1', [customerId, found.customer.id]);
  return 'linked';
}
