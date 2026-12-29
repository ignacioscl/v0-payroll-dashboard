'use client'

import { SUMMARY_GRID_CLASS, StatCell, StatCellSkeleton } from '@/components/shared/stat-cell'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { InvoiceSummary } from '@/lib/srs-invoices-api'

function fmtMoney(n: number): string {
  // Sign before the symbol: -$15.00, not $-15.00.
  const abs = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return n < 0 ? `-$${abs}` : `$${abs}`
}

/** A discount in money: −$40.00 when it lowers the total, +$10.00 when a credit's raises it. */
function fmtDiscount(n: number): string {
  if (n === 0) return fmtMoney(0)
  return n > 0 ? `−${fmtMoney(n)}` : `+${fmtMoney(-n)}`
}

/**
 * At-a-glance totals for the active filter (from API summary, full filter scope).
 * With the partial switch on there is one card more (Partial invoiced); with Payment = Unpaid
 * another one with what is owed over the whole history, which loads on its own so a slow answer
 * does not hold back the rest of the screen; and with Deleted = Only / Show all, the total of the
 * deleted invoices, which do not add up in the other cards (T7).
 */
export function InvoiceSummaryStrip({
  summary,
  isLoading,
  showExcludesDeleted,
  owedAllDates,
  owedAllDatesLoading,
  showDeleted,
  busy,
}: {
  summary: InvoiceSummary | undefined
  isLoading?: boolean
  /** The totals request failed because the system is busy (503 DB_POOL_BUSY). */
  busy?: boolean
  showExcludesDeleted?: boolean
  /** Outstanding AR with no date filter; undefined = the card is not shown. */
  owedAllDates?: number
  owedAllDatesLoading?: boolean
  /** Deleted = Only or Show all: the card with the total of the deleted invoices. */
  showDeleted?: boolean
}) {
  const { t } = useTranslation()
  const showOwed = owedAllDates !== undefined || owedAllDatesLoading === true
  const showPartial = summary?.partialInvoiced != null
  const cards = 4 + (showPartial ? 1 : 0) + (showOwed ? 1 : 0) + (showDeleted ? 1 : 0)

  // Two columns on a phone; from sm the cards flow by the width there is, so a card drops to the
  // next row instead of squeezing its number (mobile-first-responsive).
  const gridCols = SUMMARY_GRID_CLASS

  if (isLoading && !summary) {
    return (
      <div className={gridCols}>
        {Array.from({ length: cards }).map((_, i) => (
          <StatCellSkeleton key={i} />
        ))}
      </div>
    )
  }

  if (!summary) {
    if (!busy) return null
    return (
      <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
        {t('common.serverBusy')}
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      <div className={gridCols}>
        <StatCell
          label={t('invoices.summaryStatements')}
          value={String(summary.count)}
          help={t('invoices.summaryStatementsHelp')}
        />
        <StatCell
          label={t('invoices.summaryFilteredTotal')}
          value={fmtMoney(summary.total)}
          help={t('invoices.summaryFilteredTotalHelp')}
          highlight="total"
        />
        <StatCell
          label={t('invoices.totalsSubtotal')}
          value={fmtMoney(summary.subtotal)}
          help={t('invoices.summarySubtotalHelp')}
        />
        <StatCell
          label={t('invoices.totalsDiscount')}
          value={fmtDiscount(summary.discount)}
          help={t('invoices.summaryDiscountHelp')}
          highlight="discount"
        />
        {showPartial ? (
          <StatCell
            label={t('invoices.summaryPartialInvoiced')}
            value={fmtMoney(summary.partialInvoiced ?? 0)}
            help={t('invoices.summaryPartialInvoicedHelp')}
            highlight="partial"
          />
        ) : null}
        {showOwed ? (
          <StatCell
            label={t('invoices.summaryOwedAllDates')}
            value={fmtMoney(owedAllDates ?? 0)}
            help={t('invoices.summaryOwedAllDatesHelp')}
            isLoading={owedAllDatesLoading && owedAllDates === undefined}
          />
        ) : null}
        {showDeleted ? (
          <StatCell
            label={t('invoices.summaryDeleted')}
            value={fmtMoney(summary.deletedTotal ?? 0)}
            help={t('invoices.summaryDeletedHelp')}
            highlight="deleted"
          />
        ) : null}
      </div>
      {showExcludesDeleted ? (
        <p className="text-[11px] text-muted-foreground">{t('invoices.summaryExcludesDeleted')}</p>
      ) : null}
    </div>
  )
}
