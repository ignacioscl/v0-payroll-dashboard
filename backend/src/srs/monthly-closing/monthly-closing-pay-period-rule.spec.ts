import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { MONTHLY_CLOSING_PAY_PERIOD_RULE } from './monthly-closing-pay-period-rule'
import { buildClosingReportInfo } from './monthly-closing-export'

/**
 * Regla `report-rules-notice` (plans/plan-monthly-closing-quincena §2.1.5): la línea nueva del cartel de los dos cierres
 * (frontend en.ts `reportRules.monthlyClosing.item5` y `reportRules.tintClosing.item8`) y la fila «By pay period» de
 * Report Info dicen lo mismo, palabra por palabra. El catálogo se lee como texto porque el front es otro paquete.
 */
const enPath = join(__dirname, '../../../../frontend/lib/i18n/messages/en.ts')
// Dentro de la imagen de Docker del back no está el front: el control corre en el gate local (npm run gate).
const frontPresent = existsSync(enPath)
if (!frontPresent) console.warn('SKIPPED monthly-closing-pay-period-rule.spec.ts: el front no está (build de Docker del back)')

function cartelItem(block: 'monthlyClosing' | 'tintClosing', n: number): string | undefined {
  const source = readFileSync(enPath, 'utf8')
  const rules = source.indexOf('reportRules: {')
  expect(rules).toBeGreaterThan(-1)
  const start = source.indexOf(`${block}: {`, rules)
  expect(start).toBeGreaterThan(-1)
  const body = source.slice(start, source.indexOf('\n    },', start))
  const m = new RegExp(`item${n}:\\s*(['"])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`).exec(body)
  return m?.[2].replace(/\\(.)/g, '$1')
}

;(frontPresent ? describe : describe.skip)('«By pay period»: cartel = Report Info', () => {
  it('Monthly Closing item5 y Window Tint Closing item8 dicen la regla', () => {
    expect(cartelItem('monthlyClosing', 5)).toBe(MONTHLY_CLOSING_PAY_PERIOD_RULE)
    expect(cartelItem('tintClosing', 8)).toBe(MONTHLY_CLOSING_PAY_PERIOD_RULE)
  })
})

describe('Report Info con quincenas', () => {
  const base = {
    generatedAt: new Date('2026-12-13T15:00:00Z'),
    generatedBy: 'Admin',
    dealersLabel: 'All',
    includeRemovedDealers: false,
    removedWithRows: [],
    periods: [
      { desde: '2026-10-31', hasta: '2026-11-15', status: 'complete' as const, calculatedThrough: null },
      { desde: '2026-12-01', hasta: '2026-12-15', status: 'notCalculated' as const, calculatedThrough: null },
    ],
    summary: { rows: [], total: {} as never, withoutDealer: null, periods: [] },
    income: [],
    payroll: [],
    expenses: [],
    dealerName: () => '',
    isRemoved: () => false,
  }

  it.each(['all', 'tint'] as const)('%s: «By pay period» con la regla en lugar de «Month», y las quincenas', (scope) => {
    const rows = buildClosingReportInfo({ ...base, scope, month: null, payPeriodMode: true })
    expect(rows.find((r) => r.field === 'Month')).toBeUndefined()
    expect(rows.find((r) => r.field === 'By pay period')?.value).toBe(MONTHLY_CLOSING_PAY_PERIOD_RULE)
    expect(rows.find((r) => r.field === 'Pay periods')?.value).toBe(
      '10/31/2026 – 11/15/2026, 12/01/2026 – 12/15/2026 (not calculated yet)',
    )
  })

  it('con el mes, como siempre', () => {
    const rows = buildClosingReportInfo({ ...base, scope: 'all', month: '2026-11' })
    expect(rows.find((r) => r.field === 'Month')?.value).toBe('November 2026')
    expect(rows.find((r) => r.field === 'By pay period')).toBeUndefined()
  })
})
