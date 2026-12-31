import { isIP } from 'node:net'

import type { SqlRunner } from '../shared/mysql-result'

/**
 * El registro de acceso a la pantalla Work Orders (plans/plan-wo-v0-e1-lista, §17 G1 y §18): una fila en `LOG_IP` por
 * usuario, IP y aplicación, como hace legacy al abrir la pantalla (`public/modulos/invoices/php/invoice_main.php:23-25` →
 * `LogIpService::saveUpdate(usuario, "WEB")`, `public/php/services/LogIpService.php:28-47`). Es **la única escritura de la
 * etapa 1** y no toca ninguna WO.
 *
 * - La IP llega **solo** en el encabezado interno `x-srs-client-ip`, que arma la ruta de Next con el origen que garantiza
 *   el borde del vhost de PRO. Nest no mira `x-forwarded-for` ni la dirección de la conexión (es la de Next).
 * - Se valida (IPv4 o IPv6) y se corta a 32, el ancho de `LOG_IP.ip`, como legacy. Sin IP válida, no se registra.
 * - Primero pregunta y después inserta (regla `sql-no-insert-upsert`); si la fila ya está, no hace nada (se conserva la
 *   primera fecha). La fecha la pone la base (`date_added`).
 * - Quien la llama atrapa cualquier error (también el duplicado de dos aperturas juntas): el registro nunca frena la pantalla.
 */

/** El encabezado interno con la IP del navegador. */
export const WO_CLIENT_IP_HEADER = 'x-srs-client-ip'
/** `LOG_IP.app` de PRO (legacy graba `WEB`). */
export const WO_ACCESS_LOG_APP = 'PRO'
/** Ancho de `LOG_IP.ip` (`varchar(32)`). */
export const WO_ACCESS_LOG_IP_MAX = 32

/** La IP del encabezado, validada y cortada. `null` si no hay una IP válida (o llegan varias). */
export function woClientIp(header: unknown): string | null {
  if (typeof header !== 'string') return null
  const ip = header.trim()
  if (ip === '' || isIP(ip) === 0) return null
  return ip.slice(0, WO_ACCESS_LOG_IP_MAX)
}

export type WoAccessLogResult = 'inserted' | 'exists' | 'no-ip'

/** Deja la fila si no estaba. Tira si la base falla: lo atrapa quien llama. */
export async function recordWoAccess(db: SqlRunner, idUsuario: number, header: unknown): Promise<WoAccessLogResult> {
  const ip = woClientIp(header)
  if (ip === null) return 'no-ip'
  const found: unknown[] = await db.query('SELECT id FROM LOG_IP WHERE id_usuario = ? AND ip = ? AND app = ? LIMIT 1', [idUsuario, ip, WO_ACCESS_LOG_APP])
  if (found.length > 0) return 'exists'
  await db.query('INSERT INTO LOG_IP (id_usuario, ip, app) VALUES (?, ?, ?)', [idUsuario, ip, WO_ACCESS_LOG_APP])
  return 'inserted'
}
