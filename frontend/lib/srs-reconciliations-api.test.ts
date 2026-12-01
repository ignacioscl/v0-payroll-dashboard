import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'

import { buildReconciliationFilterRequest, reconciliationQueryString, type ReconciliationFilterInput } from './srs-reconciliations-api'

/** El pedido de la lista de cheques (plans/plan-reconciliations-v0, T11.1): el mismo contrato que valida el backend. */
type Case = { name: string; input: ReconciliationFilterInput; request: Record<string, unknown>; query: string }
const cases = (JSON.parse(readFileSync(join(__dirname, '../../shared/reconciliation-filter-contract.json'), 'utf8')) as { cases: Case[] }).cases

describe('buildReconciliationFilterRequest', () => {
  for (const c of cases) {
    it(`${c.name}: el pedido y la dirección`, () => {
      const request = buildReconciliationFilterRequest(c.input)
      expect(request).toEqual(c.request)
      expect(reconciliationQueryString(request)).toBe(c.query)
    })
  }
})
