'use client'

import * as React from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import type { LucideIcon } from 'lucide-react'

import { BillingActionDialog, type BillingActionTone } from '@/components/billing/billing-action-dialog'
import { DATA_TABLE_PAGE_SIZE_ALL, DataTable, type DataTableColumnMeta } from '@/components/shared/data-table'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrderRow } from '@/lib/srs-work-orders-api'
import { cn } from '@/lib/utils'

/**
 * Las piezas chicas de Work Orders que usan la pantalla y la maqueta (una sola copia: la maqueta las importa de acá).
 */

/**
 * Lo que una fila puede abrir además de su detalle: el historial, los daños, las fotos, los adjuntos, los dos mapas y
 * las encuestas. La tabla y el detalle solo avisan qué se pidió y de qué WO; quien abre la ventana es la pantalla, en
 * **un solo lugar** (`work-orders-screen.tsx`).
 */
export type WoOpenKind = 'log' | 'damages' | 'photos' | 'attachments' | 'woMap' | 'carMap' | 'surveys'
export type WoOpen = (kind: WoOpenKind, row: WorkOrderRow) => void

/** Un ícono con su tooltip (el del sistema, nunca `title`); con `onClick` abre algo, sin él solo informa. */
export function IconHint({
  label,
  name: nameProp,
  onClick,
  className,
  children,
}: {
  label: React.ReactNode
  /** El texto accesible cuando `label` no es un texto solo (varios renglones). */
  name?: string
  onClick?: () => void
  className?: string
  children: React.ReactNode
}) {
  const look = cn('inline-flex h-6 min-w-6 items-center justify-center rounded-sm px-1 text-foreground/70 [&_svg]:size-3.5', className)
  const name = nameProp ?? (typeof label === 'string' ? label : undefined)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {onClick ? (
          <button type="button" aria-label={name} className={cn(look, 'cursor-pointer hover:bg-background hover:text-foreground')} onClick={onClick}>
            {children}
          </button>
        ) : (
          <span tabIndex={0} aria-label={name} className={look}>
            {children}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs whitespace-normal">{label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * El marco de una ventana de consulta (historial, daños, adjuntos, mapas, encuestas, avisos): el cuadro del sistema,
 * solo con «Close». Igual que en la maqueta aprobada.
 */
export function WoWindow({
  icon,
  title,
  subtitle,
  tone = 'slate',
  size = 'wide',
  onClose,
  children,
}: {
  icon: LucideIcon
  title: string
  subtitle?: React.ReactNode
  tone?: BillingActionTone
  size?: 'narrow' | 'medium' | 'wide'
  onClose: () => void
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && onClose()}
      tone={tone}
      icon={icon}
      title={title}
      subtitle={subtitle}
      cancelLabel={t('common.close')}
      focusCancel
      className={{ narrow: 'sm:max-w-md', medium: 'sm:max-w-2xl', wide: 'sm:max-w-3xl' }[size]}
    >
      {children}
    </BillingActionDialog>
  )
}

/**
 * Lo que una ventana (o el detalle) muestra mientras llega su información: el esqueleto; si falla, el texto de error
 * común; si no hay nada, su texto de vacío. Con datos, el contenido.
 */
export function WoLoadState({
  loading,
  failed,
  empty = false,
  emptyText,
  lines = 3,
  children,
}: {
  loading: boolean
  failed: boolean
  empty?: boolean
  emptyText?: string
  lines?: number
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  if (loading) {
    return (
      <div data-testid="wo-window-loading" role="status" aria-busy="true" className="space-y-2">
        {Array.from({ length: lines }, (_, i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </div>
    )
  }
  if (failed) {
    return (
      <p data-testid="wo-window-error" role="alert" className="text-sm text-destructive">
        {t('workOrders.windowError')}
      </p>
    )
  }
  if (empty) {
    return (
      <p data-testid="wo-window-empty" className="text-sm text-muted-foreground">
        {emptyText}
      </p>
    )
  }
  return <>{children}</>
}

export type SimpleColumn<T> = { id: string; title: string; size: number; numeric?: boolean; cell: (row: T) => React.ReactNode }

/** Una tabla chica (de un cuadro o del detalle) con la tabla común: sin controles y con todas las filas. */
export function SimpleTable<T extends { id: number | string }>({
  tableId,
  columns,
  rows,
  flex,
}: {
  tableId: string
  columns: SimpleColumn<T>[]
  rows: T[]
  flex: string
}) {
  const defs = columns.map<ColumnDef<T>>((c) => ({
    id: c.id,
    header: c.title,
    size: c.size,
    minSize: c.size,
    enableSorting: false,
    enableHiding: false,
    cell: ({ row }) => <div className="whitespace-normal break-words tabular-nums">{c.cell(row.original)}</div>,
    meta: { label: c.title, numeric: c.numeric } satisfies DataTableColumnMeta<T>,
  }))
  return (
    <DataTable<T>
      tableId={tableId}
      columns={defs}
      data={rows}
      getRowId={(row) => String(row.id)}
      defaultPageSize={DATA_TABLE_PAGE_SIZE_ALL}
      includeAllPageSize
      flexColumnId={flex}
      enableColumnResizing={false}
      enableGlobalFilter={false}
      enableViewOptions={false}
      bare
    />
  )
}
