/**
 * Expense «Payroll deduction» (plans/plan-expense-payroll-descuento): una expense a nombre de un empleado que se le
 * descuenta en el dealer de la expense, en la quincena de la empresa que contiene su fecha. Textos aprobados en §1.5
 * del plan; pareja del front: frontend/lib/expenses/expense-form-schema.ts.
 */
import { ymdToUs } from 'src/srs/punch/punch-export-format'
import { fromCents, toCents } from './expense-rules'

export const MSG_CHOOSE_EMPLOYEE = 'Choose the employee.'
export const MSG_DEDUCTION_SINGLE_DEALER = 'A payroll deduction goes to one dealer.'
export const MSG_DEDUCTION_NO_PAY_PERIODS = 'This company has no pay periods: set the payment method first.'
export const MSG_DEDUCTION_EMPLOYEE_NOT_IN_DEALER = 'Choose an employee assigned to this dealer or paid at it in this pay period.'
export const MSG_DEDUCTION_CHANGED = 'The deduction changed, try again.'
export const MSG_DEDUCTION_TYPE_LOCKED = 'The type of an expense does not change.'

export interface PayPeriod {
  desde: string
  hasta: string
}

export function periodLabel(p: PayPeriod): string {
  return `${ymdToUs(p.desde)} – ${ymdToUs(p.hasta)}`
}

export function msgPeriodApproved(dealer: string, p: PayPeriod): string {
  return `The hours of ${dealer} for the pay period ${periodLabel(p)} are approved: this deduction can't be changed.`
}

export function msgNoPay(employee: string, dealer: string, p: PayPeriod): string {
  return `${employee} has no pay at ${dealer} in the pay period ${periodLabel(p)}.`
}

export function msgOverEarned(employee: string, dealer: string, p: PayPeriod, earnedCents: number, through: string): string {
  return (
    `It can't be more than what ${employee} earns at ${dealer} in the pay period ${periodLabel(p)}: ` +
    `$${fromCents(earnedCents)} so far, calculated through ${ymdToUs(through)}.`
  )
}

/**
 * Lo que queda para descontar, en centavos: lo que cobra (sin tax, menos su piecework en expenses Piecework) menos los
 * otros descuentos de ese empleado en ese dealer y esa quincena. Un monto pasa si no supera lo que queda.
 */
export function availableCents(earned: string | number, otherDeductions: string | number): number {
  return toCents(String(earned)) - toCents(String(otherDeductions))
}

export function fitsInAvailable(amount: string, available: number): boolean {
  return toCents(amount) <= available
}

/** La quincena que contiene el día, de la lista de la empresa (una sola por día). */
export function periodContaining(periods: readonly PayPeriod[], day: string): PayPeriod | null {
  return periods.find((p) => day >= p.desde && day <= p.hasta) ?? null
}
