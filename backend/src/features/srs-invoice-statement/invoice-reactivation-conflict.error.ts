import { HttpStatus } from '@nestjs/common'

import { DataError } from 'src/commons/errors/data.error'
import { InvoiceReactivationDto, ReactivationBlock } from './dto/invoice-reactivation.dto'

/** Lo que frenó un `POST …/reactivate`: un motivo de la revisión, o que algo cambió desde que la persona la vio. */
export type InvoiceReactivationConflictCode = ReactivationBlock | 'REVIEW_CHANGED'

/** 409 con `code` y, en `meta`, la revisión nueva: el cuadro se redibuja con eso (plans/plan-reactivar-invoice, §2.3). */
export class InvoiceReactivationConflictError extends DataError {
  code: InvoiceReactivationConflictCode
  meta: Record<string, unknown>

  constructor(code: InvoiceReactivationConflictCode, review: InvoiceReactivationDto) {
    super(HttpStatus.CONFLICT, 'The invoice was not reactivated.', HttpStatus.CONFLICT)
    this.code = code
    this.meta = { ...review }
  }
}
