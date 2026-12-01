import {
  MSG_CHECK_AMOUNT_RANGE,
  MSG_CHECK_AMOUNT_REQUIRED,
  MSG_CHECK_DATE_RANGE,
  MSG_CHECK_DATE_REQUIRED,
  MSG_CHECK_NOTES_CHARS,
  MSG_CHECK_NOTES_LONG,
  MSG_CHECK_NUMBER_DIGITS,
  MSG_CHECK_NUMBER_LONG,
  MSG_CHECK_NUMBER_REQUIRED,
} from '@/lib/billing/reconciliation-check-rules'
import type { MessageKey } from '@/lib/i18n/messages'
import { isSrsBusyError } from '@/lib/srs-busy-error'
import { isSrsNestApiError } from '@/lib/srs-nest-client'

type T = (key: MessageKey, vars?: Record<string, string | number>) => string

/** Las reglas del cheque dan el texto en inglés (pareja del Nest): acá se traduce. */
const VALIDATION_KEYS: Record<string, MessageKey> = {
  [MSG_CHECK_NUMBER_REQUIRED]: 'reconciliations.validation.checkNumberRequired',
  [MSG_CHECK_NUMBER_DIGITS]: 'reconciliations.validation.checkNumberDigits',
  [MSG_CHECK_NUMBER_LONG]: 'reconciliations.validation.checkNumberLong',
  [MSG_CHECK_AMOUNT_REQUIRED]: 'reconciliations.validation.amountRequired',
  [MSG_CHECK_AMOUNT_RANGE]: 'reconciliations.validation.amountRange',
  [MSG_CHECK_DATE_REQUIRED]: 'reconciliations.validation.dateRequired',
  [MSG_CHECK_DATE_RANGE]: 'reconciliations.validation.dateRange',
  [MSG_CHECK_NOTES_LONG]: 'reconciliations.validation.notesLong',
  [MSG_CHECK_NOTES_CHARS]: 'reconciliations.validation.notesChars',
}

export function validationText(message: string, t: T): string {
  const key = VALIDATION_KEYS[message]
  if (key) return t(key)
  const exists = /^Check # (.+) already exists for this dealer\.$/.exec(message)
  if (exists) return t('reconciliations.errors.checkExists', { n: exists[1] })
  return message
}

/** Un ítem que el servidor no grabó (D6), con su motivo. */
export type RejectedItem = {
  idStatement: number | null
  idStatementInvRel: number | null
  reason: 'paid_other_check' | 'invoice_deleted' | 'line_removed' | 'paid_whole' | 'has_paid_lines' | 'other_dealer' | 'whole_only'
  checkNumber?: string | null
  invoiceNumber?: string | null
  woNumber?: string | null
}

/** El texto de un motivo (§6). */
export function rejectedItemText(item: RejectedItem, t: T): string {
  const x = item.invoiceNumber || t('reconciliations.errors.anotherInvoice')
  const w = item.woNumber ?? ''
  const label = item.idStatementInvRel != null && w ? t('reconciliations.errors.line', { w, x }) : x
  switch (item.reason) {
    case 'paid_other_check':
      return t('reconciliations.errors.paid_other_check', { item: label, n: item.checkNumber ?? '—' })
    case 'invoice_deleted':
      return t('reconciliations.errors.invoice_deleted', { x })
    case 'line_removed':
      return t('reconciliations.errors.line_removed', { w: w || '—', x })
    case 'paid_whole':
      return t('reconciliations.errors.paid_whole', { x })
    case 'has_paid_lines':
      return t('reconciliations.errors.has_paid_lines', { x })
    case 'whole_only':
      return t('reconciliations.errors.whole_only', { x })
    default:
      return t('reconciliations.errors.other_dealer', { x })
  }
}

/** Los ítems rechazados de un 409 `ITEMS_CHANGED`. */
export function rejectedItems(err: unknown): RejectedItem[] {
  if (!isSrsNestApiError(err) || err.code !== 'ITEMS_CHANGED') return []
  const items = (err.meta as { items?: unknown } | undefined)?.items
  return Array.isArray(items) ? (items as RejectedItem[]) : []
}

/** El texto de cualquier error de la pantalla (§6): por código, por motivo o el del servidor. */
export function reconciliationErrorText(err: unknown, t: T): string {
  if (isSrsBusyError(err)) return t('common.serverBusy')
  if (isSrsNestApiError(err)) {
    if (err.code === 'RETRY') return t('common.serverBusy')
    if (err.code === 'CHECK_CHANGED') return t('reconciliations.errors.checkChanged')
    if (err.code === 'DEALER_INACTIVE') return t('reconciliations.errors.dealerInactive')
    if (err.code === 'ITEMS_CHANGED') {
      const items = rejectedItems(err)
      const lines = items.map((item) => rejectedItemText(item, t))
      return [...lines, t('reconciliations.errors.nothingSaved')].join(' ')
    }
    if (err.status === 404) return t('reconciliations.errors.notFound')
    if (err.message === 'Please add invoices or work orders before completing.') return t('reconciliations.errors.completeEmpty')
    if (err.validationErrors.length) return validationText(err.validationErrors[0].message, t)
    return err.message
  }
  return err instanceof Error ? err.message : String(err)
}
