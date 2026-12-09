import { addDays, isYmd, PAYROLL_TIME_ZONE, todayInZone } from '../../payroll/snapshot/payroll-dates'

/**
 * Fechas del job `schedule-billing` (plans/plan-schedule-billing-v0, D12, D13, D18, D19). Todo en la hora de Nueva
 * York, la del server de PROD (D0b), con strings `YYYY-MM-DD`.
 */

export const SCHEDULE_BILLING_TIME_ZONE = PAYROLL_TIME_ZONE

/** La hora de la corrida nocturna (D12): el corte de las WO y de las reglas de esa noche. */
export const SCHEDULE_BILLING_CUTOFF_TIME = '23:55:00'

/** La hora del día siguiente desde la que una noche que nunca corrió pasa a `missed` (D18). */
export const SCHEDULE_BILLING_MISSED_AFTER_TIME = '06:00:00'

export { addDays, isYmd }

export function todayNy(now: Date = new Date()): string {
  return todayInZone(SCHEDULE_BILLING_TIME_ZONE, now)
}

/** Día de la semana como `date('w')` de PHP: 0 = domingo … 6 = sábado. */
export function weekdaySundayZero(ymd: string): number {
  return new Date(`${ymd}T12:00:00Z`).getUTCDay()
}

/** 'AAAA-MM-DD 23:55:00': el tope `fecha_alta < ?` de la corrida de esa noche (D12). */
export function cutoffDateTime(runDate: string): string {
  return `${runDate} ${SCHEDULE_BILLING_CUTOFF_TIME}`
}

/** Minutos que una zona IANA le suma a UTC en un instante (Nueva York: −300 en invierno, −240 en verano). */
function zoneOffsetMinutes(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return Math.round((asUtc - at.getTime()) / 60_000)
}

/**
 * El instante (segundos epoch) de una hora de Nueva York. Para comparar con un `TIMESTAMP` de la base sin depender de la
 * zona de la sesión: `UNIX_TIMESTAMP(create_date) < ?` (la copia local corre en otra zona que PROD).
 */
export function nyEpochSeconds(ymd: string, time: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  const [hh, mm, ss] = time.split(':').map(Number)
  const naive = Date.UTC(y, m - 1, d, hh, mm, ss)
  let guess = naive - zoneOffsetMinutes(SCHEDULE_BILLING_TIME_ZONE, new Date(naive)) * 60_000
  guess = naive - zoneOffsetMinutes(SCHEDULE_BILLING_TIME_ZONE, new Date(guess)) * 60_000
  return Math.floor(guess / 1000)
}

/** El rango de la regla (§1.2 punto 3): diaria, hoy a hoy; semanal, hoy − 6 a hoy. */
export function scheduleRange(scheduleInterval: number, runDate: string): { dateFrom: string; dateTo: string } {
  return scheduleInterval === 2 ? { dateFrom: addDays(runDate, -6), dateTo: runDate } : { dateFrom: runDate, dateTo: runDate }
}

/** ¿Ya pasaron las 06:00 del día siguiente a esa noche? (D18: la noche `pending` pasa a `missed`). */
export function isNightOverdue(runDate: string, now: Date = new Date()): boolean {
  return Math.floor(now.getTime() / 1000) >= nyEpochSeconds(addDays(runDate, 1), SCHEDULE_BILLING_MISSED_AFTER_TIME)
}

/** MM/DD/YYYY, como en los textos de §7. */
export function usDate(ymd: string): string {
  const [y, m, d] = ymd.split('-')
  return `${m}/${d}/${y}`
}
