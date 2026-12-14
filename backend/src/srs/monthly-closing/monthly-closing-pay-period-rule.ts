/**
 * What «By pay period» counts (plans/plan-monthly-closing-quincena §1.5, D1 and D3, approved word by word on
 * 12/13/2026). PAIR of frontend/lib/i18n/messages/en.ts `reportRules.monthlyClosing.item5` and
 * `reportRules.tintClosing.item8`: the same text is the «By pay period» row of the Excel's Report Info;
 * monthly-closing-pay-period-rule.spec.ts and tint-closing-column-notes.spec.ts compare them.
 */
export const MONTHLY_CLOSING_PAY_PERIOD_RULE =
  'With «By pay period», the chosen pay periods replace the month: Income and Expenses count the days of each pay period, Payroll counts those pay periods, and the report adds them up. A Piecework expense counts in the pay period of its work orders.'
