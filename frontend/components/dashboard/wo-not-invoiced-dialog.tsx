'use client'

import * as React from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'

import { RemovedDealerBadge } from '@/components/filters/removed-dealer-badge'
import {
  DATA_TABLE_PAGE_SIZE_ALL,
  DataTable,
  DataTableColumnHeader,
  type DataTableColumnMeta,
} from '@/components/shared/data-table'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import { isSrsBusyError } from '@/lib/srs-busy-error'
import { fetchWoNotInvoicedByDealer, type KpiQueryParams, type WoNotInvoicedByDealer } from '@/lib/srs-kpis-api'

type Row = WoNotInvoicedByDealer['rows'][number]

/**
 * Business KPIs › «WO Not Invoiced by dealer» (plans/plan-wo-not-invoiced-y-bug-buscador-recurring, A.3): los dealers
 * de la plata sin facturar de la tarjeta, cada uno con enlace a WO to be Billed con esas WO. Armado como «Dealers with
 * most errors» del Dashboard (`dealers-ranking-dialog.tsx`) y con el pie de Income by Dealer.
 *
 * - Lo pide solo al abrirse, siempre al servidor y con un pedido propio de cada apertura (la apertura va en la clave): al
 *   reabrir muestra el esqueleto, nunca las filas ni un pedido en curso de la vez anterior (review 2 de GPT M1; code
 *   review M2). El pie sale de la misma respuesta que las filas (= la tarjeta).
 * - Las tres columnas no se pueden ocultar: el modal no tiene el control para volver a mostrarlas (code review M4).
 * - Un dealer borrado lleva «Removed» y no es enlace: WO to be Billed no lo acepta.
 * - Las WO importadas (nunca en WO to be Billed) van en una línea aparte, debajo (D2).
 */
export function WoNotInvoicedDialog({
  open,
  onOpenChange,
  params,
  rangeLabel,
  byCompletion,
  canOpenWoToBeBilled,
  removedIds,
  onDealerNavigate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Los mismos parámetros de la tarjeta, así cuentan lo mismo. */
  params: KpiQueryParams | null
  rangeLabel: string
  byCompletion: boolean
  canOpenWoToBeBilled: boolean
  removedIds: ReadonlySet<number>
  onDealerNavigate: (dealerId: number) => void
}) {
  const { t } = useTranslation()
  // Cada apertura, su pedido: el número sube al pasar de cerrado a abierto (ajuste de estado durante el render, el
  // patrón que React recomienda en lugar de un efecto).
  const [opening, setOpening] = React.useState(open ? 1 : 0)
  const [wasOpen, setWasOpen] = React.useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setOpening((n) => n + 1)
  }
  const query = useQuery({
    queryKey: ['srs-kpi', 'wo-not-invoiced-by-dealer', params, opening],
    queryFn: () => fetchWoNotInvoicedByDealer(params!),
    enabled: open && opening > 0 && Boolean(params),
    staleTime: 0,
    gcTime: 0,
  })
  const data = query.data
  const loading = !data && !query.isError

  const columns = React.useMemo<ColumnDef<Row>[]>(
    () => [
      {
        accessorKey: 'dealer',
        enableHiding: false,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('dealer.label')} />,
        cell: ({ row }) => (
          <span className="whitespace-normal break-words">
            {row.original.dealer}
            {removedIds.has(row.original.dealerId) ? <RemovedDealerBadge /> : null}
          </span>
        ),
        meta: { label: t('dealer.label') } satisfies DataTableColumnMeta<Row>,
      },
      {
        accessorKey: 'wos',
        enableHiding: false,
        size: 80,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('businessKpis.woNotInvoicedColWo')} />,
        cell: ({ row }) => <span className="tabular-nums">{row.original.wos}</span>,
        meta: { label: t('businessKpis.woNotInvoicedColWo'), numeric: true } satisfies DataTableColumnMeta<Row>,
      },
      {
        accessorKey: 'value',
        enableHiding: false,
        size: 130,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('businessKpis.woNotInvoicedColValue')} />,
        cell: ({ row }) => <span className="tabular-nums">{fmtMoney(row.original.value)}</span>,
        meta: { label: t('businessKpis.woNotInvoicedColValue'), numeric: true } satisfies DataTableColumnMeta<Row>,
      },
    ],
    [removedIds, t],
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-4 overflow-y-auto sm:max-w-[min(96vw,48rem)]">
        <DialogHeader className="pr-8">
          <DialogTitle>{t('businessKpis.woNotInvoicedTitle')}</DialogTitle>
          <DialogDescription>
            {byCompletion ? t('businessKpis.woNotInvoicedByCompletion', { range: rangeLabel }) : rangeLabel}
          </DialogDescription>
        </DialogHeader>

        {canOpenWoToBeBilled ? <p className="text-xs text-muted-foreground">{t('businessKpis.woNotInvoicedHint')}</p> : null}

        {query.isError ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {isSrsBusyError(query.error) ? t('common.serverBusy') : t('common.failedToLoad')}
          </div>
        ) : null}

        <DataTable<Row>
          tableId="business-kpis-wo-not-invoiced"
          columns={columns}
          data={data?.rows ?? []}
          getRowId={(r) => String(r.dealerId)}
          isLoading={loading}
          emptyState={<p className="py-8 text-center text-sm text-muted-foreground">{t('common.noDataToDisplay')}</p>}
          defaultPageSize={DATA_TABLE_PAGE_SIZE_ALL}
          includeAllPageSize
          tableScrollHeight="60vh"
          flexColumnId="dealer"
          enableGlobalFilter={false}
          enableViewOptions={false}
          rowLink={
            canOpenWoToBeBilled
              ? (row) =>
                  removedIds.has(row.dealerId)
                    ? null
                    : { href: '/billing/wo-to-be-billed', onNavigate: () => onDealerNavigate(row.dealerId) }
              : undefined
          }
          rowLinkColumnId="dealer"
          footer={
            data && (data.rows.length > 0 || data.imported.wos > 0) ? (
              <div className="flex items-center justify-between gap-3 px-3 py-2 text-sm font-semibold">
                <span>{t('incomeByDealer.total')}</span>
                <span className="flex gap-6 tabular-nums">
                  <span>{data.total.wos}</span>
                  <span>{fmtMoney(data.total.value)}</span>
                </span>
              </div>
            ) : undefined
          }
        />

        {data && data.imported.wos > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('businessKpis.woNotInvoicedImported', { count: data.imported.wos, amount: fmtMoney(data.imported.value) })}
          </p>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" className="cursor-pointer" onClick={() => onOpenChange(false)}>
            <X className="size-4" />
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
