import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { PAYROLL_DEDUCTION_EXPENSES_RULE, PAYROLL_DEDUCTION_PAYROLL_RULE } from './monthly-closing-payroll-deduction-rule'
import { buildClosingReportInfo } from './monthly-closing-export'
import { TINT_CLOSING_COLUMN_NOTES } from './tint-closing-column-notes'

/**
 * Regla `report-rules-notice` (plans/plan-expense-payroll-descuento §1.5 y §2.4): las dos frases del Payroll deduction
 * cierran los ítems de Payroll y Expenses del cartel de los dos cierres (frontend en.ts), las notas de columna del Excel
 * de Window Tint Closing y la fila «Payroll deduction» de Report Info. Palabra por palabra.
 */
const enPath = join(__dirname, '../../../../frontend/lib/i18n/messages/en.ts')
const frontPresent = existsSync(enPath)
if (!frontPresent) console.warn('SKIPPED monthly-closing-payroll-deduction-rule.spec.ts: el front no está (build de Docker del back)')

function cartelItem(block: 'monthlyClosing' | 'tintClosing', n: number): string | undefined {
  const source = readFileSync(enPath, 'utf8')
  const rules = source.indexOf('reportRules: {')
  const start = source.indexOf(`${block}: {`, rules)
  const body = source.slice(start, source.indexOf('\n    },', start))
  const m = new RegExp(`item${n}:\\s*(['"])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`).exec(body)
  return m?.[2].replace(/\\(.)/g, '$1')
}

;(frontPresent ? describe : describe.skip)('Payroll deduction: el cartel termina con las frases aprobadas', () => {
  it('Monthly Closing: Payroll (item2) y Expenses (item3)', () => {
    expect(cartelItem('monthlyClosing', 2)?.endsWith(` ${PAYROLL_DEDUCTION_PAYROLL_RULE}`)).toBe(true)
    expect(cartelItem('monthlyClosing', 3)?.endsWith(` ${PAYROLL_DEDUCTION_EXPENSES_RULE}`)).toBe(true)
  })
  it('Window Tint Closing: Payroll (item4) y Expenses (item5)', () => {
    expect(cartelItem('tintClosing', 4)?.endsWith(` ${PAYROLL_DEDUCTION_PAYROLL_RULE}`)).toBe(true)
    expect(cartelItem('tintClosing', 5)?.endsWith(` ${PAYROLL_DEDUCTION_EXPENSES_RULE}`)).toBe(true)
  })
})

describe('Payroll deduction en el Excel', () => {
  const base = {
    generatedAt: new Date('2026-12-20T15:00:00Z'),
    generatedBy: 'Admin',
    dealersLabel: 'All',
    includeRemovedDealers: false,
    removedWithRows: [],
    periods: [],
    payPeriodMode: false,
    month: '2026-11',
  } as unknown as Parameters<typeof buildClosingReportInfo>[0]

  it('Report Info de los dos cierres lleva la fila «Payroll deduction»', () => {
    const both = `${PAYROLL_DEDUCTION_PAYROLL_RULE} ${PAYROLL_DEDUCTION_EXPENSES_RULE}`
    for (const scope of ['all', 'tint'] as const) {
      expect(buildClosingReportInfo({ ...base, scope }).find((r) => r.field === 'Payroll deduction')?.value).toBe(both)
    }
  })

  it('las notas de columna de Window Tint Closing terminan con las frases', () => {
    expect(TINT_CLOSING_COLUMN_NOTES.payroll.endsWith(` ${PAYROLL_DEDUCTION_PAYROLL_RULE}`)).toBe(true)
    expect(TINT_CLOSING_COLUMN_NOTES.expenses.endsWith(` ${PAYROLL_DEDUCTION_EXPENSES_RULE}`)).toBe(true)
  })
})
