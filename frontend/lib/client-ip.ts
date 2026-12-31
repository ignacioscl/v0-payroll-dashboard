import 'server-only'
import { isIP } from 'node:net'

/** El encabezado interno con que Next le pasa al Nest la IP de origen. **Nunca** se reenvía el que mande el navegador. */
export const SRS_CLIENT_IP_HEADER = 'x-srs-client-ip'

/**
 * La IP de origen del pedido, **solo** del encabezado que garantiza el borde del vhost (el que el borde genera o pisa):
 * su nombre viene de la variable del servidor `TRUSTED_CLIENT_IP_HEADER` (plans/plan-wo-v0-e1-lista §17 G1 y §18). No se
 * toma «la primera de `x-forwarded-for`» a ciegas: esa la puede escribir el visitante.
 *
 * Devuelve `null` (y entonces no se manda nada al Nest) si la variable está vacía, si el encabezado falta, si trae más
 * de una dirección, o si no es una IPv4 o IPv6 válida.
 */
export function clientIpFromRequest(headers: Headers, env: NodeJS.ProcessEnv = process.env): string | null {
  const name = (env.TRUSTED_CLIENT_IP_HEADER ?? '').trim().toLowerCase()
  // Un nombre de encabezado válido, y nunca el interno: ese no puede venir de afuera.
  if (!/^[a-z0-9-]+$/.test(name) || name === SRS_CLIENT_IP_HEADER) return null
  const value = (headers.get(name) ?? '').trim()
  if (!value || value.length > 45) return null
  return isIP(value) === 0 ? null : value
}
