import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it, vi } from 'vitest'

const requestNestJson = vi.fn(async () => ({}))
vi.mock('@/lib/srs-nest-client', () => ({ requestNestJson: (...args: unknown[]) => requestNestJson(...(args as [])) }))

import {
  buildReconciliationFilterRequest,
  fetchOpenInvoices,
  reconciliationQueryString,
  type ReconciliationFilterInput,
} from './srs-reconciliations-api'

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

describe('fetchOpenInvoices — «Hide $0 invoices» (plan ocultar-invoices-en-cero)', () => {
  const base = { idDealer: 903, idBilling: null, q: '', wos: [], dateFrom: null, dateTo: null }
  const urlOf = async (includeZero: boolean) => {
    requestNestJson.mockClear()
    await fetchOpenInvoices({ ...base, includeZero }, 1, 25)
    return String((requestNestJson.mock.calls[0] as unknown[])[0])
  }

  it('con el switch apagado (o trabado) viaja includeZero=1', async () => {
    expect(new URLSearchParams((await urlOf(true)).split('?')[1]).get('includeZero')).toBe('1')
  })

  it('con el switch prendido no viaja: el backend oculta las de $0 sin el parámetro', async () => {
    expect(new URLSearchParams((await urlOf(false)).split('?')[1]).has('includeZero')).toBe(false)
  })
})
