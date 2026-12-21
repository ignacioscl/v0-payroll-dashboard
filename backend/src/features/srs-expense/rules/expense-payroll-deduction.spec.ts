import { capPayrollDeductions } from 'src/srs/monthly-closing/service/monthly-closing.service'
import {
  availableCents,
  fitsInAvailable,
  msgNoPay,
  msgOverEarned,
  msgPeriodApproved,
  periodContaining,
} from './expense-payroll-deduction'

/** plans/plan-expense-payroll-descuento §1.3 (reglas 7 y 9) y §1.5 (textos aprobados). */
describe('Payroll deduction — reglas', () => {
  const Q = { desde: '2026-11-01', hasta: '2026-11-15' }

  it('la quincena que contiene el día', () => {
    const periods = [Q, { desde: '2026-11-16', hasta: '2026-11-30' }]
    expect(periodContaining(periods, '2026-11-15')).toEqual(Q)
    expect(periodContaining(periods, '2026-11-16')?.desde).toBe('2026-11-16')
    expect(periodContaining(periods, '2026-12-01')).toBeNull()
  })

  it('el tope: lo que cobra menos los otros descuentos, al centavo', () => {
    const left = availableCents('500.00', '379.99')
    expect(left).toBe(12001)
    expect(fitsInAvailable('120.01', left)).toBe(true)
    expect(fitsInAvailable('120.02', left)).toBe(false)
  })

  it('los textos de §1.5', () => {
    expect(msgPeriodApproved('AutoNation Nissan Miami', Q)).toBe(
      "The hours of AutoNation Nissan Miami for the pay period 11/01/2026 – 11/15/2026 are approved: this deduction can't be changed.",
    )
    expect(msgNoPay('Yoandris J Gomez', 'AutoNation Nissan Miami', Q)).toBe(
      'Yoandris J Gomez has no pay at AutoNation Nissan Miami in the pay period 11/01/2026 – 11/15/2026.',
    )
    expect(msgOverEarned('Yoandris J Gomez', 'AutoNation Nissan Miami', Q, 12001, '2026-11-10')).toBe(
      "It can't be more than what Yoandris J Gomez earns at AutoNation Nissan Miami in the pay period 11/01/2026 – 11/15/2026: $120.01 so far, calculated through 11/10/2026.",
    )
  })
})

describe('Window Tint Closing — tope por tintero, dealer y quincena (P3)', () => {
  const row = (id: number, ticketDate: string, amount: string, idEmployee = 7) => ({
    id,
    ticketDate,
    dealerId: 627,
    dealer: 'D627',
    idEmployee,
    employee: 'Tinter',
    vendor: '',
    category: '',
    amount,
    notes: '',
    isAccident: false,
    periodoDesde: '2026-11-01',
    periodoHasta: '2026-11-15',
  })

  it('se reparte en orden de fecha e id y nunca pasa lo que el tintero tiene en el reporte', () => {
    const out = capPayrollDeductions([row(2, '2026-11-05', '80.00'), row(1, '2026-11-05', '50.00'), row(3, '2026-11-02', '30.00')], () => 10000)
    expect(out.map((r) => [r.id, r.cents])).toEqual([
      [3, 3000],
      [1, 5000],
      [2, 2000],
    ])
  })

  it('cada tintero con su tope; sin pago en el reporte, nada', () => {
    const out = capPayrollDeductions([row(1, '2026-11-05', '50.00', 7), row(2, '2026-11-05', '50.00', 8)], (key) =>
      key.endsWith('|7') ? 2500 : 0,
    )
    expect(out.map((r) => r.cents)).toEqual([2500, 0])
  })
})
