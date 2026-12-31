/**
 * La promesa de una WO contra «ahora» (plans/plan-wo-v0-e1-lista, D-G): el color del reloj, la fila pintada y «la
 * promesa es de hoy». Legacy lo calcula en el navegador con su reloj (`public/modulos/invoices/js/app.invoice_global.js:385-396`,
 * `app.invoice_main_table.js:418-439`, `public/js/app.commons.js:1251-1293`); acá lo calcula el servidor con la hora de
 * Nueva York (`work-orders-time.ts`) y viaja como dato.
 *
 * Los umbrales son los de legacy. La única diferencia, a propósito: una promesa vencida queda roja (legacy toma el valor
 * absoluto de las horas y, pasadas 24 h de vencida, la vuelve a mostrar negra).
 */
import { WoNow, wallClockMinutes } from './work-orders-time'

export type WoPromiseLevel = 'black' | 'yellow' | 'red'
export type WoRowHighlight = 'yellow' | 'orange'

export const WORKFLOW_COMPLETED = 7

/**
 * Minutos que faltan para la promesa (negativo = vencida). Como legacy, la promesa se toma al minuto (sin segundos) y
 * «ahora» con segundos.
 */
function minutesToPromise(promiseAt: string | null | undefined, now: WoNow): number | null {
  const promise = wallClockMinutes(promiseAt, false)
  const current = wallClockMinutes(now.now)
  if (promise === null || current === null) return null
  return promise - current
}

/**
 * Color del reloj: negro con más de 24 h, amarillo entre 12 y 24, rojo con menos de 12 o vencida. Las horas se redondean
 * al entero más cercano antes de comparar, como `diffHours` de legacy (11 h 40 min cuenta como 12).
 */
export function promiseLevel(promiseAt: string | null | undefined, now: WoNow): WoPromiseLevel | null {
  const minutes = minutesToPromise(promiseAt, now)
  if (minutes === null) return null
  const hours = Math.round(minutes / 60)
  if (hours > 24) return 'black'
  if (hours >= 12) return 'yellow'
  return 'red'
}

/**
 * Fila pintada (`timeDifferenceCategory` de legacy): nada con más de 60 minutos, amarillo entre 60 y más de 30, naranja
 * con 30 o menos o vencida. Solo para las empresas de `woPromiseRowHighlightCompanies()` y si la WO no está Completed.
 */
export function promiseRowHighlight(
  promiseAt: string | null | undefined,
  now: WoNow,
  opts: { companyHighlights: boolean; statusId: number },
): WoRowHighlight | null {
  if (!opts.companyHighlights || opts.statusId === WORKFLOW_COMPLETED) return null
  const minutes = minutesToPromise(promiseAt, now)
  if (minutes === null) return null
  if (minutes < 0) return 'orange'
  if (minutes > 60) return null
  if (minutes > 30) return 'yellow'
  return 'orange'
}

/**
 * ¿La promesa es de hoy? (la columna Age muestra entonces solo la hora). Compara la fecha entera; legacy compara solo el
 * día del mes con el del navegador (`app.invoice_global.js:350-366`).
 */
export function promiseIsToday(promiseAt: string | null | undefined, now: WoNow): boolean {
  return typeof promiseAt === 'string' && promiseAt.length >= 10 && promiseAt.slice(0, 10) === now.today
}
