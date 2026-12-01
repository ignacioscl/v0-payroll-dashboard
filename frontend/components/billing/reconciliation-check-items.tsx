'use client'

import * as React from 'react'
import type { ColumnDef, RowSelectionState } from '@tanstack/react-table'
import { FileSearch, Loader2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { DataTable, type DataTableColumnMeta } from '@/components/shared/data-table'
import { StateBlock } from '@/components/shared/state-block'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ConfirmActionDialog } from '@/components/ui/confirm-action-dialog'
import { useReconciliationItems } from '@/hooks/use-reconciliations'
import { useSingleFlight } from '@/hooks/use-wo-to-be-billed-mutations'
import { woUsDate } from '@/lib/billing/wo-to-be-billed-format'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import { RECON_ITEMS_MAX, type ReconciliationItem } from '@/lib/srs-reconciliations-api'

/**
 * «In this check» (plans/plan-reconciliations-v0, §2 fila 14): las filas del cheque con las columnas de legacy
 * (Invoice #, WO #, Date From-To, Services, Subtotal, Discount informativo y Total), paginadas en el servidor y con el
 * total de **todas** las filas. Quitar (el tacho o «Remove selected») pide confirmación y se graba al instante.
 */
export function ReconciliationCheckItems({
  idBilling,
  readOnly,
  total,
  onRemove,
}: {
  idBilling: number
  readOnly: boolean
  /** Lo aplicado del cheque, del servidor (D10): el mismo número que el pie. */
  total: number
  onRemove: (ids: number[]) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const query = useReconciliationItems(idBilling)
  const rows = React.useMemo(() => query.data?.pages.flatMap((p) => p.results) ?? [], [query.data])
  const count = query.data?.pages[0]?.count ?? 0
  const [selection, setSelection] = React.useState<RowSelectionState>({})
  const [confirm, setConfirm] = React.useState<number[] | null>(null)
  const [busy, setBusy] = React.useState(false)
  const once = useSingleFlight()
  const selectedIds = React.useMemo(
    () => rows.filter((r) => selection[String(r.id)]).map((r) => r.id),
    [rows, selection],
  )

  const askRemove = React.useCallback(
    (ids: number[]) => {
      if (ids.length > RECON_ITEMS_MAX) {
        toast.error(t('reconciliations.errors.tooMany', { max: RECON_ITEMS_MAX }))
        return
      }
      setConfirm(ids)
    },
    [t],
  )

  const columns = React.useMemo<ColumnDef<ReconciliationItem>[]>(() => {
    const money = (id: 'subtotal' | 'total', label: string): ColumnDef<ReconciliationItem> => ({
      id,
      accessorFn: (r) => r[id],
      header: label,
      enableSorting: false,
      size: 105,
      cell: ({ row }) => <span className="tabular-nums">{fmtMoney(row.original[id])}</span>,
      meta: {
        label,
        numeric: true,
      } satisfies DataTableColumnMeta<ReconciliationItem>,
    })
    const cols: ColumnDef<ReconciliationItem>[] = [
      {
        id: 'invoice',
        accessorFn: (r) => r.invoiceNumber,
        header: t('reconciliations.items.invoice'),
        enableSorting: false,
        size: 120,
        // Una fila de otro dealer que el usuario no tiene en alcance (cheque viejo): sin número (review de código R3).
        cell: ({ row }) =>
          row.original.outOfScope ? (
            <span className="text-muted-foreground italic">{t('reconciliations.items.otherDealer')}</span>
          ) : (
            <span className="font-medium tabular-nums">{row.original.invoiceNumber}</span>
          ),
        meta: {
          label: t('reconciliations.items.invoice'),
        } satisfies DataTableColumnMeta<ReconciliationItem>,
      },
      {
        id: 'wo',
        accessorFn: (r) => r.woNumber ?? '',
        header: t('reconciliations.items.wo'),
        enableSorting: false,
        size: 100,
        cell: ({ row }) => <span className="tabular-nums">{row.original.woNumber ?? '—'}</span>,
        meta: {
          label: t('reconciliations.items.wo'),
        } satisfies DataTableColumnMeta<ReconciliationItem>,
      },
      {
        id: 'dates',
        accessorFn: (r) => r.dateFrom ?? '',
        header: t('reconciliations.items.dates'),
        enableSorting: false,
        size: 175,
        cell: ({ row }) => (
          <span className="tabular-nums">{`${woUsDate(row.original.dateFrom)} – ${woUsDate(row.original.dateTo)}`}</span>
        ),
        meta: {
          label: t('reconciliations.items.dates'),
        } satisfies DataTableColumnMeta<ReconciliationItem>,
      },
      {
        id: 'services',
        accessorFn: (r) => r.services ?? '',
        header: t('reconciliations.items.services'),
        enableSorting: false,
        size: 220,
        cell: ({ row }) => <span className="block whitespace-normal break-words">{row.original.services ?? '—'}</span>,
        meta: {
          label: t('reconciliations.items.services'),
        } satisfies DataTableColumnMeta<ReconciliationItem>,
      },
      money('subtotal', t('reconciliations.items.subtotal')),
      {
        id: 'discount',
        accessorFn: (r) => r.discount ?? 0,
        header: t('reconciliations.items.discount'),
        enableSorting: false,
        size: 100,
        cell: ({ row }) =>
          row.original.discount != null ? (
            <span className="tabular-nums text-muted-foreground">{fmtMoney(row.original.discount)}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        meta: {
          label: t('reconciliations.items.discount'),
          numeric: true,
        } satisfies DataTableColumnMeta<ReconciliationItem>,
      },
      money('total', t('reconciliations.items.total')),
    ]
    if (readOnly) return cols
    return [
      {
        id: 'select',
        size: 40,
        minSize: 40,
        maxSize: 44,
        enableSorting: false,
        enableHiding: false,
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ? true : table.getIsSomePageRowsSelected() ? 'indeterminate' : false
            }
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
            aria-label={t('reconciliations.items.selectAll')}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            disabled={!row.getCanSelect()}
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label={t('reconciliations.items.selectRow')}
          />
        ),
        meta: {
          label: t('reconciliations.items.selectRow'),
          headerClassName: 'w-[40px] px-2',
          cellClassName: 'px-2',
        } satisfies DataTableColumnMeta<ReconciliationItem>,
      },
      ...cols,
      {
        id: 'remove',
        size: 50,
        enableSorting: false,
        enableHiding: false,
        header: () => null,
        cell: ({ row }) =>
          row.original.outOfScope ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-destructive"
              aria-label={t('reconciliations.items.remove')}
              onClick={() => askRemove([row.original.id])}
            >
              <Trash2 className="size-4" />
            </Button>
          ),
        meta: {
          label: t('reconciliations.items.remove'),
          headerClassName: 'text-right',
        } satisfies DataTableColumnMeta<ReconciliationItem>,
      },
    ]
  }, [t, readOnly, askRemove])

  const confirmRemove = () =>
    once(async () => {
      if (!confirm) return
      setBusy(true)
      try {
        const ok = await onRemove(confirm)
        if (ok) setSelection({})
      } finally {
        setBusy(false)
        setConfirm(null)
      }
    })

  return (
    <>
      <DataTable<ReconciliationItem>
        // «Remove selected» en la barra de la tabla, dentro de su tarjeta (regla `filtros-dentro-de-una-tarjeta`).
        toolbarLeading={
          !readOnly ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5"
              disabled={selectedIds.length === 0}
              onClick={() => askRemove(selectedIds)}
            >
              <Trash2 className="size-3.5" />
              {t('reconciliations.items.removeSelected', {
                n: selectedIds.length,
              })}
            </Button>
          ) : undefined
        }
        tableId="billing-reconciliation-items-v1"
        columns={columns}
        data={rows}
        getRowId={(r) => String(r.id)}
        isLoading={query.isFetching && rows.length === 0}
        emptyState={<StateBlock icon={<FileSearch className="h-6 w-6" />} title={t('reconciliations.items.empty')} />}
        enableGlobalFilter={false}
        recordsCount={count}
        recordsCountLabel={t('reconciliations.items.recordsLabel')}
        enableRowSelection={readOnly ? false : (row) => !row.original.outOfScope}
        rowSelection={selection}
        onRowSelectionChange={setSelection}
        infiniteScroll={{
          hasNextPage: query.hasNextPage ?? false,
          isFetchingNextPage: query.isFetchingNextPage,
          onLoadMore: () => void query.fetchNextPage(),
          loadingLabel: (
            <>
              <Loader2 className="size-3.5 animate-spin" />
              {t('invoices.loadingMore')}
            </>
          ),
        }}
        footer={
          <div className="flex items-center justify-end gap-3 border-t border-border px-3 py-2 text-sm">
            <span className="text-muted-foreground">{t('reconciliations.items.totalAllRows')}</span>
            <span className="font-semibold tabular-nums">{fmtMoney(total)}</span>
          </div>
        }
        tableScrollHeight="calc(100dvh - 22rem)"
        flexColumnId="services"
        density="compact"
      />
      <ConfirmActionDialog
        open={confirm != null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null)
        }}
        tone="danger"
        icon={Trash2}
        title={
          confirm?.length === 1
            ? t('reconciliations.confirm.removeTitleOne')
            : t('reconciliations.confirm.removeTitle', {
                k: confirm?.length ?? 0,
              })
        }
        description={
          confirm?.length === 1 ? t('reconciliations.confirm.removeTextOne') : t('reconciliations.confirm.removeText')
        }
        cancelLabel={t('reconciliations.confirm.cancel')}
        confirmLabel={t('reconciliations.confirm.remove')}
        confirmIcon={Trash2}
        pending={busy}
        pendingLabel={t('reconciliations.confirm.processing')}
        onConfirm={() => {
          void confirmRemove()
        }}
      />
    </>
  )
}
