import { woAgeBetween, woAgeLabel } from './work-orders-age'

/** Los tiempos del historial de una WO (plans/plan-wo-v0-e1-lista, D-H): la resta de PHP y el texto de legacy. */
describe('woAgeBetween: como `date_diff` de PHP', () => {
  /**
   * Sacados de `date_diff(date_create(a), date_create(b))` en el contenedor `php-dev-apache` (PHP 7.4.33) el 30/12/2026:
   * [desde, hasta, años, meses, días, horas, minutos].
   */
  const PHP: Array<[string, string, number, number, number, number, number]> = [
    ['2026-01-31 10:00:00', '2026-03-01 09:30:00', 0, 0, 28, 23, 30],
    ['2026-11-28 23:50:00', '2026-12-04 00:10:30', 0, 0, 5, 0, 20],
    ['2025-12-31 12:00:00', '2026-12-30 11:59:00', 0, 11, 28, 23, 59],
    ['2026-03-31 08:00:00', '2026-04-30 07:00:00', 0, 0, 29, 23, 0],
    ['2026-05-15 08:00:10', '2026-05-15 08:00:50', 0, 0, 0, 0, 0],
    ['2024-02-29 00:00:00', '2025-02-28 00:00:00', 0, 11, 30, 0, 0],
    ['2026-01-30 10:00:00', '2026-03-01 10:00:00', 0, 0, 30, 0, 0],
  ]

  it.each(PHP)('%s → %s', (from, to, years, months, days, hours, minutes) => {
    expect(woAgeBetween(from, to)).toMatchObject({ years, months, days, hours, minutes })
  })

  it('no depende del orden (legacy muestra la diferencia sin signo)', () => {
    expect(woAgeBetween('2026-12-04 10:00:00', '2026-12-04 08:30:00')).toMatchObject({ hours: 1, minutes: 30 })
  })

  it('los segundos no se muestran pero se restan', () => {
    expect(woAgeBetween('2026-12-04 10:00:50', '2026-12-04 10:01:10')).toMatchObject({ minutes: 0, label: 'Now' })
    expect(woAgeBetween('2026-12-04 10:00:50', '2026-12-04 10:01:50')).toMatchObject({ minutes: 1, label: '1 Minute' })
  })

  it('una fecha sin hora cuenta desde las 00:00; algo que no es fecha, nulo', () => {
    expect(woAgeBetween('2026-12-03', '2026-12-04 06:00:00')).toMatchObject({ days: 1, hours: 6 })
    expect(woAgeBetween(null, '2026-12-04 06:00:00')).toBeNull()
    expect(woAgeBetween('2026-12-04 06:00:00', '')).toBeNull()
  })

  it('no pasa por la zona del proceso: el cambio de hora de marzo no suma ni resta', () => {
    expect(woAgeBetween('2026-03-08 01:30:00', '2026-03-08 03:30:00')).toMatchObject({ hours: 2, minutes: 0 })
  })
})

describe('woAgeLabel: como `parseDiffDate2Screen`', () => {
  const age = (over: Partial<Parameters<typeof woAgeLabel>[0]>) => ({ years: 0, months: 0, days: 0, hours: 0, minutes: 0, ...over })

  it.each([
    [age({}), 'Now'],
    [age({ minutes: 1 }), '1 Minute'],
    [age({ minutes: 45 }), '45 Minutes'],
    [age({ hours: 2, minutes: 5 }), '2H 5M'],
    [age({ days: 3 }), '3D'],
    [age({ years: 1, months: 2, days: 3, hours: 4, minutes: 5 }), '1Y 2M 3D 4H 5M'],
    [age({ years: 1, minutes: 5 }), '1Y 5M'],
  ])('%j → %s', (value, label) => {
    expect(woAgeLabel(value)).toBe(label)
  })
})
