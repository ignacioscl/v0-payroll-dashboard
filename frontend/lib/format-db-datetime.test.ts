import { describe, expect, it } from 'vitest'

import * as billingFormat from './billing/wo-to-be-billed-format'
import { woUsDate, woUsDateShort, woUsDateTime, woUsTime } from './format-db-datetime'

/**
 * Fechas de la base desde el texto, sin pasar por `Date` (plans/plan-migracion-wo-v0, D25; plans/plan-wo-v0-e1-lista
 * §8): la hora guardada se ve igual con el navegador en cualquier zona. Los casos de `woUsDate` / `woUsDateTime` de
 * siempre siguen en `lib/billing/wo-to-be-billed-format.test.ts`.
 */

describe('el lugar común', () => {
  it('WO to be Billed y Reconciliations siguen importando las mismas funciones desde su archivo', () => {
    expect(billingFormat.woUsDate).toBe(woUsDate)
    expect(billingFormat.woUsDateTime).toBe(woUsDateTime)
  })
})

describe('woUsTime', () => {
  it('la hora de un `datetime`, como legacy (medianoche «00:00 AM», mediodía «12:00 PM»)', () => {
    expect(woUsTime('2026-12-27 08:14:00')).toBe('08:14 AM')
    expect(woUsTime('2026-12-27 14:30:59')).toBe('02:30 PM')
    expect(woUsTime('2026-12-27 12:05:00')).toBe('12:05 PM')
    expect(woUsTime('2026-12-27 00:00:00')).toBe('00:00 AM')
    expect(woUsTime('2026-12-27 23:59:00')).toBe('11:59 PM')
  })

  it('la hora de una columna `time`', () => {
    expect(woUsTime('16:45:10')).toBe('04:45 PM')
    expect(woUsTime('07:02')).toBe('07:02 AM')
  })

  it('sin hora, vacío', () => {
    expect(woUsTime('2026-12-27')).toBe('')
    expect(woUsTime(null)).toBe('')
    expect(woUsTime('')).toBe('')
  })
})

describe('woUsDateShort', () => {
  it('`MM/DD/YY`', () => {
    expect(woUsDateShort('2026-12-27')).toBe('12/27/26')
    expect(woUsDateShort('2026-01-05 10:00:00')).toBe('01/05/26')
    expect(woUsDateShort(null)).toBe('')
  })
})

describe('no dependen de la zona del navegador', () => {
  it('el mismo texto da lo mismo con el proceso en Tokio o en Los Ángeles', () => {
    const before = process.env.TZ
    try {
      const seen = ['Asia/Tokyo', 'America/Los_Angeles', 'UTC'].map((tz) => {
        process.env.TZ = tz
        return [woUsDate('2026-12-27 23:30:00'), woUsDateTime('2026-12-27 23:30:00'), woUsTime('2026-12-27 23:30:00')].join(' | ')
      })
      expect(new Set(seen).size).toBe(1)
      expect(seen[0]).toBe('12/27/2026 | 12/27/2026 11:30 PM | 11:30 PM')
    } finally {
      process.env.TZ = before
    }
  })
})
