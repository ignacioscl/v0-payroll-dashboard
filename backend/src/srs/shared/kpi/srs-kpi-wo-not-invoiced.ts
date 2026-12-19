/**
 * «WO Not Invoiced»: the one rule of the unbilled money of the work orders (plans/plan-wo-not-invoiced-y-bug-buscador-recurring,
 * A.1). Before, the same `FROM … WHERE` was written three times in billing-kpi.repository.ts (the card, Income by
 * Dealer / Monthly Closing and the Closing lines); the modal «WO Not Invoiced by dealer» would have been the fourth.
 *
 * The SQL is, character for character except spaces, the one the card and Income by Dealer ran before
 * (srs-kpi-wo-not-invoiced.spec.ts compares it). `incomeLinesForRange` keeps its own `JOIN` and `SELECT` of lines: its
 * `WHERE` is the same and the spec checks it too.
 */
import { WorkflowStatus } from '../../production/entity/workflow.srsentity'
import { buildDealerFilterSql, removedDealersProvider, woPeriodColumn, woStatusFilterSql } from './srs-kpi-dealer-filter'
import type { SrsKpiFilter } from './srs-kpi-filter'
import { woServiceNotInvoicedSql } from './srs-kpi-generic'
import { applyZeroFilter, woHasPositiveTotalSql } from './srs-kpi-zero-filter'

/**
 * `FROM INVOICE i <dealer join> LEFT JOIN INVOICE_SERVICE_REL isr … WHERE …`: the work orders of the period (created, or
 * Done with «Filter by completion date») of the dealers of the combo that are not fully invoiced. `c.id` is the dealer of
 * the WO department.
 */
export function woNotInvoicedFromWhereSql(filter: SrsKpiFilter): { sql: string; params: unknown[] } {
  const { idDealerProvider, idUsuario, dealerIds, fechaDesde, fechaHasta, includeZero, filterDateDone, skipDealerRestriction } =
    filter
  const woZero = applyZeroFilter(includeZero, woHasPositiveTotalSql('i'))
  const inv = buildDealerFilterSql('invoice', idUsuario, dealerIds, skipDealerRestriction, removedDealersProvider(filter))
  const periodCol = woPeriodColumn(filterDateDone)
  return {
    sql: ` FROM INVOICE i
       ${inv.join}
       LEFT JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id
       WHERE i.estado = 1
         AND i.id_dealer_provider = ?
         ${inv.and}
         ${woStatusFilterSql(filterDateDone, WorkflowStatus.DONE)}
         AND ${periodCol} >= ? AND ${periodCol} < DATE_ADD(?, INTERVAL 1 DAY)
         AND WO_IS_FULL_INVOICED(i.id) = 0${woZero}`,
    params: [idDealerProvider, ...inv.params, fechaDesde, fechaHasta],
  }
}

/** A service line of the WO that is on no active invoice: its money is «WO Not Invoiced». */
export function woNotInvoicedLineSql(): string {
  return `isr.id_invoice IS NOT NULL AND ${woServiceNotInvoicedSql()}`
}

/**
 * A pending line that counts a WO in the modal and in the click of the card (D3): without «Include zero value», only the
 * lines with money; with it, every pending line (as WO to be Billed with «Include Zero Value»).
 */
export function woNotInvoicedCountedLineSql(includeZero: boolean): string {
  return includeZero ? woNotInvoicedLineSql() : `${woNotInvoicedLineSql()} AND isr.price * IFNULL(isr.qty, 1) > 0`
}
