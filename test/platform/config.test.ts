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
  PANEL_PASSWORD_HASH: '$argon2id$v=19$m=65536,t=2,p=1$abc$def',
  SESSION_SECRET: 's'.repeat(32),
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

  it('PANEL_PASSWORD_HASH con los $ duplicados (como queda en algunos .env de Dokploy) se normaliza', () => {
    const doubled = '$$argon2id$$v=19$$m=65536,t=2,p=1$$abc$$def';
    expect(loadConfig({ ...full, PANEL_PASSWORD_HASH: doubled }).PANEL_PASSWORD_HASH).toBe('$argon2id$v=19$m=65536,t=2,p=1$abc$def');
    expect(loadConfig({ ...full, PANEL_PASSWORD_HASH: "'$argon2id$v=19$m=65536,t=2,p=1$abc$def'" }).PANEL_PASSWORD_HASH).toBe('$argon2id$v=19$m=65536,t=2,p=1$abc$def');
  });

  it('PANEL_PASSWORD_HASH: solo argon2id o bcrypt; SESSION_SECRET: mínimo 32 caracteres', () => {
    expect(() => loadConfig({ ...full, PANEL_PASSWORD_HASH: 'plano' })).toThrow(/PANEL_PASSWORD_HASH/);
    expect(loadConfig({ ...full, PANEL_PASSWORD_HASH: '$2b$10$abcdefghijklmnopqrstuv' }).PANEL_PASSWORD_HASH).toStartWith('$2b$');
    expect(() => loadConfig({ ...full, SESSION_SECRET: 'corto' })).toThrow(/SESSION_SECRET/);
  });

  it('TRUST_PROXY: false por defecto, "true" lo habilita, otro valor es inválido', () => {
    expect(loadConfig(full).TRUST_PROXY).toBe(false);
    expect(loadConfig({ ...full, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
    expect(() => loadConfig({ ...full, TRUST_PROXY: 'si' })).toThrow(/TRUST_PROXY/);
  });

  it('PANEL_INSECURE_COOKIE: false por defecto, "true" la habilita, otro valor es inválido', () => {
    expect(loadConfig(full).PANEL_INSECURE_COOKIE).toBe(false);
    expect(loadConfig({ ...full, PANEL_INSECURE_COOKIE: 'true' }).PANEL_INSECURE_COOKIE).toBe(true);
    expect(() => loadConfig({ ...full, PANEL_INSECURE_COOKIE: 'si' })).toThrow(/PANEL_INSECURE_COOKIE/);
  });
});
