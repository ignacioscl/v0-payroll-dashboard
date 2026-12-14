'use client'

import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { ClosingServiceTinters } from '@/components/reports/closing-service-tinters'
import {
  DATA_TABLE_PAGE_SIZE_ALL,
  DataTable,
  DataTableColumnHeader,
  type DataTableColumnMeta,
  MOBILE_WRAP_TEXT,
} from '@/components/shared/data-table'
import { EmployeeCombobox } from '@/components/ttk/employee-combobox'
import type { TtkEmployeeOption } from '@/hooks/use-ttk-employee-search'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatUsCalendarDate } from '@/lib/format-us-datetime'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import { closingMonthLabel } from '@/lib/reports/monthly-closing-month'
import { payPeriodLabel } from '@/lib/reports/monthly-closing-pay-periods'
import { useClosingPayPeriods } from '@/hooks/use-closing-pay-periods'
import {
  fetchMonthlyClosingDealer,
  type ClosingExpenseLine,
  type ClosingIncomeLine,
  type ClosingPayrollLine,
  type ClosingServiceRow,
  type MonthlyClosingQueryParams,
} from '@/lib/srs-kpis-api'
import { cn } from '@/lib/utils'

type Tab = 'income' | 'byService' | 'payroll' | 'expenses'

/**
 * Las cuatro solapas del modal: `.v2` porque ninguna columna se puede ocultar (enableHiding: false) y una oculta antes
 * con el `tableId` viejo no tenía vuelta (el modal apaga el menú de columnas). Con el `tableId` nuevo la preferencia
 * vieja no se aplica (plans/plan-wtc-by-service-tinteros §5.2).
 */
const CLOSING_DETAIL_TABLE_IDS = {
  income: 'monthly-closing-detail-income.v2',
  byService: 'monthly-closing-detail-by-service.v2',
  payroll: 'monthly-closing-detail-payroll.v2',
  expenses: 'monthly-closing-detail-expenses.v2',
} as const satisfies Record<Tab, string>

/** Suma en centavos enteros, como el backend: el total de la solapa = la columna de la fila. */
function sumCents(amounts: number[]): number {
  return amounts.reduce((acc, n) => acc + Math.round(n * 100), 0) / 100
}

export type MonthlyClosingDealerDialogProps = {
  /** Dealer de la fila; `0` = Without dealer (solo la solapa Payroll). `null` = cerrado. */
  dealer: { dealerId: number; dealer: string } | null
  onClose: () => void
  params: MonthlyClosingQueryParams
  /** «By pay period»: las quincenas que devolvió el reporte, por si la lista del combo no llegó (CODE-review M2). */
  knownPayPeriods?: { desde: string; hasta: string }[]
}

/**
 * Columna de texto que en celular va en varias líneas (regla de tablas en celular: nada cortado con «…»). Ninguna
 * columna del modal se puede ocultar (`enableHiding: false`), como el ranking de dealers: el modal no tiene el menú
 * de columnas para volver a mostrarla.
 */
function textColumn<T>(key: keyof T & string, title: string, size?: number): ColumnDef<T> {
  return {
    accessorKey: key,
    size,
    enableHiding: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title={title} />,
    cell: ({ row }) => <span className="whitespace-normal break-words">{String(row.original[key] ?? '')}</span>,
    meta: { label: title } satisfies DataTableColumnMeta<T>,
  }
}

function dateColumn<T>(key: keyof T & string, title: string): ColumnDef<T> {
  return {
    accessorKey: key,
    size: 110,
    enableHiding: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title={title} />,
    cell: ({ row }) => <span className="tabular-nums">{formatUsCalendarDate(String(row.original[key] ?? ''))}</span>,
    meta: { label: title } satisfies DataTableColumnMeta<T>,
  }
}

function moneyColumn<T>(key: keyof T & string, title: string): ColumnDef<T> {
  return {
    accessorKey: key,
    size: 130,
    enableHiding: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title={title} />,
    cell: ({ row }) => fmtMoney(Number(row.original[key] ?? 0)),
    meta: { label: title, numeric: true } satisfies DataTableColumnMeta<T>,
  }
}

/**
 * Clave de una fila de By service: con el índice, al filtrar por tintero una fila abierta pasaba a la siguiente. Lleva
 * el tipo: una WO y una Generic con el mismo Department y Service son dos filas.
 */
function serviceRowId(r: ClosingServiceRow): string {
  return `${r.kind}|${r.department}|${r.service}`
}

/**
 * Los tinteros de las filas del dealer (sin «Without tinter»), para el combo: la lista entera y chica, filtrada acá por
 * el texto del combo (regla searchable-combobox).
 */
function tinterOptions(rows: readonly ClosingServiceRow[]): TtkEmployeeOption[] {
  const byId = new Map<number, TtkEmployeeOption>()
  for (const r of rows) {
    for (const tn of r.tinters) {
      if (tn.idUsuario === null || byId.has(tn.idUsuario)) continue
      byId.set(tn.idUsuario, { id: tn.idUsuario, nombre: tn.name, thumbnailUuid: tn.thumbnailUuid, logoImg: tn.logoImg })
    }
  }
  return [...byId.values()].sort((a, b) => a.nombre.localeCompare(b.nombre))
}

/** Con un tintero elegido: cada servicio con lo de él; los que no hizo, fuera. */
function rowsOfTinter(rows: readonly ClosingServiceRow[], idUsuario: number): ClosingServiceRow[] {
  return rows.flatMap((r) => {
    const tn = r.tinters.find((x) => x.idUsuario === idUsuario)
    return tn ? [{ ...r, vehicles: tn.vehicles, amount: tn.amount, tinters: [] }] : []
  })
}

/**
 * Detalle de un dealer del Monthly Closing (MC §5.4.3) y del Window Tint Closing (tint §5.2): Income, By service,
 * Payroll y Expenses del mes, cada solapa suma la columna de la fila. Precedente: dealers-ranking-dialog.tsx. By
 * service son las filas del dealer de la hoja del Excel; en el tint, solo servicios con «tint» (reunión con Juan 18/11,
 * tema 6) y cada servicio se abre en sus tinteros, con el combo para ver uno solo (plans/plan-wtc-by-service-tinteros).
 */
export function MonthlyClosingDealerDialog({ dealer, onClose, params, knownPayPeriods }: MonthlyClosingDealerDialogProps) {
  const { t } = useTranslation()
  const withoutDealer = dealer?.dealerId === 0
  const [tab, setTab] = React.useState<Tab>('income')
  // By service del tint: el tintero elegido en el combo y el texto con que se busca. Vuelve a cero al cambiar de
  // dealer o de solapa; lo abierto vuelve solo (Radix desmonta la solapa que no se ve).
  const [tinter, setTinter] = React.useState<TtkEmployeeOption | null>(null)
  const [tinterTerm, setTinterTerm] = React.useState('')
  React.useEffect(() => {
    setTab(withoutDealer ? 'payroll' : 'income')
    setTinter(null)
    setTinterTerm('')
  }, [dealer?.dealerId, withoutDealer])
  const changeTab = (next: Tab) => {
    setTab(next)
    setTinter(null)
    setTinterTerm('')
  }

  const detail = useQuery({
    queryKey: ['srs-report', 'monthly-closing-dealer', dealer?.dealerId ?? null, params],
    queryFn: () => fetchMonthlyClosingDealer(dealer!.dealerId, params),
    enabled: dealer != null,
  })
  const tint = params.scope === 'tint'
  // «By pay period» (plans/plan-monthly-closing-quincena): el título dice la quincena o «N pay periods», y Expenses
  // suma la columna «Pay period» (en qué quincena cuenta cada línea).
  const byPayPeriod = Boolean(params.payPeriods)
  const payPeriodList = useClosingPayPeriods(params.scope, byPayPeriod)
  const periodTitle = React.useMemo(() => {
    if (!params.payPeriods) return closingMonthLabel(params.month ?? '')
    if (params.payPeriods.length > 1) return t('monthlyClosing.payPeriodsCount', { count: params.payPeriods.length })
    const first = params.payPeriods[0]
    const one = (payPeriodList.data ?? knownPayPeriods)?.find((p) => p.desde === first)
    return one ? payPeriodLabel(one) : ''
  }, [params.payPeriods, params.month, payPeriodList.data, knownPayPeriods, t])

  const incomeColumns = React.useMemo<ColumnDef<ClosingIncomeLine>[]>(
    () => [
      textColumn<ClosingIncomeLine>('nro', t('monthlyClosing.colInvoice'), 130),
      dateColumn<ClosingIncomeLine>('dateFrom', t('monthlyClosing.colDateFrom')),
      dateColumn<ClosingIncomeLine>('dateTo', t('monthlyClosing.colDateTo')),
      textColumn<ClosingIncomeLine>('department', t('monthlyClosing.colDepartment'), 160),
      textColumn<ClosingIncomeLine>('service', t('monthlyClosing.colService'), 240),
      ...(tint
        ? [
            {
              accessorKey: 'qty',
              size: 70,
              enableHiding: false,
              header: ({ column }) => <DataTableColumnHeader column={column} title={t('monthlyClosing.colQty')} />,
              cell: ({ row }) => row.original.qty.toLocaleString(),
              meta: { label: t('monthlyClosing.colQty'), numeric: true } satisfies DataTableColumnMeta<ClosingIncomeLine>,
            } as ColumnDef<ClosingIncomeLine>,
          ]
        : []),
      moneyColumn<ClosingIncomeLine>('total', t('monthlyClosing.colTotal')),
    ],
    [t, tint],
  )

  // La flecha que abre los tinteros: solo en el tint y sin tintero elegido (con uno elegido no hay nada que abrir).
  const withArrow = tint && tinter === null
  const byServiceColumns = React.useMemo<ColumnDef<ClosingServiceRow>[]>(
    () => [
      textColumn<ClosingServiceRow>('department', t('monthlyClosing.colDepartment'), 160),
      withArrow
        ? {
            accessorKey: 'service',
            size: 280,
            enableHiding: false,
            header: ({ column }) => <DataTableColumnHeader column={column} title={t('monthlyClosing.colService')} />,
            // Como el dealer de Income by Dealer: la flecha y el nombre son un solo botón.
            cell: ({ row }) => {
              if (!row.getCanExpand()) {
                return <span className={cn('block pl-[1.125rem]', MOBILE_WRAP_TEXT)}>{row.original.service}</span>
              }
              const expanded = row.getIsExpanded()
              return (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    row.toggleExpanded()
                  }}
                  aria-expanded={expanded}
                  aria-label={t(expanded ? 'monthlyClosing.hideTinters' : 'monthlyClosing.showTinters', {
                    service: row.original.service,
                  })}
                  className="flex min-w-0 cursor-pointer items-center gap-1 text-left"
                >
                  {expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
                  <span className={MOBILE_WRAP_TEXT}>{row.original.service}</span>
                </button>
              )
            },
            meta: { label: t('monthlyClosing.colService') } satisfies DataTableColumnMeta<ClosingServiceRow>,
          }
        : textColumn<ClosingServiceRow>('service', t('monthlyClosing.colService'), 280),
      {
        accessorKey: 'vehicles',
        size: 90,
        enableHiding: false,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('monthlyClosing.colVehicles')} />,
        // null = sin vehículos (TTK, ponchadas y Generic en Monthly Closing: D4, D5b).
        cell: ({ row }) => (row.original.vehicles === null ? '—' : row.original.vehicles.toLocaleString()),
        meta: { label: t('monthlyClosing.colVehicles'), numeric: true } satisfies DataTableColumnMeta<ClosingServiceRow>,
      },
      moneyColumn<ClosingServiceRow>('amount', t('monthlyClosing.colAmount')),
    ],
    [t, withArrow],
  )

  const payrollColumns = React.useMemo<ColumnDef<ClosingPayrollLine>[]>(
    () => [
      {
        id: 'period',
        accessorFn: (r) => r.periodDesde,
        size: 190,
        enableHiding: false,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('monthlyClosing.colPayPeriod')} />,
        cell: ({ row }) => (
          <span className="tabular-nums">
            {formatUsCalendarDate(row.original.periodDesde)} – {formatUsCalendarDate(row.original.periodHasta)}
          </span>
        ),
        meta: { label: t('monthlyClosing.colPayPeriod') } satisfies DataTableColumnMeta<ClosingPayrollLine>,
      },
      textColumn<ClosingPayrollLine>('employee', t('monthlyClosing.colEmployee'), 240),
      textColumn<ClosingPayrollLine>('position', t('monthlyClosing.colPosition'), 160),
      moneyColumn<ClosingPayrollLine>('amount', t('monthlyClosing.colAmount')),
    ],
    [t],
  )

  const expenseColumns = React.useMemo<ColumnDef<ClosingExpenseLine>[]>(
    () => [
      ...(byPayPeriod
        ? [
            {
              id: 'period',
              accessorFn: (r) => r.periodDesde ?? '',
              size: 190,
              enableHiding: false,
              header: ({ column }) => <DataTableColumnHeader column={column} title={t('monthlyClosing.colPayPeriod')} />,
              cell: ({ row }) =>
                row.original.periodDesde && row.original.periodHasta ? (
                  <span className="tabular-nums">
                    {payPeriodLabel({ desde: row.original.periodDesde, hasta: row.original.periodHasta })}
                  </span>
                ) : null,
              meta: { label: t('monthlyClosing.colPayPeriod') } satisfies DataTableColumnMeta<ClosingExpenseLine>,
            } as ColumnDef<ClosingExpenseLine>,
          ]
        : []),
      dateColumn<ClosingExpenseLine>('date', t('monthlyClosing.colDate')),
      textColumn<ClosingExpenseLine>('vendor', t('monthlyClosing.colVendor'), 200),
      textColumn<ClosingExpenseLine>('category', t('monthlyClosing.colCategory'), 160),
      moneyColumn<ClosingExpenseLine>('amount', t('monthlyClosing.colAmount')),
      textColumn<ClosingExpenseLine>('notes', t('monthlyClosing.colNotes'), 240),
    ],
    [t, byPayPeriod],
  )

  const data = detail.data
  const totalBar = (amount: number) => (
    <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-sm font-semibold">
      <span>{t('monthlyClosing.total')}</span>
      <span className="tabular-nums">{fmtMoney(amount)}</span>
    </div>
  )
  const empty = (key: 'emptyIncome' | 'emptyByService' | 'emptyPayroll' | 'emptyExpenses') => (
    <p className="py-8 text-center text-sm text-muted-foreground">
      {t(byPayPeriod ? `monthlyClosing.${key}PayPeriods` : `monthlyClosing.${key}`)}
    </p>
  )
  const allServices = React.useMemo(() => data?.byService ?? [], [data])
  const tinters = React.useMemo(() => (tint ? tinterOptions(allServices) : []), [tint, allServices])
  const tintersShown = React.useMemo(() => {
    const term = tinterTerm.trim().toLowerCase()
    return term ? tinters.filter((x) => x.nombre.toLowerCase().includes(term)) : tinters
  }, [tinters, tinterTerm])
  const byService = React.useMemo(
    () => (tinter ? rowsOfTinter(allServices, tinter.id) : allServices),
    [allServices, tinter],
  )
  const incomeRows = data?.income ?? []
  const tableProps = {
    isLoading: detail.isFetching,
    defaultPageSize: DATA_TABLE_PAGE_SIZE_ALL,
    includeAllPageSize: true,
    tableScrollHeight: '50vh',
    enableGlobalFilter: false,
    enableViewOptions: false,
  } as const

  return (
    <Dialog open={dealer != null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-4 overflow-y-auto sm:max-w-[min(96vw,64rem)]">
        <DialogHeader className="pr-8">
          <DialogTitle className="break-words">
            {dealer ? `${withoutDealer ? t('monthlyClosing.withoutDealer') : dealer.dealer} — ${periodTitle}` : ''}
          </DialogTitle>
          <DialogDescription>{tint ? t('monthlyClosing.tintTitle') : t('monthlyClosing.title')}</DialogDescription>
        </DialogHeader>

        {detail.isError ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {detail.error instanceof Error ? detail.error.message : t('common.failedToLoad')}
          </div>
        ) : null}

        <Tabs value={tab} onValueChange={(v) => changeTab(v as Tab)} className="min-w-0 gap-4">
          <TabsList className="flex h-auto w-full flex-wrap sm:w-fit">
            {!withoutDealer ? (
              <TabsTrigger value="income" className="cursor-pointer">
                {t('monthlyClosing.tabIncome')}
              </TabsTrigger>
            ) : null}
            {!withoutDealer ? (
              <TabsTrigger value="byService" className="cursor-pointer">
                {t('monthlyClosing.tabByService')}
              </TabsTrigger>
            ) : null}
            <TabsTrigger value="payroll" className="cursor-pointer">
              {t('monthlyClosing.tabPayroll')}
            </TabsTrigger>
            {!withoutDealer ? (
              <TabsTrigger value="expenses" className="cursor-pointer">
                {t('monthlyClosing.tabExpenses')}
              </TabsTrigger>
            ) : null}
          </TabsList>

          {!withoutDealer ? (
            <TabsContent value="income" className="min-w-0">
              <DataTable<ClosingIncomeLine>
                tableId={CLOSING_DETAIL_TABLE_IDS.income}
                columns={incomeColumns}
                data={incomeRows}
                getRowId={(_, i) => String(i)}
                emptyState={empty('emptyIncome')}
                footer={data && data.income.length > 0 ? totalBar(sumCents(data.income.map((l) => l.total))) : undefined}
                {...tableProps}
              />
            </TabsContent>
          ) : null}
          {!withoutDealer ? (
            <TabsContent value="byService" className="min-w-0">
              <DataTable<ClosingServiceRow>
                tableId={CLOSING_DETAIL_TABLE_IDS.byService}
                columns={byServiceColumns}
                data={byService}
                getRowId={serviceRowId}
                emptyState={empty('emptyByService')}
                // Con el detalle cargado, también sin filas: el Total $0.00 confirma el Income de la fila.
                footer={data ? totalBar(sumCents(byService.map((r) => r.amount))) : undefined}
                // Con un tintero elegido no se pasa: la tabla dibuja el desglose de lo que figura abierto, y se
                // acuerda de lo abierto (por getRowId) para volver a mostrarlo con la X (§5.2 del plan).
                renderSubComponent={
                  withArrow ? (row) => <ClosingServiceTinters row={row.original} wrap={MOBILE_WRAP_TEXT} /> : undefined
                }
                getRowCanExpand={withArrow ? (row) => row.original.tinters.length > 0 : undefined}
                subComponentLayout="full"
                recordsCountNote={tinter ? t('monthlyClosing.onlyEmployee', { employee: tinter.nombre }) : undefined}
                toolbarLeading={
                  tint ? (
                    <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3">
                      <EmployeeCombobox
                        value={tinter}
                        onChange={(v) => {
                          setTinter(v)
                          setTinterTerm('')
                        }}
                        searchTerm={tinterTerm}
                        onSearchTermChange={setTinterTerm}
                        employees={tintersShown}
                        // Sin tinteros en el mes (solo Generic con «tint»), el combo no tiene a quién ofrecer.
                        disabled={!data || tinters.length === 0}
                        placeholder={t('monthlyClosing.employeeFilter')}
                        minSearchChars={0}
                        compact
                        className="w-full sm:w-56"
                      />
                      {tinter === null ? (
                        <span className="text-xs text-muted-foreground">{t('monthlyClosing.byServiceHint')}</span>
                      ) : null}
                    </div>
                  ) : undefined
                }
                {...tableProps}
              />
            </TabsContent>
          ) : null}
          <TabsContent value="payroll" className="min-w-0">
            <DataTable<ClosingPayrollLine>
              tableId={CLOSING_DETAIL_TABLE_IDS.payroll}
              columns={payrollColumns}
              data={data?.payroll ?? []}
              getRowId={(_, i) => String(i)}
              emptyState={empty('emptyPayroll')}
              footer={data && data.payroll.length > 0 ? totalBar(sumCents(data.payroll.map((l) => l.amount))) : undefined}
              {...tableProps}
            />
          </TabsContent>
          {!withoutDealer ? (
            <TabsContent value="expenses" className="min-w-0">
              <DataTable<ClosingExpenseLine>
                tableId={CLOSING_DETAIL_TABLE_IDS.expenses}
                columns={expenseColumns}
                data={data?.expenses ?? []}
                getRowId={(_, i) => String(i)}
                emptyState={empty('emptyExpenses')}
                footer={
                  data && data.expenses.length > 0 ? totalBar(sumCents(data.expenses.map((l) => l.amount))) : undefined
                }
                {...tableProps}
              />
            </TabsContent>
          ) : null}
        </Tabs>

        <DialogFooter>
          <Button type="button" variant="outline" className="cursor-pointer" onClick={onClose}>
            <X />
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
