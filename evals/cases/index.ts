import type { Fixture } from '../fixture.js';
import c1 from './01-comprobante-sigue-comprando.js';
import c2 from './02-cierro-bolsa-comprobante-sin-cargar.js';
import c3 from './03-cierro-bolsa-sin-comprobante.js';
import c4 from './04-audio-ya-salio.js';
import c5 from './05-pago-total-sin-descontar-sena.js';
import c6 from './06-paquete-armado-sin-dato.js';

// Los casos de PRODUCT.md (la consulta del panel no es un caso). Para sumar uno: crear el archivo y agregarlo acá.
export const fixtures: Fixture[] = [c1, c2, c3, c4, c5, c6];
