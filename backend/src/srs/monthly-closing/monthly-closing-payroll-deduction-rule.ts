/**
 * How a Payroll deduction expense counts in the two closings (plans/plan-expense-payroll-descuento §1.5, approved word by
 * word). They are the last sentence of the Payroll and Expenses items of the cartel (frontend en.ts
 * `reportRules.monthlyClosing.item2` / `item3`, `reportRules.tintClosing.item4` / `item5`), of the Window Tint Closing
 * column notes (tint-closing-column-notes.ts) and the «Payroll deduction» row of the Excel's Report Info.
 * monthly-closing-payroll-deduction-rule.spec.ts compares them.
 */
export const PAYROLL_DEDUCTION_PAYROLL_RULE =
  "A Payroll deduction expense is subtracted from the employee's pay in the pay period of its date, without payroll tax."

export const PAYROLL_DEDUCTION_EXPENSES_RULE = 'A Payroll deduction expense counts in the pay period where it is subtracted.'
