import { describe, expect, it } from 'vitest'

import { newestLogFirst } from './invoice-statement-log-order'

describe('View log de una invoice', () => {
  it('muestra primero el último cambio, y no toca la lista que llegó', () => {
    const fromPhp = [
      { descCambio: 'Invoice deleted', fecha: '2026-12-26 23:22:00' },
      { descCambio: 'Invoice reactivated', fecha: '2026-12-26 23:23:00' },
    ]
    expect(newestLogFirst(fromPhp).map((e) => e.descCambio)).toEqual(['Invoice reactivated', 'Invoice deleted'])
    expect(fromPhp[0].descCambio).toBe('Invoice deleted')
  })
})
