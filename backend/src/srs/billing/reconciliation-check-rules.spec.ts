import * as fs from 'fs'
import * as path from 'path'

import * as rules from './reconciliation-check-rules'
import { checkDateMax, checkFieldError, checkFieldsErrors, type CheckFields } from './reconciliation-check-rules'

/**
 * Las reglas del cheque (plans/plan-reconciliations-v0, D16), pareja de
 * `frontend/lib/billing/reconciliation-check-rules.ts`: los dos lados corren los mismos casos de
 * `shared/reconciliation-check-rules-cases.json`.
 */
type Cases = {
  today: string
  dateMax: string
  field: Array<{ field: keyof CheckFields; value: string | number | null; error: string | null }>
  existing: Array<{ name: string; current: CheckFields | null; next: CheckFields; fields: Array<keyof CheckFields> }>
}
const CASES_PATH = path.resolve(__dirname, '../../../../shared/reconciliation-check-rules-cases.json')
const cases: Cases = JSON.parse(fs.readFileSync(CASES_PATH, 'utf8'))
const message = (name: string | null) => (name == null ? null : (rules as unknown as Record<string, string>)[name])

describe('reconciliation-check-rules (pareja del front) — shared/reconciliation-check-rules-cases.json', () => {
  it('el tope de la fecha es un año después de hoy', () => {
    expect(checkDateMax(cases.today)).toBe(cases.dateMax)
  })

  for (const c of cases.field) {
    it(`${c.field} = ${JSON.stringify(c.value)} → ${c.error ?? 'vale'}`, () => {
      if (c.error) expect(typeof message(c.error)).toBe('string')
      expect(checkFieldError(c.field, c.value, cases.today)).toBe(message(c.error))
    })
  }

  for (const c of cases.existing) {
    it(c.name, () => {
      expect(checkFieldsErrors(c.next, cases.today, c.current ?? undefined).map((e) => e.field)).toEqual(c.fields)
    })
  }
})
