'use client'

import * as React from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { Loader2 } from 'lucide-react'

import {
  DATA_TABLE_PAGE_SIZE_ALL,
  DataTable,
  DataTableColumnHeader,
  type DataTableColumnMeta,
} from '@/components/shared/data-table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  useInvoiceTtkDetail,
  type InvoiceTtkDetailRow,
} from '@/hooks/use-invoice-ttk-detail'
import { invoiceNumberText } from '@/lib/billing/invoice-number-text'
import { useTranslation } from '@/lib/i18n/locale-context'

function num(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : 0
}

function fmtMoney(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Hour amounts are quantities, not currency — no `$` sign. */
function fmtHours(n: number): string {
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** MM/DD/YYYY (+ weekday) without `new Date(ymd)` UTC shift — same pattern as invoice-list-table. */
function fmtTtkDate(value: string | null | undefined, allPeriodLabel: string, locale: string): string {
  if (!value) return allPeriodLabel
  const iso = value.length > 10 ? value.slice(0, 10) : value
  const [y, m, d] = iso.split('-')
  if (!y || !m || !d) return iso
  const date = new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0)
  const weekday = date.toLocaleDateString(locale === 'es' ? 'es-AR' : 'en-US', { weekday: 'short' })
  return `${m}/${d}/${y} (${weekday})`
}

function payrollPays(row: InvoiceTtkDetailRow): number {
  return (
    num(row.payHoursReg) +
    num(row.payHoursOt) +
    num(row.piecework) +
    num(row.salary) +
    num(row.commission) +
    num(row.flatRate) +
    num(row.dailyPay) +
    num(row.closing) +
    num(row.sunday) +
    num(row.extra) +
    num(row.shop) +
    num(row.halfDay) +
    num(row.overtime) +
    num(row.proratedDay)
  )
}

function rolText(row: InvoiceTtkDetailRow): string {
  return [row.rolDpto?.department, row.rolDpto?.role].filter(Boolean).join(' / ')
}

export function InvoiceTtkDetailDialog({
  open,
  onOpenChange,
  statementId,
  invoiceLabel,
  idBilling,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  statementId: number | null
  invoiceLabel: string
  idBilling?: number | null
}) {
  const { t, locale } = useTranslation()
  const { data, isLoading, isError, error } = useInvoiceTtkDetail(
    statementId,
    open,
    idBilling,
  )
  const rows = data ?? []

  const columns = React.useMemo<ColumnDef<InvoiceTtkDetailRow>[]>(() => {
    const text = (
      id: string,
      title: string,
      size: number,
      value: (row: InvoiceTtkDetailRow) => string,
      show: (row: InvoiceTtkDetailRow) => string = value,
    ): ColumnDef<InvoiceTtkDetailRow> => ({
      id,
      accessorFn: value,
      size,
      minSize: size,
      enableHiding: false,
      enableSorting: false,
      header: ({ column }) => <DataTableColumnHeader column={column} title={title} />,
      cell: ({ row }) => <span className="whitespace-normal break-words tabular-nums">{show(row.original) || '—'}</span>,
      meta: { label: title } satisfies DataTableColumnMeta<InvoiceTtkDetailRow>,
    })
    const number = (
      id: string,
      title: string,
      size: number,
      value: (row: InvoiceTtkDetailRow) => number,
      format: (n: number) => string,
    ): ColumnDef<InvoiceTtkDetailRow> => ({
      id,
      accessorFn: value,
      size,
      minSize: size,
      enableHiding: false,
      enableSorting: false,
      header: ({ column }) => <DataTableColumnHeader column={column} title={title} />,
      cell: ({ row }) => format(value(row.original)),
      meta: { label: title, numeric: true } satisfies DataTableColumnMeta<InvoiceTtkDetailRow>,
    })
    return [
      text('employee', t('invoices.ttkColEmployee'), 160, (r) => r.nombreEmployee ?? ''),
      text('role', t('invoices.ttkColDptoRole'), 115, rolText),
      text('date', t('invoices.ttkColDate'), 125, (r) => r.fecha ?? '', (r) => fmtTtkDate(r.fecha, t('invoices.ttkDateAllPeriod'), locale)),
      number('totalHours', t('invoices.ttkColTotalHrs'), 88, (r) => num(r.hoursReg) + num(r.hoursOt), fmtHours),
      number('hours', t('invoices.ttkColHrs'), 52, (r) => num(r.hoursReg), fmtHours),
      number('hoursPay', t('invoices.ttkColHrsPay'), 78, (r) => num(r.payHoursReg), fmtMoney),
      number('ot', t('invoices.ttkColOt'), 52, (r) => num(r.hoursOt), fmtHours),
      number('otPay', t('invoices.ttkColOtPay'), 64, (r) => num(r.payHoursOt), fmtMoney),
      number('payroll', t('invoices.ttkColPayroll'), 80, payrollPays, fmtMoney),
      number('payrollTaxes', t('invoices.ttkColPayrollTaxes'), 114, (r) => num(r.payrollTaxes), fmtMoney),
      number('totalPayroll', t('invoices.ttkColTotalPayroll'), 114, (r) => payrollPays(r) + num(r.payrollTaxes), fmtMoney),
      number('dealerAmount', t('invoices.ttkColDealerAmount'), 130, (r) => num(r.amountDealer), fmtMoney),
    ]
  }, [t, locale])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden sm:max-w-[min(96vw,84rem)]">
        <DialogHeader className="border-b border-border pb-3">
          <DialogTitle className="text-base">{t('invoices.ttkDetailTitle')}</DialogTitle>
          <DialogDescription className="text-xs tabular-nums">{invoiceNumberText(invoiceLabel, t)}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-auto py-3">
          {isLoading ? (
            <div className="flex h-28 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" />
              {t('invoices.ttkDetailLoading')}
            </div>
          ) : isError ? (
            <p className="text-sm text-destructive">
              {error instanceof Error ? error.message : t('invoices.ttkDetailError')}
            </p>
          ) : rows.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground">
              {t('invoices.ttkDetailEmpty')}
            </p>
          ) : (
            <DataTable<InvoiceTtkDetailRow>
              tableId="invoice-ttk-detail"
              columns={columns}
              data={rows}
              getRowId={(_row, index) => String(index)}
              defaultPageSize={DATA_TABLE_PAGE_SIZE_ALL}
              includeAllPageSize
              tableScrollHeight={rows.length > 10 ? '55dvh' : undefined}
              flexColumnId="employee"
              enableColumnResizing={false}
              enableGlobalFilter={false}
              enableViewOptions={false}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
