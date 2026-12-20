'use client'

import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { AlertTriangle, Banknote, CheckCircle2, FileText, ListChecks, Loader2, MoreHorizontal, Pause, Play, Plus, Save, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'

import { ReconciliationCheckItems } from '@/components/billing/reconciliation-check-items'
import {
  reconciliationErrorText,
  rejectedItems,
  rejectedItemText,
  validationText,
} from '@/components/billing/reconciliation-errors'
import { balanceClass, ReconciliationStatusBadge } from '@/components/billing/reconciliation-list-table'
import {
  invoiceKey,
  lineKey,
  ReconciliationOpenInvoices,
  type ItemsChange,
} from '@/components/billing/reconciliation-open-invoices'
import { FormSection } from '@/components/layout/form-dialog'
import { StateBlock } from '@/components/shared/state-block'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ConfirmActionDialog } from '@/components/ui/confirm-action-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PanelTabsList, PanelTabTrigger } from '@/components/shared/panel-tabs'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import {
  RECON_LINES_KEY,
  RECON_OPEN_KEY,
  useChangeReconciliationItems,
  useCompleteReconciliation,
  useDeleteReconciliation,
  useReconciliation,
  useSaveReconciliation,
  useStartReconciliation,
} from '@/hooks/use-reconciliations'
import { useSingleFlight } from '@/hooks/use-wo-to-be-billed-mutations'
import {
  CHECK_NOTES_MAX,
  CHECK_NUMBER_MAX,
  checkFieldError,
  checkFieldsErrors,
} from '@/lib/billing/reconciliation-check-rules'
import { woUsDate } from '@/lib/billing/wo-to-be-billed-format'
import { useFormWithFocus } from '@/lib/forms/use-form-with-focus'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import type { CheckFieldsRequest, ReconciliationDetail } from '@/lib/srs-reconciliations-api'
import { isSrsNestApiError } from '@/lib/srs-nest-client'
import { useSidebar } from '@/lib/sidebar-context'
import { cn } from '@/lib/utils'

export type WorkspaceTab = 'open' | 'items' | 'checks'

type CheckForm = {
  checkNumber: string
  checkDate: string
  amount: string
  notes: string
}

/** Hoy `YYYY-MM-DD` en New York (la misma fecha que usa el Nest para el tope de la Check Date). */
function todayNy(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
  }).format(new Date())
}

/** Un cheque nuevo arranca con la fecha de hoy (mock v2 §1). */
const emptyForm = (): CheckForm => ({
  checkNumber: '',
  checkDate: todayNy(),
  amount: '',
  notes: '',
})

function toRequest(v: CheckForm): CheckFieldsRequest {
  const amount = v.amount.trim() === '' ? null : Number(v.amount)
  return {
    checkNumber: v.checkNumber.trim(),
    checkDate: v.checkDate,
    amount,
    notes: v.notes.trim() ? v.notes.trim() : null,
  }
}

function fromDetail(d: ReconciliationDetail): CheckForm {
  return {
    checkNumber: d.checkNumber ?? '',
    checkDate: d.checkDate,
    amount: d.amount.toFixed(2),
    notes: d.notes ?? '',
  }
}

const round2 = (v: number) => Math.round(v * 100) / 100

/** Un aviso de la solapa va en el mismo recuadro que la tabla común (`DataTable`), como «Select one dealer…» de WO to be Billed. */
const STATE_CARD_CLASS = 'min-w-0 gap-0 border-border py-0 shadow-sm'

/**
 * Conciliar (plans/plan-reconciliations-v0 v7, `mock/mock-v2.html`): la pantalla principal de Billing › Reconciliations.
 * Arriba, la **barra del cheque** (Dealer, Check #, Check Date, Amount, Notes y «Start»); en el medio, las solapas «Open
 * invoices», «In this check» y «Checks» (el historial, que arma la pantalla); abajo, **fijo**, Amount / Total / Balance con
 * «Continue later» y «Complete reconciliation».
 * - «Start» graba el cheque; desde ahí **cada tilde se graba al instante**, cada una en su transacción (P2).
 * - «Continue later» y «New check» dejan el cheque Pending y vacían la barra; «Complete» pide un ítem y, con Balance ≠ 0,
 *   confirmar (P5); si el saldo cambió, el servidor contesta con los valores nuevos y se vuelve a pedir (D22).
 * - Un cheque que el usuario no puede tocar (D17) se ve sin poder cambiarlo.
 */
export function ReconciliationWorkspace({
  idDealer,
  dealerName,
  checkId,
  onCheckIdChange,
  tab,
  onTabChange,
  dateFrom,
  dateTo,
  checksCount,
  checksTab,
}: {
  idDealer: number | null
  dealerName: string
  /** El cheque cargado en la barra; `null`: cheque nuevo. */
  checkId: number | null
  onCheckIdChange: (id: number | null) => void
  tab: WorkspaceTab
  onTabChange: (tab: WorkspaceTab) => void
  /** El rango de la barra de arriba: filtra «Open invoices» por el período de la invoice (v7). */
  dateFrom: string | null
  dateTo: string | null
  checksCount: number | null
  /** La solapa «Checks» (filtros, tarjetas y lista), que arma la pantalla. */
  checksTab: React.ReactNode
}) {
  const { t } = useTranslation()
  // El pie va fijo al borde de abajo de la ventana, corrido según el ancho del menú (el mismo margen que `<main>`).
  const { collapsed: sidebarCollapsed } = useSidebar()
  const detailQuery = useReconciliation(checkId)
  const detail = checkId != null && detailQuery.data?.id === checkId ? detailQuery.data : undefined
  const readOnly = checkId != null && detail != null && !detail.canEdit
  const dealerOfCheck = detail?.idDealer ?? idDealer
  const [openCount, setOpenCount] = React.useState<number | null>(null)
  const [pending, setPending] = React.useState<ReadonlySet<string>>(new Set())
  const [rowErrors, setRowErrors] = React.useState<ReadonlyMap<string, string>>(new Map())
  const [confirm, setConfirm] = React.useState<{
    amount: number
    total: number
    balance: number
  } | null>(null)
  const [askDelete, setAskDelete] = React.useState(false)


  const queryClient = useQueryClient()
  const start = useStartReconciliation()
  const save = useSaveReconciliation()
  const items = useChangeReconciliationItems()
  const complete = useCompleteReconciliation()
  const remove = useDeleteReconciliation()
  const onceStart = useSingleFlight()
  const onceSave = useSingleFlight()
  const onceComplete = useSingleFlight()
  const onceDelete = useSingleFlight()
  // Un tilde en curso (y el detalle del cheque que se vuelve a pedir después) también cuenta: Complete no puede cerrar el
  // cheque con el Applied de antes de una baja que todavía no llegó (review 2 de GPT, G1 de
  // plans/plan-wo-not-invoiced-y-bug-buscador-recurring).
  const busy =
    start.isPending || save.isPending || complete.isPending || remove.isPending || pending.size > 0 || detailQuery.isFetching

  const schema = React.useMemo(
    () =>
      z
        .object({
          checkNumber: z.string(),
          checkDate: z.string(),
          amount: z.string(),
          notes: z.string(),
        })
        .superRefine((v, ctx) => {
          // D16: el alta valida todo; un cheque existente, solo lo que cambia (los datos viejos raros se pueden guardar).
          const next = toRequest(v)
          const errors = detail
            ? checkFieldsErrors(next, todayNy(), {
                checkNumber: detail.checkNumber,
                checkDate: detail.checkDate,
                amount: detail.amount,
                notes: detail.notes,
              })
            : (['checkNumber', 'checkDate', 'amount', 'notes'] as const)
                .map((field) => ({
                  field,
                  message: checkFieldError(field, next[field], todayNy()),
                }))
                .filter((e): e is { field: typeof e.field; message: string } => e.message != null)
          if (v.amount.trim() !== '' && !Number.isFinite(Number(v.amount))) {
            ctx.addIssue({
              code: 'custom',
              path: ['amount'],
              message: t('reconciliations.validation.amountRange'),
            })
          }
          for (const e of errors)
            ctx.addIssue({
              code: 'custom',
              path: [e.field],
              message: validationText(e.message, t),
            })
        }),
    [detail, t],
  )
  const { form, handleSubmit, applyServerErrors } = useFormWithFocus<CheckForm>({
    resolver: zodResolver(schema),
    defaultValues: emptyForm(),
    mode: 'onSubmit',
  })

  // La barra muestra el cheque cargado, o vacía (con la fecha de hoy) para uno nuevo.
  const loadedFor = React.useRef<number | null>(null)
  React.useEffect(() => {
    if (checkId == null) {
      if (loadedFor.current !== -1) form.reset(emptyForm())
      loadedFor.current = -1
    } else if (detail && loadedFor.current !== detail.id) {
      form.reset(fromDetail(detail))
      loadedFor.current = detail.id
    }
  }, [checkId, detail, form])

  const serverFieldErrors = (err: unknown): boolean =>
    isSrsNestApiError(err) &&
    applyServerErrors(
      err.validationErrors.map((e) => ({
        field: e.field,
        message: validationText(e.message, t),
      })),
    )

  /** Deja el cheque como está y vacía la barra para empezar otro. */
  const releaseCheck = () => {
    setRowErrors(new Map())
    onCheckIdChange(null)
    if (tab === 'items') onTabChange('open')
  }

  // ------------------------------------------------------------------ Start / Save check

  // El dealer de arriba al momento de la respuesta (no el del render en que se pulsó Start).
  const currentDealer = React.useRef(idDealer)
  React.useEffect(() => {
    currentDealer.current = idDealer
  }, [idDealer])

  const onStart = (values: CheckForm) =>
    onceStart(async () => {
      if (idDealer == null) return
      try {
        const created = await start.mutateAsync({
          idDealer,
          fields: toRequest(values),
        })
        // Si arriba se eligió otro dealer mientras se creaba, el cheque quedó en el anterior: la página lo suelta, y la
        // barra se vacía para que un segundo Start no cree otro cheque igual en el dealer nuevo (review del manual,
        // ciclo 3, R1).
        if (currentDealer.current !== idDealer) {
          form.reset(emptyForm())
          loadedFor.current = -1
        }
        onCheckIdChange(created.id)
        toast.success(t('reconciliations.toasts.started', { n: created.checkNumber ?? '' }))
      } catch (err) {
        if (serverFieldErrors(err)) return
        toast.error(reconciliationErrorText(err, t))
      }
    })

  const onSave = (values: CheckForm) =>
    onceSave(async () => {
      if (checkId == null) return
      try {
        const saved = await save.mutateAsync({
          id: checkId,
          fields: toRequest(values),
        })
        toast.success(t('reconciliations.toasts.saved', { n: saved.checkNumber ?? '' }))
      } catch {
        // El error lo aplica el efecto de abajo, que sabe qué cheque está cargado cuando llega.
      }
    })

  // La respuesta de Save se aplica a la barra solo si sigue cargado ese cheque (review de código R9): si mientras
  // guardaba se abrió otro, la barra no se pisa con los datos del anterior.
  const saveResult = save.data
  const saveError = save.error
  const saveFor = save.variables?.id
  const resetSave = save.reset
  React.useEffect(() => {
    if (!saveResult && !saveError) return
    if (saveResult && saveResult.id === checkId) form.reset(fromDetail(saveResult))
    if (saveError && !(saveFor === checkId && serverFieldErrors(saveError))) toast.error(reconciliationErrorText(saveError, t))
    resetSave()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `serverFieldErrors` se arma en cada render; corre por la respuesta
  }, [saveResult, saveError, saveFor, checkId, form, resetSave, t])

  // ------------------------------------------------------------------ cada tilde (D20)

  const onItemsChange = React.useCallback(
    async (change: ItemsChange): Promise<boolean> => {
      if (checkId == null) return false
      // Las claves quedan pendientes desde el clic: durante la lectura que arma el pedido (`build`) y la escritura.
      let keys = change.keys
      setPending((prev) => new Set([...prev, ...keys]))
      try {
        let add = change.add
        let remove = change.remove
        if (change.build) {
          let built: Awaited<ReturnType<NonNullable<ItemsChange['build']>>>
          try {
            built = await change.build()
          } catch (err) {
            // La lectura falló: no se manda nada.
            toast.error(reconciliationErrorText(err, t))
            return false
          }
          if (!built) return false
          add = built.add
          remove = built.remove
          if (built.keys?.length) {
            const extra = built.keys
            keys = [...keys, ...extra]
            setPending((prev) => new Set([...prev, ...extra]))
          }
        }
        await items.mutateAsync({
          id: checkId,
          add,
          remove,
        })
        if (change.build) {
          // Pasar una invoice entera a líneas: las casillas siguen pendientes hasta que llegan la fila de la invoice y sus
          // líneas con los vínculos nuevos, así otro destildado no manda la invoice entera que ya salió (code review, M1).
          await Promise.all([
            queryClient.refetchQueries({ queryKey: [RECON_OPEN_KEY], type: 'active' }),
            queryClient.refetchQueries({ queryKey: [RECON_LINES_KEY], type: 'active' }),
          ])
        }
        setRowErrors((prev) => {
          const next = new Map(prev)
          keys.forEach((k) => next.delete(k))
          return next
        })
        return true
      } catch (err) {
        const rejected = rejectedItems(err)
        if (rejected.length) {
          // La fila (o las del «Select all») queda destildada, a la vista y en rojo con el motivo.
          setRowErrors((prev) => {
            const next = new Map(prev)
            for (const r of rejected) {
              const key = r.idStatementInvRel != null ? lineKey(r.idStatementInvRel) : invoiceKey(r.idStatement ?? 0)
              next.set(key, rejectedItemText(r, t))
            }
            return next
          })
        }
        toast.error(reconciliationErrorText(err, t))
        return false
      } finally {
        setPending((prev) => {
          const next = new Set(prev)
          keys.forEach((k) => next.delete(k))
          return next
        })
      }
    },
    [checkId, items, queryClient, t],
  )

  const onRemoveItems = React.useCallback(
    (ids: number[]) => onItemsChange({ remove: ids, keys: ids.map((id) => `r:${id}`) }),
    [onItemsChange],
  )

  // ------------------------------------------------------------------ Complete (P5, D22) y Delete

  const runComplete = (seen: { amount: number; total: number }) =>
    onceComplete(async () => {
      if (checkId == null) return
      try {
        const done = await complete.mutateAsync({ id: checkId, ...seen })
        setConfirm(null)
        toast.success(t('reconciliations.toasts.reconciled', { n: done.checkNumber ?? '' }))
        releaseCheck()
      } catch (err) {
        if (isSrsNestApiError(err) && err.code === 'BALANCE_CHANGED' && err.meta) {
          const m = err.meta as {
            amount: number
            total: number
            balance: number
          }
          setConfirm({ amount: m.amount, total: m.total, balance: m.balance })
          return
        }
        setConfirm(null)
        toast.error(reconciliationErrorText(err, t))
      }
    })

  const onCompleteClick = () => {
    if (!detail) return
    if (detail.items === 0) {
      toast.error(t('reconciliations.errors.completeEmpty'))
      return
    }
    const seen = { amount: detail.amount, total: detail.total }
    if (Math.round(detail.balance * 100) !== 0) setConfirm({ ...seen, balance: detail.balance })
    else void runComplete(seen)
  }

  const runDelete = () =>
    onceDelete(async () => {
      if (checkId == null) return
      try {
        const res = await remove.mutateAsync(checkId)
        toast.success(t('reconciliations.toasts.deleted', { n: res.checkNumber ?? '' }))
        setAskDelete(false)
        releaseCheck()
      } catch (err) {
        setAskDelete(false)
        toast.error(reconciliationErrorText(err, t))
      }
    })

  // ------------------------------------------------------------------ dibujo

  const amount = detail ? detail.amount : Number(form.watch('amount')) || 0
  const total = detail?.total ?? 0
  const balance = detail ? detail.balance : round2(amount)
  const formId = 'reconciliation-check-form'
  const isReconciled = detail?.status === 1
  const loaded = checkId != null
  const dirty = form.formState.isDirty
  // Mientras guarda no se apagan los campos (los botones ya están bloqueados): el error del servidor tiene que llegar al
  // campo con el foco.
  const fieldsDisabled = idDealer == null && !loaded ? true : readOnly || (loaded && !detail)
  const deleteItems = detail?.items ?? 0
  const deleteDescription =
    deleteItems === 0
      ? t('reconciliations.confirm.deleteTextNone')
      : deleteItems === 1
        ? t('reconciliations.confirm.deleteTextOne')
        : t('reconciliations.confirm.deleteText', { k: deleteItems })

  const field = (
    name: keyof CheckForm,
    label: string,
    input: (props: Record<string, unknown>) => React.ReactNode,
    className?: string,
  ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field: f }) => (
        <FormItem className={cn('min-w-0', className)}>
          <FormLabel htmlFor={`recon-check-${name === 'checkNumber' ? 'number' : name === 'checkDate' ? 'date' : name}`}>
            {label}
          </FormLabel>
          <FormControl>{input({ ...f, disabled: fieldsDisabled })}</FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )

  return (
    <div className="flex min-w-0 flex-col">
      {/* ------------------------------------------------------------ barra del cheque */}
      <FormSection
        icon={Banknote}
        title={
          <>
            {loaded
              ? t('reconciliations.workspace.checkTitle', { n: detail?.checkNumber ?? '…' })
              : t('reconciliations.workspace.newCheck')}
            {detail ? <ReconciliationStatusBadge status={detail.status} /> : null}
          </>
        }
        actions={
          loaded ? (
            <>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={releaseCheck}>
                <Plus className="size-4" />
                {t('reconciliations.workspace.newCheckButton')}
              </Button>
              {detail?.canDelete ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={t('reconciliations.workspace.more')}
                    >
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[10rem]">
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => setAskDelete(true)}
                    >
                      <Trash2 className="size-4" />
                      {t('reconciliations.workspace.deleteCheck')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </>
          ) : null
        }
      >
        {loaded && detailQuery.isError ? (
          <StateBlock
            icon={<AlertTriangle className="h-6 w-6" />}
            title={reconciliationErrorText(detailQuery.error, t)}
            tone="danger"
          />
        ) : null}
        {readOnly ? <p className="mb-3 text-xs text-muted-foreground">{t('reconciliations.modal.readOnly')}</p> : null}
        <Form {...form}>
          <form
            id={formId}
            noValidate
            onSubmit={handleSubmit((values) => (loaded ? onSave(values) : onStart(values)))}
            className={cn(
              'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-3',
              // Con un cheque cargado la barra suma «Reconciliation Date» (C2): una columna más en compu.
              detail
                ? 'lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)_auto]'
                : 'lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)_auto]',
            )}
          >
            <div className="hidden min-w-0 space-y-2 sm:block">
              <Label htmlFor="recon-check-dealer">{t('reconciliations.modal.dealer')}</Label>
              {/* El dealer sale de la barra de arriba (o del cheque) y no se cambia acá. */}
              <Input
                id="recon-check-dealer"
                value={detail?.dealer ?? dealerName}
                readOnly
                tabIndex={-1}
                className="bg-muted/50"
              />
            </div>
            {field('checkNumber', t('reconciliations.modal.checkNumber'), (p) => (
              <Input
                id="recon-check-number"
                inputMode="numeric"
                maxLength={CHECK_NUMBER_MAX}
                autoComplete="off"
                {...p}
              />
            ))}
            {field('checkDate', t('reconciliations.modal.checkDate'), (p) => (
              <Input id="recon-check-date" type="date" {...p} />
            ))}
            {detail ? (
              <div className="min-w-0 space-y-2">
                <Label htmlFor="recon-check-reconciliation-date">{t('reconciliations.modal.reconciliationDate')}</Label>
                {/* El día en que se apretó Start (`BILLING.fecha_alta`, C2): se graba solo y no se cambia. */}
                <Input
                  id="recon-check-reconciliation-date"
                  value={woUsDate(detail.createdOn)}
                  readOnly
                  tabIndex={-1}
                  className="bg-muted/50"
                />
              </div>
            ) : null}
            {field('amount', t('reconciliations.modal.amount'), (p) => (
              <Input id="recon-check-amount" inputMode="decimal" autoComplete="off" placeholder="0.00" {...p} />
            ))}
            {field(
              'notes',
              t('reconciliations.modal.notes'),
              (p) => (
                <Input
                  id="recon-check-notes"
                  maxLength={CHECK_NOTES_MAX}
                  placeholder={t('reconciliations.modal.notesPlaceholder')}
                  {...p}
                />
              ),
              'sm:col-span-2 lg:col-span-1',
            )}
            <div className="col-span-2 flex items-end lg:col-span-1 lg:pt-[22px]">
              {!loaded ? (
                <Button type="submit" form={formId} disabled={busy || idDealer == null} className="w-full lg:w-auto">
                  {start.isPending ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                  {start.isPending ? t('reconciliations.modal.saving') : t('reconciliations.modal.start')}
                </Button>
              ) : !readOnly && !isReconciled ? (
                <Button
                  type="submit"
                  form={formId}
                  variant="outline"
                  disabled={busy || !detail || !dirty}
                  className="w-full lg:w-auto"
                >
                  {save.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                  {t('reconciliations.modal.saveCheck')}
                </Button>
              ) : null}
            </div>
          </form>
        </Form>
      </FormSection>

      {/* ------------------------------------------------------------ solapas */}
      <Tabs value={tab} onValueChange={(v) => onTabChange(v as WorkspaceTab)} className="mt-4 min-w-0">
        <PanelTabsList className="grid-cols-3">
          <PanelTabTrigger
            value="open"
            icon={FileText}
            label={t('reconciliations.modal.tabOpen', { n: openCount ?? '…' })}
            accent="sky"
          />
          <PanelTabTrigger
            value="items"
            icon={ListChecks}
            label={t('reconciliations.modal.tabInCheck', { n: detail?.items ?? 0 })}
            accent="emerald"
          />
          <PanelTabTrigger
            value="checks"
            icon={Banknote}
            label={t('reconciliations.workspace.tabChecks', { n: checksCount ?? '…' })}
            accent="violet"
          />
        </PanelTabsList>
        <TabsContent value="open" forceMount className="mt-3 min-w-0 data-[state=inactive]:hidden">
          {dealerOfCheck != null ? (
            <ReconciliationOpenInvoices
              idDealer={dealerOfCheck}
              idBilling={checkId}
              readOnly={readOnly}
              pending={pending}
              rowErrors={rowErrors}
              onChange={onItemsChange}
              onCountChange={setOpenCount}
              dateFrom={dateFrom}
              dateTo={dateTo}
              startHint={!loaded ? t('reconciliations.workspace.startHint') : null}
            />
          ) : (
            <Card className={STATE_CARD_CLASS}>
              <StateBlock icon={<AlertTriangle className="h-6 w-6" />} title={t('reconciliations.selectOneDealer')} />
            </Card>
          )}
        </TabsContent>
        <TabsContent value="items" className="mt-3 min-w-0">
          {checkId != null ? (
            <ReconciliationCheckItems idBilling={checkId} readOnly={readOnly} total={total} onRemove={onRemoveItems} />
          ) : (
            <Card className={STATE_CARD_CLASS}>
              <StateBlock icon={<AlertTriangle className="h-6 w-6" />} title={t('reconciliations.workspace.startHint')} />
            </Card>
          )}
        </TabsContent>
        <TabsContent value="checks" className="mt-3 min-w-0">
          {checksTab}
        </TabsContent>
      </Tabs>

      {/* ------------------------------------------------------------ pie fijo (del cheque: en «Checks» no va) */}
      {tab !== 'checks' && (idDealer != null || loaded) ? (
        <div
          className={cn(
            'fixed right-0 bottom-0 left-0 z-(--z-sticky) flex flex-col gap-3 border-t border-border bg-card px-4 py-3 transition-all duration-200 ease-in-out sm:flex-row sm:items-center sm:justify-between md:px-6',
            sidebarCollapsed ? 'md:left-[72px]' : 'md:left-[260px]',
          )}
        >
          <dl className="flex min-w-0 flex-wrap gap-x-7 gap-y-1" aria-live="polite">
            {(
              [
                ['amount', fmtMoney(amount), ''],
                ['total', fmtMoney(total), ''],
                ['balance', fmtMoney(balance), balanceClass(balance)],
              ] as const
            ).map(([k, v, cls]) => (
              <div key={k}>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t(`reconciliations.footer.${k}`)}
                </dt>
                <dd className={cn('text-lg font-semibold tabular-nums', cls)}>{v}</dd>
              </div>
            ))}
          </dl>
          <div className="flex items-center gap-2 sm:justify-end">
            {loaded && !readOnly && isReconciled ? (
              // Un Reconciled muestra un solo botón, Save (mock v2 §4).
              <Button type="submit" form={formId} disabled={busy || !detail || !dirty} className="flex-1 sm:flex-none">
                {save.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                {t('reconciliations.workspace.save')}
              </Button>
            ) : !readOnly ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !loaded}
                  onClick={releaseCheck}
                  className="flex-1 sm:flex-none"
                >
                  <Pause className="size-4" />
                  {t('reconciliations.modal.continueLater')}
                </Button>
                <Button
                  type="button"
                  disabled={busy || !detail}
                  onClick={onCompleteClick}
                  className="flex-1 sm:flex-none"
                >
                  {complete.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="size-4" />
                  )}
                  <span className="sm:hidden">{t('reconciliations.workspace.completeShort')}</span>
                  <span className="hidden sm:inline">{t('reconciliations.modal.complete')}</span>
                </Button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <ConfirmActionDialog
        open={confirm != null}
        onOpenChange={(next) => {
          if (!next) setConfirm(null)
        }}
        tone="warning"
        icon={CheckCircle2}
        title={t('reconciliations.confirm.completeTitle')}
        description={
          confirm
            ? t('reconciliations.confirm.completeText', {
                a: fmtMoney(confirm.amount),
                b: fmtMoney(confirm.total),
                c: fmtMoney(confirm.balance),
              })
            : ''
        }
        cancelLabel={t('reconciliations.confirm.goBack')}
        confirmLabel={t('reconciliations.confirm.completeAnyway')}
        confirmIcon={CheckCircle2}
        confirmVariant="default"
        pending={complete.isPending}
        pendingLabel={t('reconciliations.confirm.processing')}
        onConfirm={() => {
          if (confirm) void runComplete({ amount: confirm.amount, total: confirm.total })
        }}
      />
      <ConfirmActionDialog
        open={askDelete}
        onOpenChange={(next) => {
          if (!next && !remove.isPending) setAskDelete(false)
        }}
        tone="danger"
        icon={Trash2}
        title={t('reconciliations.confirm.deleteTitle', {
          n: detail?.checkNumber ?? '',
        })}
        description={deleteDescription}
        cancelLabel={t('reconciliations.confirm.cancel')}
        confirmLabel={t('reconciliations.confirm.deleteConfirm')}
        confirmIcon={Trash2}
        pending={remove.isPending}
        pendingLabel={t('reconciliations.confirm.processing')}
        onConfirm={() => {
          void runDelete()
        }}
      />
    </div>
  )
}
