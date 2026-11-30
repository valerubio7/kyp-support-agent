#!/usr/bin/env bash
# Regenera los comprobantes de prueba (PNG con texto). Requiere ImageMagick y la fuente Noto Sans. Los PNG ya están commiteados.
set -euo pipefail
cd "$(dirname "$0")/assets"
FONT=${FONT:-/usr/share/fonts/noto/NotoSans-Regular.ttf}
mk() { # archivo fecha importe operacion pagadora (la clienta de la fixture)
  magick -size 480x420 xc:white -font "$FONT" -fill black -pointsize 26 -gravity North -annotate +0+30 "Comprobante de transferencia" \
    -pointsize 22 -gravity NorthWest -annotate +40+110 "Fecha: $2\nImporte: \$$3\nDe: $5\nA: K&P Estudio\nAlias: kyp.estudio\nOperación: $4\nEstado: Aprobada" "$1"
}
mk receipt-ayer-45000.png "28/11/2026 21:14" "45.000,00" 00123456 "Ana Pérez"
mk receipt-hoy-38500.png "29/11/2026 10:02" "38.500,00" 00987654 "Ana Pérez"
mk receipt-anoche-52300.png "28/11/2026 23:41" "52.300,00" 00456789 "Lucía Gómez"
mk receipt-total-80000.png "29/11/2026 09:30" "80.000,00" 00765432 "Paula Sosa"
mk receipt-hoy-31200.png "29/11/2026 11:20" "31.200,00" 00334455 "Marta Ruiz"
