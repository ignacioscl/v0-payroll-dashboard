'use client'

import * as React from 'react'
import type { ColumnDef, RowSelectionState } from '@tanstack/react-table'
import {
  Camera, Car, ChevronDown, ChevronRight, ClipboardList, Copy, FilePlus2, FileSpreadsheet, History, Info, KeyRound, MapPin,
  MapPinned, MessageSquareText, MoreHorizontal, Paperclip, Pencil, Printer, RefreshCw, RotateCcw, Settings2, SquareCheck, SquareX, Trash2, User, UserPlus, Wallet,
} from 'lucide-react'

import { FormSection } from '@/components/layout/form-dialog'
import { DataTable, type DataTableColumnMeta } from '@/components/shared/data-table'
import { StatCell } from '@/components/shared/stat-cell'
import { StateBlock } from '@/components/shared/state-block'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import { cn } from '@/lib/utils'

import { EMPLOYEES, dealerName, type MockService, type MockWo } from './sample-data'
import type { WoDialog } from './wo-dialogs'
import { SimpleTable, StatusLabel } from './ui'

export const woTotal = (wo: MockWo) => wo.services.reduce((sum, s) => sum + s.price * s.qty, 0)

type Open = (dialog: NonNullable<WoDialog>) => void

/** Un ícono con su tooltip; con `onClick` abre algo, sin él solo informa. */
function IconHint({ label, onClick, className, children }: { label: string; onClick?: () => void; className?: string; children: React.ReactNode }) {
  const look = cn('inline-flex h-6 min-w-6 items-center justify-center rounded-sm px-1 text-foreground/70 [&_svg]:size-3.5', className)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {onClick ? (
          <button type="button" aria-label={label} className={cn(look, 'cursor-pointer hover:bg-background hover:text-foreground')} onClick={onClick}>
            {children}
          </button>
        ) : (
          <span tabIndex={0} aria-label={label} className={look}>{children}</span>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs whitespace-normal">{label}</TooltipContent>
    </Tooltip>
  )
}

function ApprovedCell({ wo, open }: { wo: MockWo; open: Open }) {
  const { t } = useTranslation()
  if (wo.approved === 'none') return null
  const by = t('workOrders.cell.approvedBy', { name: 'Marisol Quintana', date: `${wo.date} ${wo.time}` })
  if (wo.approved === 'no') {
    return (
      <IconHint label={wo.unapproveNote ?? t('workOrders.cell.notApproved')} onClick={() => open({ kind: 'approve', wo })} className="text-destructive [&_svg]:size-5">
        <SquareX />
      </IconHint>
    )
  }
  if (wo.approved === 'yes') {
    return (
      <IconHint label={by} onClick={() => open({ kind: 'unapprove', wo })} className="text-emerald-600 [&_svg]:size-5">
        <SquareCheck />
      </IconHint>
    )
  }
  return (
    <IconHint
      label={wo.approved === 'pending' ? t('workOrders.cell.inspectionPending') : by}
      onClick={() => open({ kind: 'inspect', wo })}
      className={cn('[&_svg]:size-5', wo.approved === 'inspected' ? 'text-emerald-600' : 'text-muted-foreground')}
    >
      <Car />
    </IconHint>
  )
}

function RowActions({ wo, open }: { wo: MockWo; open: Open }) {
  const { t } = useTranslation()
  const c = (key: string, params?: Record<string, string | number>) => t(`workOrders.cell.${key}`, params)
  const a = (key: string) => t(`workOrders.actions.${key}`)
  const marks = [
    wo.obs ? <IconHint key="obs" label={c('obs', { text: wo.obs })}><Info /></IconHint> : null,
    wo.photos ? <IconHint key="photos" label={c('photos', { n: wo.photos })} onClick={() => open({ kind: 'photos', wo })}><Camera /></IconHint> : null,
    wo.attachments ? <IconHint key="clip" label={c('attachments')} onClick={() => open({ kind: 'attachments', wo })}><Paperclip /></IconHint> : null,
    wo.keyHolder ? <IconHint key="key" label={c('key', { name: wo.keyHolder })} onClick={() => open({ kind: 'key', wo })}><KeyRound /></IconHint> : null,
    wo.woMap ? <IconHint key="woMap" label={c('woMap')} onClick={() => open({ kind: 'woMap', wo })}><MapPin /></IconHint> : null,
    wo.carMap ? <IconHint key="carMap" label={c('carMap')} onClick={() => open({ kind: 'carMap', wo })}><MapPinned /></IconHint> : null,
    wo.survey ? <IconHint key="survey" label={c('survey')} onClick={() => open({ kind: 'surveys', wo })}><MessageSquareText /></IconHint> : null,
  ].filter(Boolean)
  return (
    <div className="flex items-center justify-end gap-1">
      {marks.length > 0 ? (
        <div className="inline-flex items-center gap-px rounded-md border border-border/80 bg-muted/50 px-0.5 py-0.5">{marks}</div>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={t('workOrders.columns.actions')}
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-[13rem]">
          <DropdownMenuItem onClick={() => open({ kind: 'form', wo })}><Pencil className="size-4" />{a('edit')}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => open({ kind: 'print', wos: [wo] })}><Printer className="size-4" />{a('print')}</DropdownMenuItem>
          <DropdownMenuItem onClick={() => open({ kind: 'status', wo })}><RefreshCw className="size-4" />{a('changeStatus')}</DropdownMenuItem>
          {wo.approved === 'no' ? (
            <DropdownMenuItem onClick={() => open({ kind: 'approve', wo })}><SquareCheck className="size-4" />{a('approve')}</DropdownMenuItem>
          ) : null}
          {wo.approved === 'yes' ? (
            <DropdownMenuItem onClick={() => open({ kind: 'unapprove', wo })}><SquareX className="size-4" />{a('unapprove')}</DropdownMenuItem>
          ) : null}
          {wo.approved === 'pending' || wo.approved === 'inspected' ? (
            <DropdownMenuItem onClick={() => open({ kind: 'inspect', wo })}><Car className="size-4" />{a('inspect')}</DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={() => open({ kind: 'form', wo: null, car: wo })}><FilePlus2 className="size-4" />{a('newForCar')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          {wo.deleted ? (
            <DropdownMenuItem onClick={() => open({ kind: 'activate', wo })}><RotateCcw className="size-4" />{a('activate')}</DropdownMenuItem>
          ) : (
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => open({ kind: 'delete', wos: [wo] })}>
              <Trash2 className="size-4" />{a('delete')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** RO#, PO# y Stock #: la celda entera es el botón, con el lápiz chico, como en Invoices. */
function EditCell({ value, label, required, onClick }: { value: string; label: string; required?: boolean; onClick: () => void }) {
  const { t } = useTranslation()
  const button = (
    <button
      type="button"
      aria-label={label}
      className={cn(
        'inline-flex cursor-pointer items-center gap-1 text-left text-foreground hover:text-accent',
        required && !value && 'rounded bg-destructive/10 px-1.5 text-destructive',
      )}
      onClick={onClick}
    >
      <span>{value || '—'}</span>
      <Pencil className="h-3 w-3 opacity-50" />
    </button>
  )
  if (!required || value) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{t('workOrders.cell.requiredEmpty')}</TooltipContent>
    </Tooltip>
  )
}

/** El detalle que se abre debajo de la fila: datos de la WO, y servicios con su invoice. */
export function WoDetail({ wo, open }: { wo: MockWo; open: Open }) {
  const { t } = useTranslation()
  const d = (key: string) => t(`workOrders.detail.${key}`)
  const data: [string, React.ReactNode][] = [
    [t('workOrders.columns.ro'), wo.ro || '—'],
    [t('workOrders.columns.po'), wo.po || '—'],
    [d('createdBy'), wo.createdBy],
    [d('detailedBy'), EMPLOYEES.filter((e) => wo.employees.includes(e.id)).map((e) => e.nombre).join(', ') || '—'],
    [d('salesperson'), wo.sp ? `${wo.sp} · (305) 555-0142` : '—'],
    [t('workOrders.columns.status'), <StatusLabel key="status" status={wo.status} />],
    [d('promise'), wo.promise ?? '—'],
    [
      d('stock'),
      <span key="stock" className="inline-flex items-center gap-1">
        {wo.stock}
        <IconHint label={d('updateStock')} onClick={() => open({ kind: 'updateStock', wo })}><Copy /></IconHint>
      </span>,
    ],
  ]
  return (
    <div className="grid min-w-0 gap-3 whitespace-normal bg-muted/40 p-3 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <FormSection title={d('data')} icon={ClipboardList}>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          {data.map(([label, value]) => (
            <React.Fragment key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </React.Fragment>
          ))}
        </dl>
      </FormSection>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => open({ kind: 'log', wo })}><History />{d('viewLog')}</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => open({ kind: 'damages', wo })}><Car />{d('viewDamages')}</Button>
          {wo.photos ? (
            <Button type="button" variant="outline" size="sm" onClick={() => open({ kind: 'photos', wo })}><Camera />{d('viewPhotos')}</Button>
          ) : null}
        </div>
        <h3 className="text-sm font-semibold text-foreground">{d('servicesTitle')}</h3>
        <SimpleTable<MockService>
          tableId="work-orders-mock-services"
          flex="service"
          rows={wo.services}
          columns={[
            { id: 'invoice', title: d('invoice'), size: 90, cell: (s) => s.invoice?.number ?? '—' },
            { id: 'service', title: d('service'), size: 160, cell: (s) => s.name },
            { id: 'price', title: d('servicePrice'), size: 110, numeric: true, cell: (s) => fmtMoney(s.price * s.qty) },
            { id: 'type', title: d('type'), size: 70, cell: (s) => s.invoice?.type ?? '—' },
            { id: 'date', title: d('invoiceDate'), size: 100, cell: (s) => s.invoice?.date ?? '—' },
            { id: 'sent', title: d('sent'), size: 70, cell: (s) => (s.invoice ? t(`workOrders.filters.${s.invoice.sent ? 'yes' : 'no'}`) : '—') },
            { id: 'checkDate', title: d('checkDate'), size: 100, cell: (s) => s.invoice?.checkDate ?? '—' },
            { id: 'check', title: d('checkNumber'), size: 80, cell: (s) => s.invoice?.check ?? '—' },
            {
              id: 'remove',
              title: t('workOrders.columns.actions'),
              size: 90,
              cell: (s) =>
                wo.services.length > 1 && !s.invoice?.check ? (
                  <IconHint label={d('removeService')} onClick={() => open({ kind: 'removeService', wo, service: s })} className="text-destructive">
                    <Trash2 />
                  </IconHint>
                ) : null,
            },
          ]}
        />
      </div>
    </div>
  )
}

export function WoTable({
  rows,
  dealersSelected,
  byCompleted,
  selection,
  onSelectionChange,
  open,
}: {
  rows: MockWo[]
  dealersSelected: boolean
  byCompleted: boolean
  selection: RowSelectionState
  onSelectionChange: (next: RowSelectionState) => void
  open: Open
}) {
  const { t } = useTranslation()
  const [pageSize, setPageSize] = React.useState(25)
  const [autoRefresh, setAutoRefresh] = React.useState(true)
  const selected = rows.filter((r) => selection[String(r.id)])

  const columns = React.useMemo<ColumnDef<MockWo>[]>(() => {
    const col = (key: string) => t(`workOrders.columns.${key}`)
    const cell = (key: string, params?: Record<string, string | number>) => t(`workOrders.cell.${key}`, params)
    const column = (
      id: string,
      size: number,
      render: (wo: MockWo) => React.ReactNode,
      meta: Omit<DataTableColumnMeta<MockWo>, 'label'> = {},
      title = col(id),
    ): ColumnDef<MockWo> => ({
      id,
      accessorFn: () => '',
      header: title,
      size,
      // La columna que se estira (Services) no baja de su ancho: si no, en celular queda de 60 px y las filas altísimas.
      minSize: size,
      enableSorting: false,
      cell: ({ row }) => render(row.original),
      meta: { label: title, ...meta },
    })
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
            checked={table.getIsAllPageRowsSelected() ? true : table.getIsSomePageRowsSelected() ? 'indeterminate' : false}
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
            aria-label={t('workOrders.selectAll')}
          />
        ),
        cell: ({ row }) => (
          <Checkbox checked={row.getIsSelected()} onCheckedChange={(value) => row.toggleSelected(!!value)} aria-label={t('workOrders.selectRow')} />
        ),
        meta: { label: t('workOrders.selectRow'), pin: 'left', headerClassName: 'w-[40px] px-2', cellClassName: 'px-2' },
      },
      {
        id: 'vin',
        accessorFn: (r) => r.vin,
        header: col('vin'),
        size: 250,
        // El orden por VIN es el único que se puede cambiar, como hoy.
        enableSorting: true,
        cell: ({ row }) => {
          const wo = row.original
          const expanded = row.getIsExpanded()
          return (
            <div className="flex min-w-0 items-start gap-1">
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={cell(expanded ? 'hideDetail' : 'showDetail')}
                onClick={() => row.toggleExpanded()}
                className="mt-px flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              </button>
              <div className="min-w-0">
                <span className="flex items-center gap-1 whitespace-nowrap">
                  {wo.vin}
                  {wo.external ? (
                    <IconHint label={cell('createdBy', { name: wo.createdBy, date: `${wo.date} ${wo.time}` })} className="h-4"><User /></IconHint>
                  ) : null}
                </span>
                <span className="block whitespace-normal break-words text-[11px] text-muted-foreground">
                  {[wo.year, wo.make, wo.model, wo.color].join(' / ')}
                </span>
              </div>
            </div>
          )
        },
        meta: { label: col('vin'), pin: 'left' },
      },
      column('stock', 95, (wo) => (
        <EditCell value={wo.stock} label={t('workOrders.actions.editStock')} onClick={() => open({ kind: 'field', wo, field: 'stock' })} />
      )),
      column('wo', 95, (wo) => <span className={cn('tabular-nums', wo.deleted && 'text-destructive line-through')}>{wo.wo}</span>),
      column('status', 120, (wo) => (
        <button
          type="button"
          className="cursor-pointer rounded text-left hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() => open({ kind: 'status', wo })}
        >
          <StatusLabel status={wo.status} />
        </button>
      )),
      column(
        'date',
        100,
        (wo) => (
          <span className="tabular-nums">
            {wo.date}
            <span className="block text-[11px] text-muted-foreground">{wo.time}</span>
          </span>
        ),
        {},
        col(byCompleted ? 'dateCompleted' : 'date'),
      ),
      column('department', 160, (wo) => (
        <span className="block whitespace-normal break-words">
          {dealerName(wo.dealerId)}
          <span className="block text-[11px] text-muted-foreground">{wo.department}</span>
        </span>
      )),
      column('services', 230, (wo) => (
        <ul className="whitespace-normal">
          {wo.services.map((s) => (
            <li key={s.id}>
              {s.name}
              {s.qty > 1 ? ` (${s.qty})` : null}
              {s.note ? <em className="text-muted-foreground"> - {s.note}</em> : null}
              {s.addedBy ? (
                <IconHint label={cell('addedBy', { name: s.addedBy, date: wo.date })} className="h-4 text-accent"><UserPlus /></IconHint>
              ) : null}
            </li>
          ))}
          {wo.obs ? <li className="text-[11px] text-muted-foreground">{cell('obs', { text: wo.obs })}</li> : null}
        </ul>
      )),
      column('qty', 65, (wo) => wo.services.reduce((n, s) => n + s.qty, 0), { numeric: true }),
      column('contacts', 170, (wo) => (
        <span className="block whitespace-normal">
          {([['SP', wo.sp], ['SA', wo.sa], ['Tech', wo.tech]] as const).map(([k, v]) => (v ? <span key={k} className="block">{`${k}: ${v}`}</span> : null))}
        </span>
      )),
      column('price', 95, (wo) => <span className="tabular-nums">{fmtMoney(woTotal(wo))}</span>, { numeric: true }),
      column('ro', 90, (wo) => (
        <EditCell value={wo.ro} required={wo.roRequired} label={t('workOrders.field.titleRo', { wo: wo.wo })} onClick={() => open({ kind: 'field', wo, field: 'ro' })} />
      )),
      column('po', 90, (wo) => (
        <EditCell value={wo.po} required={wo.poRequired} label={t('workOrders.field.titlePo', { wo: wo.wo })} onClick={() => open({ kind: 'field', wo, field: 'po' })} />
      )),
      column('tag', 70, (wo) => wo.tag || '—'),
      column('age', 150, (wo) => (
        <span className="block whitespace-normal">
          {wo.spot ? <strong className="block font-semibold">{cell('spot')}</strong> : null}
          {wo.age}
          {wo.promise ? <span className="block text-[11px] text-muted-foreground">{cell('promise', { date: wo.promise })}</span> : null}
        </span>
      )),
      column('approved', 85, (wo) => <ApprovedCell wo={wo} open={open} />, { headerClassName: 'text-center', cellClassName: 'text-center' }),
      {
        ...column('actions', 215, (wo) => <RowActions wo={wo} open={open} />, { pin: 'right', headerClassName: 'text-right' }),
        enableHiding: false,
      },
    ]
  }, [t, open, byCompleted])

  return (
    <DataTable<MockWo>
      tableId="work-orders-mock-v1"
      columns={columns}
      data={rows}
      getRowId={(row) => String(row.id)}
      emptyState={
        dealersSelected ? (
          <StateBlock icon={<ClipboardList className="h-6 w-6" />} title={t('workOrders.empty')} />
        ) : (
          <StateBlock icon={<Wallet className="h-6 w-6" />} title={t('workOrders.selectDealer')} />
        )
      }
      enableGlobalFilter={false}
      recordsCount={rows.length}
      recordsCountLabel={t('workOrders.recordsLabel')}
      recordsCountNote={
        <>
          <StatCell
            inline
            label={t('workOrders.summaryTotal')}
            value={fmtMoney(rows.reduce((sum, w) => sum + woTotal(w), 0))}
            help={t('workOrders.summaryTotalHelp')}
            highlight="total"
          />
          {selected.length > 0 ? (
          <>
            <Button type="button" variant="outline" size="sm" className="ml-1 h-7 gap-1.5 px-2 text-[11px]" onClick={() => open({ kind: 'bulk', wos: selected })}>
              <Settings2 className="size-3.5" />
              {t('workOrders.actions.bulk', { n: selected.length })}
            </Button>
            <Button type="button" variant="destructive" size="sm" className="ml-1 h-7 gap-1.5 px-2 text-[11px]" onClick={() => open({ kind: 'delete', wos: selected })}>
              <Trash2 className="size-3.5" />
              {t('workOrders.actions.deleteSelected', { n: selected.length })}
            </Button>
          </>
          ) : null}
        </>
      }
      toolbarTrailing={
        <div className="flex items-center gap-2">
          <Switch id="wo-auto-refresh" checked={autoRefresh} onCheckedChange={setAutoRefresh} />
          <Label htmlFor="wo-auto-refresh" className="text-xs">{t('workOrders.filters.autoRefresh')}</Label>
        </div>
      }
      exportAction={
        <>
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => open({ kind: 'print', wos: selected })}>
            <Printer />
            {t('workOrders.actions.printSelected')}
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => open({ kind: 'excel', wos: selected })}>
            <FileSpreadsheet />
            {t('workOrders.actions.excel')}
          </Button>
        </>
      }
      pageSize={pageSize}
      onPageSizeChange={setPageSize}
      showPageSizeInInfiniteScroll
      pageSizeOptions={[25, 50, 100]}
      infiniteScroll={{ hasNextPage: false, isFetchingNextPage: false, onLoadMore: () => undefined }}
      enableRowSelection
      rowSelection={selection}
      onRowSelectionChange={onSelectionChange}
      renderSubComponent={(row) => <WoDetail wo={row.original} open={open} />}
      subComponentLayout="full"
      tableScrollHeight="calc(100dvh - 17.5rem)"
      flexColumnId="services"
      enableTableFocus
    />
  )
}

