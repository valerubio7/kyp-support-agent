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
  // Hash de `Bun.password.hash` (argon2id o bcrypt); generarlo con `bun run hash-password`.
  // Algunos paneles (Dokploy) pasan el .env sin interpolar: llegan los $ duplicados o comillas. Un hash válido nunca tiene "$$".
  PANEL_PASSWORD_HASH: z
    .string()
    .transform((v) => v.trim().replace(/^'(.*)'$/s, '$1').replace(/^"(.*)"$/s, '$1').replaceAll('$$', '$'))
    .pipe(z.string().regex(/^\$(argon2id|2[aby])\$/, 'tiene que ser un hash argon2id o bcrypt (bun run hash-password)')),
  SESSION_SECRET: z.string().min(32, 'mínimo 32 caracteres'),
  // Solo para desarrollo local por http: sin `Secure` la cookie viaja por http.
  PANEL_INSECURE_COOKIE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  // `true` detrás de un proxy (Traefik): req.ip pasa a ser el cliente real de X-Forwarded-For. Con el puerto publicado directo, dejar `false`.
  TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  MEDIA_MAX_BYTES: z.coerce.number().int().positive().default(104857600),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const r = schema.safeParse(env);
  if (r.success) return r.data;
  const msg = r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  throw new Error(`Configuración inválida (variables de entorno): ${msg}`);
}
