'use client'

import * as React from 'react'
import { AlertTriangle, Ban, RotateCcw } from 'lucide-react'

import { BillingActionDialog } from '@/components/billing/billing-action-dialog'
import { InvoiceDifferencesTable, ReviewTable, type Cell, type TextColumn } from '@/components/billing/invoice-differences-table'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useInvoiceReactivation, useReactivateInvoice } from '@/hooks/use-invoice-reactivation'
import { useIsMobile } from '@/hooks/use-mobile'
import { useToast } from '@/hooks/use-toast'
import { useSingleFlight } from '@/hooks/use-wo-to-be-billed-mutations'
import { invoiceNumberText } from '@/lib/billing/invoice-number-text'
import { blockedText, reactivationNotices, type ReactivationNotice } from '@/lib/billing/invoice-reactivation-view'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import type { InvoiceReactivation } from '@/lib/srs-invoice-reactivation-api'
import { isSrsNestApiError } from '@/lib/srs-nest-client'
import { isSrsBusyError } from '@/lib/srs-busy-error'

/**
 * Reactivate invoice (plans/plan-reactivar-invoice): dice con qué total vuelve y qué cambió desde que se eliminó, o por qué no
 * se puede. Sin el permiso, dice cuál hace falta y no le pide nada al servidor. Si entre que se abrió y el clic cambió algo, no
 * se reactiva: el cuadro muestra lo nuevo (viene en el 409) y pide confirmar otra vez.
 */
export function InvoiceReactivateDialog({
  open,
  onOpenChange,
  statementId,
  invoiceLabel,
  allowed,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  statementId: number
  invoiceLabel: string
  /** Tiene «Invoices > Reactivate Invoice». El servidor lo controla igual. */
  allowed: boolean
}) {
  const { t } = useTranslation()
  const { toast } = useToast()
  const once = useSingleFlight()
  // Cada apertura, su pedido y sin lo que dejó la anterior (el patrón de `wo-not-invoiced-dialog.tsx`).
  const [opening, setOpening] = React.useState(open ? 1 : 0)
  const [wasOpen, setWasOpen] = React.useState(open)
  const [conflict, setConflict] = React.useState<{ review: InvoiceReactivation; changed: boolean } | null>(null)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setOpening((n) => n + 1)
      setConflict(null)
    }
  }
  const query = useInvoiceReactivation(statementId, opening, open && opening > 0 && allowed)
  const mutation = useReactivateInvoice()
  const review = conflict?.review ?? query.data
  const blocked = !allowed || (review != null && !review.canReactivate)
  const failed = !blocked && !review && query.isError

  const onConfirm = () =>
    once(async () => {
      if (!review) return
      try {
        const res = await mutation.mutateAsync({ id: statementId, revision: review.revision })
        toast({ title: t('invoices.reactivateSuccess', { invoice: res.fullNro }) })
        onOpenChange(false)
      } catch (err) {
        if (isSrsNestApiError(err) && err.status === 409 && err.meta?.revision) {
          setConflict({ review: err.meta as unknown as InvoiceReactivation, changed: err.code === 'REVIEW_CHANGED' })
          return
        }
        const busy = isSrsBusyError(err) || (isSrsNestApiError(err) && err.code === 'RETRY')
        toast({
          variant: 'destructive',
          title: t('invoices.reactivateError'),
          description: busy ? t('common.serverBusy') : undefined,
        })
      }
    })

  const hasTable = Boolean(review && (review.differences.length || review.workOrders.length || review.punches.length))

  return (
    <BillingActionDialog
      open={open}
      onOpenChange={onOpenChange}
      tone={blocked ? 'danger' : 'sky'}
      icon={blocked ? Ban : RotateCcw}
      title={t(blocked ? 'invoices.reactivateBlockedTitle' : 'invoices.reactivateTitle')}
      subtitle={invoiceNumberText(invoiceLabel, t)}
      cancelLabel={blocked || failed ? t('common.close') : t('common.cancel')}
      confirmLabel={blocked || failed ? undefined : t('invoices.reactivateConfirm')}
      confirmIcon={RotateCcw}
      onConfirm={onConfirm}
      confirmDisabled={!review}
      pending={mutation.isPending}
      pendingLabel={t('invoices.reactivatePending')}
      focusCancel
      className={hasTable ? 'sm:max-w-2xl' : undefined}
    >
      {!allowed ? (
        <p className="text-sm text-foreground">{t('invoices.reactivateNeedsPermission')}</p>
      ) : failed ? (
        <p className="text-sm text-destructive">
          {isSrsBusyError(query.error) ? t('common.serverBusy') : t('common.failedToLoad')}
        </p>
      ) : !review ? (
        <div className="space-y-2.5" aria-busy="true">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : blocked ? (
        <>
          <p className="text-sm text-foreground">{blockedText(review, t)}</p>
          <BlockedTables review={review} />
          <Changes review={review} />
        </>
      ) : (
        <>
          {conflict?.changed ? <Notice text={t('invoices.reactivateReviewChanged')} /> : null}
          {/* Con ponchadas corregidas el total va en su aviso: dicho dos veces, parecía que se contradecía. */}
          {review.changedPunches ? null : (
            <p className="text-sm text-foreground">
              {t('invoices.reactivateBody', { invoice: review.fullNro, total: fmtMoney(review.total) })}
            </p>
          )}
          {reactivationNotices(review, t).map((notice) => (
            <Notice key={notice.text} {...notice} />
          ))}
          <Changes review={review} />
        </>
      )}
    </BillingActionDialog>
  )
}

/** Qué cambió desde que se eliminó. */
function Changes({ review }: { review: InvoiceReactivation }) {
  const { t } = useTranslation()
  if (!review.differences.length) return null
  return (
    <div className="space-y-2.5">
      <p className="text-sm font-medium text-foreground">{t('invoices.reactivateChanges')}</p>
      <InvoiceDifferencesTable differences={review.differences} />
    </div>
  )
}

function Notice({ title, text }: ReactivationNotice) {
  return (
    <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-900">
      <AlertTriangle />
      {title ? <AlertTitle className="line-clamp-none font-semibold">{title}</AlertTitle> : null}
      <AlertDescription className="text-amber-900">{text}</AlertDescription>
    </Alert>
  )
}

/** Con qué otra invoice activa choca cada WO o cada ponchada. */
function BlockedTables({ review }: { review: InvoiceReactivation }) {
  const { t } = useTranslation()
  const mobile = useIsMobile()
  const [workOrders, punches] = React.useMemo<[TextColumn[], TextColumn[]]>(() => {
    const invoice = { id: 'invoice', title: t('invoices.reactivateColInvoice'), size: mobile ? 126 : 130 }
    return [
      [
        { id: 'wo', title: t('invoices.reactivateColWo'), size: mobile ? 95 : 120 },
        { id: 'service', title: t('invoices.reactivateColService'), size: mobile ? 78 : 140 },
        invoice,
      ],
      [
        { id: 'employee', title: t('invoices.reactivateColEmployee'), size: mobile ? 85 : 170 },
        { id: 'date', title: t('invoices.reactivateColDate'), size: mobile ? 88 : 105 },
        invoice,
      ],
    ]
  }, [mobile, t])
  const woRows = React.useMemo<Cell[][]>(
    () => review.workOrders.map((w) => [{ text: w.wo }, { text: w.service }, { text: w.invoice }]),
    [review],
  )
  const punchRows = React.useMemo<Cell[][]>(
    () =>
      review.punches.map((p) => {
        const [y, m, d] = p.punchDate.split('-')
        return [{ text: p.employee }, { text: `${m}/${d}/${y}` }, { text: p.invoice }]
      }),
    [review],
  )
  return (
    <>
      {woRows.length ? <ReviewTable tableId="invoice-reactivate-wos" columns={workOrders} rows={woRows} flex="service" /> : null}
      {punchRows.length ? (
        <ReviewTable tableId="invoice-reactivate-punches" columns={punches} rows={punchRows} flex="employee" />
      ) : null}
    </>
  )
}
