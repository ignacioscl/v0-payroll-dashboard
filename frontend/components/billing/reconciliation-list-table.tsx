'use client'

import * as React from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { AlertTriangle, Banknote, Loader2, MoreHorizontal, Pencil, Trash2, Wallet } from 'lucide-react'

import { DataTable, type DataTableColumnMeta } from '@/components/shared/data-table'
import { StateBlock } from '@/components/shared/state-block'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { useReconciliationList } from '@/hooks/use-reconciliations'
import { woUsDate } from '@/lib/billing/wo-to-be-billed-format'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import { isSrsBusyError } from '@/lib/srs-busy-error'
import type { ReconciliationRow } from '@/lib/srs-reconciliations-api'
import { cn } from '@/lib/utils'

/** Balance: verde en 0, ámbar si al cheque le queda saldo, rojo si se aplicó de más (§2 fila 4). */
export function balanceClass(balance: number): string {
  const cents = Math.round(balance * 100)
  if (cents === 0) return 'text-emerald-600'
  return cents > 0 ? 'text-amber-600' : 'text-destructive'
}

/** El estado del cheque, el mismo en la lista y en el título del modal. */
export function ReconciliationStatusBadge({ status }: { status: number }) {
  const { t } = useTranslation()
  // El `Badge` común con los colores de «Paid» de Invoices (`invoice-list-table.tsx` paidMeta).
  return status === 1 ? (
    <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700">
      {t('reconciliations.status.reconciled')}
    </Badge>
  ) : (
    <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-800">
      {t('reconciliations.status.pending')}
    </Badge>
  )
}

/**
 * La lista de cheques de Billing › Reconciliations (plans/plan-reconciliations-v0, T9): la `DataTable` común con scroll
 * que trae de a `pageSize`, el contador con el total de todo el filtro y el menú «⋯» de la fila como Invoices y WO to
 * be Billed. Un clic en la fila abre el cheque. En celular la misma tabla: el componente suelta las columnas fijas.
 */
export function ReconciliationListTable({
  query,
  gateReady,
  hasOneDealer,
  count,
  pageSize,
  onPageSizeChange,
  onOpen,
  onDelete,
}: {
  query: ReturnType<typeof useReconciliationList>
  gateReady: boolean
  hasOneDealer: boolean
  count: number | undefined
  pageSize: number
  onPageSizeChange: (size: number) => void
  onOpen: (row: ReconciliationRow) => void
  onDelete: (row: ReconciliationRow) => void
}) {
  const { t } = useTranslation()
  const { data, isError, error, isFetching, hasNextPage, isFetchingNextPage, fetchNextPage } = query
  const rows = React.useMemo(() => data?.pages.flatMap((p) => p.results) ?? [], [data])
  const onLoadMore = React.useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])

  const columns = React.useMemo<ColumnDef<ReconciliationRow>[]>(() => {
    const money = (id: 'amount' | 'total', label: string): ColumnDef<ReconciliationRow> => ({
      id,
      accessorFn: (r) => r[id],
      header: label,
      enableSorting: false,
      size: 100,
      cell: ({ row }) => <span className="tabular-nums">{fmtMoney(row.original[id])}</span>,
      meta: { label, numeric: true } satisfies DataTableColumnMeta<ReconciliationRow>,
    })
    return [
      {
        id: 'checkNumber',
        accessorFn: (r) => r.checkNumber ?? '',
        header: t('reconciliations.columns.checkNumber'),
        enableSorting: false,
        size: 100,
        cell: ({ row }) => <span className="font-medium tabular-nums">{row.original.checkNumber ?? '—'}</span>,
        meta: { label: t('reconciliations.columns.checkNumber'), pin: 'left' } satisfies DataTableColumnMeta<ReconciliationRow>,
      },
      {
        id: 'checkDate',
        accessorFn: (r) => r.checkDate,
        header: t('reconciliations.columns.checkDate'),
        enableSorting: false,
        size: 100,
        cell: ({ row }) => <span className="tabular-nums">{woUsDate(row.original.checkDate)}</span>,
        meta: { label: t('reconciliations.columns.checkDate') } satisfies DataTableColumnMeta<ReconciliationRow>,
      },
      {
        // El día en que se empezó la conciliación (Start): `BILLING.fecha_alta` (pedido de Alex, Auto Wax;
        // plans/plan-wo-not-invoiced-y-bug-buscador-recurring, C2). Es la misma fecha que «Payment Entered» del Excel de Invoices.
        id: 'reconciliationDate',
        accessorFn: (r) => r.createdOn,
        header: t('reconciliations.columns.reconciliationDate'),
        enableSorting: false,
        size: 170,
        cell: ({ row }) => <span className="tabular-nums">{woUsDate(row.original.createdOn)}</span>,
        meta: { label: t('reconciliations.columns.reconciliationDate') } satisfies DataTableColumnMeta<ReconciliationRow>,
      },
      money('amount', t('reconciliations.columns.amount')),
      money('total', t('reconciliations.columns.total')),
      {
        id: 'balance',
        accessorFn: (r) => r.balance,
        header: t('reconciliations.columns.balance'),
        enableSorting: false,
        size: 100,
        cell: ({ row }) => (
          <span className={cn('font-medium tabular-nums', balanceClass(row.original.balance))}>{fmtMoney(row.original.balance)}</span>
        ),
        meta: { label: t('reconciliations.columns.balance'), numeric: true } satisfies DataTableColumnMeta<ReconciliationRow>,
      },
      {
        id: 'status',
        accessorFn: (r) => r.status,
        header: t('reconciliations.columns.status'),
        enableSorting: false,
        size: 100,
        cell: ({ row }) => <ReconciliationStatusBadge status={row.original.status} />,
        meta: { label: t('reconciliations.columns.status') } satisfies DataTableColumnMeta<ReconciliationRow>,
      },
      {
        id: 'notes',
        accessorFn: (r) => r.notes ?? '',
        header: t('reconciliations.columns.notes'),
        enableSorting: false,
        size: 140,
        cell: ({ row }) => <span className="block whitespace-normal break-words">{row.original.notes || '—'}</span>,
        meta: { label: t('reconciliations.columns.notes') } satisfies DataTableColumnMeta<ReconciliationRow>,
      },
      {
        id: 'createdBy',
        accessorFn: (r) => r.author,
        header: t('reconciliations.columns.createdBy'),
        enableSorting: false,
        size: 150,
        cell: ({ row }) => <span className="block whitespace-normal break-words">{row.original.author}</span>,
        meta: { label: t('reconciliations.columns.createdBy') } satisfies DataTableColumnMeta<ReconciliationRow>,
      },
      {
        id: 'actions',
        header: t('reconciliations.columns.actions'),
        enableSorting: false,
        enableHiding: false,
        size: 70,
        cell: ({ row }) => <RowActions row={row.original} onOpen={onOpen} onDelete={onDelete} />,
        meta: { label: t('reconciliations.columns.actions'), pin: 'right', headerClassName: 'text-right' } satisfies DataTableColumnMeta<ReconciliationRow>,
      },
    ]
  }, [t, onOpen, onDelete])

  const emptyState = !hasOneDealer ? (
    <StateBlock icon={<Wallet className="h-6 w-6" />} title={t('reconciliations.selectOneDealer')} />
  ) : isError ? (
    <StateBlock
      icon={<AlertTriangle className="h-6 w-6" />}
      title={t('reconciliations.loadError')}
      hint={isSrsBusyError(error) ? t('common.serverBusy') : (error as Error | null)?.message}
      tone="danger"
    />
  ) : (
    <StateBlock icon={<Banknote className="h-6 w-6" />} title={t('reconciliations.empty')} />
  )

  return (
    <DataTable<ReconciliationRow>
      tableId="billing-reconciliations-v1"
      columns={columns}
      data={gateReady ? rows : []}
      getRowId={(row) => String(row.id)}
      isLoading={gateReady && isFetching && rows.length === 0}
      emptyState={emptyState}
      enableGlobalFilter={false}
      recordsCount={gateReady ? count : undefined}
      recordsCountLabel={gateReady ? t('reconciliations.recordsLabel') : undefined}
      pageSize={pageSize}
      onPageSizeChange={onPageSizeChange}
      showPageSizeInInfiniteScroll
      pageSizeOptions={[25, 50, 100]}
      onRowClick={onOpen}
      infiniteScroll={{
        hasNextPage: gateReady ? (hasNextPage ?? false) : false,
        isFetchingNextPage,
        onLoadMore,
        loadingLabel: (
          <>
            <Loader2 className="size-3.5 animate-spin" />
            {t('invoices.loadingMore')}
          </>
        ),
      }}
      tableScrollHeight="calc(100dvh - 22rem)"
      flexColumnId="notes"
      enableTableFocus
    />
  )
}

function RowActions({
  row,
  onOpen,
  onDelete,
}: {
  row: ReconciliationRow
  onOpen: (row: ReconciliationRow) => void
  onDelete: (row: ReconciliationRow) => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={t('reconciliations.columns.actions')}
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[10rem]" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onClick={() => onOpen(row)}>
            <Pencil className="size-4" />
            {t('reconciliations.actions.open')}
          </DropdownMenuItem>
          {row.canDelete ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => onDelete(row)}>
                <Trash2 className="size-4" />
                {t('reconciliations.actions.delete')}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
