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
import { useInvoiceStatementEmailLog, type InvoiceStatementEmailLogEntry } from '@/hooks/use-invoice-statement-email-log'
import { formatInvoiceEmailDate } from '@/lib/billing/invoice-email-ui'
import { invoiceNumberText } from '@/lib/billing/invoice-number-text'
import { useTranslation } from '@/lib/i18n/locale-context'

export function InvoiceStatementEmailAuditDialog({
  open,
  onOpenChange,
  statementId,
  invoiceLabel,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  statementId: number | null
  invoiceLabel: string
}) {
  const { t } = useTranslation()
  const { data, isLoading, isError, error } = useInvoiceStatementEmailLog(statementId, open)
  const entries = data ?? []

  const columns = React.useMemo<ColumnDef<InvoiceStatementEmailLogEntry>[]>(() => {
    const column = (
      id: string,
      title: string,
      size: number,
      value: (row: InvoiceStatementEmailLogEntry) => string,
      show: (row: InvoiceStatementEmailLogEntry) => string = value,
    ): ColumnDef<InvoiceStatementEmailLogEntry> => ({
      id,
      accessorFn: value,
      size,
      minSize: size,
      enableHiding: false,
      enableSorting: false,
      header: ({ column: col }) => <DataTableColumnHeader column={col} title={title} />,
      cell: ({ row }) => <span className="whitespace-normal break-words tabular-nums">{show(row.original) || '—'}</span>,
      meta: { label: title } satisfies DataTableColumnMeta<InvoiceStatementEmailLogEntry>,
    })
    return [
      column('author', t('invoices.actionEmailAuditAuthor'), 130, (e) => e.author ?? ''),
      column('to', t('invoices.actionEmailAuditTo'), 200, (e) => e.email ?? ''),
      column('sent', t('invoices.actionEmailAuditSent'), 172, (e) => e.fecha ?? '', (e) => formatInvoiceEmailDate(e.fecha)),
      column('read', t('invoices.actionEmailAuditRead'), 172, (e) => e.readedDate ?? '', (e) => formatInvoiceEmailDate(e.readedDate)),
    ]
  }, [t])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden sm:max-w-[min(96vw,48rem)]">
        <DialogHeader className="border-b border-border pb-3">
          <DialogTitle className="text-base">{t('invoices.actionEmailAuditTitle')}</DialogTitle>
          <DialogDescription className="text-xs tabular-nums">{invoiceNumberText(invoiceLabel, t)}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto py-3">
          {isLoading ? (
            <div className="flex h-28 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : isError ? (
            <p className="text-sm text-destructive">
              {error instanceof Error ? error.message : t('invoices.actionEmailAuditError')}
            </p>
          ) : entries.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground">
              {t('invoices.actionEmailAuditEmpty')}
            </p>
          ) : (
            <DataTable<InvoiceStatementEmailLogEntry>
              tableId="invoice-email-audit"
              columns={columns}
              data={entries}
              getRowId={(_row, index) => String(index)}
              defaultPageSize={DATA_TABLE_PAGE_SIZE_ALL}
              includeAllPageSize
              tableScrollHeight={entries.length > 10 ? '50dvh' : undefined}
              flexColumnId="to"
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
