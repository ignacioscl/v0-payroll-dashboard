/**
 * Corte del snapshot por versión del cálculo (plans/plan-corte-snapshot-ayer): desde la versión 3 el job calcula hasta
 * hoy − 1 (New York); las filas de la versión 2 se calcularon hasta hoy − 2 y se siguen leyendo así.
 */
import { periodStatus } from '../../monthly-closing/service/monthly-closing.service'
import { CALC_VERSION, coveredThrough, cutoffDaysForVersion, snapshotCutoff } from './payroll-dates'

describe('snapshotCutoff por versión', () => {
  it('la versión actual es la 3 y corta en hoy − 1', () => {
    expect(CALC_VERSION).toBe(3)
    expect(cutoffDaysForVersion(3)).toBe(1)
    expect(cutoffDaysForVersion(2)).toBe(2)
  })

  it('el 16/12 en New York, de la primera a la última hora, corta el 15/12 con la versión 3 y el 14/12 con la 2', () => {
    const temprano = new Date('2026-12-16T05:30:00Z') // 00:30 NY
    const tarde = new Date('2026-12-17T04:59:00Z') // 23:59 NY del 16/12
    expect(snapshotCutoff(temprano, 3)).toBe('2026-12-15')
    expect(snapshotCutoff(tarde, 3)).toBe('2026-12-15')
    expect(snapshotCutoff(temprano, 2)).toBe('2026-12-14')
    expect(snapshotCutoff(tarde)).toBe('2026-12-15')
  })
})

describe('coveredThrough: lo que el lector reconstruye de fecha_calculo y calc_version', () => {
  const dic1 = { desde: '2026-12-01', hasta: '2026-12-15' }
  const dic2 = { desde: '2026-12-16', hasta: '2026-12-30' }

  it('filas viejas (versión 2) calculadas el 16/12 00:30 NY: hasta el 14, la quincena sigue parcial', () => {
    const cubre = coveredThrough(dic1.hasta, '2026-12-16 05:30:00', 2)
    expect(cubre).toBe('2026-12-14')
    expect(periodStatus(dic1, cubre)).toEqual({ ...dic1, status: 'partial', calculatedThrough: '2026-12-14' })
  })

  it('las mismas filas reescritas con la versión 3: la quincena queda completa', () => {
    const cubre = coveredThrough(dic1.hasta, '2026-12-16 05:30:00', 3)
    expect(cubre).toBe('2026-12-15')
    expect(periodStatus(dic1, cubre).status).toBe('complete')
  })

  it('parcial con reloj fijo: corrida del 04/12 NY con la versión 3 → calculada hasta el 03/12', () => {
    const cubre = coveredThrough(dic1.hasta, '2026-12-04 05:30:00', 3)
    expect(periodStatus(dic1, cubre)).toEqual({ ...dic1, status: 'partial', calculatedThrough: '2026-12-03' })
  })

  it('la quincena siguiente sin filas sigue sin calcular', () => {
    expect(periodStatus(dic2, undefined).status).toBe('notCalculated')
  })
})
