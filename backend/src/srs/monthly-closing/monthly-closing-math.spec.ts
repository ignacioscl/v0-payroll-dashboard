/** P3, P4 y P5 de plans/plan-monthly-closing/PLAN.md; P5 de plans/plan-reporte-tint/PLAN.md. Funciones puras. */
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'

import { periodsEndingIn } from '../payroll/snapshot/payroll-month-periods'
import { MonthlyClosingQueryDto } from './dto/monthly-closing.dto'
import { currentNyMonth, isValidClosingMonth, monthBounds } from './dto/monthly-closing-month'
import {
  BY_SERVICE_GENERIC_PUNCH_ROW,
  BY_SERVICE_TTK_ROW,
  canonicalPayrollCents,
  TINT_GENERIC_FREE_COUNTS,
  groupByService,
  groupClosingByService,
  sortTinters,
  isTintClosingLine,
  isTintService,
  largestRemainderCents,
  profitPct,
} from './monthly-closing-math'
import { closingExportPrefix, closingMonthLabel, closingPeriodLabel } from './monthly-closing-export'
import { periodStatus, tintPayrollCents } from './service/monthly-closing.service'

describe('Monthly Closing — mes (P4, pareja de frontend/lib/reports/monthly-closing-month.ts)', () => {
  const now = new Date('2026-11-04T15:00:00Z')

  it('rechaza lo que no es un mes real o está fuera del rango', () => {
    for (const v of ['2026-13', '2026-9', '09-2026', 'abc', '', '2019-12', '2026-12', '2026-00', undefined, 202609]) {
      expect(isValidClosingMonth(v, now)).toBe(false)
    }
  })

  it('acepta desde 2020-01 hasta el mes actual de New York', () => {
    for (const v of ['2026-09', '2020-01', '2026-11']) expect(isValidClosingMonth(v, now)).toBe(true)
  })

  it('el mes actual es el de New York, no el de UTC', () => {
    // 1/12 a las 02:00 UTC es todavía 30/11 en New York.
    expect(currentNyMonth(new Date('2026-12-01T02:00:00Z'))).toBe('2026-11')
  })

  it('bordes del mes, con febrero bisiesto', () => {
    expect(monthBounds('2026-09')).toEqual({ firstDay: '2026-09-01', lastDay: '2026-09-30' })
    expect(monthBounds('2028-02')).toEqual({ firstDay: '2028-02-01', lastDay: '2028-02-29' })
  })
})

describe('Monthly Closing — scope (P5 del tint, pareja de CLOSING_SCOPES del front)', () => {
  const errors = (scope: unknown) =>
    validateSync(plainToInstance(MonthlyClosingQueryDto, { month: '2026-09', idDealer: '1', scope })).map((e) => e.property)

  it('acepta all, tint y ausente', () => {
    expect(errors('all')).toEqual([])
    expect(errors('tint')).toEqual([])
    expect(errors(undefined)).toEqual([])
  })

  it('rechaza TINT, x y vacío en el campo scope', () => {
    for (const v of ['TINT', 'x', '']) expect(errors(v)).toEqual(['scope'])
  })
})

describe('Monthly Closing — períodos del mes (P3)', () => {
  const quincenas = [
    { desde: '2026-08-16', hasta: '2026-08-30' },
    { desde: '2026-08-31', hasta: '2026-09-15' },
    { desde: '2026-09-16', hasta: '2026-09-30' },
    { desde: '2026-10-01', hasta: '2026-10-15' },
  ]

  it('septiembre toma los que terminan en septiembre', () => {
    expect(periodsEndingIn(quincenas, '2026-09-01', '2026-09-30')).toEqual(quincenas.slice(1, 3))
  })

  it('estado: completo, calculado hasta un día, sin calcular', () => {
    const p = { desde: '2026-10-16', hasta: '2026-10-30' }
    expect(periodStatus(p, '2026-10-30').status).toBe('complete')
    expect(periodStatus(p, '2026-10-27')).toEqual({ ...p, status: 'partial', calculatedThrough: '2026-10-27' })
    expect(periodStatus(p, undefined)).toEqual({ ...p, status: 'notCalculated', calculatedThrough: null })
    expect(closingPeriodLabel(periodStatus(p, '2026-10-27'))).toBe('10/16/2026 – 10/30/2026 (calculated through 10/27/2026)')
    expect(closingPeriodLabel(periodStatus(p, undefined))).toBe('10/16/2026 – 10/30/2026 (not calculated yet)')
    expect(closingPeriodLabel(periodStatus(p, '2026-10-30'))).toBe('10/16/2026 – 10/30/2026')
  })
})

describe('Monthly Closing — cuentas (P5)', () => {
  it('% con un decimal y null con Income $0', () => {
    expect(profitPct(2500, 10000)).toBe(25)
    expect(profitPct(-1, 3)).toBe(-33.3)
    expect(profitPct(-500, 0)).toBeNull()
  })

  it('importe canónico: ROUND por tipo y concepto + ROUND del tax, por dealer y período', () => {
    const rows = [
      { idDealer: 1, periodoDesde: '2026-08-31', monto: 10.004, tax: 0.333 },
      { idDealer: 1, periodoDesde: '2026-08-31', monto: 5.006, tax: 0.333 },
      { idDealer: null, periodoDesde: '2026-08-31', monto: 7, tax: 0 },
    ]
    const c = canonicalPayrollCents(rows)
    // 1000 + 501 + ROUND(0.666) = 1568
    expect(c.get('1|2026-08-31')).toBe(1568)
    expect(c.get('none|2026-08-31')).toBe(700)
  })

  it('mayor resto: las filas por empleado suman el importe canónico, empate por nombre', () => {
    const rows = [
      { employee: 'Beto', amount: 1.005 },
      { employee: 'Ana', amount: 1.005 },
      { employee: 'Carla', amount: 1.001 },
    ]
    // Truncadas suman 300; falta 1 centavo y Ana y Beto empatan en resto: va a Ana por nombre.
    const out = largestRemainderCents(rows, 301)
    expect(out.reduce((a, r) => a + r.cents, 0)).toBe(301)
    expect(out.find((r) => r.employee === 'Ana')?.cents).toBe(101)
    expect(out.find((r) => r.employee === 'Beto')?.cents).toBe(100)
  })

  it('mayor resto con residuo negativo saca de las de menor resto', () => {
    const out = largestRemainderCents([{ employee: 'A', amount: 1.009 }, { employee: 'B', amount: 1.001 }], 199)
    expect(out.reduce((a, r) => a + r.cents, 0)).toBe(199)
    expect(out.find((r) => r.employee === 'A')?.cents).toBe(100)
    expect(out.find((r) => r.employee === 'B')?.cents).toBe(99)
  })
})

describe('Window Tint Closing — qué línea entra, servicio de tint y By service', () => {
  it('servicio de tint: «tint» en el nombre, sin importar mayúsculas', () => {
    expect(isTintService('Window Tint - Full Car')).toBe(true)
    expect(isTintService('TINT front')).toBe(true)
    expect(isTintService('PDI')).toBe(false)
  })

  it('de la WO de un tintero entran solo los servicios con «tint» (tema 6); Generic libre solo con «tint»; nunca TTK ni ponchadas', () => {
    expect(isTintClosingLine({ kind: 'wo', service: 'Window Tint Full' })).toBe(true)
    expect(isTintClosingLine({ kind: 'wo', service: 'PDI' })).toBe(false)
    expect(isTintClosingLine({ kind: 'woUnbilled', service: 'Detail' })).toBe(false)
    expect(isTintClosingLine({ kind: 'woUnbilled', service: 'TINT front' })).toBe(true)
    expect(isTintClosingLine({ kind: 'genericFree', service: 'Tinting flat' })).toBe(TINT_GENERIC_FREE_COUNTS)
    expect(isTintClosingLine({ kind: 'genericFree', service: 'Detail' })).toBe(false)
    expect(isTintClosingLine({ kind: 'ttk', service: 'Peluche Window Tinting LLC' })).toBe(false)
    expect(isTintClosingLine({ kind: 'genericPunch', service: 'Peluche Window Tinting LLC' })).toBe(false)
  })

  it('Payroll (D10): a cada dealer y período se le resta el piecework de servicios sin «tint», con piso en 0', () => {
    const canonical = new Map([
      ['744|2026-10-01', 100000],
      ['744|2026-10-16', 5000],
      ['301|2026-10-01', 20000],
      ['none|2026-10-01', 7000],
    ])
    const deduction = {
      byKey: new Map([
        ['744|2026-10-01', 12550],
        ['744|2026-10-16', 9000],
      ]),
      byEmployee: new Map<string, number>(),
    }
    expect(tintPayrollCents(canonical, deduction)).toEqual(
      new Map([
        ['744|2026-10-01', 87450],
        ['744|2026-10-16', 0],
        ['301|2026-10-01', 20000],
        ['none|2026-10-01', 7000],
      ]),
    )
    // Sin descuento (Monthly Closing), el mismo mapa.
    expect(tintPayrollCents(canonical, { byKey: new Map(), byEmployee: new Map() })).toBe(canonical)
  })

  it('By service agrupa por dealer, departamento y servicio', () => {
    const lines = [
      { dealerId: 1, department: 'Used', service: 'Tint', qty: 1, cents: 7000 },
      { dealerId: 1, department: 'New', service: 'Tint', qty: 1, cents: 8000 },
      { dealerId: 1, department: 'New', service: 'Tint', qty: 2, cents: 16000 },
      { dealerId: 1, department: 'New', service: 'Window Tint - 2 Doors', qty: 1, cents: 9000 },
    ]
    expect(groupByService(lines)).toEqual([
      { dealerId: 1, department: 'New', service: 'Tint', vehicles: 3, cents: 24000, tint: true, tinters: [] },
      { dealerId: 1, department: 'New', service: 'Window Tint - 2 Doors', vehicles: 1, cents: 9000, tint: true, tinters: [] },
      { dealerId: 1, department: 'Used', service: 'Tint', vehicles: 1, cents: 7000, tint: true, tinters: [] },
    ])
  })
})

/** plans/plan-wtc-by-service-tinteros: los tinteros de cada servicio (tint) y By service de Monthly Closing (D4, D5b). */
describe('By service — tinteros y Monthly Closing', () => {
  const tintLines = [
    { dealerId: 1, kind: 'wo' as const, department: 'Used', service: 'Window Tint - 2W', qty: 1, cents: 7900, tinterId: 20 },
    { dealerId: 1, kind: 'wo' as const, department: 'Used', service: 'Window Tint - 2W', qty: 2, cents: 15800, tinterId: 10 },
    { dealerId: 1, kind: 'woUnbilled' as const, department: 'Used', service: 'Window Tint - 2W', qty: 1, cents: 7900, tinterId: 20 },
    { dealerId: 1, kind: 'genericFree' as const, department: 'Generic', service: 'Tint film', qty: 3, cents: 3000, tinterId: null },
    { dealerId: 1, kind: 'wo' as const, department: 'Used', service: 'Window Tint - 2W', qty: 1, cents: 1000, tinterId: 30 },
    { dealerId: 1, kind: 'wo' as const, department: 'Used', service: 'Window Tint - 2W', qty: 1, cents: 15800, tinterId: 40 },
  ]

  it('los tinteros de cada fila suman la fila al centavo y en vehículos; más monto primero, null al final', () => {
    const rows = groupByService(tintLines)
    for (const r of rows) {
      expect(r.tinters.reduce((a, t) => a + t.cents, 0)).toBe(r.cents)
      expect(r.tinters.reduce((a, t) => a + t.vehicles, 0)).toBe(r.vehicles)
    }
    const tw = rows.find((r) => r.service === 'Window Tint - 2W')!
    expect(tw.tinters.map((t) => [t.idUsuario, t.vehicles, t.cents])).toEqual([
      [10, 2, 15800],
      [20, 2, 15800],
      [40, 1, 15800],
      [30, 1, 1000],
    ])
    expect(rows.find((r) => r.service === 'Tint film')!.tinters).toEqual([{ idUsuario: null, vehicles: 3, cents: 3000 }])
  })

  it('sortTinters: a igual monto por nombre; «Without tinter» (null) al final aunque tenga más', () => {
    const names: Record<number, string> = { 10: 'Zoe', 20: 'Ana', 40: 'Mia' }
    const sorted = sortTinters(
      [
        { idUsuario: null, cents: 99999 },
        { idUsuario: 10, cents: 100 },
        { idUsuario: 20, cents: 100 },
        { idUsuario: 40, cents: 500 },
      ],
      (id) => names[id],
    )
    expect(sorted.map((t) => t.idUsuario)).toEqual([40, 20, 10, null])
  })

  it('sin tinterId la salida es la de hoy, con tinters vacío', () => {
    const rows = groupByService(tintLines.map(({ tinterId: _t, ...l }) => l))
    expect(rows.every((r) => r.tinters.length === 0)).toBe(true)
  })

  it('tint: groupClosingByService da lo mismo que groupByService (no hay TTK ni ponchadas; las Generic con su Qty)', () => {
    const rows = groupClosingByService(tintLines, 'tint')
    expect(rows.map(({ kind: _k, ...r }) => r)).toEqual(groupByService(tintLines))
    expect(rows.every((r) => r.kind === 'service')).toBe(true)
  })

  it('Monthly Closing: una WO y una Generic con el mismo Department y Service son dos filas (review de código, GRAVE 1)', () => {
    const lines = [
      { dealerId: 3, kind: 'wo' as const, department: 'Generic', service: 'Lot Wash Units', qty: 40, cents: 40000 },
      { dealerId: 3, kind: 'genericFree' as const, department: 'Generic', service: 'Lot Wash Units', qty: 5, cents: 7500 },
      { dealerId: 3, kind: 'genericFree' as const, department: 'Generic', service: 'Generic invoice punches', qty: 1, cents: 100 },
      { dealerId: 3, kind: 'genericPunch' as const, department: 'Generic', service: 'Ana Perez', qty: 1, cents: 200 },
    ]
    expect(groupClosingByService(lines, 'all').map((r) => [r.kind, r.department, r.service, r.vehicles, r.cents])).toEqual([
      ['generic', 'Generic', 'Generic invoice punches', null, 100],
      ['service', 'Generic', 'Lot Wash Units', 40, 40000],
      ['generic', 'Generic', 'Lot Wash Units', null, 7500],
      ['genericPunch', 'Generic', 'Generic invoice punches', null, 200],
    ])
  })

  const mcLines = [
    { dealerId: 2, kind: 'ttk' as const, department: 'TTK', service: 'Ana Perez', qty: 1, cents: 50000 },
    { dealerId: 2, kind: 'wo' as const, department: 'Sales', service: 'PDI', qty: 1, cents: 8000 },
    { dealerId: 2, kind: 'ttk' as const, department: 'TTK', service: 'Juan Gomez', qty: 1, cents: 12345 },
    { dealerId: 2, kind: 'genericPunch' as const, department: 'Generic', service: 'Juan Gomez', qty: 1, cents: 700 },
    { dealerId: 2, kind: 'genericFree' as const, department: 'Generic', service: 'Porter Services', qty: 240, cents: 288000 },
    { dealerId: 2, kind: 'woUnbilled' as const, department: 'Lot Wash', service: 'Lot Wash', qty: 452, cents: 0 },
    { dealerId: 2, kind: 'wo' as const, department: 'Sales', service: 'PDI', qty: 2, cents: 16000 },
    { dealerId: 1, kind: 'wo' as const, department: 'Sales', service: 'PDI', qty: 1, cents: 8000 },
    { dealerId: 1, kind: 'genericPunch' as const, department: 'Generic', service: 'Ana Perez', qty: 1, cents: 300 },
  ]

  it('Monthly Closing: una fila por servicio de WO y de Generic, después «TTK invoices» y al final «Generic invoice punches», por dealer', () => {
    const rows = groupClosingByService(mcLines, 'all')
    expect(rows.map((r) => [r.dealerId, r.department, r.service, r.vehicles, r.cents])).toEqual([
      [1, 'Sales', 'PDI', 1, 8000],
      [1, BY_SERVICE_GENERIC_PUNCH_ROW.department, BY_SERVICE_GENERIC_PUNCH_ROW.service, null, 300],
      [2, 'Generic', 'Porter Services', null, 288000],
      [2, 'Lot Wash', 'Lot Wash', 452, 0],
      [2, 'Sales', 'PDI', 3, 24000],
      [2, BY_SERVICE_TTK_ROW.department, BY_SERVICE_TTK_ROW.service, null, 62345],
      [2, BY_SERVICE_GENERIC_PUNCH_ROW.department, BY_SERVICE_GENERIC_PUNCH_ROW.service, null, 700],
    ])
    expect(BY_SERVICE_TTK_ROW).toEqual({ department: 'TTK', service: 'TTK invoices' })
    expect(BY_SERVICE_GENERIC_PUNCH_ROW).toEqual({ department: 'Generic', service: 'Generic invoice punches' })
  })

  it('Monthly Closing: la suma de las filas = la suma de las líneas, al centavo, por dealer', () => {
    const rows = groupClosingByService(mcLines, 'all')
    for (const id of [1, 2]) {
      const lines = mcLines.filter((l) => l.dealerId === id).reduce((a, l) => a + l.cents, 0)
      expect(rows.filter((r) => r.dealerId === id).reduce((a, r) => a + r.cents, 0)).toBe(lines)
    }
    expect(rows.every((r) => r.tinters.length === 0)).toBe(true)
  })
})

describe('Monthly Closing — nombres del Excel', () => {
  it('archivo y mes', () => {
    expect(closingExportPrefix('all', '2026-09')).toBe('Monthly Closing 09-2026')
    expect(closingExportPrefix('tint', '2026-08')).toBe('Window Tint Closing 08-2026')
    expect(closingMonthLabel('2026-09')).toBe('September 2026')
  })
})
