import { ForbiddenException } from '@nestjs/common'

import { SrsContext } from '../../auth/srs-auth-context.service'
import { BillingKpiRepository } from '../repository/billing-kpi.repository'
import { BillingKpiService } from './billing-kpi.service'

/**
 * GET /srs/kpis/billing/wo-not-invoiced-by-dealer (plans/plan-wo-not-invoiced-y-bug-buscador-recurring, A.1): permission
 * 148, rows of the dealers WO to be Billed can show, imported WO apart (D2), order by money, and the total rounded once.
 */
describe('WO Not Invoiced by dealer', () => {
  const ctx = { idUsuario: 76, idUsuarioRolrel: null, idRol: 2, idDealerProvider: 79, isUserDealer: false } as SrsContext
  const query = { idDealer: '10,20,30,40', fechaDesde: '2026-11-01', fechaHasta: '2026-11-30' }

  function build(rows: unknown[], allowed = true) {
    const srs = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('GET_DEALER_NAME_BY_PROVIDER')) {
          return [
            { dealerId: 10, dealer: 'Zeta Motors' },
            { dealerId: 20, dealer: 'Alpha Cars' },
            { dealerId: 30, dealer: 'Beta Autos' },
          ]
        }
        return rows
      }),
    }
    const permissions = {
      assertRolAccion: jest.fn(async () => {
        if (!allowed) throw new ForbiddenException()
      }),
    }
    const repository = new BillingKpiRepository(srs as never)
    return { service: new BillingKpiService(repository, permissions as never), srs, permissions }
  }

  it('without permission 148: 403 and no query', async () => {
    const m = build([], false)
    await expect(m.service.getWoNotInvoicedByDealer(ctx, query as never)).rejects.toBeInstanceOf(ForbiddenException)
    expect(m.srs.query).not.toHaveBeenCalled()
  })

  it('rows by money (then name), imported apart, total = everything rounded once', async () => {
    const m = build([
      { dealerId: 10, imported: 0, wos: 2, value: 185.004 },
      { dealerId: 20, imported: 0, wos: 5, value: 640 },
      { dealerId: 30, imported: 0, wos: 1, value: 185.001 },
      { dealerId: 20, imported: 1, wos: 18, value: 2434.17 },
      { dealerId: 40, imported: 0, wos: 0, value: 0 },
    ])
    const dto = await m.service.getWoNotInvoicedByDealer(ctx, query as never)
    expect(m.permissions.assertRolAccion).toHaveBeenCalled()
    expect(dto.rows).toEqual([
      { dealerId: 20, dealer: 'Alpha Cars', wos: 5, value: 640 },
      { dealerId: 30, dealer: 'Beta Autos', wos: 1, value: 185 },
      { dealerId: 10, dealer: 'Zeta Motors', wos: 2, value: 185 },
    ])
    expect(dto.imported).toEqual({ wos: 18, value: 2434.17 })
    // 185.004 + 640 + 185.001 + 2434.17 = 3444.175 → rounded once.
    expect(dto.total).toEqual({ wos: 26, value: 3444.18 })
  })

  it('the exact DECIMAL of the base is rounded once like the card: 0.67 × 1.50 = 1.0050 → $1.01 (code review M3)', async () => {
    const m = build([
      { dealerId: 10, imported: 0, wos: 1, value: '1.0050' },
      { dealerId: 20, imported: 0, wos: 1, value: '0.0025' },
      { dealerId: 30, imported: 0, wos: 1, value: '0.0025' },
    ])
    const dto = await m.service.getWoNotInvoicedByDealer(ctx, query as never)
    expect(dto.rows.find((r) => r.dealerId === 10)?.value).toBe(1.01)
    // 1.0050 + 0.0025 + 0.0025 = 1.0100 (rounded rows would give 1.01 + 0.00 + 0.00 by luck; the total is exact).
    expect(dto.total.value).toBe(1.01)
  })

  it('one query with the shared rule, grouped by dealer and imported, scoped to the company of the session', async () => {
    const m = build([])
    await m.service.getWoNotInvoicedByDealer(ctx, query as never)
    const [sql, params] = m.srs.query.mock.calls[0] as unknown as [string, unknown[]]
    expect(sql).toContain('GROUP BY c.id, IFNULL(i.wo_imported, 0)')
    expect(sql).toContain('WO_IS_FULL_INVOICED(i.id) = 0')
    expect(params[0]).toBe(79)
  })
})
