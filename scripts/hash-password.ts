// Lee la contraseña de stdin (no por argumentos, así no queda en el historial ni en `ps`) e imprime el hash argon2id.
// Uso: `bun run hash-password` (tipear y Enter; sin eco si es una terminal) o `printf '%s' "$PASS" | bun run hash-password`.
import { spawnSync } from 'node:child_process';

const bunPassword = (globalThis as unknown as { Bun: { password: { verify(p: string, h: string): Promise<boolean>; hash(p: string, o: { algorithm: 'argon2id' }): Promise<string> } } }).Bun.password;
const tty = process.stdin.isTTY;
if (tty) {
  process.stderr.write('Contraseña del panel: ');
  spawnSync('stty', ['-echo'], { stdio: 'inherit' });
}
let input = '';
for await (const chunk of process.stdin) input += chunk;
if (tty) {
  spawnSync('stty', ['echo'], { stdio: 'inherit' });
  process.stderr.write('\n');
}
const pw = input.replace(/\r?\n$/, '');
if (!pw) {
  console.error('La contraseña no puede estar vacía.');
  process.exit(1);
}
console.log(await bunPassword.hash(pw, { algorithm: 'argon2id' }));
