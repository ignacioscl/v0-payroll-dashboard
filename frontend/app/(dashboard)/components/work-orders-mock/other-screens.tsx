'use client'

import * as React from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { ChevronDown, ChevronRight, CopyX, History, Pencil, Store, Trash2 } from 'lucide-react'

import { PageHeading } from '@/components/layout/page-heading'
import { FILTER_FIELD_LABEL, FilterPanel, type FilterPanelChip } from '@/components/shared/filter-panel'
import { DataTable } from '@/components/shared/data-table'
import { SearchInput } from '@/components/shared/search-input'
import { StateBlock } from '@/components/shared/state-block'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useFilters } from '@/lib/filter-context'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'

import { useMock } from './mock-frame'
import { WORK_ORDERS, dealerName, type MockWo } from './sample-data'
import type { WoDialog } from './wo-dialogs'
import { SimpleTable, StatusLabel } from './ui'
import { woTotal } from './wo-table'

type Open = (dialog: NonNullable<WoDialog>) => void
type Row = MockWo & { outOfRange?: boolean }

const base = WORK_ORDERS[0]
/** El mismo servicio dos veces en el mismo auto: una WO dentro del rango y otra afuera. */
const DUPLICATED: Row[] = [
  base,
  { ...base, id: 101, wo: 'BFM10377', date: '12/12/2026', status: 'completed', ro: '47820', outOfRange: true },
  WORK_ORDERS[4],
  { ...WORK_ORDERS[4], id: 102, wo: 'CRC02263', time: '06:58 AM', services: [WORK_ORDERS[4].services[1]] },
]

function ActionIcon({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className={danger ? 'size-7 text-destructive' : 'size-7'} aria-label={label} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** Duplicated y By Vendors comparten el armado: panel de filtros, tabla común y detalle debajo de la fila. */
function TabTable({ title, subtitle, icon, tableId, rows, columns, chips, onClear, filters, detail }: {
  title: string
  subtitle?: string
  icon: React.ReactNode
  tableId: string
  rows: Row[]
  columns: ColumnDef<Row>[]
  chips: FilterPanelChip[]
  onClear: () => void
  filters: React.ReactNode
  detail: (row: Row) => React.ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <PageHeading title={title} subtitle={subtitle} icon={icon} variant="info" className="items-center" />
      <FilterPanel dense storageKey={`${tableId}-filters-open`} chips={chips} onClearAll={onClear}>{filters}</FilterPanel>
      <DataTable<Row>
        tableId={tableId}
        columns={columns}
        data={rows}
        getRowId={(r) => String(r.id)}
        enableGlobalFilter={false}
        recordsCount={rows.length}
        recordsCountLabel={t('workOrders.recordsLabel')}
        infiniteScroll={{ hasNextPage: false, isFetchingNextPage: false, onLoadMore: () => undefined }}
        renderSubComponent={(row) => <div className="bg-muted/40 p-3">{detail(row.original)}</div>}
        subComponentLayout="full"
        tableScrollHeight="calc(100dvh - 17.5rem)"
        emptyState={<StateBlock icon={<CopyX className="h-6 w-6" />} title={t('workOrders.empty')} />}
        flexColumnId="services"
      />
    </div>
  )
}

function useVinColumn(): ColumnDef<Row> {
  const { t } = useTranslation()
  const title = t('workOrders.columns.vin')
  return {
    id: 'vin',
    header: title,
    size: 240,
    enableSorting: false,
    cell: ({ row }) => (
      <div className="flex items-start gap-1">
        <button
          type="button"
          aria-expanded={row.getIsExpanded()}
          aria-label={t(`workOrders.cell.${row.getIsExpanded() ? 'hideDetail' : 'showDetail'}`)}
          className="mt-px flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted"
          onClick={() => row.toggleExpanded()}
        >
          {row.getIsExpanded() ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </button>
        <span>
          {row.original.vin}
          <span className="block text-[11px] text-muted-foreground">{[row.original.year, row.original.make, row.original.model, row.original.color].join(' / ')}</span>
        </span>
      </div>
    ),
    meta: { label: title, pin: 'left' },
  }
}

const VinField = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => {
  const { t } = useTranslation()
  return (
    <div className="min-w-0 max-w-sm space-y-1">
      <Label htmlFor="wo-tab-vin" className={FILTER_FIELD_LABEL}>{t('workOrders.filters.vin')}</Label>
      <SearchInput id="wo-tab-vin" value={value} onValueChange={onChange} iconClassName="left-2.5 h-3.5 w-3.5" inputClassName="h-8 pl-8 text-xs" />
    </div>
  )
}

/** Work Orders › Duplicated: en legacy es una solapa; acá, un ítem del menú. */
export function DuplicatedScreen() {
  const { t } = useTranslation()
  const { selectedDealers: dealers } = useFilters()
  const { open } = useMock()
  const [vin, setVin] = React.useState('')
  const [byName, setByName] = React.useState(false)
  const vinColumn = useVinColumn()
  const col = (id: string, size: number, cell: (r: Row) => React.ReactNode, numeric = false): ColumnDef<Row> => {
    const title = t(`workOrders.columns.${id}`)
    return { id, header: title, size, minSize: size, enableSorting: false, cell: ({ row }) => cell(row.original), meta: { label: title, numeric } }
  }
  const columns: ColumnDef<Row>[] = [
    vinColumn,
    col('stock', 90, (r) => r.stock),
    col('wo', 95, (r) => r.wo),
    col('status', 120, (r) => <StatusLabel status={r.status} />),
    col('date', 95, (r) => r.date),
    col('department', 160, (r) => <span className="block whitespace-normal">{dealerName(r.dealerId)}<span className="block text-[11px] text-muted-foreground">{r.department}</span></span>),
    col('services', 200, (r) => <span className="block whitespace-normal">{r.services.map((s) => s.name).join(', ')}</span>),
    col('price', 95, (r) => fmtMoney(woTotal(r)), true),
    col('ro', 80, (r) => r.ro || '—'),
    col('po', 80, (r) => r.po || '—'),
    col('actions', 170, (r) =>
      r.outOfRange ? (
        <span className="whitespace-normal text-xs text-muted-foreground">{t('workOrders.duplicated.outOfRange')}</span>
      ) : (
        <span className="inline-flex">
          <ActionIcon label={t('workOrders.actions.edit')} onClick={() => open({ kind: 'form', wo: r })}><Pencil className="size-4" /></ActionIcon>
          <ActionIcon label={t('workOrders.duplicated.carHistory')} onClick={() => open({ kind: 'form', wo: null, car: r })}><History className="size-4" /></ActionIcon>
          <ActionIcon label={t('workOrders.actions.delete')} danger onClick={() => open({ kind: 'delete', wos: [r] })}><Trash2 className="size-4" /></ActionIcon>
        </span>
      ),
    ),
  ]
  const rows = DUPLICATED.filter((r) => dealers.includes(r.dealerId) && (!vin.trim() || r.vin.toLowerCase() === vin.trim().toLowerCase()))
  return (
    <>
      <TabTable
        title={t('workOrders.tabs.duplicated')}
        subtitle={t('workOrders.duplicated.hint')}
        icon={<CopyX />}
        tableId="work-orders-mock-duplicated"
        rows={rows}
        columns={columns}
        chips={[
          ...(vin.trim() ? [{ key: 'vin', label: `${t('workOrders.filters.vin')}: ${vin}`, onRemove: () => setVin('') }] : []),
          ...(byName ? [{ key: 'byName', label: t('workOrders.duplicated.byName'), onRemove: () => setByName(false) }] : []),
        ]}
        onClear={() => {
          setVin('')
          setByName(false)
        }}
        filters={
          <div className="flex flex-col gap-3">
            <VinField value={vin} onChange={setVin} />
            <div className="flex items-center gap-3">
              <Switch id="wo-dup-by-name" checked={byName} onCheckedChange={setByName} />
              <Label htmlFor="wo-dup-by-name" className="text-sm">{t('workOrders.duplicated.byName')}</Label>
            </div>
          </div>
        }
        detail={(r) => {
          const service = r.services[r.services.length - 1]
          return (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{t('workOrders.duplicated.repeated', { service: service.name })}</h3>
              <SimpleTable<Row>
                tableId="work-orders-mock-duplicated-detail"
                flex="department"
                rows={DUPLICATED.filter((x) => x.vin === r.vin)}
                columns={[
                  { id: 'wo', title: t('workOrders.columns.wo'), size: 95, cell: (x) => x.wo },
                  { id: 'date', title: t('workOrders.columns.date'), size: 115, cell: (x) => (x.outOfRange ? x.date : <strong>{x.date}</strong>) },
                  { id: 'department', title: t('workOrders.columns.department'), size: 130, cell: (x) => x.department },
                  { id: 'price', title: t('workOrders.columns.price'), size: 90, numeric: true, cell: () => fmtMoney(service.price) },
                  { id: 'status', title: t('workOrders.columns.status'), size: 115, cell: (x) => <StatusLabel status={x.status} /> },
                  {
                    id: 'actions',
                    title: t('workOrders.columns.actions'),
                    size: 90,
                    cell: (x) => (
                      <ActionIcon label={t('workOrders.duplicated.deleteService')} danger onClick={() => open({ kind: 'removeService', wo: x, service })}><Trash2 className="size-4" /></ActionIcon>
                    ),
                  },
                ]}
              />
            </div>
          )
        }}
      />
    </>
  )
}

/** Work Orders › By Vendors: solo para los internos de una empresa dealer. */
export function VendorsScreen() {
  const { t } = useTranslation()
  const [vin, setVin] = React.useState('')
  const vinColumn = useVinColumn()
  const names = ['Seabreeze Detailing', 'Atlas Window Film', 'Seabreeze Detailing', 'Northline Reconditioning']
  const vendorOf = (r: Row) => names[(r.id - 1) % names.length]
  const col = (id: string, title: string, size: number, cell: (r: Row) => React.ReactNode, numeric = false): ColumnDef<Row> => ({
    id, header: title, size, minSize: size, enableSorting: false, cell: ({ row }) => cell(row.original), meta: { label: title, numeric },
  })
  const state = (r: Row) => (r.status === 'arrived' ? t('workOrders.vendors.waiting') : r.status === 'inProcess' ? t('workOrders.status.inProcess') : t('workOrders.vendors.done'))
  const rows = WORK_ORDERS.filter((w) => !w.deleted && (!vin.trim() || w.vin.toLowerCase().includes(vin.trim().toLowerCase())))
  return (
    <TabTable
      title={t('workOrders.tabs.vendors')}
      icon={<Store />}
      tableId="work-orders-mock-vendors"
      rows={rows}
      columns={[
        vinColumn,
        col('stock', t('workOrders.columns.stock'), 100, (r) => r.stock),
        col('services', t('workOrders.vendors.vendor'), 220, vendorOf),
        col('date', t('workOrders.columns.date'), 100, (r) => r.date),
        col('total', t('workOrders.vendors.total'), 100, (r) => fmtMoney(woTotal(r)), true),
        col('status', t('workOrders.columns.status'), 120, state),
      ]}
      chips={vin.trim() ? [{ key: 'vin', label: `${t('workOrders.filters.vin')}: ${vin}`, onRemove: () => setVin('') }] : []}
      onClear={() => setVin('')}
      filters={<VinField value={vin} onChange={setVin} />}
      detail={(r) => (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">{t('workOrders.vendors.workOrders')}</h3>
          <SimpleTable<Row>
            tableId="work-orders-mock-vendors-detail"
            flex="services"
            rows={[r]}
            columns={[
              { id: 'wo', title: t('workOrders.columns.wo'), size: 95, cell: (x) => x.wo },
              { id: 'date', title: t('workOrders.columns.date'), size: 95, cell: (x) => x.date },
              { id: 'department', title: t('workOrders.columns.department'), size: 110, cell: (x) => x.department },
              { id: 'services', title: t('workOrders.columns.services'), size: 170, cell: (x) => x.services.map((s) => s.name).join(', ') },
              { id: 'price', title: t('workOrders.columns.price'), size: 90, numeric: true, cell: (x) => fmtMoney(woTotal(x)) },
              { id: 'status', title: t('workOrders.columns.status'), size: 115, cell: (x) => <StatusLabel status={x.status} /> },
            ]}
          />
        </div>
      )}
    />
  )
}
