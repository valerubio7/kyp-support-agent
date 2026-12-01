import { describe, expect, it } from 'bun:test';
import { loadConfig } from '../../src/platform/config.js';

const full = {
  DATABASE_URL: 'postgres://u:p@h/db',
  WAHA_URL: 'http://waha:3000',
  WAHA_API_KEY: 'k',
  WAHA_HMAC_KEY: 'h',
  GROQ_API_KEY: 'g',
  DEEPSEEK_API_KEY: 'd',
  PAMPASERVERS_URL: 'https://ps.example.com',
  PAMPASERVERS_API_KEY: 'p',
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

  it('MEDIA_MAX_BYTES: 100 MB por defecto, configurable, inválido nombra la variable', () => {
    expect(loadConfig(full).MEDIA_MAX_BYTES).toBe(104857600);
    expect(loadConfig({ ...full, MEDIA_MAX_BYTES: '2048' }).MEDIA_MAX_BYTES).toBe(2048);
    expect(() => loadConfig({ ...full, MEDIA_MAX_BYTES: '0' })).toThrow(/MEDIA_MAX_BYTES/);
  });

  it('DEEPSEEK_MODEL: deepseek-flash por defecto y configurable', () => {
    expect(loadConfig(full).DEEPSEEK_MODEL).toBe('deepseek-flash');
    expect(loadConfig({ ...full, DEEPSEEK_MODEL: 'otro' }).DEEPSEEK_MODEL).toBe('otro');
  });

  it('PAMPASERVERS_URL inválida nombra la variable', () => {
    expect(() => loadConfig({ ...full, PAMPASERVERS_URL: 'no-es-url' })).toThrow(/PAMPASERVERS_URL/);
  });
});
