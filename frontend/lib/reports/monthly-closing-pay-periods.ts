import { formatUsCalendarDate } from '@/lib/format-us-datetime'

/**
 * Las quincenas elegidas con «By pay period» (plans/plan-monthly-closing-quincena §2.2, regla «todo campo valida que
 * el dato sea real»). PAREJA de backend/src/srs/monthly-closing/dto/monthly-closing-pay-periods.ts: mismo criterio
 * en las dos puntas (formato de fecha real, sin repetidos, entre 1 y 24); si cambia uno, cambia el otro. Que cada una
 * sea el comienzo de una quincena de la empresa lo decide el backend: así el reporte no espera la lista del combo.
 */
export const MONTHLY_CLOSING_MAX_PAY_PERIODS = 24

/** `YYYY-MM-DD` de un día que existe. */
export function isRealYmd(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/** Entre 1 y 24 fechas reales, sin repetidos. */
export function isValidPayPeriodSelection(desdes: readonly string[]): boolean {
  if (desdes.length === 0 || desdes.length > MONTHLY_CLOSING_MAX_PAY_PERIODS) return false
  if (new Set(desdes).size !== desdes.length) return false
  return desdes.every(isRealYmd)
}

/** «10/31/2026 – 11/15/2026» (combo, subtítulo, título del detalle y columna «Pay period»). */
export function payPeriodLabel(p: { desde: string; hasta: string }): string {
  return `${formatUsCalendarDate(p.desde)} – ${formatUsCalendarDate(p.hasta)}`
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** Cada una empieza el día después de que termina la anterior. */
export function arePayPeriodsConsecutive(periods: readonly { desde: string; hasta: string }[]): boolean {
  const sorted = [...periods].sort((a, b) => a.desde.localeCompare(b.desde))
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].desde !== addDaysYmd(sorted[i - 1].hasta, 1)) return false
  }
  return true
}

/** Las quincenas que terminan en el mes (`YYYY-MM`): las que se tildan al prender el switch. */
export function payPeriodsEndingInMonth<T extends { hasta: string }>(periods: readonly T[], month: string): T[] {
  return periods.filter((p) => p.hasta.slice(0, 7) === month)
}
