import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'

import type { PayrollPeriod, PayrollProviderConfig } from '../../payroll/snapshot/payroll-snapshot.types'
import type { PayrollSourceRepository } from '../../payroll/snapshot/payroll-source.repository'
import { closingExportPrefix } from '../monthly-closing-export'
import { ClosingPayPeriodsQueryDto, MonthlyClosingQueryDto } from './monthly-closing.dto'
import {
  MONTHLY_CLOSING_PAY_PERIODS_ERROR,
  MONTHLY_CLOSING_PAY_PERIODS_MAX_ERROR,
  arePayPeriodsConsecutive,
  closingPayPeriodsOf,
  isRealYmd,
  parsePayPeriods,
  resolvePayPeriods,
} from './monthly-closing-pay-periods'

/** plans/plan-monthly-closing-quincena T4: la validación de `payPeriods` y el nombre del Excel. Sin base. */

const AUTO_WAX: PayrollProviderConfig = { idContratista: 79, paymentMethod: 2, firstDayWeek: 0, payrollTaxPct: 0 } as PayrollProviderConfig

/** Quincenas como las de Auto Wax: 16 al último del mes y del último al 15 del siguiente (simplificado: 1–15 y 16–fin). */
function semiMonthly(from: string, to: string): PayrollPeriod[] {
  const out: PayrollPeriod[] = []
  const [fy, fm] = from.split('-').map(Number)
  const [ty, tm] = to.split('-').map(Number)
  for (let y = fy, m = fm; y < ty || (y === ty && m <= tm); m === 12 ? ((m = 1), y++) : m++) {
    const mm = String(m).padStart(2, '0')
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
    out.push({ desde: `${y}-${mm}-01`, hasta: `${y}-${mm}-15` }, { desde: `${y}-${mm}-16`, hasta: `${y}-${mm}-${last}` })
  }
  return out
}

/** Un `getPeriods` falso: los períodos que tocan algún día de [desde, hasta], y anota cada llamada. */
function fakeSource(all: PayrollPeriod[]): { source: PayrollSourceRepository; calls: [string, string][] } {
  const calls: [string, string][] = []
  const source = {
    getPeriods: async (_p: PayrollProviderConfig, desde: string, hasta: string) => {
      calls.push([desde, hasta])
      const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000
      // La consulta real genera los días con seq_0_to_3660: más de 10 años se corta.
      const cut = days(desde, hasta) > 3660 ? new Date(Date.parse(desde) + 3660 * 86_400_000).toISOString().slice(0, 10) : hasta
      return all.filter((p) => p.hasta >= desde && p.desde <= cut)
    },
  } as unknown as PayrollSourceRepository
  return { source, calls }
}

describe('parsePayPeriods (pareja de frontend/lib/reports/monthly-closing-pay-periods.ts)', () => {
  it('acepta fechas reales, saca repetidos y ordena', () => {
    expect(parsePayPeriods('2026-11-16, 2026-10-31,2026-11-16')).toEqual({ ok: true, desdes: ['2026-10-31', '2026-11-16'] })
  })

  it.each([
    ['vacío', ''],
    ['solo comas', ' , ,'],
    ['texto', 'idds'],
    ['día que no existe', '2026-02-30'],
    ['mes 13', '2026-13-01'],
    ['sin ceros', '2026-1-1'],
    ['una buena y una mala', '2026-10-31,2026-11-31'],
  ])('rechaza %s', (_n, raw) => {
    expect(parsePayPeriods(raw)).toEqual({ ok: false, error: MONTHLY_CLOSING_PAY_PERIODS_ERROR })
  })

  it('hasta 24; 25 distintas no pasan, 25 con una repetida sí', () => {
    const days = semiMonthly('2025-01', '2026-01').map((p) => p.desde)
    expect(parsePayPeriods(days.slice(0, 24).join(','))).toMatchObject({ ok: true })
    expect(parsePayPeriods(days.slice(0, 25).join(','))).toEqual({ ok: false, error: MONTHLY_CLOSING_PAY_PERIODS_MAX_ERROR })
    expect(parsePayPeriods([...days.slice(0, 24), days[0]].join(','))).toMatchObject({ ok: true })
  })

  it('isRealYmd', () => {
    expect(isRealYmd('2024-02-29')).toBe(true)
    expect(isRealYmd('2026-02-29')).toBe(false)
  })
})

describe('closingPayPeriodsOf: la lista del combo y de la validación', () => {
  const all = semiMonthly('2019-11', '2027-03')
  // 13/12/2026 en New York.
  const now = new Date('2026-12-13T15:00:00Z')

  it('desde las que terminan en 2020-01 hasta las que terminan en el mes en curso, aunque no hayan terminado', async () => {
    const { source } = fakeSource(all)
    const list = await closingPayPeriodsOf(source, AUTO_WAX, now)
    expect(list[0]).toEqual({ desde: '2020-01-01', hasta: '2020-01-15' })
    expect(list.slice(-2)).toEqual([
      { desde: '2026-12-01', hasta: '2026-12-15' },
      { desde: '2026-12-16', hasta: '2026-12-31' },
    ])
    expect(new Set(list.map((p) => p.desde)).size).toBe(list.length)
    expect(list).toHaveLength(7 * 24)
  })

  it('una quincena que termina el mes siguiente no entra, aunque empiece en este', async () => {
    const crossing: PayrollPeriod[] = [
      { desde: '2026-11-16', hasta: '2026-11-30' },
      { desde: '2026-12-01', hasta: '2026-12-15' },
      { desde: '2026-12-16', hasta: '2026-12-30' },
      { desde: '2026-12-31', hasta: '2027-01-15' },
    ]
    const list = await closingPayPeriodsOf(fakeSource(crossing).source, AUTO_WAX, now)
    expect(list.map((p) => p.desde)).toEqual(['2026-11-16', '2026-12-01', '2026-12-16'])
  })

  it('pide en tramos de 5 años: una sola llamada se cortaría a los 10', async () => {
    const { source, calls } = fakeSource(all)
    await closingPayPeriodsOf(source, AUTO_WAX, now)
    expect(calls).toEqual([
      ['2020-01-01', '2024-12-31'],
      ['2025-01-01', '2026-12-31'],
    ])
  })

  it('sin empresa o sin payment_method, ninguna (y sin consultar)', async () => {
    const { source, calls } = fakeSource(all)
    expect(await closingPayPeriodsOf(source, null, now)).toEqual([])
    expect(await closingPayPeriodsOf(source, { ...AUTO_WAX, paymentMethod: null } as PayrollProviderConfig, now)).toEqual([])
    expect(calls).toEqual([])
  })
})

describe('resolvePayPeriods: cada valor tiene que ser el comienzo de una quincena de la lista', () => {
  const list = semiMonthly('2026-10', '2026-12')

  it('devuelve las quincenas, ordenadas', () => {
    expect(resolvePayPeriods(list, ['2026-11-16', '2026-10-01'])).toEqual([
      { desde: '2026-10-01', hasta: '2026-10-15' },
      { desde: '2026-11-16', hasta: '2026-11-30' },
    ])
  })

  it.each([
    ['un día del medio', '2026-10-05'],
    ['el fin de una quincena', '2026-10-15'],
    ['antes de la lista (antes de 2020)', '2019-12-16'],
    ['después del mes en curso', '2027-01-01'],
  ])('null con %s', (_n, desde) => {
    expect(resolvePayPeriods(list, ['2026-10-01', desde])).toBeNull()
  })

  it('una empresa sin payment_method tiene la lista vacía: todo es inválido', () => {
    expect(resolvePayPeriods([], ['2026-10-01'])).toBeNull()
  })
})

describe('arePayPeriodsConsecutive y el nombre del Excel', () => {
  const oct2 = { desde: '2026-10-16', hasta: '2026-10-30' }
  const nov1 = { desde: '2026-10-31', hasta: '2026-11-15' }
  const nov2 = { desde: '2026-11-16', hasta: '2026-11-30' }
  const dec2 = { desde: '2026-12-16', hasta: '2026-12-30' }
  const jan1 = { desde: '2026-12-31', hasta: '2027-01-15' }

  it('seguidas, también cruzando de año, en cualquier orden', () => {
    expect(arePayPeriodsConsecutive([nov1, oct2])).toBe(true)
    expect(arePayPeriodsConsecutive([dec2, jan1])).toBe(true)
    expect(arePayPeriodsConsecutive([oct2, nov2])).toBe(false)
  })

  it('nombre: seguidas con las fechas, salteadas con la cantidad, el mes como siempre', () => {
    expect(closingExportPrefix('all', null, [nov1, oct2])).toBe('Monthly Closing 10-16-2026 to 11-15-2026')
    expect(closingExportPrefix('tint', null, [dec2, jan1])).toBe('Window Tint Closing 12-16-2026 to 01-15-2027')
    expect(closingExportPrefix('all', null, [oct2, nov2, dec2])).toBe('Monthly Closing 3 pay periods')
    expect(closingExportPrefix('all', null, [nov1])).toBe('Monthly Closing 10-31-2026 to 11-15-2026')
    expect(closingExportPrefix('all', '2026-09')).toBe('Monthly Closing 09-2026')
  })
})

describe('DTO: el ValidationPipe global (whitelist) no borra payPeriods; scope del combo obligatorio', () => {
  it('payPeriods y month opcionales en el query del reporte', async () => {
    const dto = plainToInstance(MonthlyClosingQueryDto, { payPeriods: '2026-10-31', idDealer: '1' })
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toEqual([])
    expect(dto.payPeriods).toBe('2026-10-31')
  })

  it.each([[{}], [{ scope: '' }], [{ scope: 'other' }]])('scope del combo inválido: %j', async (raw) => {
    const errors = await validate(plainToInstance(ClosingPayPeriodsQueryDto, raw), { whitelist: true })
    expect(errors.map((e) => e.property)).toEqual(['scope'])
  })

  it('scope del combo válido', async () => {
    expect(await validate(plainToInstance(ClosingPayPeriodsQueryDto, { scope: 'tint' }), { whitelist: true })).toEqual([])
  })
})
