import { HttpStatus } from '@nestjs/common'

import { DataError, IdetailError } from 'src/commons/errors/data.error'

/**
 * Los conflictos de la conciliación (plans/plan-reconciliations-v0, D6, D14, D22 y §9.3 paso 10). Salen 409 con `code`
 * y `meta`, que el front traduce (§6).
 */
export type ReconciliationConflictCode = 'ITEMS_CHANGED' | 'CHECK_CHANGED' | 'DEALER_INACTIVE' | 'BALANCE_CHANGED' | 'RETRY'

/** El motivo de un ítem que no se pudo grabar (D6). */
export type ItemRejectReason =
  | 'paid_other_check'
  | 'invoice_deleted'
  | 'line_removed'
  | 'paid_whole'
  | 'has_paid_lines'
  | 'other_dealer'
  /** La invoice pasó a ir solo entera (P10) mientras se tildaba la línea (review de código R4). */
  | 'whole_only'

export type RejectedItem = {
  idStatement: number | null
  idStatementInvRel: number | null
  reason: ItemRejectReason
  checkNumber?: string | null
  invoiceNumber?: string | null
  woNumber?: string | null
}

export const MSG_ITEMS_CHANGED = 'Some items changed while you were editing. Nothing was saved.'
export const MSG_CHECK_CHANGED = 'This check changed in another window. Reload it and try again.'
export const MSG_DEALER_INACTIVE = 'This dealer is no longer active for your company.'
export const MSG_BALANCE_CHANGED = 'The check changed since you confirmed. Review the balance and try again.'
export const MSG_SERVER_BUSY = 'The system is busy right now. Please try again in a minute.'

export class ReconciliationConflictError extends DataError {
  code: ReconciliationConflictCode
  meta?: Record<string, unknown>

  constructor(code: ReconciliationConflictCode, message: string, meta?: Record<string, unknown>) {
    super(HttpStatus.CONFLICT, message, HttpStatus.CONFLICT)
    this.code = code
    this.meta = meta
  }
}

/** 400 con el error en cada campo (el form lleva al primero: `useFormWithFocus`). */
export class ReconciliationFieldError extends DataError {
  code: string

  constructor(message: string, fields: IdetailError[], code = 'VALIDATION') {
    super(HttpStatus.BAD_REQUEST, message, HttpStatus.BAD_REQUEST, undefined, fields)
    this.code = code
  }
}
