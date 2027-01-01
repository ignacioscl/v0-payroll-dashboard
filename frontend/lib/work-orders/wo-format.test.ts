import { describe, expect, it } from 'vitest'

import {
  woApprovedLines,
  woCarLine,
  woPromiseText,
  woQtyTotal,
  woRequiredEmpty,
  woRowTone,
  woServiceName,
  woShowsCamera,
  woStatusKey,
} from './wo-format'

/** Cómo se dibujan las celdas de la lista de Work Orders (plans/plan-wo-v0-e1-lista, T8; L-055 a L-073). */

describe('woStatusKey', () => {
  it('los cinco estados de una WO', () => {
    expect([15, 5, 6, 7, 16].map(woStatusKey)).toEqual(['inTransit', 'arrived', 'inProcess', 'completed', 'pause'])
  })
  it('un estado que la pantalla no conoce no tiene texto propio', () => {
    expect(woStatusKey(99)).toBeNull()
  })
})

describe('woCarLine (L-056)', () => {
  it('Year / Make / Model / Color', () => {
    expect(woCarLine({ carYear: 2026, carMake: 'Toyota', carModel: 'Camry', carColor: 'Red' })).toBe('2026 / Toyota / Camry / Red')
  })
  it('«N/A» donde no hay dato', () => {
    expect(woCarLine({ carYear: null, carMake: 'Toyota', carModel: '', carColor: null })).toBe('N/A / Toyota / N/A / N/A')
  })
})

describe('woServiceName (L-062)', () => {
  it('sin columna Qty propia, la cantidad queda pegada al nombre como la manda la base', () => {
    expect(woServiceName({ name: 'Wash (2.00)' }, false)).toBe('Wash (2.00)')
  })
  it('con columna Qty propia, se saca del nombre', () => {
    expect(woServiceName({ name: 'Wash (2.00)' }, true)).toBe('Wash')
    expect(woServiceName({ name: 'Detail > Full (3)' }, true)).toBe('Detail > Full')
  })
  it('un paréntesis que no es una cantidad se deja', () => {
    expect(woServiceName({ name: 'Tint (rear)' }, true)).toBe('Tint (rear)')
    expect(woServiceName({ name: 'Wash (2.00) extra' }, true)).toBe('Wash (2.00) extra')
  })
})

describe('woQtyTotal (L-063)', () => {
  it('suma las cantidades, sin ceros de más', () => {
    expect(woQtyTotal([{ qty: 1 }, { qty: 2 }])).toBe('3')
    expect(woQtyTotal([{ qty: 1.5 }, { qty: 1 }])).toBe('2.5')
    expect(woQtyTotal([{ qty: 0.1 }, { qty: 0.2 }])).toBe('0.3')
    expect(woQtyTotal([])).toBe('0')
  })
})

describe('woPromiseText (L-068)', () => {
  it('solo la hora si la promesa es hoy; fecha y hora si es otro día', () => {
    expect(woPromiseText({ promiseAt: '2026-12-30 16:30:00', promiseIsToday: true })).toBe('04:30 PM')
    expect(woPromiseText({ promiseAt: '2026-12-31 09:05:00', promiseIsToday: false })).toBe('12/31/2026 09:05 AM')
  })
  it('sin promesa, nada', () => {
    expect(woPromiseText({ promiseAt: null, promiseIsToday: false })).toBe('')
  })
})

describe('woRequiredEmpty (L-066, D-O)', () => {
  const row = { ro: null, po: 'P1', roSemiReq: true, poSemiReq: true }
  it('semi obligatorio y vacío', () => {
    expect(woRequiredEmpty(row, 'ro')).toBe(true)
    expect(woRequiredEmpty({ ...row, ro: '   ' }, 'ro')).toBe(true)
  })
  it('con valor, o sin ser semi obligatorio, no', () => {
    expect(woRequiredEmpty(row, 'po')).toBe(false)
    expect(woRequiredEmpty({ ...row, roSemiReq: false }, 'ro')).toBe(false)
  })
})

describe('woShowsCamera (L-081)', () => {
  it('con fotos, siempre; con daños, solo con la casilla de daños del dealer', () => {
    expect(woShowsCamera({ photosCount: 2, damage: null }, { hasDamageIcon: false })).toBe(true)
    expect(woShowsCamera({ photosCount: 0, damage: '10,11' }, { hasDamageIcon: true })).toBe(true)
    expect(woShowsCamera({ photosCount: 0, damage: '10,11' }, { hasDamageIcon: false })).toBe(false)
    expect(woShowsCamera({ photosCount: 0, damage: null }, { hasDamageIcon: true })).toBe(false)
  })
})

describe('woRowTone (L-071, L-072)', () => {
  it('la WO eliminada manda; si no, la fila pintada que calcula el servidor', () => {
    expect(woRowTone({ deleted: true, rowHighlight: 'orange' })).toBe('deleted')
    expect(woRowTone({ deleted: false, rowHighlight: 'yellow' })).toBe('yellow')
    expect(woRowTone({ deleted: false, rowHighlight: null })).toBeNull()
  })
})

describe('woApprovedLines (L-069, §16 M2)', () => {
  const none = {
    approved: null,
    approverName: null,
    approvedAt: null,
    inspected: null,
    inspectedByName: null,
    inspectedAt: null,
    internalInspected: null,
    internalInspectedByName: null,
    internalInspectedAt: null,
  }

  it('«Approved By» con su fecha, desde el texto de la base', () => {
    expect(woApprovedLines({ ...none, approved: true, approverName: 'Marisol', approvedAt: '2026-12-27 14:30:00' })).toEqual([
      { kind: 'approved', name: 'Marisol', date: '12/27/2026 02:30 PM' },
    ])
  })

  it('las inspecciones se nombran solo cuando están resueltas (aprobada o rechazada), no pendientes', () => {
    const lines = woApprovedLines({
      ...none,
      approved: true,
      approverName: 'Marisol',
      approvedAt: '2026-12-27 14:30:00',
      inspected: -1,
      inspectedByName: 'Devin',
      inspectedAt: '2026-12-27 15:00:00',
      internalInspected: 0,
      internalInspectedByName: 'Rocío',
      internalInspectedAt: '2026-12-27 15:10:00',
    })
    expect(lines.map((l) => l.kind)).toEqual(['approved', 'internalInspected'])
    expect(lines[1]).toEqual({ kind: 'internalInspected', name: 'Rocío', date: '12/27/2026 03:10 PM' })
  })

  it('una WO que no requiere aprobación, con inspección aprobada: solo «Inspected By»', () => {
    expect(woApprovedLines({ ...none, inspected: 1, inspectedByName: 'Devin', inspectedAt: null })).toEqual([
      { kind: 'inspected', name: 'Devin', date: '' },
    ])
  })

  it('sin aprobar, nada', () => {
    expect(woApprovedLines({ ...none, approved: false, approverName: 'Marisol' })).toEqual([])
  })
})
