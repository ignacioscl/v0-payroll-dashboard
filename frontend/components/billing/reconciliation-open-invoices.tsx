'use client'

import * as React from 'react'
import type { ColumnDef, Row } from '@tanstack/react-table'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ChevronDown, ChevronRight, CheckSquare, FileSearch, Info, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { WoNumberFilter } from '@/components/billing/wo-number-filter'
import { DataTable, type DataTableColumnMeta } from '@/components/shared/data-table'
import { LockableSwitchRow } from '@/components/shared/lockable-switch-row'
import { SearchInput } from '@/components/shared/search-input'
import { StateBlock } from '@/components/shared/state-block'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { RECON_LINES_KEY, useOpenInvoiceLines, useOpenInvoices } from '@/hooks/use-reconciliations'
import { woUsDate } from '@/lib/billing/wo-to-be-billed-format'
import { useDebouncedValue } from '@/lib/hooks/use-debounced-value'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import {
  fetchOpenInvoiceLines,
  fetchOpenInvoices,
  RECON_ITEMS_MAX,
  type CheckItemRef,
  type OpenInvoiceLine,
  type OpenInvoiceRow,
} from '@/lib/srs-reconciliations-api'
import { cn } from '@/lib/utils'

/** Un cambio del cheque: lo que entra y lo que sale, con las claves de las casillas que quedan girando. */
export type ItemsChange = {
  add?: CheckItemRef[]
  remove?: number[]
  keys: string[]
  /**
   * Arma el pedido antes de mandarlo (plans/plan-wo-not-invoiced-y-bug-buscador-recurring, C1): pasar a líneas una invoice
   * entera con el buscador puesto lee primero todas sus líneas. Las `keys` quedan pendientes desde el clic, durante la
   * lectura y la escritura, como una sola operación (Complete espera). `null` = no se manda nada.
   */
  build?: () => Promise<{ add?: CheckItemRef[]; remove?: number[]; keys?: string[] } | null>
}

export const invoiceKey = (idStatement: number) => `s:${idStatement}`
export const lineKey = (idStatementInvRel: number) => `l:${idStatementInvRel}`

const SEARCH_DEBOUNCE_MS = 350

function typeLabel(type: number, t: (k: string) => string): string {
  if (type === 5) return t('reconciliations.open.types.ttk')
  if (type === 6) return t('reconciliations.open.types.generic')
  if (type === 1) return t('reconciliations.open.types.individual')
  return t('reconciliations.open.types.wo')
}

/**
 * «Open invoices» del cheque (plans/plan-reconciliations-v0, §2 filas 9 a 13): las invoices del dealer con algo sin
 * cobrar, el buscador común (Invoice #, VIN / Stock #, PO / RO) y el filtro de varias WO de Invoices. Cada tilde graba
 * al instante (`onChange`, un pedido y una transacción); la casilla queda girando hasta que contesta.
 * - La invoice entera se tilda con su casilla; con una línea ya cobrada, o con WO / Stock / PO / RO buscados, la casilla
 *   se apaga y se tildan líneas (▸), como legacy.
 * - TTK y Generic con ponchadas, solo enteras (P10).
 */
export function ReconciliationOpenInvoices({
  idDealer,
  idBilling,
  readOnly,
  pending,
  rowErrors,
  onChange,
  onCountChange,
  dateFrom = null,
  dateTo = null,
  startHint = null,
}: {
  idDealer: number
  /** El cheque cargado; sin cheque las invoices se ven pero no se tildan (mock v2 §1). */
  idBilling: number | null
  readOnly: boolean
  /** Las casillas con un pedido en curso. */
  pending: ReadonlySet<string>
  /** El motivo de cada ítem que el servidor no grabó (D6), por clave de casilla. */
  rowErrors: ReadonlyMap<string, string>
  onChange: (change: ItemsChange) => Promise<boolean>
  /** Cuántas invoices abiertas hay con el filtro (la solapa lo muestra). */
  onCountChange?: (count: number | null) => void
  /** El rango de la barra de arriba: el período de la invoice cae adentro (plan v7). */
  dateFrom?: string | null
  dateTo?: string | null
  /** Sin cheque: qué hacer para poder tildar. */
  startHint?: string | null
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [wos, setWos] = React.useState<string[]>([])
  const [qInput, setQInput] = React.useState('')
  const q = useDebouncedValue(qInput, SEARCH_DEBOUNCE_MS)
  // «Hide $0 invoices» (plan ocultar-invoices-en-cero): prendido al entrar. Con búsqueda o WO queda trabado y apagado,
  // como en Invoices, así una WO de $0 que se busca nunca falta. El componente sigue montado al cambiar de dealer
  // (`reconciliation-workspace.tsx`, sin `key`): **cada** cambio de dealer lo vuelve a prender, también al volver a uno
  // donde se había apagado (code review G1). Se ajusta durante el render, como pide React para un estado que depende de
  // una prop, sin `useEffect`.
  const [hideZero, setHideZero] = React.useState(true)
  const [hideZeroDealer, setHideZeroDealer] = React.useState(idDealer)
  if (hideZeroDealer !== idDealer) {
    setHideZeroDealer(idDealer)
    setHideZero(true)
  }
  const searchLock = q.trim() !== '' || wos.length > 0
  const includeZero = searchLock || !hideZero
  const params = React.useMemo(
    () => ({ idDealer, idBilling, q, wos, dateFrom, dateTo, includeZero }),
    [idDealer, idBilling, q, wos, dateFrom, dateTo, includeZero],
  )
  const query = useOpenInvoices(params)
  const rows = React.useMemo(() => query.data?.pages.flatMap((p) => p.results) ?? [], [query.data])
  const count = query.data?.pages[0]?.count ?? 0
  const missing = query.data?.pages[0]?.missingWos ?? []
  const disabled = readOnly || idBilling == null
  const loadedCount = query.data ? count : null
  React.useEffect(() => {
    onCountChange?.(loadedCount)
  }, [loadedCount, onCountChange])
  const lineParams = React.useMemo(() => ({ idDealer, idBilling, q, wos }), [idDealer, idBilling, q, wos])

  // Entera solo si no tiene líneas cobradas (tampoco en este cheque), no se buscó por WO y no está ya entera en el cheque.
  const canTickWhole = (r: OpenInvoiceRow) => !r.hasPaidLines && !r.linesOnly && r.inThisCheck !== 'whole'

  /**
   * Lo que «Select all shown» toma de una fila (review de código R6): la invoice entera si se puede; si no, sus líneas
   * abiertas cuando va por líneas (búsqueda por WO o líneas ya cobradas). Una invoice que ya está entera en el cheque o
   * que va solo entera y no se puede tildar no aporta nada. El número del botón y el pedido usan esta misma regla.
   * Con «Hide $0 invoices» en uso, una invoice de $0 que sigue en la lista porque ya está en el cheque no aporta nada:
   * está solo para poder sacar lo cargado (review 1 G3 del plan ocultar-invoices-en-cero).
   */
  const shownPart = (r: OpenInvoiceRow): 'whole' | 'lines' | null =>
    !includeZero && r.total === 0
      ? null
      : canTickWhole(r)
      ? 'whole'
      : !r.wholeOnly && r.inThisCheck !== 'whole' && (r.linesOnly || r.hasPaidLines)
        ? 'lines'
        : null

  /** «Select all shown»: las invoices enteras que se pueden y, en las que van por líneas, sus líneas abiertas. */
  const selectAllShown = async () => {
    const add: CheckItemRef[] = []
    const keys: string[] = []
    for (const r of rows) {
      const part = shownPart(r)
      if (part === 'whole') {
        add.push({ idStatement: r.idStatement })
        keys.push(invoiceKey(r.idStatement))
        continue
      }
      if (part !== 'lines') continue
      const lines = await queryClient.fetchQuery({
        queryKey: [RECON_LINES_KEY, r.idStatement, lineParams],
        queryFn: () => fetchOpenInvoiceLines(r.idStatement, lineParams),
      })
      for (const l of lines.results) {
        if (l.state !== 'open') continue
        add.push({ idStatementInvRel: l.idStatementInvRel })
        keys.push(lineKey(l.idStatementInvRel))
      }
    }
    if (!add.length) return
    if (add.length > RECON_ITEMS_MAX) {
      toast.error(t('reconciliations.errors.tooMany', { max: RECON_ITEMS_MAX }))
      return
    }
    await onChange({ add, keys })
  }
  const shownSelectable = rows.filter((r) => shownPart(r) != null).length

  // Destildar algo que ya está en el cheque lo devuelve a impaga al momento, sin cartel, como legacy (pedido de Alex,
  // Auto Wax, 02/12/2026; decisión de Ignacio del 18/12: plans/plan-wo-not-invoiced-y-bug-buscador-recurring, C1 y D6).
  // El tacho y «Remove selected» de «In this check» siguen pidiendo confirmación.
  // La casilla del encabezado llama a la versión al día de «Select all shown» sin rehacer las columnas.
  const selectAllRef = React.useRef(selectAllShown)
  React.useEffect(() => {
    selectAllRef.current = selectAllShown
  })
  const allShownInCheck = rows.length > 0 && rows.every((r) => r.inThisCheck === 'whole')
  const someShownInCheck = rows.some((r) => r.inThisCheck != null)

  const columns = React.useMemo<ColumnDef<OpenInvoiceRow>[]>(() => {
    const money = (id: 'total' | 'alreadyPaid' | 'open', label: string): ColumnDef<OpenInvoiceRow> => ({
      id,
      accessorFn: (r) => r[id],
      header: label,
      enableSorting: false,
      size: 105,
      cell: ({ row }) =>
        id === 'alreadyPaid' && row.original.alreadyPaid === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className={cn('tabular-nums', id === 'open' && 'font-medium')}>{fmtMoney(row.original[id])}</span>
        ),
      meta: {
        label,
        numeric: true,
      } satisfies DataTableColumnMeta<OpenInvoiceRow>,
    })
    return [
      {
        id: 'select',
        size: 40,
        minSize: 40,
        maxSize: 44,
        enableSorting: false,
        enableHiding: false,
        // La casilla del encabezado es «Select all shown» (mock v2 §2).
        header: () => (
          <Checkbox
            checked={allShownInCheck ? true : someShownInCheck ? 'indeterminate' : false}
            disabled={disabled || shownSelectable === 0}
            onCheckedChange={() => void selectAllRef.current()}
            aria-label={t('reconciliations.modal.selectAllShown', {
              n: shownSelectable,
            })}
          />
        ),
        cell: ({ row }) => {
          const r = row.original
          const key = invoiceKey(r.idStatement)
          if (pending.has(key))
            return (
              <Loader2
                className="size-4 animate-spin text-muted-foreground"
                aria-label={t('reconciliations.modal.saving')}
              />
            )
          const wholeInCheck = r.inThisCheck === 'whole' && r.idBillingWoRel != null
          const blocked = !canTickWhole(r) && !wholeInCheck
          const hint = wholeInCheck
            ? null
            : r.linesOnly
              ? t('reconciliations.open.linesOnlyHint')
              : r.hasPaidLines
                ? t('reconciliations.open.hasPaidLinesHint')
                : null
          const box = (
            <Checkbox
              checked={wholeInCheck ? true : r.hasPaidLines ? 'indeterminate' : false}
              disabled={disabled || blocked}
              onCheckedChange={() => {
                // Tildada (ya en el cheque): destildarla la quita, como el tacho de «In this check».
                if (wholeInCheck)
                  void onChange({
                    remove: [r.idBillingWoRel as number],
                    keys: [key],
                  })
                else
                  void onChange({
                    add: [{ idStatement: r.idStatement }],
                    keys: [key],
                  })
              }}
              aria-label={t('reconciliations.open.selectInvoice', {
                x: r.invoiceNumber,
              })}
              onClick={(e) => e.stopPropagation()}
            />
          )
          return hint ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex" tabIndex={0}>
                  {box}
                </span>
              </TooltipTrigger>
              <TooltipContent>{hint}</TooltipContent>
            </Tooltip>
          ) : (
            box
          )
        },
        meta: {
          label: t('reconciliations.items.selectRow'),
          headerClassName: 'w-[40px] px-2',
          cellClassName: 'px-2',
        } satisfies DataTableColumnMeta<OpenInvoiceRow>,
      },
      {
        id: 'expand',
        size: 36,
        minSize: 36,
        maxSize: 40,
        enableSorting: false,
        enableHiding: false,
        header: () => null,
        cell: ({ row }) =>
          row.getCanExpand() ? (
            <button
              type="button"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              aria-label={row.getIsExpanded() ? t('reconciliations.open.collapse') : t('reconciliations.open.expand')}
              aria-expanded={row.getIsExpanded()}
              onClick={(e) => {
                e.stopPropagation()
                row.toggleExpanded()
              }}
            >
              {row.getIsExpanded() ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
            </button>
          ) : null,
        meta: {
          label: t('reconciliations.open.expand'),
          headerClassName: 'w-[36px] px-1',
          cellClassName: 'px-1',
        } satisfies DataTableColumnMeta<OpenInvoiceRow>,
      },
      {
        id: 'invoice',
        accessorFn: (r) => r.invoiceNumber,
        header: t('reconciliations.open.invoice'),
        enableSorting: false,
        size: 130,
        minSize: 120,
        cell: ({ row }) => {
          const r = row.original
          const err = rowErrors.get(invoiceKey(r.idStatement))
          return (
            <div className="min-w-0">
              <span className="font-medium tabular-nums">{r.invoiceNumber}</span>
              {r.wholeOnly ? (
                <span className="block text-[11px] text-muted-foreground">
                  {t('reconciliations.open.wholeOnlyHint')}
                </span>
              ) : null}
              {err ? (
                <span className="block whitespace-normal text-[11px] font-medium text-destructive">{err}</span>
              ) : null}
            </div>
          )
        },
        meta: {
          label: t('reconciliations.open.invoice'),
        } satisfies DataTableColumnMeta<OpenInvoiceRow>,
      },
      {
        id: 'type',
        accessorFn: (r) => r.statementType,
        header: t('reconciliations.open.type'),
        enableSorting: false,
        size: 90,
        cell: ({ row }) => typeLabel(row.original.statementType, t),
        meta: {
          label: t('reconciliations.open.type'),
        } satisfies DataTableColumnMeta<OpenInvoiceRow>,
      },
      {
        id: 'dateFrom',
        accessorFn: (r) => r.dateFrom ?? '',
        header: t('reconciliations.open.dateFrom'),
        enableSorting: false,
        size: 95,
        cell: ({ row }) => <span className="tabular-nums">{woUsDate(row.original.dateFrom)}</span>,
        meta: {
          label: t('reconciliations.open.dateFrom'),
        } satisfies DataTableColumnMeta<OpenInvoiceRow>,
      },
      {
        id: 'dateTo',
        accessorFn: (r) => r.dateTo ?? '',
        header: t('reconciliations.open.dateTo'),
        enableSorting: false,
        size: 95,
        cell: ({ row }) => <span className="tabular-nums">{woUsDate(row.original.dateTo)}</span>,
        meta: {
          label: t('reconciliations.open.dateTo'),
        } satisfies DataTableColumnMeta<OpenInvoiceRow>,
      },
      money('total', t('reconciliations.open.total')),
      money('alreadyPaid', t('reconciliations.open.alreadyPaid')),
      money('open', t('reconciliations.open.open')),
    ]
  }, [t, pending, rowErrors, disabled, onChange, allShownInCheck, someShownInCheck, shownSelectable])

  const getRowClassName = React.useCallback(
    (r: OpenInvoiceRow) =>
      rowErrors.has(invoiceKey(r.idStatement)) ? 'bg-destructive/5 [--dt-row-bg:hsl(var(--card))]' : undefined,
    [rowErrors],
  )

  const renderSub = React.useCallback(
    (row: Row<OpenInvoiceRow>) => (
      <OpenInvoiceLines
        invoice={row.original}
        params={lineParams}
        disabled={disabled}
        pending={pending}
        rowErrors={rowErrors}
        onChange={onChange}
        blockAdd={!includeZero && row.original.total === 0}
      />
    ),
    [lineParams, disabled, pending, rowErrors, onChange, includeZero],
  )

  // El buscador, el filtro de varias WO (el de Invoices) y «Select all shown» van en la barra de la tabla común, dentro de
  // su tarjeta: ningún campo queda suelto sobre el fondo (regla `filtros-dentro-de-una-tarjeta`, 29/11/2026).
  const toolbar = (
    <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-start">
      <SearchInput
        value={qInput}
        onValueChange={setQInput}
        placeholder={t('reconciliations.modal.searchPlaceholder')}
        aria-label={t('reconciliations.modal.searchPlaceholder')}
        className="w-full sm:w-80"
        inputClassName="h-8 pl-8 text-xs"
        iconClassName="left-2.5 h-3.5 w-3.5"
        maxLength={64}
      />
      <div className="w-full sm:w-56">
        <WoNumberFilter
          value={wos}
          onChange={setWos}
          idPrefix="recon-wo-filter"
          // Entra solo una WO con líneas abiertas (o en el cheque cargado) para el dealer y las fechas de arriba: la
          // misma regla que el aviso de WO que faltan (`missingWos`), preguntada por esa WO sola.
          validate={async (wo) => {
            // Con WO no se ocultan las de $0: `includeZero` da lo mismo y se manda para que el tipo no falte.
            const r = await fetchOpenInvoices({ idDealer, idBilling, q: '', wos: [wo], dateFrom, dateTo, includeZero: true }, 1, 1)
            return r.missingWos.length ? t('reconciliations.modal.woNotOpen', { wo }) : null
          }}
        />
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 gap-1.5"
        disabled={disabled || shownSelectable === 0}
        onClick={() => void selectAllShown()}
      >
        <CheckSquare className="size-3.5" />
        {t('reconciliations.modal.selectAllShown', { n: shownSelectable })}
      </Button>
      {/* El switch de Invoices, el mismo componente y el mismo nombre. */}
      <div className="flex h-8 items-center">
        <LockableSwitchRow
          id="recon-hide-zero"
          checked={searchLock ? false : hideZero}
          onCheckedChange={setHideZero}
          locked={searchLock}
          label={t('invoices.hideZeroInvoices')}
          tooltip={searchLock ? t('reconciliations.open.hideZeroLockHint') : t('invoices.hideZeroInvoices')}
        />
      </div>
    </div>
  )

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* Los avisos, con el `Alert` común. */}
      {startHint ? (
        <Alert role="status">
          <Info />
          <AlertDescription>{startHint}</AlertDescription>
        </Alert>
      ) : null}
      {missing.length ? (
        <Alert role="status">
          <AlertTriangle />
          <AlertDescription className="break-words">
            {missing.length === 1
              ? t('reconciliations.modal.missingWosOne', {
                  list: missing.join(', '),
                })
              : t('reconciliations.modal.missingWos', {
                  n: missing.length,
                  list: missing.join(', '),
                })}
          </AlertDescription>
        </Alert>
      ) : null}
      {
        <DataTable<OpenInvoiceRow>
          tableId="billing-reconciliation-open-v1"
          columns={columns}
          data={rows}
          getRowId={(r) => String(r.idStatement)}
          isLoading={query.isFetching && rows.length === 0}
          emptyState={<StateBlock icon={<FileSearch className="h-6 w-6" />} title={t('reconciliations.open.empty')} />}
          enableGlobalFilter={false}
          recordsCount={count}
          recordsCountLabel={t('reconciliations.open.recordsLabel')}
          toolbarLeading={toolbar}
          renderSubComponent={renderSub}
          getRowCanExpand={(row) => !row.original.wholeOnly}
          subComponentLayout="full"
          getRowClassName={getRowClassName}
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
          tableScrollHeight="calc(100dvh - 22rem)"
          flexColumnId="invoice"
          density="compact"
        />
      }
    </div>
  )
}

/** Las líneas de una invoice abierta, con su estado: abierta, en este cheque o cobrada en otro (con su Check #). */
function OpenInvoiceLines({
  invoice,
  params,
  disabled,
  pending,
  rowErrors,
  onChange,
  blockAdd = false,
}: {
  invoice: OpenInvoiceRow
  params: {
    idDealer: number
    idBilling: number | null
    q: string
    wos: string[]
  }
  disabled: boolean
  pending: ReadonlySet<string>
  rowErrors: ReadonlyMap<string, string>
  onChange: (change: ItemsChange) => Promise<boolean>
  /**
   * Invoice de $0 con «Hide $0 invoices» en uso: sigue en la lista solo porque ya está en el cheque. Se puede sacar lo
   * cargado, pero no agregar líneas (review 2 G1 del plan ocultar-invoices-en-cero).
   */
  blockAdd?: boolean
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useOpenInvoiceLines(invoice.idStatement, params)
  const lines = React.useMemo(() => query.data?.results ?? [], [query.data])
  const openLines = lines.filter((l) => l.state === 'open')
  // Mientras la invoice está pendiente (p. ej. pasándose a líneas), ninguna de sus casillas se toca: dos conversiones con
  // la misma invoice entera chocarían (review 3 de GPT, M1).
  const invoicePending = pending.has(invoiceKey(invoice.idStatement))

  const toggle = React.useCallback(
    (l: OpenInvoiceLine) => {
      const key = lineKey(l.idStatementInvRel)
      if (l.state === 'this_check' && l.idBillingWoRel != null) void onChange({ remove: [l.idBillingWoRel], keys: [key] })
      else if (l.state === 'this_check' && invoice.inThisCheck === 'whole' && invoice.idBillingWoRel != null) {
        // La invoice está entera en el cheque: sacar una línea es pasarla a líneas. La entera sale y entran las demás,
        // en un solo pedido (D20, review de código R6): si algo falla, no queda nada a medias. Las demás son **todas** las
        // de la invoice, no solo las que deja ver el buscador (review 1 de GPT, G1): con filtros se leen sin filtros.
        const idBillingWoRel = invoice.idBillingWoRel
        const filtered = params.q.trim() !== '' || params.wos.length > 0
        const restOf = (all: OpenInvoiceLine[]) =>
          all.filter((x) => x.idStatementInvRel !== l.idStatementInvRel && x.state === 'this_check')
        void onChange({
          keys: [key, invoiceKey(invoice.idStatement)],
          build: async () => {
            let all = lines
            if (filtered) {
              const unfiltered = { ...params, q: '', wos: [] as string[] }
              // Siempre al servidor (`staleTime: 0`): el pedido se arma con las líneas de ahora, no con una copia guardada.
              const res = await queryClient.fetchQuery({
                queryKey: [RECON_LINES_KEY, invoice.idStatement, unfiltered],
                queryFn: () => fetchOpenInvoiceLines(invoice.idStatement, unfiltered),
                staleTime: 0,
              })
              all = res.results
            }
            const rest = restOf(all)
            return {
              remove: [idBillingWoRel],
              add: rest.map((x) => ({ idStatementInvRel: x.idStatementInvRel })),
              keys: rest.map((x) => lineKey(x.idStatementInvRel)),
            }
          },
        })
      } else if (l.state === 'open' && !blockAdd)
        void onChange({
          add: [{ idStatementInvRel: l.idStatementInvRel }],
          keys: [key],
        })
    },
    [onChange, invoice, lines, blockAdd, params, queryClient],
  )

  const columns = React.useMemo<ColumnDef<OpenInvoiceLine>[]>(
    () => [
      {
        id: 'select',
        size: 40,
        enableSorting: false,
        enableHiding: false,
        header: () => null,
        cell: ({ row }) => {
          const l = row.original
          const key = lineKey(l.idStatementInvRel)
          if (pending.has(key)) return <Loader2 className="size-4 animate-spin text-muted-foreground" />
          return (
            <Checkbox
              checked={l.state !== 'open'}
              disabled={disabled || invoicePending || l.state === 'other_check' || (blockAdd && l.state === 'open')}
              onCheckedChange={() => toggle(l)}
              aria-label={t('reconciliations.open.selectLine', {
                w: l.woNumber ?? '',
              })}
              onClick={(e) => e.stopPropagation()}
            />
          )
        },
        meta: {
          label: t('reconciliations.items.selectRow'),
          headerClassName: 'w-[40px] px-2',
          cellClassName: 'px-2',
        } satisfies DataTableColumnMeta<OpenInvoiceLine>,
      },
      {
        id: 'wo',
        accessorFn: (l) => l.woNumber ?? '',
        header: t('reconciliations.open.wo'),
        enableSorting: false,
        size: 100,
        cell: ({ row }) => {
          const err = rowErrors.get(lineKey(row.original.idStatementInvRel))
          return (
            <div className="min-w-0">
              <span className="tabular-nums">{row.original.woNumber ?? '—'}</span>
              {err ? (
                <span className="block whitespace-normal text-[11px] font-medium text-destructive">{err}</span>
              ) : null}
            </div>
          )
        },
        meta: {
          label: t('reconciliations.open.wo'),
        } satisfies DataTableColumnMeta<OpenInvoiceLine>,
      },
      {
        id: 'vin',
        accessorFn: (l) => l.vin ?? '',
        header: t('reconciliations.open.vin'),
        enableSorting: false,
        size: 170,
        cell: ({ row }) => (
          <span className="block whitespace-normal break-words">
            {[row.original.vin, row.original.stockNumber].filter(Boolean).join(' · ') || '—'}
          </span>
        ),
        meta: {
          label: t('reconciliations.open.vin'),
        } satisfies DataTableColumnMeta<OpenInvoiceLine>,
      },
      {
        id: 'department',
        accessorFn: (l) => l.department ?? '',
        header: t('reconciliations.open.department'),
        enableSorting: false,
        size: 130,
        cell: ({ row }) => (
          <span className="block whitespace-normal break-words">{row.original.department ?? '—'}</span>
        ),
        meta: {
          label: t('reconciliations.open.department'),
        } satisfies DataTableColumnMeta<OpenInvoiceLine>,
      },
      {
        id: 'service',
        accessorFn: (l) => l.service ?? '',
        header: t('reconciliations.open.service'),
        enableSorting: false,
        size: 180,
        cell: ({ row }) => {
          const l = row.original
          return (
            <div className="min-w-0">
              <span className="block whitespace-normal break-words">{l.service ?? '—'}</span>
              {l.state === 'this_check' ? (
                <span className="text-[11px] font-medium text-emerald-700">
                  {t('reconciliations.open.inThisCheck')}
                </span>
              ) : l.state === 'other_check' ? (
                <span className="text-[11px] text-muted-foreground">
                  {t('reconciliations.open.paidInCheck', {
                    n: l.checkNumber ?? '—',
                  })}
                </span>
              ) : null}
            </div>
          )
        },
        meta: {
          label: t('reconciliations.open.service'),
        } satisfies DataTableColumnMeta<OpenInvoiceLine>,
      },
      {
        id: 'amount',
        accessorFn: (l) => l.amount,
        header: t('reconciliations.open.amount'),
        enableSorting: false,
        size: 100,
        cell: ({ row }) => <span className="tabular-nums">{fmtMoney(row.original.amount)}</span>,
        meta: {
          label: t('reconciliations.open.amount'),
          numeric: true,
        } satisfies DataTableColumnMeta<OpenInvoiceLine>,
      },
    ],
    [t, pending, rowErrors, disabled, toggle, blockAdd],
  )

  return (
    <div className="flex min-w-0 flex-col gap-2 bg-muted/30 p-2">
      {!disabled && !blockAdd && openLines.length > 1 ? (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            onClick={() =>
              void onChange({
                add: openLines.map((l) => ({
                  idStatementInvRel: l.idStatementInvRel,
                })),
                keys: openLines.map((l) => lineKey(l.idStatementInvRel)),
              })
            }
          >
            <CheckSquare className="size-3.5" />
            {t('reconciliations.modal.selectAllLines')}
          </Button>
        </div>
      ) : null}
      <DataTable<OpenInvoiceLine>
        tableId="billing-reconciliation-lines-v1"
        columns={columns}
        data={lines}
        getRowId={(l) => String(l.idStatementInvRel)}
        isLoading={query.isFetching && lines.length === 0}
        emptyState={<StateBlock icon={<FileSearch className="h-6 w-6" />} title={t('reconciliations.open.noLines')} />}
        enableGlobalFilter={false}
        enableViewOptions={false}
        enableColumnResizing={false}
        flexColumnId="service"
        density="compact"
      />
    </div>
  )
}
