'use client'

import * as React from 'react'
import type { ColumnDef, RowSelectionState, SortingState } from '@tanstack/react-table'
import { AlertTriangle, ClipboardList, Loader2, Wallet } from 'lucide-react'

import { DataTable, type DataTableColumnMeta } from '@/components/shared/data-table'
import { StatCell } from '@/components/shared/stat-cell'
import { StateBlock } from '@/components/shared/state-block'
import { Checkbox } from '@/components/ui/checkbox'
import {
  WoAgeCell,
  WoApprovedCell,
  WoContactsCell,
  WoDateCell,
  WoDepartmentCell,
  WoNumberCell,
  WoPriceCell,
  WoQtyCell,
  WoRoPoCell,
  WoServicesCell,
  WoStatusCell,
  WoStockCell,
  WoTagCell,
  WoVinCell,
} from '@/components/work-orders/wo-cells'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { WoDetailPanel } from '@/components/work-orders/wo-detail'
import { WoRowActions } from '@/components/work-orders/wo-row-actions'
import { WoViewSettings } from '@/components/work-orders/wo-view-settings'
import type { WoOpen } from '@/components/work-orders/wo-ui'
import type { useWorkOrdersList } from '@/hooks/use-work-orders'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import { isSrsBusyError } from '@/lib/srs-busy-error'
import {
  WO_LIST_PAGE_SIZES,
  type WorkOrderRow,
  type WorkOrdersConfig,
  type WorkOrdersSummary,
  type WoViewFlags,
} from '@/lib/srs-work-orders-api'
import type { WoIconsView } from '@/lib/work-orders/wo-filters-memory'
import type { WoVinOrder } from '@/lib/work-orders/wo-filters-state'
import { woRowTone } from '@/lib/work-orders/wo-format'
import { flagsForDealer, flagsForDealers } from '@/lib/work-orders/wo-view'

/** El fondo de una fila. Colores opacos y con `--dt-row-bg`: las celdas fijas pintan su propio fondo. */
const ROW_TONE = {
  deleted: '[--dt-row-bg:var(--color-red-50)] bg-red-50',
  yellow: '[--dt-row-bg:var(--color-amber-100)] bg-amber-100',
  orange: '[--dt-row-bg:var(--color-orange-100)] bg-orange-100',
} as const

/** Agrupados: el ícono de ver íconos y el «⋯». A la vista: los siete íconos posibles y el «⋯». */
const ACTIONS_WIDTH: Record<WoIconsView, number> = { grouped: 96, full: 215 }

const PAGE_SIZES = [...WO_LIST_PAGE_SIZES]
/**
 * «Sin filas», siempre el mismo arreglo. Un `[]` escrito en el dibujo es un arreglo nuevo cada vez: la tabla lo toma
 * como datos nuevos, vuelve a la primera página y avisa, y si ese aviso redibuja la pantalla el ciclo no termina (la
 * pestaña quedaba colgada al cambiar los dealers, 30/12/2026).
 */
const NO_ROWS: WorkOrderRow[] = []

/**
 * La tabla de Work Orders (plans/plan-wo-v0-e1-lista, T8), sacada de la maqueta aprobada, sobre la tabla común: scroll
 * que trae de a «Rows», detalle debajo de la fila, casillas para tildar, y el contador con la cantidad de todo el
 * filtro. El encabezado fijo, la barra horizontal a la vista y «ninguna columna fija en celular» los trae la tabla: acá
 * las columnas fijas se declaran sin mirar el ancho.
 *
 * **Qué columnas se dibujan** sale de las casillas de los dealers elegidos (alguno la permite); **cada celda**, de las
 * del dealer de esa WO (`lib/work-orders/wo-view.ts`).
 */
export function WoTable({
  query,
  ready,
  hasDealers,
  dealerIds,
  config,
  configFailed,
  summary,
  byCompleted,
  vinOrder,
  onVinOrderChange,
  selection,
  onSelectionChange,
  pageSize,
  onPageSizeChange,
  autoRefresh,
  onAutoRefreshChange,
  iconsView,
  onIconsViewChange,
  onOpen,
  onPrint,
  onVinClick,
}: {
  query: ReturnType<typeof useWorkOrdersList>
  /** La barra ya restauró su rango y la pantalla, lo que recuerda: antes de eso no se dibuja ningún estado. */
  ready: boolean
  hasDealers: boolean
  dealerIds: number[]
  config: WorkOrdersConfig | undefined
  configFailed: boolean
  summary: WorkOrdersSummary | undefined
  /** «Filter Date by Completed»: la columna Date muestra la terminación y se llama «Date Completed». */
  byCompleted: boolean
  vinOrder: WoVinOrder
  onVinOrderChange: (next: WoVinOrder) => void
  selection: RowSelectionState
  onSelectionChange: (next: RowSelectionState) => void
  pageSize: number
  onPageSizeChange: (size: number) => void
  /** La casilla «Refresh every 5 minutes»; el reloj lo lleva la pantalla. */
  autoRefresh: boolean
  onAutoRefreshChange: (next: boolean) => void
  /** Los íconos de la fila, agrupados en uno o todos a la vista. */
  iconsView: WoIconsView
  onIconsViewChange: (next: WoIconsView) => void
  onOpen: WoOpen
  onPrint: (row: WorkOrderRow) => void
  onVinClick: (row: WorkOrderRow) => void
}) {
  const { t } = useTranslation()
  const { data, isError, error, isFetching, hasNextPage, isFetchingNextPage, fetchNextPage } = query
  const active = ready && hasDealers
  const rows = React.useMemo(() => data?.pages.flatMap((p) => p.rows) ?? NO_ROWS, [data])
  const onLoadMore = React.useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])

  const view = config?.view
  const altStatusNames = Boolean(config?.company.altStatusNames)
  const table = React.useMemo(() => flagsForDealers(view, dealerIds), [view, dealerIds])
  const flagsOf = React.useCallback((row: WorkOrderRow): WoViewFlags => flagsForDealer(view, row.idDealer), [view])

  const columns = React.useMemo<ColumnDef<WorkOrderRow>[]>(() => {
    const col = (key: string) => t(`workOrders.columns.${key}`)
    const column = (
      id: string,
      size: number,
      render: (row: WorkOrderRow, flags: WoViewFlags) => React.ReactNode,
      meta: Omit<DataTableColumnMeta<WorkOrderRow>, 'label'> = {},
      title = col(id),
    ): ColumnDef<WorkOrderRow> => ({
      id,
      // Con `accessorFn` la columna aparece en «Columns».
      accessorFn: () => '',
      header: title,
      size,
      // La columna que se estira (Services) no baja de su ancho: si no, en celular queda de 60 px y las filas altísimas.
      minSize: size,
      enableSorting: false,
      cell: ({ row }) => render(row.original, flagsOf(row.original)),
      meta: { label: title, ...meta },
    })
    const optional = (shown: boolean, def: ColumnDef<WorkOrderRow>): ColumnDef<WorkOrderRow>[] => (shown ? [def] : [])
    return [
      ...optional(table.viewFiltersTvScreen, {
        id: 'select',
        size: 40,
        minSize: 40,
        maxSize: 44,
        enableSorting: false,
        enableHiding: false,
        header: ({ table: tbl }) => (
          <Checkbox
            checked={tbl.getIsAllPageRowsSelected() ? true : tbl.getIsSomePageRowsSelected() ? 'indeterminate' : false}
            onCheckedChange={(value) => tbl.toggleAllPageRowsSelected(!!value)}
            aria-label={t('workOrders.selectAll')}
          />
        ),
        // La casilla, solo en las WO de un dealer donde el usuario la tiene.
        cell: ({ row }) =>
          row.getCanSelect() ? (
            <Checkbox checked={row.getIsSelected()} onCheckedChange={(value) => row.toggleSelected(!!value)} aria-label={t('workOrders.selectRow')} />
          ) : null,
        meta: { label: t('workOrders.selectRow'), pin: 'left', headerClassName: 'w-[40px] px-2', cellClassName: 'px-2' },
      }),
      {
        id: 'vin',
        accessorFn: (r) => r.vin,
        header: col('vin'),
        size: 250,
        // El orden por VIN es el único que se puede cambiar, como hoy (L-016); lo ordena el servidor.
        enableSorting: true,
        cell: ({ row }) => (
          <WoVinCell row={row.original} expanded={row.getIsExpanded()} onToggle={() => row.toggleExpanded()} onVinClick={onVinClick} />
        ),
        meta: { label: col('vin'), pin: 'left' },
      },
      ...optional(table.viewStock, column('stock', 95, (row, flags) => <WoStockCell row={row} flags={flags} />)),
      column('wo', 95, (row) => <WoNumberCell row={row} />),
      ...optional(
        table.hasStatusIcon,
        column('status', 130, (row, flags) => <WoStatusCell row={row} flags={flags} altNames={altStatusNames} />),
      ),
      column('date', 100, (row) => <WoDateCell row={row} byCompleted={byCompleted} />, {}, col(byCompleted ? 'dateCompleted' : 'date')),
      column('department', 160, (row) => <WoDepartmentCell row={row} />),
      column('services', 230, (row, flags) => <WoServicesCell row={row} flags={flags} />),
      ...optional(table.hasQtyOwnColumn, column('qty', 65, (row, flags) => <WoQtyCell row={row} flags={flags} />, { numeric: true })),
      ...optional(table.viewSalesman, column('contacts', 170, (row, flags) => <WoContactsCell row={row} flags={flags} />)),
      ...optional(table.viewPrice, column('price', 95, (row, flags) => <WoPriceCell row={row} flags={flags} />, { numeric: true })),
      ...optional(table.viewRo, column('ro', 90, (row, flags) => <WoRoPoCell row={row} flags={flags} field="ro" />)),
      ...optional(table.viewPo, column('po', 90, (row, flags) => <WoRoPoCell row={row} flags={flags} field="po" />)),
      ...optional(table.viewTag, column('tag', 70, (row, flags) => <WoTagCell row={row} flags={flags} />)),
      ...optional(table.viewAge, column('age', 150, (row, flags) => <WoAgeCell row={row} flags={flags} />)),
      column('approved', 85, (row) => <WoApprovedCell row={row} />, { headerClassName: 'text-center', cellClassName: 'text-center' }),
      ...optional(table.viewIconsColumn, {
        ...column('actions', ACTIONS_WIDTH[iconsView], (row, flags) => <WoRowActions row={row} flags={flags} iconsView={iconsView} onOpen={onOpen} onPrint={onPrint} />, {
          pin: 'right',
          headerClassName: 'text-right',
        }),
        enableHiding: false,
      }),
    ]
  }, [t, table, flagsOf, altStatusNames, byCompleted, iconsView, onOpen, onPrint, onVinClick])

  const sorting = React.useMemo<SortingState>(() => (vinOrder ? [{ id: 'vin', desc: vinOrder === 'desc' }] : []), [vinOrder])
  const onSortingChange = React.useCallback(
    (next: SortingState) => {
      const vin = next.find((s) => s.id === 'vin')
      onVinOrderChange(vin ? (vin.desc ? 'desc' : 'asc') : null)
    },
    [onVinOrderChange],
  )

  const failed = isError || configFailed
  const emptyState = !hasDealers ? (
    <StateBlock icon={<Wallet className="h-6 w-6" />} title={t('workOrders.selectDealer')} />
  ) : failed ? (
    <StateBlock
      icon={<AlertTriangle className="h-6 w-6" />}
      title={t('workOrders.loadError')}
      hint={isSrsBusyError(error) ? t('common.serverBusy') : (error as Error | null)?.message}
      tone="danger"
    />
  ) : (
    <StateBlock icon={<ClipboardList className="h-6 w-6" />} title={t('workOrders.empty')} />
  )

  const selectedCount = React.useMemo(() => Object.values(selection).filter(Boolean).length, [selection])
  // Sin `/config` no se sabe qué columnas ve el usuario: la tabla espera, no dibuja columnas que después saca.
  const waitingConfig = active && !config && !configFailed
  const shown = active && config && !failed ? rows : NO_ROWS

  return (
    <DataTable<WorkOrderRow>
      tableId="work-orders-v1"
      columns={columns}
      data={shown}
      getRowId={(row) => String(row.id)}
      isLoading={!ready || waitingConfig || (active && isFetching && rows.length === 0)}
      emptyState={emptyState}
      enableGlobalFilter={false}
      recordsCount={active && summary ? summary.count : undefined}
      recordsCountLabel={active ? t('workOrders.recordsLabel') : undefined}
      recordsCountNote={
        active ? (
          <>
            {/* El total, solo para quien lo ve en algún dealer elegido (el servidor manda `null` si no). */}
            {summary && summary.total !== null ? (
              <StatCell
                inline
                label={t('workOrders.summaryTotal')}
                value={fmtMoney(summary.total)}
                help={t('workOrders.summaryTotalHelp')}
                highlight="total"
              />
            ) : null}
            {selectedCount > 0 ? (
              <span data-testid="wo-selected-count" className="ml-1 text-[11px] text-muted-foreground">
                {t('workOrders.output.selected', { n: selectedCount })}
              </span>
            ) : null}
          </>
        ) : undefined
      }
      sorting={sorting}
      onSortingChange={onSortingChange}
      manualSorting
      pageSize={pageSize}
      onPageSizeChange={onPageSizeChange}
      showPageSizeInInfiniteScroll
      pageSizeOptions={PAGE_SIZES}
      infiniteScroll={{
        hasNextPage: active ? (hasNextPage ?? false) : false,
        isFetchingNextPage,
        onLoadMore,
        loadingLabel: (
          <>
            <Loader2 className="size-3.5 animate-spin" />
            {t('invoices.loadingMore')}
          </>
        ),
      }}
      enableRowSelection={(row) => flagsOf(row.original).viewFiltersTvScreen}
      rowSelection={selection}
      onRowSelectionChange={onSelectionChange}
      getRowClassName={(row) => {
        const tone = woRowTone(row)
        return tone ? ROW_TONE[tone] : undefined
      }}
      toolbarTrailing={
        // «Refresh every 5 minutes» (L-015 / M §2.1 n.º 15): marcada de fábrica; destildada, la lista no se refresca sola.
        <div className="flex items-center gap-2">
          <Switch id="wo-auto-refresh" checked={autoRefresh} onCheckedChange={onAutoRefreshChange} />
          <Label htmlFor="wo-auto-refresh" className="text-xs">
            {t('workOrders.filters.autoRefresh')}
          </Label>
        </div>
      }
      toolbarViewSettings={table.viewIconsColumn ? <WoViewSettings icons={iconsView} onIconsChange={onIconsViewChange} /> : undefined}
      renderSubComponent={(row) => <WoDetailPanel row={row.original} onOpen={onOpen} />}
      subComponentLayout="full"
      tableScrollHeight="calc(100dvh - 17.5rem)"
      flexColumnId="services"
      enableTableFocus
    />
  )
}
