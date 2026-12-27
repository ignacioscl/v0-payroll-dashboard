import { ApiProperty } from '@nestjs/swagger'
import { Matches } from 'class-validator'

/** Por qué una invoice eliminada no se puede reactivar (plans/plan-reactivar-invoice, §1.3). */
export type ReactivationBlock =
  | 'ALREADY_ACTIVE'
  | 'DEALER_INACTIVE'
  | 'LOCK_DATE'
  | 'ALREADY_INVOICED'
  | 'NOTHING_LEFT'
  | 'WO_CHANGED'
  /** TTK con horas corregidas después de facturarla: volvería con las horas de hoy y el importe viejo. */
  | 'PUNCHES_CORRECTED'

/** Qué cambió desde que se eliminó (§1.4). El front traduce cada uno. */
export type DifferenceKind =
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

/** Una diferencia, con los valores listos para mostrar. `null` = vacío o desconocido («—»). */
export type InvoiceDifference = {
  item: string
  change: DifferenceKind
  before: string | null
  now: string | null
  /**
   * La última edición registrada de esa WO o de esa ponchada después de eliminar la invoice. El registro dice quién la guardó,
   * no qué dato tocó. `null` = no hay registro, o el cambio es de la invoice misma.
   */
  edited: { at: string; by: string } | null
}

/** `GET /srs/billing/invoices/:id/reactivation`, y el `meta` del 409 del `POST …/reactivate`. */
export class InvoiceReactivationDto {
  idStatement!: number
  fullNro!: string
  statementType!: number
  /** El total con el que vuelve: el mismo de la fila de la lista. */
  total!: number
  canReactivate!: boolean
  /** Huella de lo que se muestra y de qué eliminación es. El POST la recibe: solo se confirma lo que se vio. */
  revision!: string
  reason!: ReactivationBlock | null
  /** Servicios de WO que ya están en otra invoice activa. `wo` = `INVOICE.full_nro`. */
  workOrders!: Array<{ wo: string; service: string; invoice: string }>
  /** Ponchadas que ya están en otra invoice activa. */
  punches!: Array<{ idEmployeeWork: number; employee: string; punchDate: string; invoice: string }>
  /** `YYYY-MM-DD HH:MM:SS`; `null` = no se sabe cuándo se eliminó. */
  deletedAt!: string | null
  /** `false` = no hay foto de esta eliminación (es anterior a este cambio, o se hizo a mano en la base). */
  snapshot!: boolean
  /** `false` = no hay con qué comparar los importes de antes: el cuadro lo dice. */
  comparable!: boolean
  differences!: InvoiceDifference[]
  totalBefore!: number | null
  /** Solo sin foto: las WO con cambios registrados después de la eliminación. */
  editedSince!: Array<{ wo: string; date: string; by: string }>
  /** Ponchadas cuyo importe guardado no es el de hoy (D3). `today` `null` = a alguna le falta la tarifa. */
  changedPunches!: { count: number; saved: number; today: number | null } | null
  /** Otras Generic activas del dealer con las mismas fechas y el mismo total (D2). */
  sameGenerics!: Array<{ invoice: string; total: number }>
  hasPayment!: boolean
}

/** `POST /srs/billing/invoices/:id/reactivate`. */
export class ReactivateInvoiceDto {
  @ApiProperty({ description: 'La huella (`revision`) del GET que vio la persona', example: 'a3f1…' })
  @Matches(/^[0-9a-f]{64}$/, { message: 'revision must be the one returned by the review' })
  revision!: string
}

export class ReactivatedInvoiceDto {
  idStatement!: number
  fullNro!: string
}
