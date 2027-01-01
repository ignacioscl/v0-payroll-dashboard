import { promiseIsToday, promiseLevel, promiseRowHighlight } from './work-orders-promise'
import { WO_TIME_ZONE, woNow, wallClockMinutes } from './work-orders-time'

/**
 * La promesa contra «ahora» (plans/plan-wo-v0-e1-lista, D-G y C7-c): umbrales con «ahora» fijo. Los textos son horas de
 * reloj de pared de Nueva York, como los guarda la base: el resultado no depende de la zona del proceso.
 */
const NOW = { today: '2026-12-04', now: '2026-12-04 10:00:00' }

/** La promesa a `minutes` minutos de `NOW` (negativo = vencida), como texto de la base. */
function promiseIn(minutes: number): string {
  const d = new Date(Date.UTC(2026, 11, 4, 10, 0, 0) + minutes * 60_000)
  return d.toISOString().slice(0, 19).replace('T', ' ')
}
const hours = (h: number) => promiseIn(h * 60)

describe('woNow: «hoy» y «ahora» de Nueva York', () => {
  it('la zona es America/New_York', () => {
    expect(WO_TIME_ZONE).toBe('America/New_York')
  })

  it('en invierno (UTC−5) y en verano (UTC−4), con el día que corresponde', () => {
    expect(woNow(new Date('2026-12-05T03:30:15Z'))).toEqual({ today: '2026-12-04', now: '2026-12-04 22:30:15' })
    expect(woNow(new Date('2026-07-01T03:30:15Z'))).toEqual({ today: '2026-06-30', now: '2026-06-30 23:30:15' })
  })

  it('la medianoche es 00, no 24', () => {
    expect(woNow(new Date('2026-12-04T05:00:00Z'))).toEqual({ today: '2026-12-04', now: '2026-12-04 00:00:00' })
  })

  it('no depende de la zona del proceso', () => {
    const tz = process.env.TZ
    try {
      for (const zone of ['UTC', 'Asia/Tokyo', 'America/Argentina/Buenos_Aires']) {
        process.env.TZ = zone
        expect(woNow(new Date('2026-12-05T03:30:15Z')).now).toBe('2026-12-04 22:30:15')
        expect(promiseLevel('2026-12-05 11:00:00', NOW)).toBe('black')
      }
    } finally {
      process.env.TZ = tz
    }
  })

  it('wallClockMinutes resta dos textos de la base; lo que no es fecha, null', () => {
    expect(wallClockMinutes('2026-12-04 10:30:00')! - wallClockMinutes('2026-12-04 10:00:00')!).toBe(30)
    expect(wallClockMinutes('2026-12-04')).not.toBeNull()
    expect(wallClockMinutes(null)).toBeNull()
    expect(wallClockMinutes('')).toBeNull()
  })
})

describe('promiseLevel: el color del reloj', () => {
  it.each([
    [25, 'black'],
    [23, 'yellow'],
    [11, 'red'],
    [-30, 'red'],
  ] as const)('a %d horas: %s', (h, level) => {
    expect(promiseLevel(hours(h), NOW)).toBe(level)
  })

  it('los bordes, con el redondeo de legacy (horas al entero más cercano): más de 24 negro, 12 a 24 amarillo, menos de 12 rojo', () => {
    expect(promiseLevel(hours(24), NOW)).toBe('yellow')
    expect(promiseLevel(promiseIn(24 * 60 + 29), NOW)).toBe('yellow')
    expect(promiseLevel(promiseIn(24 * 60 + 30), NOW)).toBe('black')
    expect(promiseLevel(hours(12), NOW)).toBe('yellow')
    expect(promiseLevel(promiseIn(11 * 60 + 30), NOW)).toBe('yellow')
    expect(promiseLevel(promiseIn(11 * 60 + 29), NOW)).toBe('red')
    expect(promiseLevel(hours(0), NOW)).toBe('red')
  })

  it('una promesa vencida queda roja, también pasadas 24 h (legacy la vuelve a mostrar negra: defecto)', () => {
    for (const h of [-1, -12, -24, -25, -30, -72, -24 * 30]) expect(promiseLevel(hours(h), NOW)).toBe('red')
  })

  it('sin promesa no hay reloj', () => {
    expect(promiseLevel(null, NOW)).toBeNull()
    expect(promiseLevel('', NOW)).toBeNull()
    expect(promiseLevel('no es fecha', NOW)).toBeNull()
  })
})

describe('promiseRowHighlight: la fila pintada', () => {
  const on = { companyHighlights: true, statusId: 6 }

  it.each([
    [61, null],
    [60, 'yellow'],
    [31, 'yellow'],
    [30, 'orange'],
    [-1, 'orange'],
  ] as const)('a %d minutos: %s', (minutes, color) => {
    expect(promiseRowHighlight(promiseIn(minutes), NOW, on)).toBe(color)
  })

  it('más bordes: en la hora exacta naranja; vencida hace días, naranja; lejos, nada', () => {
    expect(promiseRowHighlight(promiseIn(0), NOW, on)).toBe('orange')
    expect(promiseRowHighlight(promiseIn(1), NOW, on)).toBe('orange')
    expect(promiseRowHighlight(hours(-72), NOW, on)).toBe('orange')
    expect(promiseRowHighlight(hours(5), NOW, on)).toBeNull()
  })

  it('la promesa se toma al minuto y «ahora» con segundos, como legacy', () => {
    const late = { today: '2026-12-04', now: '2026-12-04 10:00:30' }
    // Faltan 59 min 30 s para las 11:00: amarillo. Faltan 60 min 30 s para las 11:01: nada.
    expect(promiseRowHighlight('2026-12-04 11:00:45', late, on)).toBe('yellow')
    expect(promiseRowHighlight('2026-12-04 11:01:00', late, on)).toBeNull()
  })

  it('solo si la empresa de la sesión pinta la fila y la WO no está Completed', () => {
    expect(promiseRowHighlight(promiseIn(10), NOW, { companyHighlights: false, statusId: 6 })).toBeNull()
    expect(promiseRowHighlight(promiseIn(10), NOW, { companyHighlights: true, statusId: 7 })).toBeNull()
    for (const statusId of [15, 5, 6, 16]) expect(promiseRowHighlight(promiseIn(10), NOW, { companyHighlights: true, statusId })).toBe('orange')
    expect(promiseRowHighlight(null, NOW, on)).toBeNull()
  })
})

describe('promiseIsToday', () => {
  it('compara la fecha entera con «hoy» de Nueva York', () => {
    expect(promiseIsToday('2026-12-04 23:59:00', NOW)).toBe(true)
    expect(promiseIsToday('2026-12-04 00:00:00', NOW)).toBe(true)
    expect(promiseIsToday('2026-12-05 00:00:00', NOW)).toBe(false)
    // Mismo día del mes, otro mes: legacy decía «hoy» (miraba solo el día).
    expect(promiseIsToday('2026-11-04 10:00:00', NOW)).toBe(false)
    expect(promiseIsToday(null, NOW)).toBe(false)
  })
})
