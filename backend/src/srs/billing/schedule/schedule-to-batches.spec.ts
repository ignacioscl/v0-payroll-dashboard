import {
  cutoffDateTime,
  isNightOverdue,
  nyEpochSeconds,
  scheduleRange,
  usDate,
  weekdaySundayZero,
} from './schedule-billing-dates'
import { parseScheduleStatus, runsOn, ScheduleRuleInput, scheduleToBatches } from './schedule-to-batches'

/** plans/plan-schedule-billing-v0, §12 (unitarias de `scheduleToBatches`). */

// 2026-12-06 es domingo; 2026-12-03, jueves.
const SUNDAY = '2026-12-06'
const THURSDAY = '2026-12-03'
const CUTOFF_THURSDAY = nyEpochSeconds(THURSDAY, '23:55:00')

const rule = (patch: Partial<ScheduleRuleInput> = {}): ScheduleRuleInput => ({
  id: 57,
  estado: 1,
  scheduleInterval: 1,
  excecutionDay: null,
  statementType: 2,
  idDepartment: 492,
  idInvoiceService: 1001,
  hasIncludeZero: 0,
  idsStatusIncluded: null,
  createdEpoch: nyEpochSeconds('2025-01-10', '10:00:00'),
  ...patch,
})

describe('fechas de Nueva York', () => {
  it('día de la semana como date("w") de PHP: 0 = domingo', () => {
    expect(weekdaySundayZero(SUNDAY)).toBe(0)
    expect(weekdaySundayZero(THURSDAY)).toBe(4)
  })

  it('23:55 de Nueva York en invierno (EST, −5) y en verano (EDT, −4)', () => {
    expect(nyEpochSeconds('2026-12-03', '23:55:00')).toBe(Date.UTC(2026, 11, 4, 4, 55, 0) / 1000)
    expect(nyEpochSeconds('2026-07-03', '23:55:00')).toBe(Date.UTC(2026, 6, 4, 3, 55, 0) / 1000)
  })

  it('una noche pasa a «missed» recién a las 06:00 del día siguiente', () => {
    expect(isNightOverdue(THURSDAY, new Date(Date.UTC(2026, 11, 4, 10, 59, 59)))).toBe(false) // 05:59:59 NY
    expect(isNightOverdue(THURSDAY, new Date(Date.UTC(2026, 11, 4, 11, 0, 0)))).toBe(true) // 06:00 NY
  })

  it('rango: diaria hoy a hoy; semanal hoy − 6 a hoy', () => {
    expect(scheduleRange(1, THURSDAY)).toEqual({ dateFrom: THURSDAY, dateTo: THURSDAY })
    expect(scheduleRange(2, SUNDAY)).toEqual({ dateFrom: '2026-11-30', dateTo: SUNDAY })
  })

  it('fecha de los textos: MM/DD/YYYY', () => {
    expect(usDate(SUNDAY)).toBe('12/06/2026')
    expect(cutoffDateTime(THURSDAY)).toBe('2026-12-03 23:55:00')
  })
})

describe('parseScheduleStatus (D20)', () => {
  it.each<[string | null, number[]]>([
    [null, []],
    ['', []],
    ['1,2,16', [1, 2, 16]],
    [' 3 , 5 ', [3, 5]],
    ['7', [7]],
    ['7,16', [7]], // PHP 7.4: "7,16" == 7 → solo Completed
    ['16,7', [16, 7]], // Completed no es el primero: la lista tal cual
  ])('%p → %p', (raw, expected) => {
    expect(parseScheduleStatus(raw)).toEqual(expected)
  })
})

describe('runsOn', () => {
  it('diaria, todos los días', () => {
    expect(runsOn({ scheduleInterval: 1, excecutionDay: null }, THURSDAY)).toBe(true)
    expect(runsOn({ scheduleInterval: 1, excecutionDay: null }, SUNDAY)).toBe(true)
  })

  it('semanal, solo en su día (domingo = 0)', () => {
    expect(runsOn({ scheduleInterval: 2, excecutionDay: 0 }, SUNDAY)).toBe(true)
    expect(runsOn({ scheduleInterval: 2, excecutionDay: 0 }, THURSDAY)).toBe(false)
    expect(runsOn({ scheduleInterval: 2, excecutionDay: 4 }, THURSDAY)).toBe(true)
  })

  it('el intervalo 3 («month») no corre nunca, como en legacy', () => {
    expect(runsOn({ scheduleInterval: 3, excecutionDay: null }, THURSDAY)).toBe(false)
  })
})

describe('scheduleToBatches', () => {
  it('«by Services» con servicio fijo: un filtro con el department y el servicio', () => {
    const d = scheduleToBatches(rule(), THURSDAY, [], CUTOFF_THURSDAY)
    expect(d).toEqual({
      kind: 'run',
      batch: {
        dateFrom: THURSDAY,
        dateTo: THURSDAY,
        invoiceType: 2,
        departments: [492],
        services: [1001],
        status: [],
        includeZero: false,
        fechaAltaBefore: '2026-12-03 23:55:00',
      },
    })
  })

  it('«by Services» sin servicio: sin servicio y con el department si tiene (P4)', () => {
    const withDept = scheduleToBatches(rule({ idInvoiceService: null }), THURSDAY, [], CUTOFF_THURSDAY)
    expect(withDept.kind === 'run' && withDept.batch).toMatchObject({ invoiceType: 2, departments: [492], services: [] })
    const noDept = scheduleToBatches(rule({ idInvoiceService: null, idDepartment: null }), THURSDAY, [], CUTOFF_THURSDAY)
    expect(noDept.kind === 'run' && noDept.batch).toMatchObject({ invoiceType: 2, departments: [], services: [] })
  })

  it('«Multi-Services»: una invoice, con department si tiene', () => {
    const d = scheduleToBatches(rule({ statementType: 3, idInvoiceService: null }), THURSDAY, [], CUTOFF_THURSDAY)
    expect(d.kind === 'run' && d.batch).toMatchObject({ invoiceType: 3, departments: [492], services: [] })
  })

  it('«Selected Services»: los servicios de la tabla REL, en su orden y sin repetidos', () => {
    const d = scheduleToBatches(
      rule({ statementType: 4, idDepartment: null, idInvoiceService: null }),
      THURSDAY,
      [30, 10, 30, 20],
      CUTOFF_THURSDAY,
    )
    expect(d.kind === 'run' && d.batch).toMatchObject({ invoiceType: 4, departments: [], services: [30, 10, 20] })
  })

  it('Status: vacío = todos; lista; 7 solo y 7,16 = solo Completed (D20)', () => {
    const status = (raw: string | null) => {
      const d = scheduleToBatches(rule({ idsStatusIncluded: raw }), THURSDAY, [], CUTOFF_THURSDAY)
      return d.kind === 'run' ? d.batch.status : null
    }
    expect(status(null)).toEqual([])
    expect(status('1,2')).toEqual([1, 2])
    expect(status('7')).toEqual([7])
    expect(status('7,16')).toEqual([7])
  })

  it('casilla: has_include_zero = 1 incluye los ceros (después de la 043)', () => {
    const on = scheduleToBatches(rule({ hasIncludeZero: 1 }), THURSDAY, [], CUTOFF_THURSDAY)
    const off = scheduleToBatches(rule({ hasIncludeZero: 0 }), THURSDAY, [], CUTOFF_THURSDAY)
    expect(on.kind === 'run' && on.batch.includeZero).toBe(true)
    expect(off.kind === 'run' && off.batch.includeZero).toBe(false)
  })

  it('semanal en su día: rango de 7 días; fuera de su día no corre', () => {
    const weekly = rule({ scheduleInterval: 2, excecutionDay: 0 })
    const cutoffSunday = nyEpochSeconds(SUNDAY, '23:55:00')
    const d = scheduleToBatches(weekly, SUNDAY, [], cutoffSunday)
    expect(d.kind === 'run' && d.batch).toMatchObject({ dateFrom: '2026-11-30', dateTo: SUNDAY })
    expect(scheduleToBatches(weekly, THURSDAY, [], CUTOFF_THURSDAY)).toEqual({ kind: 'not-today' })
  })

  it('D19: una regla creada después de las 23:55 de esa noche o dada de baja no corre', () => {
    const late = rule({ createdEpoch: CUTOFF_THURSDAY })
    expect(scheduleToBatches(late, THURSDAY, [], CUTOFF_THURSDAY)).toEqual({ kind: 'not-valid-that-night' })
    const before = rule({ createdEpoch: CUTOFF_THURSDAY - 1 })
    expect(scheduleToBatches(before, THURSDAY, [], CUTOFF_THURSDAY).kind).toBe('run')
    expect(scheduleToBatches(rule({ estado: 0 }), THURSDAY, [], CUTOFF_THURSDAY)).toEqual({ kind: 'not-valid-that-night' })
  })
})
