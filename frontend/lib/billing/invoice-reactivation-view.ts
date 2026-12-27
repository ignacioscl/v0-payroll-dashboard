import { formatUsDateTimeForExport } from '@/lib/format-us-datetime'
import type { TranslateFn } from '@/lib/i18n/locale-context'
import type { MessageKey } from '@/lib/i18n/messages'
import { fmtMoney } from '@/lib/kpi-money'
import type { InvoiceDifference, InvoiceDifferenceKind, InvoiceReactivation } from '@/lib/srs-invoice-reactivation-api'

/**
 * Qué dice el cuadro de Reactivate invoice (plans/plan-reactivar-invoice, §1.6 y §1.8). Funciones puras: el cuadro solo las
 * dibuja. Los textos los aprobó Ignacio con el mock (26/12/2026).
 */

const CHANGE_KEY: Record<InvoiceDifferenceKind, MessageKey> = {
  PRICE: 'invoices.reactivateChange.price',
  QTY: 'invoices.reactivateChange.qty',
  SERVICE_ADDED: 'invoices.reactivateChange.serviceAdded',
  SERVICE_REMOVED: 'invoices.reactivateChange.serviceRemoved',
  WO_DELETED: 'invoices.reactivateChange.woDeleted',
  RO: 'invoices.reactivateChange.ro',
  PO: 'invoices.reactivateChange.po',
  STOCK: 'invoices.reactivateChange.stock',
  VIN: 'invoices.reactivateChange.vin',
  DEPARTMENT: 'invoices.reactivateChange.department',
  PUNCH_IN: 'invoices.reactivateChange.punchIn',
  PUNCH_OUT: 'invoices.reactivateChange.punchOut',
  BREAK: 'invoices.reactivateChange.break',
  PUNCH_DELETED: 'invoices.reactivateChange.punchDeleted',
  LINE_ADDED: 'invoices.reactivateChange.lineAdded',
  LINE_REMOVED: 'invoices.reactivateChange.lineRemoved',
  DATES: 'invoices.reactivateChange.dates',
  NOTE: 'invoices.reactivateChange.note',
  HEADER: 'invoices.reactivateChange.header',
  TAX: 'invoices.reactivateChange.tax',
  DISCOUNT: 'invoices.reactivateChange.discount',
  AMOUNT: 'invoices.reactivateChange.amount',
  NOT_ON_INVOICE: 'invoices.reactivateChange.notOnInvoice',
  SUBTOTAL: 'invoices.colSubtotal',
  TOTAL: 'invoices.reactivateChange.total',
}

export function changeLabel(change: InvoiceDifferenceKind, t: TranslateFn): string {
  return t(CHANGE_KEY[change])
}

/** «Last edited 12/27/2026 11:28 AM by …». El registro dice quién guardó la WO, no qué dato tocó. */
export function lastEditedText(edited: InvoiceDifference['edited'], t: TranslateFn): string | null {
  if (!edited) return null
  // Algunos navegadores ponen un espacio angosto antes de AM/PM.
  const date = formatUsDateTimeForExport(edited.at).replace(',', '').replace(/\u202f/g, ' ')
  return t('invoices.reactivateLastEdited', { date, by: edited.by })
}

/** Lo que guardó «Invoice reactivated» en el log. Pareja de `reactivatedLogJson` (Nest): un texto JSON adentro de otro. */
export function parseReactivatedLog(descJson: unknown): { differences: InvoiceDifference[]; more: number } | null {
  if (typeof descJson !== 'string') return null
  try {
    const inner: unknown = JSON.parse(descJson)
    if (typeof inner !== 'string') return null
    const log = JSON.parse(inner) as { kind?: string; differences?: InvoiceDifference[]; more?: number } | null
    if (log?.kind !== 'invoice_reactivated' || !Array.isArray(log.differences)) return null
    return { differences: log.differences, more: log.more ?? 0 }
  } catch {
    return null
  }
}

/** Por qué no se puede reactivar. */
export function blockedText(review: InvoiceReactivation, t: TranslateFn): string {
  const invoice = review.fullNro
  switch (review.reason) {
    case 'ALREADY_INVOICED': {
      if (review.punches.length) {
        return t(review.punches.length === 1 ? 'invoices.reactivateBlockedPunchesOne' : 'invoices.reactivateBlockedPunches', { invoice })
      }
      return t(review.workOrders.length === 1 ? 'invoices.reactivateBlockedWosOne' : 'invoices.reactivateBlockedWos', { invoice })
    }
    case 'NOTHING_LEFT':
      return t('invoices.reactivateNothingLeft', { invoice })
    case 'WO_CHANGED':
      return t('invoices.reactivateWoChanged', { invoice })
    case 'PUNCHES_CORRECTED': {
      const today = review.changedPunches?.today
      const next = today == null ? t('invoices.reactivatePunchesUnknown') : t('invoices.reactivatePunchesNewTotal', { today: fmtMoney(today) })
      return `${t('invoices.reactivatePunchesCorrected', { saved: fmtMoney(review.total) })} ${next}`
    }
    case 'LOCK_DATE':
      return t('invoices.reactivateLocked', { invoice })
    case 'DEALER_INACTIVE':
      return t('reconciliations.errors.dealerInactive')
    default:
      return t('invoices.reactivateAlreadyActive', { invoice })
  }
}

/** Un aviso del cuadro; el título, si lleva, va destacado. */
export interface ReactivationNotice {
  title?: string
  text: string
}

/** Los avisos, sin contar la tabla de diferencias. Idéntica: ninguno. */
export function reactivationNotices(review: InvoiceReactivation, t: TranslateFn): ReactivationNotice[] {
  const out: ReactivationNotice[] = []
  const punches = review.changedPunches
  if (punches) {
    const corrected = t(punches.count === 1 ? 'invoices.reactivateChangedPunchesOne' : 'invoices.reactivateChangedPunches', {
      n: punches.count,
    })
    // Sin la tarifa de hoy no hay total nuevo para mostrar.
    const next =
      punches.today == null
        ? t('invoices.reactivateNewTotalUnknown')
        : t('invoices.reactivateNewTotal', { today: fmtMoney(punches.today) })
    out.push({ title: t('invoices.reactivateOldTotal', { saved: fmtMoney(punches.saved) }), text: `${corrected} ${next}` })
  }
  if (review.sameGenerics.length) {
    out.push({ text: t('invoices.reactivateSameGeneric', { list: review.sameGenerics.map((g) => g.invoice).join(', ') }) })
  }
  if (review.hasPayment) out.push({ text: t('invoices.reactivatePaid') })
  if (review.deletedAt == null) out.push({ text: t('invoices.reactivateDateUnknown') })
  else if (!review.comparable) {
    const edited = review.editedSince.length
      ? ` ${t('invoices.reactivateEditedSince', { list: review.editedSince.map((e) => e.wo).join(', ') })}`
      : ''
    out.push({ text: `${t('invoices.reactivateNoSnapshot')}${edited}` })
  }
  return out
}
