import { requestNestJson } from '@/lib/srs-nest-client'

/** Billing › Invoices: Reactivate invoice (plans/plan-reactivar-invoice). Tipos = `invoice-reactivation.dto.ts` del Nest. */

export type ReactivationBlock =
  | 'ALREADY_ACTIVE'
  | 'DEALER_INACTIVE'
  | 'LOCK_DATE'
  | 'ALREADY_INVOICED'
  | 'NOTHING_LEFT'
  | 'WO_CHANGED'
  | 'PUNCHES_CORRECTED'

export type InvoiceDifferenceKind =
  | 'PRICE'
  | 'QTY'
  | 'SERVICE_ADDED'
  | 'SERVICE_REMOVED'
  | 'WO_DELETED'
  | 'RO'
  | 'PO'
  | 'STOCK'
  | 'VIN'
  | 'DEPARTMENT'
  | 'PUNCH_IN'
  | 'PUNCH_OUT'
  | 'BREAK'
  | 'PUNCH_DELETED'
  | 'LINE_ADDED'
  | 'LINE_REMOVED'
  | 'DATES'
  | 'NOTE'
  | 'HEADER'
  | 'TAX'
  | 'DISCOUNT'
  | 'AMOUNT'
  | 'NOT_ON_INVOICE'
  | 'SUBTOTAL'
  | 'TOTAL'

export type InvoiceDifference = {
  item: string
  change: InvoiceDifferenceKind
  before: string | null
  now: string | null
  /** La última edición registrada de esa WO o ponchada desde que se eliminó la invoice; `null` = sin registro. */
  edited: { at: string; by: string } | null
}

export type InvoiceReactivation = {
  idStatement: number
  fullNro: string
  statementType: number
  total: number
  canReactivate: boolean
  /** Huella de lo que se muestra: se manda al confirmar. */
  revision: string
  reason: ReactivationBlock | null
  workOrders: Array<{ wo: string; service: string; invoice: string }>
  punches: Array<{ idEmployeeWork: number; employee: string; punchDate: string; invoice: string }>
  deletedAt: string | null
  snapshot: boolean
  comparable: boolean
  differences: InvoiceDifference[]
  totalBefore: number | null
  editedSince: Array<{ wo: string; date: string; by: string }>
  changedPunches: { count: number; saved: number; today: number | null } | null
  sameGenerics: Array<{ invoice: string; total: number }>
  hasPayment: boolean
}

const url = (id: number, action: string) => `/api/srs-kpis/billing/invoices/${id}/${action}`

export function fetchInvoiceReactivation(id: number): Promise<InvoiceReactivation> {
  return requestNestJson(url(id, 'reactivation'), { method: 'GET' }, 'Failed to review the invoice')
}

/** 409 con `code` y la revisión nueva en `meta` si algo la frena o cambió desde que se vio. */
export function reactivateInvoice(id: number, revision: string): Promise<{ idStatement: number; fullNro: string }> {
  return requestNestJson(
    url(id, 'reactivate'),
    { method: 'POST', body: JSON.stringify({ revision }) },
    'Could not reactivate the invoice',
  )
}
