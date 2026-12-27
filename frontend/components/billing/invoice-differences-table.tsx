'use client'

import * as React from 'react'
import type { ColumnDef } from '@tanstack/react-table'

import {
  DATA_TABLE_PAGE_SIZE_ALL,
  DataTable,
  DataTableColumnHeader,
  type DataTableColumnMeta,
} from '@/components/shared/data-table'
import { useIsMobile } from '@/hooks/use-mobile'
import { changeLabel, lastEditedText } from '@/lib/billing/invoice-reactivation-view'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { InvoiceDifference } from '@/lib/srs-invoice-reactivation-api'

/** Las tablas de Reactivate invoice: las usan su cuadro y el View log de la invoice, que muestra lo mismo que se confirmó. */

/** `sub` va debajo, en gris; `note`, debajo de todo y más chica. */
export type Cell = { text: string; sub?: string; note?: string | null }
export type TextColumn = { id: string; title: string; size: number; numeric?: boolean }

/**
 * La tabla del cuadro: todas las filas, sin columnas fijas ni controles. Con más de ocho filas scrollea adentro, con el
 * encabezado a la vista; con menos va entera, para no tener dos scrolls.
 */
export function ReviewTable({ tableId, columns, rows, flex }: { tableId: string; columns: TextColumn[]; rows: Cell[][]; flex: string }) {
  const defs = React.useMemo<ColumnDef<Cell[]>[]>(
    () =>
      columns.map((c, i) => ({
        id: c.id,
        accessorFn: (row) => row[i].text,
        size: c.size,
        minSize: c.size,
        enableHiding: false,
        enableSorting: false,
        header: ({ column }) => <DataTableColumnHeader column={column} title={c.title} />,
        cell: ({ row }) => (
          <span className="whitespace-normal break-words tabular-nums">
            {row.original[i].text}
            {row.original[i].sub ? <span className="block text-muted-foreground">{row.original[i].sub}</span> : null}
            {row.original[i].note ? <span className="block text-xs text-muted-foreground">{row.original[i].note}</span> : null}
          </span>
        ),
        meta: { label: c.title, numeric: c.numeric } satisfies DataTableColumnMeta<Cell[]>,
      })),
    [columns],
  )
  return (
    <DataTable<Cell[]>
      tableId={tableId}
      columns={defs}
      data={rows}
      getRowId={(_row, index) => String(index)}
      defaultPageSize={DATA_TABLE_PAGE_SIZE_ALL}
      includeAllPageSize
      tableScrollHeight={rows.length > 8 ? 'min(36vh, 16rem)' : undefined}
      flexColumnId={flex}
      enableColumnResizing={false}
      enableGlobalFilter={false}
      enableViewOptions={false}
    />
  )
}

/** En celular el tipo de cambio va debajo del ítem: con cuatro columnas, «Before» y «Now» quedaban fuera de la vista. */
export function InvoiceDifferencesTable({ differences }: { differences: InvoiceDifference[] }) {
  const { t } = useTranslation()
  const mobile = useIsMobile()
  const columns = React.useMemo<TextColumn[]>(() => {
    const item = { id: 'item', title: t('invoices.reactivateColItem'), size: mobile ? 97 : 190 }
    const values = [
      { id: 'before', title: t('invoices.reactivateColBefore'), size: mobile ? 99 : 110, numeric: true },
      { id: 'now', title: t('invoices.reactivateColNow'), size: mobile ? 103 : 110, numeric: true },
    ]
    return mobile ? [item, ...values] : [item, { id: 'change', title: t('invoices.reactivateColChange'), size: 110 }, ...values]
  }, [mobile, t])
  const rows = React.useMemo<Cell[][]>(
    () =>
      differences.map((d) => {
        const change = changeLabel(d.change, t)
        const values = [{ text: d.before ?? '—' }, { text: d.now ?? '—' }]
        const note = lastEditedText(d.edited, t)
        return mobile ? [{ text: d.item, sub: change, note }, ...values] : [{ text: d.item, note }, { text: change }, ...values]
      }),
    [mobile, differences, t],
  )
  return (
    <ReviewTable
      key={mobile ? 'mobile' : 'desktop'}
      tableId={`invoice-reactivate-changes${mobile ? '-mobile' : ''}`}
      columns={columns}
      rows={rows}
      flex="item"
    />
  )
}
