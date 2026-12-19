/**
 * A.1 of plans/plan-wo-not-invoiced-y-bug-buscador-recurring: the shared `FROM … WHERE` of «WO Not Invoiced» is, except
 * spaces, the text the card (getBillingKpis) and Income by Dealer ran before. The «before» text is copied here from
 * billing-kpi.repository.ts as it was on 12/18/2026, with the same helpers, for every switch.
 */
import { WorkflowStatus } from '../../production/entity/workflow.srsentity'
import { buildDealerFilterSql, removedDealersProvider, woPeriodColumn, woStatusFilterSql } from './srs-kpi-dealer-filter'
import type { SrsKpiFilter } from './srs-kpi-filter'
import { woServiceNotInvoicedSql } from './srs-kpi-generic'
import { woNotInvoicedCountedLineSql, woNotInvoicedFromWhereSql, woNotInvoicedLineSql } from './srs-kpi-wo-not-invoiced'
import { applyZeroFilter, woHasPositiveTotalSql } from './srs-kpi-zero-filter'

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

function filterOf(over: Partial<SrsKpiFilter>): SrsKpiFilter {
  return {
    idDealerProvider: 79,
    idUsuario: 76,
    dealerIds: [664, 290],
    fechaDesde: '2026-11-01',
    fechaHasta: '2026-11-30',
    includeZero: false,
    filterDateDone: false,
    skipDealerRestriction: true,
    includeRemovedDealers: false,
    ...over,
  } as SrsKpiFilter
}

/** The `FROM … WHERE` of the card before A.1 (billing-kpi.repository.ts, getBillingKpis). */
function before(filter: SrsKpiFilter): { sql: string; params: unknown[] } {
  const { idDealerProvider, idUsuario, dealerIds, fechaDesde, fechaHasta, includeZero, filterDateDone, skipDealerRestriction } =
    filter
  const woZero = applyZeroFilter(includeZero, woHasPositiveTotalSql('i'))
  const inv = buildDealerFilterSql('invoice', idUsuario, dealerIds, skipDealerRestriction, removedDealersProvider(filter))
  const unbilledPeriodCol = woPeriodColumn(filterDateDone)
  return {
    sql: `FROM INVOICE i
       ${inv.join}
       LEFT JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id
       WHERE i.estado = 1
         AND i.id_dealer_provider = ?
         ${inv.and}
         ${woStatusFilterSql(filterDateDone, WorkflowStatus.DONE)}
         AND ${unbilledPeriodCol} >= ? AND ${unbilledPeriodCol} < DATE_ADD(?, INTERVAL 1 DAY)
         AND WO_IS_FULL_INVOICED(i.id) = 0${woZero}`,
    params: [idDealerProvider, ...inv.params, fechaDesde, fechaHasta],
  }
}

describe('woNotInvoicedFromWhereSql: the same SQL as before (card and Income by Dealer)', () => {
  const cases: Array<[string, Partial<SrsKpiFilter>]> = [
    ['default', {}],
    ['Filter by completion date', { filterDateDone: true }],
    ['Include zero value', { includeZero: true }],
    ['both switches', { filterDateDone: true, includeZero: true }],
    ['Include removed dealers', { includeRemovedDealers: true }],
    ['restricted user', { skipDealerRestriction: false }],
  ]
  it.each(cases)('%s', (_name, over) => {
    const f = filterOf(over)
    const got = woNotInvoicedFromWhereSql(f)
    const want = before(f)
    expect(squash(got.sql)).toBe(squash(want.sql))
    expect(got.params).toEqual(want.params)
  })
})

describe('the lines', () => {
  it('a pending line is the line condition of the card', () => {
    expect(woNotInvoicedLineSql()).toBe(`isr.id_invoice IS NOT NULL AND ${woServiceNotInvoicedSql()}`)
  })
  it('without «Include zero value» a line counts only with money; with it, every pending line', () => {
    expect(woNotInvoicedCountedLineSql(false)).toBe(`${woNotInvoicedLineSql()} AND isr.price * IFNULL(isr.qty, 1) > 0`)
    expect(woNotInvoicedCountedLineSql(true)).toBe(woNotInvoicedLineSql())
  })
})
