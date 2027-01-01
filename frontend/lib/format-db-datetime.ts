/**
 * Fechas y horas **tal como están guardadas en la base** (`YYYY-MM-DD HH:MM:SS`, sin zona): se les da formato desde el
 * texto, sin pasar por `Date`, así la hora se ve igual desde cualquier lugar (plans/plan-migracion-wo-v0, D25). Las usan
 * WO to be Billed y Reconciliations (por `lib/billing/wo-to-be-billed-format.ts`, que las reexporta) y Work Orders.
 */

/** `YYYY-MM-DD HH:MM:SS` de la base → `MM/DD/YYYY` (sin convertir zona, como la muestra legacy). */
export function woUsDate(value: string | null): string {
  if (!value) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  return m ? `${m[2]}/${m[3]}/${m[1]}` : value
}

/** `YYYY-MM-DD…` → `MM/DD/YY`, la fecha corta de legacy (tooltip de Status de Work Orders). */
export function woUsDateShort(value: string | null): string {
  if (!value) return ''
  const m = /^\d{2}(\d{2})-(\d{2})-(\d{2})/.exec(value)
  return m ? `${m[2]}/${m[3]}/${m[1]}` : value
}

/** La hora como legacy (`amPm()`): de 12 en adelante resta 12 y pone PM (00 → 12); antes, la hora tal cual y AM. */
function usClock(hh: string, mm: string): string {
  const hour = Number(hh)
  if (hour > 11) {
    const h = hour - 12
    return `${h === 0 ? '12' : String(h).padStart(2, '0')}:${mm} PM`
  }
  return `${hh}:${mm} AM`
}

/**
 * `YYYY-MM-DD HH:MM:SS` → `MM/DD/YYYY hh:mm AM/PM`, como `getFechaScreen()` + `amPm()` de legacy
 * (`public/js/app.commons.js:1034-1117`) para las marcas de aprobación e inspección del tooltip (R17 de CODE-review.md).
 * Igual que legacy: de 12 en adelante resta 12 y pone PM (00 → 12); antes, la hora tal cual y AM (medianoche: «00:00 AM»).
 * Sin hora, solo la fecha.
 */
export function woUsDateTime(value: string | null): string {
  if (!value) return ''
  const date = woUsDate(value)
  const m = /^\d{4}-\d{2}-\d{2}[ T](\d{2}):(\d{2})/.exec(value)
  if (!m) return date
  return `${date} ${usClock(m[1], m[2])}`
}

/**
 * Solo la hora, `hh:mm AM/PM`, de un `YYYY-MM-DD HH:MM:SS` o de un `HH:MM:SS` (columna `time`). Vacío si no hay hora.
 */
export function woUsTime(value: string | null): string {
  if (!value) return ''
  const m = /(?:^|[ T])(\d{2}):(\d{2})(?::\d{2})?$/.exec(value)
  return m ? usClock(m[1], m[2]) : ''
}
