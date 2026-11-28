import pg from 'pg';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error('Falta TEST_DATABASE_URL (usá `npm run test:docker`, ver README)');
}

/** Pool nuevo sobre un schema public vacío. */
export async function freshPool(): Promise<pg.Pool> {
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  return pool;
}
