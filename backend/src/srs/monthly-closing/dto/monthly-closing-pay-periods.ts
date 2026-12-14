import type { PayrollProviderConfig, PayrollPeriod } from '../../payroll/snapshot/payroll-snapshot.types'
import type { PayrollSourceRepository } from '../../payroll/snapshot/payroll-source.repository'
import { MONTHLY_CLOSING_FIRST_MONTH, currentNyMonth, monthBounds } from './monthly-closing-month'

/**
 * Las quincenas elegidas con «By pay period» (plans/plan-monthly-closing-quincena §2.1.1, regla «todo campo valida
 * que el dato sea real»). PAREJA de frontend/lib/reports/monthly-closing-pay-periods.ts: mismo criterio en las dos
 * puntas (formato, repetidos, entre 1 y 24); si cambia uno, cambia el otro. Que cada una sea el comienzo de una
 * quincena de la empresa lo decide solo el backend, con la misma lista que devuelve el combo.
 */
export const MONTHLY_CLOSING_MAX_PAY_PERIODS = 24
export const MONTHLY_CLOSING_PAY_PERIODS_ERROR = 'Choose valid pay periods.'
export const MONTHLY_CLOSING_PAY_PERIODS_MAX_ERROR = `Choose up to ${MONTHLY_CLOSING_MAX_PAY_PERIODS} pay periods.`

/** Tramos de `getPeriods`: la consulta genera los días con `seq_0_to_3660` (10 años); de a 5 años sobra. */
const PERIODS_CHUNK_YEARS = 5

/** `YYYY-MM-DD` de un día que existe. */
export function isRealYmd(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export type PayPeriodsParse = { ok: true; desdes: string[] } | { ok: false; error: string }

/**
 * `payPeriods` del pedido («2026-10-31,2026-11-16»): fechas reales, sin repetidos, entre 1 y 24, ordenadas. No mira
 * si son quincenas de la empresa (`resolvePayPeriods`).
 */
export function parsePayPeriods(raw: string): PayPeriodsParse {
  const values = raw
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '')
  if (!values.length || values.some((v) => !isRealYmd(v))) return { ok: false, error: MONTHLY_CLOSING_PAY_PERIODS_ERROR }
  const desdes = [...new Set(values)].sort()
  if (desdes.length > MONTHLY_CLOSING_MAX_PAY_PERIODS) return { ok: false, error: MONTHLY_CLOSING_PAY_PERIODS_MAX_ERROR }
  return { ok: true, desdes }
}

/** Las quincenas elegidas, sacadas de la lista de la empresa; null si alguna no es el comienzo de una de la lista. */
export function resolvePayPeriods(list: readonly PayrollPeriod[], desdes: readonly string[]): PayrollPeriod[] | null {
  const byDesde = new Map(list.map((p) => [p.desde, p]))
  const out: PayrollPeriod[] = []
  for (const d of desdes) {
    const p = byDesde.get(d)
    if (!p) return null
    out.push(p)
  }
  return out.sort((a, b) => a.desde.localeCompare(b.desde))
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

/** Cada una empieza el día después de que termina la anterior (el nombre del Excel: «… MM-DD-YYYY to MM-DD-YYYY»). */
export function arePayPeriodsConsecutive(periods: readonly PayrollPeriod[]): boolean {
  const sorted = [...periods].sort((a, b) => a.desde.localeCompare(b.desde))
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].desde !== addDaysYmd(sorted[i - 1].hasta, 1)) return false
  }
  return true
}

/**
 * Las quincenas del combo de «By pay period» (§2.1.3), de la empresa: desde las que terminan el primer día del primer
 * mes del combo (2020-01) o después, hasta las que terminan en el mes en curso de New York, aunque todavía no hayan
 * terminado (el mismo límite del combo del mes y de `periodsEndingInMonth`). De la más vieja a la más nueva. La usan
 * el endpoint del combo y la validación del pedido: una sola lista.
 */
export async function closingPayPeriodsOf(
  source: PayrollSourceRepository,
  provider: PayrollProviderConfig | null,
  now: Date = new Date(),
): Promise<PayrollPeriod[]> {
  if (!provider || provider.paymentMethod === null) return []
  const first = `${MONTHLY_CLOSING_FIRST_MONTH}-01`
  const { lastDay } = monthBounds(currentNyMonth(now))
  const byDesde = new Map<string, PayrollPeriod>()
  let from = first
  while (from <= lastDay) {
    const chunkEnd = addDaysYmd(`${Number(from.slice(0, 4)) + PERIODS_CHUNK_YEARS}${from.slice(4)}`, -1)
    const to = chunkEnd < lastDay ? chunkEnd : lastDay
    for (const p of await source.getPeriods(provider, from, to)) byDesde.set(p.desde, p)
    from = addDaysYmd(to, 1)
  }
  return [...byDesde.values()]
    .filter((p) => p.hasta >= first && p.hasta <= lastDay)
    .sort((a, b) => a.desde.localeCompare(b.desde))
}
