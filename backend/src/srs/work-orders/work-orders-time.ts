/**
 * «Hoy» y «ahora» de Work Orders (plans/plan-wo-v0-e1-lista, D-E y §15): la hora de Nueva York, calculada en Nest y
 * pasada a cada consulta como parámetro. Nunca `NOW()` / `CURDATE()` de la base (la copia local corre en UTC−3 y la de
 * PROD no se midió) ni el reloj del navegador.
 */

/** La zona de negocio de Work Orders. */
export const WO_TIME_ZONE = 'America/New_York'

/** El instante de un pedido, como lo ve un reloj de pared de `WO_TIME_ZONE`. */
export interface WoNow {
  /** `YYYY-MM-DD` */
  today: string
  /** `YYYY-MM-DD HH:mm:ss`, el mismo formato de un `DATETIME` de la base. */
  now: string
}

export function woNow(instant: Date = new Date()): WoNow {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: WO_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const today = `${get('year')}-${get('month')}-${get('day')}`
  return { today, now: `${today} ${get('hour')}:${get('minute')}:${get('second')}` }
}

const DB_DATETIME = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/

/**
 * Minutos de reloj de pared de un `DATETIME` de la base (texto), contados desde una época fija. Sirve solo para restar
 * dos textos de la misma zona: no pasa por la zona del proceso. `null` si el texto no es una fecha.
 */
export function wallClockMinutes(value: string | null | undefined, withSeconds = true): number | null {
  const m = DB_DATETIME.exec(String(value ?? ''))
  if (!m) return null
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), withSeconds ? Number(m[6] ?? 0) : 0)
  return ms / 60_000
}
