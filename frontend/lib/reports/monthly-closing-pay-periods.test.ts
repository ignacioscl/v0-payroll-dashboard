import { describe, expect, it } from 'vitest'

import {
  MONTHLY_CLOSING_MAX_PAY_PERIODS,
  arePayPeriodsConsecutive,
  isRealYmd,
  isValidPayPeriodSelection,
  payPeriodLabel,
  payPeriodsEndingInMonth,
} from './monthly-closing-pay-periods'

/**
 * plans/plan-monthly-closing-quincena T4: la pareja de backend/src/srs/monthly-closing/dto/monthly-closing-pay-periods.ts
 * (mismo criterio: fechas reales, sin repetidos, entre 1 y 24).
 */
function desdes(n: number): string[] {
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const m = String((i % 12) + 1).padStart(2, '0')
    out.push(`${2020 + Math.floor(i / 12)}-${m}-01`)
  }
  return out
}

describe('isValidPayPeriodSelection', () => {
  it('entre 1 y 24 fechas reales', () => {
    expect(isValidPayPeriodSelection(['2026-10-31'])).toBe(true)
    expect(isValidPayPeriodSelection(desdes(MONTHLY_CLOSING_MAX_PAY_PERIODS))).toBe(true)
  })

  it.each([
    ['ninguna', []],
    ['más de 24', desdes(25)],
    ['repetidas', ['2026-10-31', '2026-10-31']],
    ['un día que no existe', ['2026-02-30']],
    ['texto', ['idds']],
    ['sin ceros', ['2026-1-1']],
  ])('rechaza %s', (_n, value) => {
    expect(isValidPayPeriodSelection(value)).toBe(false)
  })

  it('isRealYmd', () => {
    expect(isRealYmd('2024-02-29')).toBe(true)
    expect(isRealYmd('2026-02-29')).toBe(false)
  })
})

describe('payPeriodLabel, seguidas y las del mes', () => {
  const oct2 = { desde: '2026-10-16', hasta: '2026-10-30' }
  const nov1 = { desde: '2026-10-31', hasta: '2026-11-15' }
  const nov2 = { desde: '2026-11-16', hasta: '2026-11-30' }
  const dec2 = { desde: '2026-12-16', hasta: '2026-12-30' }
  const jan1 = { desde: '2026-12-31', hasta: '2027-01-15' }

  it('etiqueta con las fechas de EE.UU.', () => {
    expect(payPeriodLabel(nov1)).toBe('10/31/2026 – 11/15/2026')
  })

  it('seguidas, también cruzando de año', () => {
    expect(arePayPeriodsConsecutive([nov1, oct2])).toBe(true)
    expect(arePayPeriodsConsecutive([dec2, jan1])).toBe(true)
    expect(arePayPeriodsConsecutive([oct2, nov2])).toBe(false)
  })

  it('las que terminan en el mes: noviembre tiene la que empieza el 10/31', () => {
    expect(payPeriodsEndingInMonth([oct2, nov1, nov2, dec2], '2026-11')).toEqual([nov1, nov2])
  })
})
