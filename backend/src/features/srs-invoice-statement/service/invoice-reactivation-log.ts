import { LOG_JSON_MAX_BYTES } from 'src/features/srs-log-change/service/log-change.service'
import type { InvoiceDifference } from '../dto/invoice-reactivation.dto'

/** Lo que «Invoice reactivated» guarda en `LOG_CHANGE.desc_json`: qué cambió desde que se eliminó, como lo mostró el cuadro. */
export type InvoiceReactivatedLog = {
  kind: 'invoice_reactivated'
  differences: InvoiceDifference[]
  /** Las que no entraron. */
  more: number
}

/**
 * El detalle del log, o `null` si no cambió nada.
 *
 * - **Va como texto JSON adentro de otro** (`JSON.parse` devuelve un string, no un objeto): el View log de legacy dibuja cualquier
 *   objeto como si fuera la foto de una Generic (`buildSnapshotHtml`, `app.binvoice_main.js`) y con un string no dibuja nada.
 * - Solo ASCII: la columna es `utf8mb3` y no guarda un emoji.
 * - Hasta `max` bytes (la columna es `text` y PROD está en modo estricto): se quitan filas del final, nunca la última, que es el total.
 */
export function reactivatedLogJson(differences: InvoiceDifference[], max = LOG_JSON_MAX_BYTES): string | null {
  if (!differences.length) return null
  const encode = (shown: InvoiceDifference[]) => {
    const log: InvoiceReactivatedLog = { kind: 'invoice_reactivated', differences: shown, more: differences.length - shown.length }
    const ascii = JSON.stringify(log).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
    return JSON.stringify(ascii)
  }
  const whole = encode(differences)
  if (whole.length <= max) return whole
  const last = differences[differences.length - 1]
  // Cuántas de las primeras entran, por mitades.
  let [low, high] = [0, differences.length - 1]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (encode([...differences.slice(0, middle), last]).length <= max) low = middle
    else high = middle - 1
  }
  return encode([...differences.slice(0, low), last])
}
