# Evaluaciones del agente (S7)

Corren los casos de ejemplo de `PRODUCT.md` contra el **modelo real** y chequean que el plan propuesto cumpla lo esperado. No forman parte de `bun test` (cuestan plata y no son deterministas).

## Cómo correrlas

Hace falta una base Postgres descartable (por ejemplo la de tests) y la clave del modelo:

```bash
docker compose -f docker-compose.test.yml up -d --wait
DEEPSEEK_API_KEY=... EVAL_DATABASE_URL=postgres://test:test@127.0.0.1:54329/test bun run evals
docker compose -f docker-compose.test.yml down -v
```

- `DEEPSEEK_API_KEY` (obligatoria) y `DEEPSEEK_MODEL` (opcional, por defecto `deepseek-flash`). Sin la clave el comando avisa y no corre nada.
- `EVAL_DATABASE_URL` (obligatoria). **Nunca** apuntes a la base real: no se usa `DATABASE_URL`. Cada corrida crea un schema propio (`eval_<hex>`), migra, corre y lo borra.
- PampaServers y la transcripción están simulados (no hay red hacia ellos). Solo se llama al modelo.
- `bun run evals audio` corre solo los casos cuyo id contiene "audio".

Por caso imprime `PASS`/`FAIL`, las expectativas que fallaron y el plan producido (el mismo formato de `bun run cases`). Al final, los totales; el código de salida es 1 si algún caso falla.

Nota: en sombra el agente deja el caso en `to_review` o `needs_answer`; "esperando a la clienta/equipo" se expresa con un paso `wait`, no con el estado del caso.

## Cómo agregar un caso

1. Crear `evals/cases/NN-nombre.ts` que exporte por defecto un `Fixture` (`evals/fixture.ts`):
   - `phone`: único entre fixtures.
   - `backoffice`: estado simulado de PampaServers (`customer`, `group`, `order` y `profile` de `evals/backoffice.ts`; los montos van en pesos, `balance` firmado: <0 a favor, >0 debe).
   - `turns`: lista de turnos; cada uno trae los `messages` que llegan (`from: 'customer' | 'katia'`; `kind: 'image'` con `image: 'archivo.png'` de `evals/assets/`; `kind: 'audio'` con `transcript` ya transcripto) y su `expect`.
2. `expect` (`evals/check.ts`): `status` final del caso; `required` (pasos que tienen que estar), `forbidden` (pasos que no), `first` (primer paso) y `forbidText` (patrones que ningún `customer_message` puede tener). Un paso se describe con `type`, `action` y `fields` (valor exacto, `RegExp` o función). La lista blanca de tipos y acciones se chequea siempre.
3. Registrarlo en `evals/cases/index.ts`.

Los comprobantes son PNG con texto, generados con `evals/make-receipts.sh` (ImageMagick); agregá una línea ahí si el caso necesita otro importe.

El evaluador se prueba (sin modelo) en `test/evals/check.test.ts`.
