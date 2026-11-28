import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const full = {
  DATABASE_URL: 'postgres://u:p@h/db',
  WAHA_URL: 'http://waha:3000',
  WAHA_API_KEY: 'k',
  WAHA_HMAC_KEY: 'h',
  MEDIA_DIR: '/media',
};

describe('config (S1)', () => {
  it('acepta un entorno completo y aplica PORT por defecto', () => {
    expect(loadConfig(full)).toMatchObject({ ...full, PORT: 3000 });
  });

  it.each(Object.keys(full))('si falta %s el error nombra la variable', (name) => {
    const env: Record<string, string> = { ...full };
    delete env[name];
    expect(() => loadConfig(env)).toThrow(new RegExp(`\\b${name}\\b`));
  });
});
