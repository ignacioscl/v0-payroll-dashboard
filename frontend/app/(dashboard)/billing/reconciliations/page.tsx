'use client'

import * as React from 'react'
import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { Banknote, Pause, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { reconciliationErrorText } from '@/components/billing/reconciliation-errors'
import {
  INITIAL_RECON_FILTERS,
  ReconciliationFilters,
  type ReconciliationFilterState,
} from '@/components/billing/reconciliation-filters'
import { ReconciliationListTable } from '@/components/billing/reconciliation-list-table'
import { ReconciliationWorkspace, type WorkspaceTab } from '@/components/billing/reconciliation-workspace'
import { SUMMARY_GRID_CLASS, StatCell } from '@/components/billing/invoice-summary-strip'
import { ContentSkeleton } from '@/components/layout/content-skeleton'
import { PageHeading } from '@/components/layout/page-heading'
import { ReportRulesNotice } from '@/components/shared/report-rules-notice'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmActionDialog } from '@/components/ui/confirm-action-dialog'
import {
  useDeleteReconciliation,
  useReconciliation,
  useReconciliationList,
  useReconciliationSummary,
} from '@/hooks/use-reconciliations'
import { useSrsDealers } from '@/hooks/use-srs-dealers'
import { useSingleFlight } from '@/hooks/use-wo-to-be-billed-mutations'
import { woUsDate } from '@/lib/billing/wo-to-be-billed-format'
import { useFilters } from '@/lib/filter-context'
import { useDebouncedValue } from '@/lib/hooks/use-debounced-value'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import { buildReconciliationFilterRequest, type ReconciliationRow } from '@/lib/srs-reconciliations-api'
import { formatDateParam } from '@/lib/ttk/map-header-filters'

/** Debounce de los buscadores, como Invoices. */
const SEARCH_DEBOUNCE_MS = 350
/** Cuántos cheques Pending nombra el aviso de arriba. */
const PENDING_NOTICE_MAX = 5

/**
 * Billing › Reconciliations (plans/plan-reconciliations-v0 v7, `mock/mock-v2.html`): **conciliar es la pantalla
 * principal**, como en legacy, donde se concilia desde el listado de invoices. Con el dealer de la barra (de a uno) se ven
 * sus invoices abiertas; el cheque se carga en la barra de `ReconciliationWorkspace`, y la lista de cheques es la solapa
 * «Checks» (el historial). Un aviso arriba lleva a los cheques Pending del dealer. El rango de la barra filtra «Open
 * invoices» (período de la invoice) y «Checks» (Check Date). El enlace de Invoices (`?check=<id>`) carga ese cheque.
 */
function ReconciliationsPageContent() {
  const { t } = useTranslation()
  const searchParams = useSearchParams()
  const { woDateRange, woDealers, setWoDealers, woHeaderScreen, enterWoToBeBilled, leaveWoToBeBilled, filtersHydrated } =
    useFilters()
  React.useEffect(() => {
    if (!filtersHydrated) return
    enterWoToBeBilled('reconciliations')
    return () => leaveWoToBeBilled()
  }, [filtersHydrated, enterWoToBeBilled, leaveWoToBeBilled])
  // Esta pantalla ya restauró su dealer y su rango (no la anterior: `lib/filter-context.tsx`, `woHeaderScreen`).
  const headerReady = woHeaderScreen === 'reconciliations'
  const idDealer = woDealers.length === 1 ? Number(woDealers[0]) : null
  const oneDealer = idDealer != null && Number.isFinite(idDealer) && idDealer > 0 ? idDealer : null
  const gateReady = headerReady && oneDealer != null
  const { dealers } = useSrsDealers()
  const dealerName = dealers.find((d) => d.id === String(oneDealer))?.label ?? ''
  const dateFrom = formatDateParam(woDateRange?.from) || null
  const dateTo = formatDateParam(woDateRange?.to ?? woDateRange?.from) || null

  // El cheque de la barra: el del enlace de Invoices (`?check=<id>`) al entrar, o ninguno (cheque nuevo).
  const [checkId, setCheckId] = React.useState<number | null>(() => {
    const linked = Number(searchParams.get('check'))
    return Number.isInteger(linked) && linked > 0 ? linked : null
  })
  const [tab, setTab] = React.useState<WorkspaceTab>(() => (checkId != null ? 'items' : 'open'))
  const openCheck = React.useCallback((id: number) => {
    setCheckId(id)
    setTab('items')
  }, [])

  // El cheque de la barra es siempre del dealer de arriba. Se mira **cada vez que se conoce el dealer del cheque**, no
  // solo cuando cambia el de arriba: así también se suelta un cheque que llega tarde (Start en curso, o uno abierto del
  // historial) después de cambiar de dealer (review del manual, ciclo 2, R1). Se suelta: queda como estaba (Pending o
  // Reconciled), con lo tildado ya guardado. Solo el enlace de Invoices (`?check=`) hace al revés: arriba se elige el
  // dealer de ese cheque.
  const loadedCheck = useReconciliation(checkId)
  const checkDealer = loadedCheck.data?.id === checkId ? (loadedCheck.data?.idDealer ?? null) : null
  const [linkPending, setLinkPending] = React.useState(checkId != null)
  React.useEffect(() => {
    if (linkPending && headerReady && checkDealer != null && oneDealer !== checkDealer) setWoDealers([String(checkDealer)])
  }, [linkPending, headerReady, checkDealer, oneDealer, setWoDealers])
  // El enlace se da por resuelto recién cuando esta pantalla ya restauró su dealer (`headerReady`): al llegar sin
  // recargar, arriba puede seguir el dealer de WO to be Billed, igual al del cheque, y la restauración de después lo
  // soltaría (review del manual, ciclo 3, R2).
  if (linkPending && headerReady && checkDealer != null && oneDealer === checkDealer) setLinkPending(false)
  if (!linkPending && headerReady && checkId != null && checkDealer != null && oneDealer !== checkDealer) {
    setCheckId(null)
    if (tab === 'items') setTab('open')
  }

  // ------------------------------------------------------------------ solapa «Checks»
  const [filters, setFilters] = React.useState<ReconciliationFilterState>(INITIAL_RECON_FILTERS)
  const typed = React.useMemo(
    () => ({ checkNumber: filters.checkNumber, amount: filters.amount, total: filters.total, notes: filters.notes }),
    [filters.checkNumber, filters.amount, filters.total, filters.notes],
  )
  const texts = useDebouncedValue(typed, SEARCH_DEBOUNCE_MS)
  const request = React.useMemo(
    () =>
      gateReady
        ? buildReconciliationFilterRequest({ idDealer: oneDealer as number, dateFrom, dateTo, status: filters.status, ...texts })
        : null,
    [gateReady, oneDealer, dateFrom, dateTo, filters.status, texts],
  )
  const [pageSize, setPageSize] = React.useState(25)
  const list = useReconciliationList(request, pageSize)
  const summary = useReconciliationSummary(request)
  const cards = summary.data
  // El número de la solapa es el de la lista que muestra, con sus filtros (Status y los de texto), igual que la tarjeta
  // «Checks» y que «Open invoices (n)». Antes contaba todos los del rango: «Checks (28)» con 2 a la vista (Ignacio,
  // 29/11/2026: «¿por qué dice 28 y hay solo 2?»).

  // ------------------------------------------------------------------ aviso de Pending (sin rango: que no se pierda ninguno)
  const pendingRequest = React.useMemo(
    () =>
      gateReady
        ? buildReconciliationFilterRequest({
            idDealer: oneDealer as number,
            dateFrom: null,
            dateTo: null,
            status: '0',
            checkNumber: '',
            amount: '',
            total: '',
            notes: '',
          })
        : null,
    [gateReady, oneDealer],
  )
  const pendingList = useReconciliationList(pendingRequest, PENDING_NOTICE_MAX)
  const pendingChecks = (pendingList.data?.pages[0]?.results ?? []).filter((r) => r.id !== checkId)
  // El título cuenta todos los Pending del dealer, no solo los que nombra (review de código R10); el cargado no cuenta.
  const pendingSummary = useReconciliationSummary(pendingRequest)
  const loadedIsPending = loadedCheck.data?.id === checkId && loadedCheck.data?.status === 0
  const pendingTotal = Math.max((pendingSummary.data?.pending ?? pendingChecks.length) - (loadedIsPending ? 1 : 0), pendingChecks.length)
  const showAllPending = () => {
    setFilters(INITIAL_RECON_FILTERS)
    setTab('checks')
  }

  // ------------------------------------------------------------------ borrar desde la lista
  const [toDelete, setToDelete] = React.useState<ReconciliationRow | null>(null)
  const remove = useDeleteReconciliation()
  const once = useSingleFlight()
  const deleteDetail = useReconciliation(toDelete?.id ?? null)
  const deleteItems = deleteDetail.data?.id === toDelete?.id ? deleteDetail.data?.items : undefined
  const deleteDescription =
    deleteItems == null
      ? ''
      : deleteItems === 0
        ? t('reconciliations.confirm.deleteTextNone')
        : deleteItems === 1
          ? t('reconciliations.confirm.deleteTextOne')
          : t('reconciliations.confirm.deleteText', { k: deleteItems })
  const confirmDelete = () =>
    once(async () => {
      if (!toDelete) return
      try {
        const res = await remove.mutateAsync(toDelete.id)
        toast.success(t('reconciliations.toasts.deleted', { n: res.checkNumber ?? '' }))
        if (toDelete.id === checkId) setCheckId(null)
      } catch (err) {
        toast.error(reconciliationErrorText(err, t))
      } finally {
        setToDelete(null)
      }
    })

  const checksTab = (
    <div className="flex min-w-0 flex-col gap-4">
      <ReconciliationFilters value={filters} onChange={setFilters} disabled={!gateReady} />
      {gateReady ? (
        cards ? (
          <div className={SUMMARY_GRID_CLASS}>
            <StatCell label={t('reconciliations.summary.checks')} value={String(cards.checks)} help={t('reconciliations.summary.checksHelp')} />
            <StatCell label={t('reconciliations.summary.amount')} value={fmtMoney(cards.amount)} help={t('reconciliations.summary.amountHelp')} />
            <StatCell
              label={t('reconciliations.summary.total')}
              value={fmtMoney(cards.total)}
              help={t('reconciliations.summary.totalHelp')}
              highlight="total"
            />
            <StatCell label={t('reconciliations.summary.pending')} value={String(cards.pending)} help={t('reconciliations.summary.pendingHelp')} />
            <StatCell
              label={t('reconciliations.summary.withBalance')}
              value={String(cards.withBalance)}
              help={t('reconciliations.summary.withBalanceHelp')}
            />
          </div>
        ) : (
          <div className={SUMMARY_GRID_CLASS}>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-[72px] animate-pulse rounded-lg border border-border/40 bg-muted/30" />
            ))}
          </div>
        )
      ) : null}
      <ReconciliationListTable
        query={list}
        gateReady={gateReady}
        hasOneDealer={!headerReady || oneDealer != null}
        count={cards?.checks}
        pageSize={pageSize}
        onPageSizeChange={setPageSize}
        onOpen={(row) => openCheck(row.id)}
        onDelete={setToDelete}
      />
    </div>
  )

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeading
        title={t('reconciliations.title')}
        subtitle={
          dateFrom && dateTo ? (
            <span className="tabular-nums">{`${woUsDate(dateFrom)} – ${woUsDate(dateTo)}`}</span>
          ) : (
            t('reconciliations.subtitle')
          )
        }
        icon={<Banknote />}
        variant="info"
        titleAside={<ReportRulesNotice screen="reconciliations" />}
      />

      {gateReady && pendingChecks.length ? (
        // El `Alert` común (como Expenses y el ingreso).
        <Alert role="status">
          <Pause />
          <AlertTitle>
            {pendingTotal === 1
              ? t('reconciliations.pendingNotice.one')
              : t('reconciliations.pendingNotice.many', { n: pendingTotal })}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {pendingChecks.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1.5">
                <Button type="button" variant="link" className="h-auto cursor-pointer p-0" onClick={() => openCheck(r.id)}>
                  {r.checkNumber ?? '—'}
                </Button>
                <span className="tabular-nums">{t('reconciliations.pendingNotice.balance', { b: fmtMoney(r.balance) })}</span>
              </span>
            ))}
            {pendingTotal > pendingChecks.length ? (
              <Button type="button" variant="link" className="h-auto cursor-pointer p-0" onClick={showAllPending}>
                {t('reconciliations.pendingNotice.seeAll', { n: pendingTotal - pendingChecks.length })}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <ReconciliationWorkspace
        idDealer={oneDealer}
        dealerName={dealerName}
        checkId={checkId}
        onCheckIdChange={setCheckId}
        tab={tab}
        onTabChange={setTab}
        dateFrom={dateFrom}
        dateTo={dateTo}
        checksCount={cards?.checks ?? null}
        checksTab={checksTab}
      />

      <ConfirmActionDialog
        open={toDelete != null}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setToDelete(null)
        }}
        tone="danger"
        icon={Trash2}
        title={t('reconciliations.confirm.deleteTitle', { n: toDelete?.checkNumber ?? '' })}
        description={deleteDescription}
        cancelLabel={t('reconciliations.confirm.cancel')}
        confirmLabel={t('reconciliations.confirm.deleteConfirm')}
        confirmIcon={Trash2}
        pending={remove.isPending}
        pendingLabel={t('reconciliations.confirm.processing')}
        onConfirm={() => {
          void confirmDelete()
        }}
      />
    </div>
  )
}

/** Next 16 exige `Suspense` alrededor de un componente que usa `useSearchParams()` (como `issues/page.tsx`). */
export default function ReconciliationsPage() {
  return (
    <Suspense fallback={<ContentSkeleton />}>
      <ReconciliationsPageContent />
    </Suspense>
  )
}
