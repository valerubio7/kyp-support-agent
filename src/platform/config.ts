import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3000),
  WAHA_URL: z.string().url(),
  WAHA_API_KEY: z.string().min(1),
  WAHA_HMAC_KEY: z.string().min(1),
  WAHA_SESSION: z.string().min(1).default('default'),
  GROQ_API_KEY: z.string().min(1),
  DEEPSEEK_API_KEY: z.string().min(1),
  DEEPSEEK_MODEL: z.string().min(1).default('deepseek-flash'),
  PAMPASERVERS_URL: z.string().url(),
  PAMPASERVERS_API_KEY: z.string().min(1),
  MEDIA_DIR: z.string().min(1),
  MEDIA_MAX_BYTES: z.coerce.number().int().positive().default(104857600),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const r = schema.safeParse(env);
  if (r.success) return r.data;
  const msg = r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  throw new Error(`Configuración inválida (variables de entorno): ${msg}`);
}
